# TypeBubbleX — Phase 7B Final QA, Stability & Performance Report

## 1. Audit Summary

Phase 7B performed a comprehensive, non-destructive quality assurance, stability, data-integrity, and performance pass across the TypeBubbleX full-stack application (`server/`, `shared/`, and `client/`).

All work strictly adhered to Phase 7B scope constraints:
- **No new product features or UI redesigns** were introduced.
- **Existing defaults and pipelines were preserved**: RF-DETR Seg 2XL remains the default segmentation model, RT-DETR remains available as an alternative, circular mask expansion default remains `8` px, Image Cleaning remains Node.js/ONNX-only (no Python), manual source-text review and manual translation workflows remain strictly separated from raw OCR output, and no models are auto-downloaded at startup.
- **No existing user data or SQLite databases** were reset or modified; all automated tests executed against isolated temporary `TYPEBUBBLEX_DATA_DIR` sandboxes.

Prior to making code edits, a baseline sweep of all 22 pre-existing automated verification scripts and a full architectural audit were documented in `docs/PHASE_7B_QA_AUDIT.md`. Nine concrete issues (`QA-01` through `QA-09`) were identified, fixed, and verified alongside a new end-to-end Phase 7B regression suite (`server/scripts/verifyPhase7bQa.ts`).

---

## 2. Issues Found (by Severity)

### High Severity (4)
- **QA-01 — Stuck Background Jobs After Server Crash/Restart & Unreleased ONNX Sessions on Shutdown**: Active `cleaning_jobs` and `processing_jobs` rows remained permanently in active states after a restart, leaving pages stuck in `inpainting_in_progress` / `running` with infinite frontend polling; server shutdown did not release cached ONNX/GPU sessions or log unhandled promise rejections.
- **QA-02 — Unreleased ONNX Input & Output Tensors in Detection & PaddleOCR Det Pipelines**: RF-DETR, RT-DETR, YOLO, and PaddleOCR Det inference calls did not deterministically dispose native/CUDA `ort.Tensor` buffers in `try / finally`, risking multi-hundred-MB native/VRAM retention across multi-tile pages; `comicTextDetectionService.ts` also did not format CUDA/cuDNN errors through `gpuDiagnosticsService`.
- **QA-03 — PixiJS Typeset Editor Pointer-Move Render Storm, Leaked Effect Wrapper Containers, Post-Destroy Texture Leaks & Unbounded Mask Buffer Cache**: Every mousemove triggered React re-renders (or full `syncDocument()` rebuilds in brush mode), `syncLayerTree()` discarded `effect-scope` PixiJS containers without `.destroy()`, `SceneManager.destroy()` / `AssetManager` / `EditorEngine` lacked full teardown and stale-load guards, and `MaskRenderer`'s `committedBufferCache` had no byte-size budget or document-switch cleanup.
- **QA-04 — Async Auto-Save Dirty-Flag Race & Resize Listener Leak in `PixiImageEditor.tsx`**: `persistDocument()` unconditionally called `markClean()` after awaiting save, silently clearing `dirty` for edits made while the previous HTTP save was in flight; right-panel resize listeners on `window` were not cleaned up on unmount.

### Medium Severity (3)
- **QA-05 — Non-Atomic File Writes & Orphaned Disk Files on Failed DB Transactions**: Direct `fs.writeFileSync` and direct `.zip` archive streaming risked corrupted/truncated files on mid-write failure, and failed DB transactions in `exportService` and `chapterService` could leave newly written orphaned files on disk.
- **QA-06 — Missing React `ErrorBoundary` Around Main Workspace Views**: An uncaught rendering error in any workspace view unmounted the entire application shell with no recovery path.
- **QA-07 — `CleaningWorkspaceView` Passive `onWheel` Bubbling Bug & `ChapterWorkspaceView` Stale Async Load Race**: React synthetic `onWheel={(e) => e.stopPropagation()}` on `[data-testid="magic-wand-floating-bar"]` did not stop native DOM wheel zoom listeners; rapid chapter switching in `ChapterWorkspaceView` had no sequence guard against stale `getDetail()` responses.

### Low Severity (2)
- **QA-08 — Duplicate Concurrent ONNX Session Initialization**: `ocrProvider.ts` and `detectionProvider.ts` lacked in-flight session-load deduplication Maps, risking duplicate concurrent `InferenceSession.create()` calls in memory/VRAM.
- **QA-09 — Verification Suite Drift & Isolated DB Init Gap**: Three pre-existing verification scripts failed on isolated runs due to outdated assertions after intentional prior product updates (`8` px default mask expansion, automatic RF-DETR `'approved'` insertion, native wheel zoom replacing passive React `onWheel`) and missing `runMigrations()` in `verifyGpuDiagnosticsAndRuntime.ts`.

---

## 3. Root Causes

1. **Lifecycle & Concurrency Gaps (`QA-01`, `QA-04`, `QA-07`, `QA-08`)**: Missing startup reconciliation for persisted in-flight job states, missing monotonic version/sequence guards across async UI/save boundaries, and uncoordinated concurrent ONNX session creation.
2. **Native & WebGL Resource Retention (`QA-02`, `QA-03`)**: Relying solely on V8 garbage collection for large ONNX native/CUDA tensors and PixiJS containers/textures/filters/Float32Array caches instead of deterministic `finally`/teardown disposal and bounded caches.
3. **DOM vs. React Event Ordering (`QA-07`)**: Native non-passive `wheel` listeners attached directly to viewport elements fire independently of React's passive synthetic `onWheel` bubbling tree.
4. **Non-Transactional Disk I/O (`QA-05`)**: Writing directly to final target paths before SQLite commit without temp-file atomic rename or catch-block rollback cleanup.
5. **UI Fault Isolation (`QA-06`)**: No React `ErrorBoundary` isolating individual workspace views from the outer navigation shell.
6. **Test Drift (`QA-09`)**: Earlier static/contract assertions were not updated when default mask expansion (`3` -> `8` px), automatic bubble approval, and non-passive wheel listeners were intentionally changed.

---

## 4. Corrections Implemented

- **QA-01**: Added `failInterruptedJobs()` to `CleaningRepository` and `ProcessingJobRepository`, wired `recoverInterruptedJobsOnStartup()` into `server.ts` bootstrap, released cached ONNX/GPU sessions (`onnxInferenceService.releaseAllSessions()`, `releaseAllGpuSessions()`) in idempotent `shutdown()`, and added `unhandledRejection` logging.
- **QA-02**: Wrapped RF-DETR, RT-DETR, YOLO, and PaddleOCR Det `session.run()` pipelines in `try / finally` blocks calling `disposeOrtTensor(...)` on all input and output tensors; added `gpuDiagnosticsService.formatGpuExecutionError(...)` formatting in `comicTextDetectionService.ts`.
- **QA-03**:
  - Added `destroyed` guard to `AssetManager.ts` (preventing orphaned GPU textures on late `img.onload`).
  - Added a 48 MB byte budget (`MAX_BUFFER_CACHE_BYTES`) + `MAX_BUFFER_CACHE_ENTRIES = 16` and exported `clearMaskBufferCache()` in `MaskRenderer.ts`.
  - Tracked and destroyed temporary `effect-scope` wrapper `Container`s on every `SceneManager.syncLayerTree()` rebuild and cleaned up cached filters in `destroy()`; added lightweight `updateOverlayOnly(...)` for brush hover redraws without full layer-tree sync.
  - Added `destroyed`, `loadGeneration`, `mutationVersion`, and `requestAnimationFrame`-coalesced cursor updates in `EditorEngine.ts`, skipping redundant React emits during active drags/panning and invoking `clearMaskBufferCache()` on document switch/destroy.
- **QA-04**: Exposed `getMutationVersion()` and version-checked `markClean(savedVersion?)` in `EditorEngine.ts`; updated `PixiImageEditor.tsx` `persistDocument()` to pass the pre-save mutation version and added `rightResizeCleanupRef` to detach `window` pointer listeners on unmount.
- **QA-05**: Added `writeFileAtomicSync()` (same-directory `.tmp` write + `fs.renameSync` + error cleanup) in `fileStorageService.ts`; updated `backupService.ts` `writeZipArchive` to write to `.tmp` and atomically rename on stream `close`; added rollback file deletion on failed DB transactions in `exportService.ts` (`saveRenderedPageExport`) and `chapterService.ts` (`importPages`, `duplicateChapter`).
- **QA-06**: Created `client/src/components/ui/ErrorBoundary.tsx` matching the existing dark theme with a section reset button and wrapped workspace views in `client/src/App.tsx`.
- **QA-07**: Removed passive `onWheel` from `[data-testid="magic-wand-floating-bar"]` in `CleaningWorkspaceView.tsx` and ignored wheel events inside that floating bar directly in `handleNativeWheel`; added monotonic `loadSeqRef` guard in `ChapterWorkspaceView.tsx`.
- **QA-08**: Added `pendingOcrSessionLoads` deduplication Map in `ocrProvider.ts` and `pendingSessionLoads` + `registerGpuSessionReleaser('yolo_detection', ...)` in `detectionProvider.ts`.
- **QA-09**: Updated `verifyRfDetrSegmentation.ts` (`8` px default), `verifyCleaningWorkflowImprovements.ts` (automatic `'approved'` default while retaining full reject/pending/approve/approve-all transition tests), `verifyGpuDiagnosticsAndRuntime.ts` (`runMigrations()`), and `verifyCleaningToolInteractionAndZoom.ts` (native wheel exclusion assertion).

---

## 5. Files Modified

### Backend (`server/`)
- `server.ts`
- `server/repositories/cleaningRepository.ts`
- `server/repositories/processingJobRepository.ts`
- `server/services/cleaning/cleaningJobManager.ts`
- `server/services/cleaning/comicTextDetectionService.ts`
- `server/services/processingJobService.ts`
- `server/services/ocr/ocrProvider.ts`
- `server/services/detection/detectionProvider.ts`
- `server/services/fileStorageService.ts`
- `server/services/backupService.ts`
- `server/services/exportService.ts`
- `server/services/chapterService.ts`

### Frontend (`client/`)
- `client/src/App.tsx`
- `client/src/components/ui/ErrorBoundary.tsx` *(new)*
- `client/src/components/editor/PixiImageEditor.tsx`
- `client/src/components/chapters/CleaningWorkspaceView.tsx`
- `client/src/components/chapters/ChapterWorkspaceView.tsx`
- `client/src/editor/AssetManager.ts`
- `client/src/editor/EditorEngine.ts`
- `client/src/editor/MaskRenderer.ts`
- `client/src/editor/SceneManager.ts`

### Verification & Documentation
- `server/scripts/verifyPhase7bQa.ts` *(new)*
- `server/scripts/verifyRfDetrSegmentation.ts`
- `server/scripts/verifyCleaningWorkflowImprovements.ts`
- `server/scripts/verifyGpuDiagnosticsAndRuntime.ts`
- `server/scripts/verifyCleaningToolInteractionAndZoom.ts`
- `docs/PHASE_7B_QA_AUDIT.md` *(new, updated to Fixed)*
- `docs/PHASE_7B_QA_REPORT.md` *(new)*

---

## 6. Tests Added

- **`server/scripts/verifyPhase7bQa.ts`**: Isolated end-to-end Phase 7B regression suite covering 9 integrated validation stages:
  1. Model catalog & default settings validation (RF-DETR Seg 2XL default, RT-DETR alternative retained, `maskExpansionPx === 8`).
  2. End-to-end Project -> Chapter -> Pages -> Characters/Locations/Glossary -> AI & Manual Text Regions, raw OCR vs. corrected source vs. manual translation separation, and reading order updates.
  3. **QA-01** startup recovery of stuck `cleaning_jobs` (`inpainting`) and `processing_jobs` (`running`).
  4. Workflow B: RF-DETR automatic bubble persistence (`approved`), manual delta mask save, rich editor document with gradient/curvedText/perspective/elementMask, flat-fill inpainting, clean version approval, and non-destructive editor preservation.
  5. Full SQLite `closeDatabase()` & reopen persistence verification across projects, entities, text regions, cleaning state, editor document, and settings.
  6. Workflow C: Page reorder, vertical page merge, long-page stitch, and split cut execution.
  7. Workflow D: PNG/JPEG/WebP page export, atomic backup ZIP creation, backup archive validation, and `restore_as_copy` verification.
  8. **QA-05** atomic file write hygiene (zero leftover `.tmp` files) and failed-operation rollback/error-handling verification.
  9. **QA-03 / QA-04** Typeset Editor `HistoryManager` undo/redo, `mergeKey` property coalescing, multi-move drag commit collapsing into 1 undo entry, mask stroke & group operations, full undo-to-empty + redo byte-for-byte snapshot equivalence, and `clearMaskBufferCache()`.

---

## 7. Tests Executed & Observed Results

All 23 automated verification scripts under `server/scripts/verify*.ts` were executed post-fix inside isolated temporary `TYPEBUBBLEX_DATA_DIR` directories, alongside full TypeScript linting (`npm run lint` / `tsc --noEmit`), production Vite build (`npm run build`), and live HTTP API smoke tests on port 3000:

| Check / Script | Observed Result |
| --- | --- |
| `verifyPhase7bQa.ts` (New Phase 7B end-to-end regression suite) | **PASS** |
| `verifyUnifiedModels.ts` (Includes real HuggingFace download & live ONNX inference for PaddleOCR v3/v5 and Manga OCR INT8) | **PASS** |
| `verifyChapterStorageCleanup.ts` | **PASS** |
| `verifyCleaningPreviewNotificationsAndNav.ts` | **PASS** |
| `verifyCleaningToolInteractionAndZoom.ts` | **PASS** |
| `verifyCleaningWorkflowCorrections.ts` | **PASS** |
| `verifyCleaningWorkflowImprovements.ts` | **PASS** |
| `verifyCollectionGridAndListViews.ts` | **PASS** |
| `verifyFloatingMenusAndColorPicker.ts` | **PASS** |
| `verifyFontManagement.ts` | **PASS** |
| `verifyGpuDiagnosticsAndRuntime.ts` | **PASS** |
| `verifyMaskVisualizationColor.ts` | **PASS** |
| `verifyPhase5.ts` | **PASS** |
| `verifyPhase5RotationAndReconstruction.ts` | **PASS** |
| `verifyPhase6.ts` | **PASS** |
| `verifyPhase7a.ts` | **PASS** |
| `verifyRfDetrBubbleAndEditorFixes.ts` | **PASS** |
| `verifyRfDetrBubbleAndTranslationRegions.ts` | **PASS** |
| `verifyRfDetrSegmentation.ts` | **PASS** |
| `verifyStitchReplaceAndAssetManagement.ts` | **PASS** |
| `verifyTextBoxAndOriginalPreview.ts` | **PASS** |
| `verifyTranslationAndUiImprovements.ts` | **PASS** |
| `verifyWorkManagerAndNavigation.ts` | **PASS** |
| `npm run build` (`compile_applet`) | **PASS** |
| `npm run lint` (`tsc --noEmit` via `lint_applet`) | **PASS (0 errors)** |
| Live HTTP smoke tests (`/api/health`, `/api/settings`, `/api/cleaning/runtime`, `/api/projects`) | **PASS** *(verified after server restart)* |

---

## 8. Tests Requiring Local / Manual Validation

The following items **cannot** be fully verified inside this headless CPU-only container environment and should be explicitly validated on the target local desktop machine:

1. **GPU / CUDA / cuDNN Execution (`npm run gpu:check` & Live GPU Inference)**:
   - This sandbox has no physical NVIDIA GPU / CUDA / cuDNN libraries. Run `npm run gpu:check` locally and execute RF-DETR Seg 2XL, RT-DETR, LaMa inpainting, PaddleOCR, and Manga OCR on CUDA to confirm VRAM stability across multi-page batches after QA-02 tensor disposal fixes.
2. **Real Downloaded RF-DETR Seg 2XL, RT-DETR & LaMa ONNX Weights on Real Manga/Webtoon Artwork**:
   - While PaddleOCR and Manga OCR ran live ONNX inference in `verifyUnifiedModels.ts`, RF-DETR Seg 2XL, RT-DETR, and LaMa visual detection/inpainting accuracy should be verified locally against real manga pages and dense speech bubbles.
3. **Large-Scale Dataset Stress Testing**:
   - Verify UI responsiveness, thumbnail scrolling, cleaning batch memory, and backup/export timings on real chapters with 30–100+ pages, 5000px+ long vertical webtoon strips, and 50+ text boxes per page.
4. **Interactive Browser Canvas Visual & Input Feel**:
   - Manually verify in a real desktop browser: PixiJS smooth pan/zoom, brush hover cursor smoothness (QA-03 overlay-only redraw), curved text / perspective warp / layer mask visual crispness, Magic Wand floating bar scroll isolation (QA-07), rapid page switching without flicker, and `ErrorBoundary` fallback behavior if forced.

---

## 9. Known Limitations

- **Client-Side PixiJS Rendering Tests**: Automated scripts validate `EditorDocument`, `HistoryManager`, `LayerManager`, `TransformManager`, and `MaskRenderer` cache utilities in Node.js, but full WebGL2 canvas pixel output depends on browser GPU drivers.
- **SQLite Concurrency Model**: TypeBubbleX uses single-process local SQLite (`better-sqlite3`, WAL mode). While atomic file writes and rollback cleanup (`QA-05`) harden local failure cases, simultaneous multi-process writes to the same data directory remain unsupported by design.
- **In-Process Job Execution**: Cleaning and OCR/detection jobs execute in-process; if the server terminates mid-job, `QA-01` now marks interrupted jobs as `failed` cleanly on restart rather than resuming mid-tile. Users can immediately re-run failed jobs.

---

## 10. Recommended Next Steps Before Phase 8

1. Run `npm run gpu:check` on the local GPU workstation and execute a 10+ page cleaning + OCR batch with RF-DETR Seg 2XL + LaMa to confirm flat VRAM usage across tiles and clean GPU error reporting if libraries are misconfigured.
2. Perform a 15-minute interactive desktop browser walkthrough covering Workflows A–D (project creation -> RF-DETR cleaning -> mask editing -> OCR/translation -> PixiJS typesetting -> stitch/split -> export & backup restore).
3. Keep `npx tsx server/scripts/verifyPhase7bQa.ts` alongside `npm run lint && npm run build` as a standard pre-release gate before Phase 8 packaging/distribution work begins.
