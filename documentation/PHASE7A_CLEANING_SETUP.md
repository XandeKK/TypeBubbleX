# Phase 7A — Node.js Native AI Cleaning Engine

TypeBubbleX Phase 7A implements a strictly **Node.js-native, local-first manga text detection, mask generation, and inpainting engine** powered by `onnxruntime-node` and `sharp`.

- **Zero Python**: No Python scripts, no Python subprocesses, no Python workers, no Python HTTP servers, no virtual environments, no PyTorch, and no PanelCleaner runtime dependency.
- **Zero Cloud AI**: All detection, mask generation, and inpainting run locally inside the TypeBubbleX Node.js backend.
- **Explicit User Control**: Models are never downloaded automatically on startup, and each stage of the cleaning pipeline is triggered and reviewed explicitly by the user.

---

## 1. Architecture Overview

The cleaning subsystem lives under `server/services/cleaning/` and is composed of focused, modular TypeScript services:

| Service | Responsibility |
| --- | --- |
| `modelCatalog.ts` | Curated allowlisted HuggingFace model definitions with pinned commit SHAs, exact file sizes, LFS SHA-256 digests, licenses, and tensor specifications. |
| `modelDownloadService.ts` | HTTPS-only, allowlisted HuggingFace downloader with SSRF private-IP protection, streaming progress, pause (`.part` preservation), HTTP `Range` resume, cancellation cleanup, SHA-256 integrity verification, and atomic rename. |
| `modelManager.ts` | Reconciles catalog, SQLite (`cleaning_models`), and local files in `data/models/cleaning/`, validates ONNX graph compatibility, and performs safe model removal. |
| `onnxInferenceService.ts` | Manages `onnxruntime-node` `InferenceSession` caching/reuse, concurrency throttling (`InferenceSemaphore`), ONNX graph metadata inspection, RAM reporting, and honest execution provider fallback. |
| `comicTextDetectionService.ts` | Runs RT-DETR-v2 comic text & speech bubble detection (`640×640` RGB `[0, 1]`, `orig_target_sizes = [W, H]`), overlapping vertical tiling for tall webtoon/manhwa strips, original coordinate mapping, and class-aware IoU NMS deduplication. |
| `maskGenerationService.ts` | Rasterizes exact-resolution binary PNG masks (`White 255 = inpaint`, `Black 0 = preserve`) from text detections (`text_bubble`, `text_free`) only—never auto-masking speech `bubble` outlines—with configurable expansion and nearby-box merging. |
| `maskEditingService.ts` | Validates and normalizes user-painted/uploaded PNG masks to exact original page dimensions and strict binary values (`0`/`255`). |
| `inpaintingService.ts` | Executes mask-guided `lama-manga.onnx` (fixed `512×512` active-mask tiled inference with feathered overlap blending), `aot.onnx` (dynamic mod-8 active-mask tiled inference with feathered overlap blending), and optional deterministic `flat_background_fill` (with border-variance safety check). Preserves unmasked pixels bit-for-bit identical to the original image. |
| `cleaningResultManager.ts` | Manages non-destructive clean page versions, explicit approval/rejection, and single/batch external clean-page imports without modifying original page assets. |
| `cleaningJobManager.ts` | Asynchronous Node.js job queue with configurable concurrency, progress tracking, cooperative cancellation, retry, failure isolation, and structured logging. |
| `cleaningService.ts` | High-level orchestrator facade wired into Express routes and controllers. |

---

## 2. Verified Curated ONNX Model Catalog

Models are stored locally under `<TYPEBUBBLEX_DATA_DIR>/models/cleaning/` (default `./data/models/cleaning/`). Download them explicitly in **Settings → Cleaning Engine** or from the **Model Manager** modal inside the Cleaning Workspace.

### Comic Text & Speech Bubble Detectors (`ogkalu/comic-text-and-bubble-detector`)

- **Repository**: `https://huggingface.co/ogkalu/comic-text-and-bubble-detector`
- **Pinned Revision**: `16e8a622f91fabc6b5b65c96d32d1183f8843546`
- **License**: `Apache-2.0`
- **Classes**: `0: bubble` (speech bubble outline), `1: text_bubble` (text inside bubbles), `2: text_free` (free/SFX/caption text)
- **Verified ONNX Tensor Contract**:
  - Inputs: `images: float32[N, 3, 640, 640]` (RGB normalized `[0, 1]`), `orig_target_sizes: int64[N, 2]` (`[width, height]`)
  - Outputs: `labels: int64[N, 300]`, `boxes: float32[N, 300, 4]` (`[x1, y1, x2, y2]` in original pixels), `scores: float32[N, 300]`

| Model ID | File | Size | SHA-256 | Recommendation |
| --- | --- | --- | --- | --- |
| `comic-text-bubble-detector-v4-s-int8` | `detector-v4-s_int8.onnx` | 11,120,765 B (~10.6 MB) | `5fe9e4f576e49d4e7e8b0e029d6d3cdc252abd4694113e1cae120e62c931ea79` | **Default recommended** (fast on CPU, ~0.45 s/tile) |
| `comic-text-bubble-detector-int8` | `detector_int8.onnx` | 43,838,857 B (~41.8 MB) | `b5022ad46416b6fe4f88b0cc082cfd2ff5b1cfc624088c2f19879485493f5913` | Higher-capacity INT8 r50vd |
| `comic-text-bubble-detector-fp32` | `detector.onnx` | 168,481,531 B (~160.7 MB) | `065744e91c0594ad8663aa8b870ce3fb27222942eded5a3cc388ce23421bd195` | Full FP32 precision (GPU recommended) |

### Inpainting Models

#### Primary Quality Candidate: `lama-manga-onnx` (`mayocream/lama-manga-onnx`)
- **Repository**: `https://huggingface.co/mayocream/lama-manga-onnx`
- **Pinned Revision**: `b55497aadbfcb9740e1ed16f008268d71b4f3f79`
- **File**: `lama-manga.onnx` — `207,482,644` bytes (~197.9 MB)
- **SHA-256**: `4512adab295ee5a5e02ccd1bdf8d45dccbac88309d9cff1532ffd5de876f02a4`
- **License / Notice**: Declared `Apache-2.0` (ONNX export by `mayocream` of `dreMaz/AnimeMangaInpainting`, Big-LaMa FFCResNetGenerator). Verify upstream checkpoint terms before redistribution.
- **Verified ONNX Tensor Contract**:
  - Inputs: `image: float32[1, 3, 512, 512]` (`[0, 1]`), `mask: float32[1, 1, 512, 512]` (`0` preserve / `1` inpaint)
  - Output: `output: float32[1, 3, 512, 512]` (`[0, 1]`)
- **Strengths & Trade-offs**: Best visual quality on screentones, gradients, line art, and complex manga backgrounds. Fixed `512×512` graph; TypeBubbleX handles arbitrary page and webtoon resolutions via active-mask tiling with feathered overlap blending, skipping tiles with no masked pixels. Heavier on CPU (~5 s per active tile, ~17 s initial session load).

#### Fast / Compact Alternative: `aot-inpainting-onnx` (`ogkalu/aot-inpainting`)
- **Repository**: `https://huggingface.co/ogkalu/aot-inpainting`
- **Pinned Revision**: `42ffc84ff1bd46dd95f1c5a41e83ee7e98f39189`
- **File**: `aot.onnx` — `23,068,213` bytes (~22.0 MB)
- **SHA-256**: `ffd39ed8e2a275869d3b49180d030f0d8b8b9c2c20ed0e099ecd207201f0eada`
- **License / Notice**: Declared `MIT` (ONNX export by `ogkalu` of AOT-GAN trained by `zyddnys` for `manga-image-translator`).
- **Verified ONNX Tensor Contract**:
  - Inputs: `image: float32[1, 3, H, W]` (dynamic mod-8 dimensions, `[-1, 1]` with masked pixels zeroed), `mask: float32[1, 1, H, W]` (`0` / `1`)
  - Output: `inpainted: float32[1, 3, H, W]` (`[-1, 1]`)
- **Strengths & Trade-offs**: ~9× smaller download (~22 MB), ~400 ms session load, and ~3× faster CPU inference (~1.8 s per active tile). Ideal for rapid iteration and lower-RAM machines.

#### Optional Non-AI Strategy: `flat_background_fill`
- Deterministic fallback requiring **no ONNX download**.
- Inspects each connected masked component's surrounding border pixels and computes color standard deviation against `flatFillVarianceThreshold` (default `14`).
- Fills uniform speech-bubble interiors cleanly, and **skips non-uniform / illustrated / screentone regions with a warning** so artwork is never blindly overwritten with a flat color.

#### Reference Note: `mayocream/lama-manga`
- Contains `lama-manga.safetensors` (SafeTensors PyTorch weights, MIT). Referenced solely for provenance; TypeBubbleX never executes PyTorch or SafeTensors.

---

## 3. Five-Stage Explicit Cleaning Workflow

1. **Stage 1 — Detect Text & Bubbles**: Runs `detector-v4-s_int8.onnx` (or another installed detector) and persists `bubble`, `text_bubble`, and `text_free` bounding boxes in `cleaning_detections`. Users can inspect overlays in the Cleaning Workspace and toggle individual detections on or off.
2. **Stage 2 — Generate Initial Mask**: Rasterizes a full-resolution binary PNG mask (`White 255 = inpaint`, `Black 0 = preserve`) strictly from included **text** detections (`text_bubble`, `text_free`). Whole speech `bubble` outlines are never auto-masked. Does **not** automatically trigger inpainting.
3. **Stage 3 — Manual Mask Editing**: Users refine the mask with brush/eraser tools, adjustable brush size, zoom/pan, overlay opacity, and undo/redo history before saving.
4. **Stage 4 — Inpainting**: Users choose **LaMa Manga ONNX**, **AOT Inpainting ONNX**, or **Flat-Background Fill** and run inpainting explicitly. Unmasked pixels are preserved bit-for-bit identical to the original image.
5. **Stage 5 — Non-Destructive Review & Approval**: Results are saved as new clean page candidate versions alongside the immutable original page asset. Users compare Original vs Clean (side-by-side or toggle) and explicitly **Approve** or **Reject**. Approved clean pages are immediately available in the PixiJS Typesetting Editor without altering original page coordinates or OCR regions.

---

## 4. Hardware Execution Providers & Local Verification

Configure the preferred execution provider in **Settings → Cleaning Engine**:

- `auto` / `cpu`: Works out of the box on Linux, macOS, and Windows via `onnxruntime-node`.
- `cuda`: NVIDIA GPU acceleration (requires CUDA-enabled `onnxruntime-node` runtime and local CUDA/cuDNN drivers).
- `dml`: Windows DirectML GPU acceleration (requires Windows with DirectML-enabled `onnxruntime-node`).
- `coreml`: macOS Apple Silicon / CoreML acceleration.

If a requested hardware execution provider is unavailable in the local `onnxruntime-node` build, `OnnxInferenceService` logs the fallback clearly and falls back to `cpu` without crashing.

### Running the Local Verification Suite

```bash
npx tsx server/scripts/verifyPhase7a.ts
```

This runs an isolated verification suite (against a temporary `TYPEBUBBLEX_DATA_DIR`, never modifying user projects) covering migration 012, SSRF URL allowlisting, pause/resume/cancel/SHA-256 downloads, mask generation/editing, flat-fill safety, backup/restore, HTTP API routes, and—when ONNX models are present—real `onnxruntime-node` detection and inpainting inference.
