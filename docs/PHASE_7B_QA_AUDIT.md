# TypeBubbleX — Phase 7B QA, Stability & Performance Audit

**Audit Scope**: Full-stack architectural, persistence, performance, resource-lifecycle, undo/redo, and error-recovery inspection across backend services (`server/`), shared utilities (`shared/`), and frontend React/PixiJS workspaces (`client/`).

**Constraint Compliance**: This audit was conducted and recorded prior to any Phase 7B code modifications. All planned fixes are strictly scoped to stability, data integrity, performance, resource cleanup, error recovery, and regression test maintenance — no new product features, UI redesigns, or model/pipeline replacements.

---

## 1. Baseline Verification Sweep (Pre-Fix)

All 22 existing automated verification scripts under `server/scripts/verify*.ts` were executed prior to Phase 7B edits (isolated using temporary `TYPEBUBBLEX_DATA_DIR` directories where applicable):

| Result | Count | Notes |
| --- | ---: | --- |
| **PASS** | 18 | Core persistence, Phase 5/6/7A, unified models (live PaddleOCR + Manga OCR ONNX), storage cleanup, stitch/split replace, asset recovery, grid/list views, mask color, text boxes, floating menus, fonts, work manager |
| **FAIL (Pre-existing / Drift)** | 4 | See QA-07 and QA-09 below for root causes (1 real event-bubbling bug, 1 test DB-init gap in isolated temp dir, 2 outdated assertions after intentional prior product changes) |

---

## 2. Audit Findings

### QA-01 — Permanently Stuck Background Jobs After Server Crash or Restart, Plus Unreleased ONNX Sessions on Shutdown
- **Severity**: **High**
- **Affected Modules**:
  - `server.ts`
  - `server/services/cleaning/cleaningJobManager.ts`
  - `server/services/processingJobService.ts`
  - `server/repositories/cleaningRepository.ts`
  - `server/repositories/processingJobRepository.ts`
- **Root Cause**:
  1. `cleaning_jobs` rows in active states (`pending`, `detecting`, `generating_mask`, `inpainting`) and `processing_jobs` rows in active states (`queued`, `running`) are never reconciled when the server boots. If the Node process crashes or restarts mid-job, those rows remain active in SQLite indefinitely. Because `cleaningRepository.buildPageCleaningSummary()` checks for active jobs, affected pages stay permanently marked `inpainting_in_progress`, causing infinite frontend polling and blocking subsequent job launches.
  2. `server.ts` closes SQLite on `SIGTERM`/`SIGINT` (`shutdown()`), but does not release cached ONNX Runtime / CUDA sessions (`onnxInferenceService.releaseAllSessions()`, `releaseAllGpuSessions()`), and does not install a process-level `unhandledRejection` handler for diagnostic logging.
- **Reproduction Conditions**:
  1. Start a cleaning or OCR/detection job (or have an active row in `cleaning_jobs` / `processing_jobs`).
  2. Restart the server before completion.
  3. Reload the page state: the job remains permanently active (`inpainting_in_progress` / `running`) with no worker running.
- **Recommended Correction**:
  - Add `failInterruptedJobs()` methods to `CleaningRepository` and `ProcessingJobRepository`, invoked via `cleaningJobManager.recoverInterruptedJobsOnStartup()` and `processingJobService.recoverInterruptedJobsOnStartup()` during `bootstrapServer()` in `server.ts`.
  - Transition stale active jobs to `status = 'failed'`, `stage = 'Interrupted by server restart'`, clear actionable `error_message`, and set `completed_at` / `updated_at`.
  - Release cached ONNX/GPU sessions during graceful `shutdown()` and log unhandled promise rejections cleanly.
- **Status**: `Fixed` (verified via `server/scripts/verifyPhase7bQa.ts` Section 3)

---

### QA-02 — Unreleased ONNX Input & Output Tensors in Detection & PaddleOCR Det Pipelines (Memory / VRAM Leak)
- **Severity**: **High**
- **Affected Modules**:
  - `server/services/cleaning/comicTextDetectionService.ts`
  - `server/services/ocr/ocrProvider.ts`
  - `server/services/detection/detectionProvider.ts`
- **Root Cause**:
  - While `inpaintingService.ts` deterministically disposes every ONNX `Tensor` via `disposeOrtTensor(...)` inside `try / finally`, the RF-DETR / RT-DETR tile loops in `comicTextDetectionService.ts`, the PaddleOCR detection stage in `ocrProvider.ts`, and the YOLO inference call in `detectionProvider.ts` never dispose input or output tensors.
  - On RF-DETR Seg 2XL, each tile allocates a ~16 MB input tensor and a ~99.5 MB `masks` float32 output tensor (`[1, 300, 288, 288]`). A 5-tile long webtoon page retains ~580 MB of native/CUDA buffers until V8 GC triggers (risking CUDA OOM on 8 GB GPUs during batch detection).
  - Additionally, `comicTextDetectionService.ts` does not pass `session.run()` errors through `gpuDiagnosticsService.isGpuRuntimeError()` / `formatGpuExecutionError()`, losing actionable CUDA/cuDNN diagnostic context on runtime failures.
- **Reproduction Conditions**:
  1. Run RF-DETR Seg 2XL, RT-DETR, YOLO detection, or PaddleOCR detection repeatedly across multi-tile pages or batch detection.
  2. Observe steadily increasing native/VRAM memory footprint between GC cycles, or CUDA allocation failures on consecutive pages.
- **Recommended Correction**:
  - Wrap `session.run(...)` and tensor post-processing in `try / finally` blocks across `comicTextDetectionService.ts`, `ocrProvider.ts` (PaddleOCR det), and `detectionProvider.ts`, disposing every input and output tensor via `disposeOrtTensor(...)`.
  - Format GPU runtime errors in `comicTextDetectionService.ts` using `gpuDiagnosticsService` (matching `inpaintingService.ts` and `ocrProvider.ts`).
- **Status**: `Fixed` (verified via `server/scripts/verifyUnifiedModels.ts`, `verifyRfDetrSegmentation.ts`, and `tsc --noEmit`)

---

### QA-03 — PixiJS Typeset Editor Pointer-Move Render Storm, Leaked Effect Wrapper Containers, Post-Destroy Texture Leaks & Unbounded Mask Buffer Cache
- **Severity**: **High**
- **Affected Modules**:
  - `client/src/editor/EditorEngine.ts`
  - `client/src/editor/SceneManager.ts`
  - `client/src/editor/AssetManager.ts`
  - `client/src/editor/MaskRenderer.ts`
  - `client/src/editor/InputManager.ts`
- **Root Cause**:
  1. **React Re-render Storm on Pointer Hover**: `InputManager.onPointerMove` calls `host.setCursorDocPoint(docPoint)` on every mousemove. In `EditorEngine.setCursorDocPoint`, non-brush hover calls `emitChange()` immediately (60–144Hz), forcing `useSyncExternalStore` in `PixiImageEditor.tsx` to re-render the entire React editor UI on every pixel of cursor motion. In brush mode, it calls `requestRender()`, which runs a full `sceneManager.syncDocument()` + `emitChange()` on every hover frame. During transform drags, both `setCursorDocPoint` and `updateTransformSession` emit separately (double React re-render per pointermove).
  2. **Leaked PixiJS Effect Wrapper Containers**: `SceneManager.syncLayerTree()` creates new `new Container()` instances (`effect-scope`) on every `syncDocument` call and discards previous wrappers with `this.layersContainer.removeChildren()` without calling `.destroy()`, leaking PixiJS `Container` objects every frame whenever an effect layer is present.
  3. **Incomplete Teardown in `SceneManager.destroy()` & `AssetManager.loadTexture()`**: `SceneManager.destroy()` does not destroy cached filters or `PerspectiveQuadNode` instances. `AssetManager.loadTexture()` can resolve `img.onload` after `destroy()` has run, creating an orphaned GPU `Texture`. `EditorEngine.preloadDocumentAssets()` and `switchPageBackgroundVersion()` lack `destroyed` / `loadGeneration` guards, allowing stale async loads from an earlier page to mutate or render after switching pages or unmounting.
  4. **Unbounded Memory in `MaskRenderer` Cache**: `committedBufferCache` caches up to 32 full-resolution `Float32Array` mask buffers (~8.64 MB each at 1200×1800 = up to ~276 MB) globally without a byte budget or cleanup on document switch/destroy.
- **Reproduction Conditions**:
  1. Open a page in the Typeset Editor with text layers, masks, and/or effect layers.
  2. Move the mouse continuously across the canvas (or paint masks / drag layers), or switch rapidly between multiple pages.
  3. Observe excessive React reconciliations on mouse move and steadily retained PixiJS container / `Float32Array` allocations.
- **Recommended Correction**:
  - Add lightweight overlay-only rendering in `SceneManager` (`renderBrushCursorOverlayOnly()`) so brush hover updates the brush ring directly on PixiJS without running `syncDocument()` or full React re-renders.
  - Throttle `cursorDocPoint` React snapshot emissions in `EditorEngine` (via `requestAnimationFrame` / minimal interval when no active drag is emitting, and skip redundant cursor-only emit during active transform/pan drags).
  - Track and `.destroy()` temporary `effect-scope` wrapper `Container`s safely on every `syncLayerTree()` rebuild (after detaching live layer containers) and clean up cached filters/quads in `SceneManager.destroy()`.
  - Add `destroyed` guard to `AssetManager` and `destroyed` + `loadGeneration` guards to `EditorEngine`.
  - Enforce a byte-size budget (48 MB) on `MaskRenderer`'s `committedBufferCache` and export `clearMaskBufferCache()` invoked on `EditorEngine.loadDocument()` / `destroy()`.
- **Status**: `Fixed` (verified via `server/scripts/verifyPhase7bQa.ts` Section 9 and `npm run build` / `npm run lint`)

---

### QA-04 — Dirty-Flag Race During Async Auto-Save in `PixiImageEditor.tsx` & Missing Resize Listener Cleanup
- **Severity**: **High**
- **Affected Modules**:
  - `client/src/components/editor/PixiImageEditor.tsx`
  - `client/src/editor/EditorEngine.ts`
- **Root Cause**:
  1. `PixiImageEditor.persistDocument()` awaits `dataService.chapters.saveEditorDocument(...)` and then unconditionally calls `activeEngine.markClean()`. If the user performs another edit while the save HTTP request is in flight, `markClean()` clears `dirty = false` even though the newer edit has never been persisted. Switching pages or unmounting immediately afterward skips saving the newer edit, silently losing user work.
  2. `handleRightResizeStart()` registers `window` `pointermove` and `pointerup` listeners without storing a cleanup callback for component unmount.
- **Reproduction Conditions**:
  1. Edit a text box in the Typeset Editor so auto-save triggers.
  2. Immediately type or nudge a layer while `saveEditorDocument` is still awaiting response.
  3. When the older save finishes, the status resets to "Saved" (`dirty = false`) despite unsaved changes.
- **Recommended Correction**:
  - Add a monotonic `mutationVersion` counter to `EditorEngine` (incremented on every dirty mutation, reset on `loadDocument`), expose `getMutationVersion()`, and update `markClean(savedVersion?: number)` to only clear `dirty` when `savedVersion === undefined || savedVersion === this.mutationVersion`.
  - Capture `saveVersion` before awaiting `saveEditorDocument` in `PixiImageEditor.tsx` and pass it to `activeEngine.markClean(saveVersion)`.
  - Store active resize listeners in a cleanup ref and detach them on unmount.
- **Status**: `Fixed` (verified via `EditorEngine.getMutationVersion()` / `markClean(savedVersion)` and `npm run lint`)

---

### QA-05 — Non-Atomic File Writes & Orphaned Disk Files on Failed DB Transactions
- **Severity**: **Medium**
- **Affected Modules**:
  - `server/services/fileStorageService.ts`
  - `server/services/backupService.ts`
  - `server/services/exportService.ts`
  - `server/services/chapterService.ts`
- **Root Cause**:
  1. `fileStorageService.ts` writes image/asset/font/export buffers directly to their final paths via `fs.writeFileSync(absolutePath, buffer)`. An interrupted write or `ENOSPC` error can leave a half-written corrupted file on disk.
  2. `backupService.ts` (`writeZipArchive`) streams directly to `targetZipPath`, leaving a truncated `.zip` artifact in `backups/` if archiving fails mid-stream.
  3. `exportService.saveRenderedPageExport()` writes the exported file to disk before running `withTransaction(...)`, and `chapterService.importPages()` / `duplicateChapter()` write asset files inside `withTransaction(...)` without unlinking newly written files if a subsequent file write or SQLite statement throws and rolls back the DB transaction.
- **Reproduction Conditions**:
  1. Trigger an error mid-way through a multi-page import, chapter duplication, export save, or backup archive creation.
  2. SQLite rolls back metadata rows, but partial/orphaned files remain on disk (or corrupt target files remain in place).
- **Recommended Correction**:
  - Add an internal `writeFileAtomicSync(absolutePath, buffer)` helper in `fileStorageService.ts` (write to `${absolutePath}.${uuid}.tmp` in the same directory, then `fs.renameSync`, cleaning up `.tmp` on failure).
  - Stream backup ZIP archives to `${targetZipPath}.tmp` and atomically rename on stream `close`, deleting `.tmp` on error.
  - Track newly written asset paths in `exportService.saveRenderedPageExport()`, `chapterService.importPages()`, and `chapterService.duplicateChapter()`, unlinking them in `catch` blocks when the transaction rolls back.
- **Status**: `Fixed` (verified via `server/scripts/verifyPhase7bQa.ts` Sections 7 & 8)

---

### QA-06 — Missing React `ErrorBoundary` Around Main Workspace Views
- **Severity**: **Medium**
- **Affected Modules**:
  - `client/src/App.tsx`
  - `client/src/components/ui/ErrorBoundary.tsx` (new)
- **Root Cause**:
  - No React `ErrorBoundary` wraps the workspace routes (`Editor`, `Cleaning`, `Page Manager`, `Chapter Workspace`, `Settings`, `Backup`). Any uncaught rendering exception inside a subview unmounts the entire React application into a blank white/dark screen with no recovery path.
- **Reproduction Conditions**:
  - Trigger any uncaught render error in a workspace component; the entire app shell disappears instead of isolating the error to the active view.
- **Recommended Correction**:
  - Add a minimal, non-intrusive `ErrorBoundary` component matching the existing dark theme with a reset/reload action, and wrap the active workspace content area in `App.tsx` (keyed by active route/view so navigating away also recovers cleanly).
- **Status**: `Fixed` (verified via `npm run build` and `npm run lint`)

---

### QA-07 — `CleaningWorkspaceView` Passive `onWheel` Bubbling Bug & `ChapterWorkspaceView` Stale Async Load Race
- **Severity**: **Medium**
- **Affected Modules**:
  - `client/src/components/chapters/CleaningWorkspaceView.tsx`
  - `client/src/components/chapters/ChapterWorkspaceView.tsx`
- **Root Cause**:
  1. `CleaningWorkspaceView.tsx` (line 3222) uses a React synthetic `onWheel={(e) => e.stopPropagation()}` on `[data-testid="magic-wand-floating-bar"]`. Because the viewport zoom handler is attached as a native DOM listener (`addEventListener('wheel', handleNativeWheel, { passive: false })`), React's synthetic `stopPropagation()` does NOT prevent the native wheel event from zooming the canvas when scrolling over the Magic Wand bar — and causes `verifyRfDetrBubbleAndEditorFixes.ts` (line 451) to fail.
  2. `ChapterWorkspaceView.tsx` (`loadWorkspaceData`) lacks a request-sequence guard (`loadSeqRef`). Switching rapidly between chapters can allow an older slower `getDetail()` response to overwrite the state of the newly selected chapter.
- **Reproduction Conditions**:
  1. In Cleaning Workspace with Magic Wand selected, scroll the mouse wheel over the Magic Wand floating control bar: the canvas zooms unintentionally.
  2. Switch quickly from a large chapter to another chapter before the first `getDetail` resolves: stale chapter pages can overwrite the active view.
- **Recommended Correction**:
  - Remove `onWheel={(e) => e.stopPropagation()}` from `magic-wand-floating-bar` in `CleaningWorkspaceView.tsx` and ignore wheel events originating inside `[data-testid="magic-wand-floating-bar"]` directly inside `handleNativeWheel`.
  - Add a monotonic `loadSeqRef` guard to `loadWorkspaceData` in `ChapterWorkspaceView.tsx`.
- **Status**: `Fixed` (verified via `server/scripts/verifyRfDetrBubbleAndEditorFixes.ts` and `verifyCleaningToolInteractionAndZoom.ts`)

---

### QA-08 — Duplicate Concurrent ONNX Session Initialization in `ocrProvider.ts` and `detectionProvider.ts`
- **Severity**: **Low**
- **Affected Modules**:
  - `server/services/ocr/ocrProvider.ts`
  - `server/services/detection/detectionProvider.ts`
- **Root Cause**:
  - Unlike `onnxInferenceService.ts` (which deduplicates concurrent `InferenceSession.create()` calls with a `pendingLoads` Map), `ocrProvider.ts` and `detectionProvider.ts` check `sessionCache.get(...)` and directly await `InferenceSession.create(...)`. Two concurrent requests for an unloaded model can instantiate two duplicate ONNX sessions in memory/VRAM, leaking the overwritten one.
- **Reproduction Conditions**:
  - Trigger two concurrent detection or OCR requests before the ONNX model is warm in cache.
- **Recommended Correction**:
  - Add `pendingSessionLoads` promise deduplication Maps to `ocrProvider.ts` and `detectionProvider.ts` (matching `onnxInferenceService.ts`).
- **Status**: `Fixed` (verified via `server/scripts/verifyUnifiedModels.ts` live PaddleOCR/Manga OCR execution)

---

### QA-09 — Verification Suite Drift from Intentional Prior Product Changes & Isolated DB Initialization
- **Severity**: **Low**
- **Affected Modules**:
  - `server/scripts/verifyRfDetrSegmentation.ts`
  - `server/scripts/verifyCleaningWorkflowImprovements.ts`
  - `server/scripts/verifyGpuDiagnosticsAndRuntime.ts`
  - `server/scripts/verifyCleaningToolInteractionAndZoom.ts`
- **Root Cause**:
  1. `verifyRfDetrSegmentation.ts:262` asserts default `maskExpansionPx === 3`, whereas an intentional prior change updated the default circular mask expansion to `8` px.
  2. `verifyCleaningWorkflowImprovements.ts` asserts newly persisted detections default to `review_status === 'pending'`, whereas an intentional prior change (automatic RF-DETR bubble insertion without manual approval) changed the default `review_status` to `'approved'`.
  3. `verifyGpuDiagnosticsAndRuntime.ts` exercises Express routes without calling `runMigrations()` first, causing HTTP 500 when run against a freshly isolated temporary `TYPEBUBBLEX_DATA_DIR`.
  4. `verifyCleaningToolInteractionAndZoom.ts:283` asserted the legacy passive React `onWheel={(e) => e.stopPropagation()}` prop on `magic-wand-floating-bar`, which conflicted with the non-passive native wheel listener contract verified by `verifyRfDetrBubbleAndEditorFixes.ts`.
- **Reproduction Conditions**:
  - Run the scripts in isolated temporary data directories.
- **Recommended Correction**:
  - Update the outdated assertions in `verifyRfDetrSegmentation.ts` (expect `8` px default), `verifyCleaningWorkflowImprovements.ts` (expect automatic `'approved'` default while still testing reject/restore/pending/approve-all state transitions explicitly), `verifyCleaningToolInteractionAndZoom.ts` (assert pointer isolation plus native wheel exclusion via `closest('[data-testid="magic-wand-floating-bar"]')`), and call `runMigrations()` in `verifyGpuDiagnosticsAndRuntime.ts` before starting the test Express server.
- **Status**: `Fixed` (all 23/23 `server/scripts/verify*.ts` scripts verified passing)
