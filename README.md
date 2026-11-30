# TypeBubbleX

**TypeBubbleX** is a local-first, browser-based editing, cleaning, OCR, and typesetting workstation built for **manga, manhwa, manhua, and webtoon** workflows.

It brings together project/chapter management, ONNX-powered local image cleaning, multi-language OCR with manual source review and translation tracking, a PixiJS v8 typesetting editor, and page stitching/splitting/export tools in a single self-hosted Node.js + React application—with **no Python runtime**, **no mandatory cloud services**, and **full local ownership of your projects, assets, and SQLite database**.

> **Development Status**: **Phase 7B Complete** (stabilized local browser studio). Core editing, cleaning, OCR, page workflow, backup/restore, and unified ONNX Model Manager features are implemented and backed by automated regression verification (`docs/PHASE_7B_QA_REPORT.md`). Desktop packaging (e.g., Tauri) is not part of the current release.

---

## Why TypeBubbleX?

Scanlation and comic localization workflows typically require juggling separate tools for raw page organization, text/bubble cleaning, OCR, glossary tracking, image stitching/splitting, and final typesetting. TypeBubbleX consolidates those stages into one structured local workspace while keeping every destructive step explicit and reversible:

- **Non-destructive asset pipeline**: Original pages, masks, clean versions, and editor documents are stored separately so artwork is never silently overwritten.
- **Strict OCR vs. human-edit separation**: Raw OCR output is preserved immutably alongside manual source-text corrections and manual translations.
- **Pure Node.js local AI**: Detection, instance segmentation, inpainting, Manga OCR, and PaddleOCR run directly via `onnxruntime-node` without Python virtual environments or external API keys.

---

## Features

### Typesetting Editor (PixiJS v8)
- Hardware-accelerated PixiJS v8 canvas with pan, zoom, grid, snap-to-grid, rulers, and draggable alignment guides.
- Rich typography controls: font family & weight/style variant selection, alignment, line height, letter spacing, independent box padding (top/bottom/left/right), word wrap, and horizontal/vertical manga RTL text orientation.
- Solid, linear/radial gradient, and procedural/image pattern text fills plus multi-layer outside/center/inside outlines.
- Curved text along editable multi-node cubic Bezier paths.
- 4-corner perspective warp (`PerspectiveMesh`) with tilt/rotation controls and custom GPU directional/bidirectional motion blur shader filter.
- Full layer hierarchy: image layers, text layers, adjustment/effect layers, nested groups, visibility/lock toggles, drag reordering, and command-based undo/redo with property coalescing.
- Per-layer masks and mask layers with shape presets, brush/eraser stroke editing, adjustable brush size/hardness/opacity, and mask preview overlays.
- Non-destructive page background toggle between Original and Approved Clean page versions.
- Local Font Manager supporting `.ttf`, `.otf`, and `.woff` imports, categories, favorites, aliases, and browser `FontFace` loading.

### OCR & Translation Workflow
- **Manga OCR** (Japanese vertical & horizontal dialogue, furigana, stylized manga fonts) via local ONNX encoder-decoder bundles (INT8 and FP32).
- **PaddleOCR** (PP-OCRv3/v5 DBNet line detection + PP-OCRv5 CTC recognition) with matched language dictionaries for Chinese/Japanese, English, Korean, and Latin/European scripts.
- Text region and speech bubble detection (RF-DETR Seg 2XL, RT-DETR-v2 Comic Text & Bubble Detector, and optional user-configured local YOLO ONNX weights).
- Dedicated **raw OCR text**, **manual source-text correction**, and **manual translation** fields with translation status tracking (`pending`, `in_progress`, `reviewed`, `approved`).
- Project-level **Characters**, **Locations**, and **Glossary** databases with Grid/List view toggles, reference images, duplicate checking, and live entity/term highlighting inside translation editors.
- Manual and automated reading-order management (RTL manga and LTR webtoon/comic) plus one-click sync of translated regions into PixiJS Typeset Editor text layers.

### Image Cleaning (Node.js Native ONNX)
- **RF-DETR Seg 2XL** (`koharu-rfdetr-seg-2xl-onnx`) as the default instance segmentation detector, outputting pixel-accurate irregular masks for text, onomatopoeia/SFX, bubbles, and panels, with automatic non-duplicate bubble insertion.
- **Comic Text & Bubble Detector** (RT-DETR-v2 `v4-s-int8`, `int8`, `fp32`) retained as a lightweight bounding-box alternative.
- Configurable circular mask expansion (default `8px`) and nearby-region mask merging.
- Interactive manual mask editing: brush, eraser, magic wand selection, customizable mask visualization color overlay, adjustable opacity, zoom/pan, and undo/redo history.
- Local ONNX mask-guided inpainting via **LaMa Manga ONNX** (tiled `512×512` with feathered blending) and **AOT Inpainting ONNX**, plus a zero-download deterministic **Flat-Background Fill** fallback with border-variance protection.
- Non-destructive Original vs. Clean version comparison (toggle and side-by-side) with explicit approval/rejection and external clean-page import.
- Unified **Model Manager** for downloading, pausing, resuming (HTTP `Range`), SHA-256 verifying, activating, and removing ONNX models.

### Page Management, Storage & Backups
- Multi-file image importing (PNG, JPEG, WebP), chapter/page reordering, and Grid/List visualization modes with persisted preferences.
- **Page Merging** (vertical/horizontal, spacing, alignment, scaling, format/quality, optional replace-original mode).
- **Long-Page Stitch & Split** workflow for webtoons/manhwa with interactive horizontal cut lines and optional safe replacement of originals.
- Page and chapter export in **PNG**, **JPEG**, and **WebP** formats.
- Project-wide and **per-chapter storage cleanup** (independently removing original images, clean versions, masks, or temporary assets while preserving translations and typesetting layers) plus orphaned asset recovery and deletion.
- Full **Project Backup & Restoration** (`.zip` archives with validation, conflict modes including `restore_as_copy`, and SQLite snapshots).

---

## Screenshots

> Screenshots are intentionally omitted from this repository until real local captures are added (no synthetic/mocked screenshots are generated). See [`docs/screenshots/README.md`](docs/screenshots/README.md) for the capture checklist.

| Workspace | Preview |
| --- | --- |
| Dashboard & Works (Grid / List) | *Pending capture — `docs/screenshots/01-dashboard-and-works.png`* |
| Chapter Workspace | *Pending capture — `docs/screenshots/02-chapter-workspace.png`* |
| Image Cleaning (RF-DETR Seg 2XL & Mask Editor) | *Pending capture — `docs/screenshots/03-cleaning-workspace.png`* |
| OCR & Manual Translation Workflow | *Pending capture — `docs/screenshots/04-ocr-and-translation.png`* |
| PixiJS Typesetting Editor | *Pending capture — `docs/screenshots/05-typeset-editor.png`* |
| Page Manager, Merge & Stitch/Split | *Pending capture — `docs/screenshots/06-page-manager-stitch-split.png`* |
| Unified AI Model Manager | *Pending capture — `docs/screenshots/07-model-manager.png`* |

---

## Technology Stack

| Layer | Technologies & Key Dependencies |
| --- | --- |
| **Frontend** | React 19, TypeScript, Vite 8, Tailwind CSS 4 (`@tailwindcss/vite`), PixiJS 8 (`pixi.js`), Lucide Icons (`lucide-react`), Motion (`motion`) |
| **Backend** | Node.js (ESM), Express 4, TypeScript (`tsx` in dev), Zod (`zod`), Multer (`multer`), Sharp (`sharp`) |
| **Database & Storage** | SQLite via `better-sqlite3` (WAL journal mode, foreign keys enforced, 19 versioned migrations), local filesystem storage, `archiver` / `yauzl` / `jszip` for archives |
| **Local AI Runtime** | `onnxruntime-node` (`^1.31.1`) for RF-DETR Seg 2XL, RT-DETR-v2, LaMa, AOT-GAN, Manga OCR, PaddleOCR, and optional local YOLO ONNX models |

---

## Installation & Local Setup

### Prerequisites
- **Node.js**: `v22.x` or newer (tested on Node.js `v22.23.5` with `npm` `10.9.9`). Native modules (`better-sqlite3`, `sharp`, `onnxruntime-node`) require standard build/runtime support for your OS.
- **Package Manager**: `npm` (standard `package.json` scripts; `bun.lock` is also present if you use Bun).
- **Optional (NVIDIA GPU)**: Compatible local NVIDIA driver, CUDA Toolkit, and cuDNN 9.x libraries matching your installed `onnxruntime-node` version (see [GPU & CPU Execution Considerations](#gpu-and-cpu-execution-considerations)).

### 1. Clone and Install Dependencies

```bash
git clone <your-repo-url> typebubblex
cd typebubblex
npm install
```

### 2. Configure Environment Variables (Optional)

Copy `.env.example` to `.env` if you want to customize ports, data directories, or CUDA library paths:

```bash
cp .env.example .env
```

All variables have safe defaults:

| Variable | Default | Purpose |
| --- | --- | --- |
| `NODE_ENV` | `development` | Runtime mode (`development` or `production`) |
| `HOST` | `0.0.0.0` | HTTP server bind host |
| `PORT` | `3000` | HTTP server port (serves both API and frontend) |
| `TYPEBUBBLEX_DATA_DIR` | `data` | Root directory for SQLite DB, project files, backups, and models |
| `TYPEBUBBLEX_DB_FILE` | `db/typebubblex.sqlite` | SQLite file path relative to `TYPEBUBBLEX_DATA_DIR` |
| `API_ONLY` | *(unset)* | Set to `true` to run Express API only without Vite dev middleware |
| `TYPEBUBBLEX_CUDA_LIB_DIR` | *(unset)* | Optional path(s) to local CUDA/cuDNN shared libraries |
| `VITE_API_BASE_URL` | *(unset)* | Optional API base URL override when serving frontend separately |
| `DISABLE_HMR` | *(unset)* | Set to `true` to disable Vite HMR and file watching |

### 3. Initialize SQLite Database

SQLite directories and all 19 schema migrations run automatically on server boot, or you can initialize/migrate explicitly beforehand:

```bash
npm run db:migrate
```

### 4. Run the Application Locally

TypeBubbleX runs as a unified Node.js server (`server.ts`) that mounts Vite dev middleware in development and serves the built `dist/` bundle in production on `http://localhost:3000`.

- **Development mode (backend + frontend together)**:
  ```bash
  npm run dev
  ```
- **Development mode with automatic local CUDA/cuDNN library path discovery**:
  ```bash
  npm run dev:cuda
  ```
- **Backend API only (if running frontend separately via Vite)**:
  ```bash
  API_ONLY=true npm run dev
  ```
- **Production build & start**:
  ```bash
  npm run build
  npm start
  # Or with CUDA environment wrapper:
  npm run start:cuda
  ```
- **Manual SQLite backup snapshot**:
  ```bash
  npm run db:backup
  ```

Open **`http://localhost:3000`** in your browser once the server reports listening.

---

## Model Installation & Model Manager

**Large ONNX model weights are NOT committed to this Git repository.** TypeBubbleX never auto-downloads models on startup—models are downloaded only when you explicitly request them inside the in-app **Model Manager** (**Settings → Model Manager** or from the Cleaning/OCR workspaces).

### How the Model Manager Works
- Downloads come exclusively from an **allowlisted set of HuggingFace hosts** with pinned commit revisions and SSRF private-IP protection.
- Supports live download progress, **Pause** (preserving `.part` files), **Resume** (HTTP `Range`), **Cancel** cleanup, **SHA-256 checksum verification**, ONNX graph validation, and safe removal (protecting shared artifacts such as Manga OCR `vocab.txt`).
- Downloaded weights are stored locally under `<TYPEBUBBLEX_DATA_DIR>/models/` (default `./data/models/`, ignored by `.gitignore`):
  - `data/models/cleaning/` — Cleaning detectors and inpainters
  - `data/models/manga-ocr/` — Manga OCR encoder, decoder, and `vocab.txt`
  - `data/models/paddleocr/det/` & `data/models/paddleocr/rec/` — PaddleOCR detectors, recognizers, and character dictionaries
  - `data/models/` — Optional user-trained YOLO `.onnx` weights

### Available Models (15 Catalog Entries)

| Category | Model ID | Name | Default / Recommended | Approx. Size | License |
| --- | --- | --- | --- | ---: | --- |
| **Cleaning Detector** | `koharu-rfdetr-seg-2xl-onnx` | Koharu RF-DETR Seg 2XL (Instance Segmentation) | **Default** | ~141.6 MB | Other *(see upstream Manga109 notice)* |
| **Cleaning Detector** | `comic-text-bubble-detector-v4-s-int8` | Comic Text & Bubble Detector v4-S (RT-DETR-v2 INT8) | Alternative | ~10.6 MB | Apache-2.0 |
| **Cleaning Detector** | `comic-text-bubble-detector-int8` | Comic Text & Bubble Detector (RT-DETR-v2 INT8) | Alternative | ~41.8 MB | Apache-2.0 |
| **Cleaning Detector** | `comic-text-bubble-detector-fp32` | Comic Text & Bubble Detector (RT-DETR-v2 FP32) | Alternative | ~160.7 MB | Apache-2.0 |
| **Inpainter** | `lama-manga-onnx` | LaMa Manga Inpainting (Big-LaMa ONNX) | **Recommended** | ~197.9 MB | Apache-2.0 |
| **Inpainter** | `aot-inpainting-onnx` | AOT Manga Inpainting (AOT-GAN ONNX) | Fast alternative | ~22.0 MB | MIT |
| **OCR (Japanese)** | `manga-ocr-int8` | Manga OCR Base (INT8 Quantized) | **Recommended** | ~111.2 MB | Apache-2.0 |
| **OCR (Japanese)** | `manga-ocr-fp32` | Manga OCR Base (FP32 Full Precision) | High-precision alt | ~439.6 MB | Apache-2.0 |
| **OCR (Line Det)** | `paddleocr-det-v3-mobile` | PaddleOCR Text Detection (PP-OCRv3 Mobile) | **Recommended** | ~2.3 MB | Apache-2.0 |
| **OCR (Line Det)** | `paddleocr-det-v5-server` | PaddleOCR Text Detection (PP-OCRv5 Server) | High-accuracy alt | ~84.0 MB | Apache-2.0 |
| **OCR (Recognition)** | `paddleocr-rec-v5-zh-ja` | PaddleOCR Recognition — Chinese & Japanese (PP-OCRv5) | **Recommended** | ~80.6 MB | Apache-2.0 |
| **OCR (Recognition)** | `paddleocr-rec-v5-en` | PaddleOCR Recognition — English (PP-OCRv5) | Language pack | ~7.5 MB | Apache-2.0 |
| **OCR (Recognition)** | `paddleocr-rec-v5-ko` | PaddleOCR Recognition — Korean (PP-OCRv5) | Language pack | ~12.8 MB | Apache-2.0 |
| **OCR (Recognition)** | `paddleocr-rec-v5-latin` | PaddleOCR Recognition — Latin / European (PP-OCRv5) | Language pack | ~7.5 MB | Apache-2.0 |
| **Object Detection** | `yolo-configured-local` | Configured YOLO Bubble & Text Detector (Local ONNX) | Local user weights | N/A | User-provided |

*(Non-AI **Flat-Background Fill** inpainting is built in and requires no model download. For custom YOLO training, see [`docs/YOLO_CUSTOM_TRAINING_GUIDE.md`](docs/YOLO_CUSTOM_TRAINING_GUIDE.md).)*

### GPU and CPU Execution Considerations
- **CPU (`cpu` / `auto`)**: Works out of the box on Linux, macOS, and Windows via `onnxruntime-node`. INT8 models (`manga-ocr-int8`, `comic-text-bubble-detector-v4-s-int8`, `aot-inpainting-onnx`) are recommended for CPU-only machines.
- **NVIDIA CUDA (`cuda`)**: Requires a local NVIDIA GPU plus CUDA and cuDNN 9.x shared libraries matching the installed `onnxruntime-node` binary. Run the built-in diagnostic script before enabling CUDA:
  ```bash
  npm run gpu:check
  ```
  Then launch with `npm run dev:cuda` (or `npm run start:cuda`), which automatically discovers common CUDA/cuDNN library paths (or uses `TYPEBUBBLEX_CUDA_LIB_DIR`). When `cuda` is explicitly selected, TypeBubbleX reports actionable diagnostics rather than silently falling back to CPU.
- **DirectML (`dml`) / CoreML (`coreml`)**: Selectable in runtime settings on supported Windows/macOS builds of `onnxruntime-node`.

---

## Testing & Verification

### Type Check & Production Build

```bash
npm run lint
npm run build
```

### Phase 7B End-to-End Regression Suite

Runs in a fully isolated temporary `TYPEBUBBLEX_DATA_DIR` without touching your local database or projects:

```bash
npx tsx server/scripts/verifyPhase7bQa.ts
```

### GPU / CUDA Runtime Diagnostics

```bash
npm run gpu:check
```

### Additional Verification Scripts

`server/scripts/` includes 23 automated verification scripts covering migrations, persistence, PixiJS editor history, fonts, OCR/detection, RF-DETR segmentation, image cleaning, stitch/split, storage cleanup, and backups. Examples:

```bash
npx tsx server/scripts/verifyRfDetrSegmentation.ts
npx tsx server/scripts/verifyCleaningWorkflowImprovements.ts
npx tsx server/scripts/verifyStitchReplaceAndAssetManagement.ts
npx tsx server/scripts/verifyChapterStorageCleanup.ts
npx tsx server/scripts/verifyGpuDiagnosticsAndRuntime.ts
npx tsx server/scripts/verifyUnifiedModels.ts   # Downloads & tests live PaddleOCR + Manga OCR ONNX inference
```

> **Note**: When running individual scripts that do not create their own temp directory, isolate your local data with `TYPEBUBBLEX_DATA_DIR=/tmp/tbx-test npx tsx server/scripts/<script>.ts`.

---

## Known Limitations

- **Browser-Based Local App**: TypeBubbleX runs as a local web server (`http://localhost:3000`). Native desktop bundling (such as Tauri/Electron) is not implemented.
- **Single-Process SQLite**: Designed for single-user local workstations using `better-sqlite3` in WAL mode; concurrent multi-user or multi-process writes against the same data directory are not supported.
- **No Built-In Machine / AI Translation**: Translation workflows are intentionally manual (with OCR extraction, manual source correction, glossary/character/location highlighting, and editor sync). No external LLM or machine-translation API is called.
- **Model Weights & Licensing**: Model weights are downloaded separately from third-party HuggingFace repositories and remain subject to their respective upstream licenses (notably, RF-DETR Seg 2XL weights are fine-tuned on Manga109 under academic-use terms—review upstream notices in the Model Manager before commercial use).
- **Hardware-Dependent AI Performance**: CPU inference for large FP32 models (`koharu-rfdetr-seg-2xl-onnx`, `lama-manga-onnx`) is noticeably slower than CUDA GPU execution. CUDA acceleration requires properly matched local CUDA/cuDNN libraries on the host OS.
- **In-Process Job Execution**: Long-running cleaning or OCR jobs run inside the Node.js process. If the server is terminated mid-job, interrupted jobs are cleanly marked `failed` on the next startup so they can be retried, rather than resuming mid-tile.

---

## Repository Structure

```text
.
├── client/                  # React + TypeScript + Vite frontend & PixiJS v8 editor engine
│   └── src/
│       ├── api/             # Typed HTTP clients
│       ├── components/      # Works, Chapters, Cleaning, Translation, Editor, Fonts, Models, Settings UI
│       ├── editor/          # PixiJS v8 engine (EditorEngine, SceneManager, RichTextRenderer, MaskRenderer, HistoryManager)
│       ├── hooks/           # Shared React hooks
│       └── services/        # Data service abstraction
├── server/                  # Express REST API, services, SQLite repositories, ONNX runtime pipelines
│   ├── config/              # Environment and path resolution
│   ├── controllers/         # HTTP controllers
│   ├── db/                  # better-sqlite3 connection, migrator, and 19 versioned migrations
│   ├── middleware/          # Zod validation, Multer uploads, centralized error handler
│   ├── repositories/        # SQLite data-access layer
│   ├── routes/              # Express route definitions
│   ├── scripts/             # DB migration, backup, GPU diagnostics, and 23 verification scripts
│   └── services/            # Cleaning, OCR, detection, unified model manager, workflows, exports, backups
├── shared/                  # Framework-agnostic TypeScript types, constants, and pure utilities
├── scripts/                 # Local CUDA/cuDNN launcher helpers (`run-with-cuda.mjs`, `cudaEnvHelper.mjs`)
├── docs/                    # Current guides, QA audit/report, cleanup audit, and screenshots folder
├── documentation/           # Historical Phase 1–7A architecture, schema, API, and cleaning setup references
├── server.ts                # Unified backend + Vite dev / static production entry point
├── .env.example             # Secret-free environment variable reference
└── package.json             # Scripts and dependencies
```

---

## Documentation

- [`docs/PHASE_7B_QA_AUDIT.md`](docs/PHASE_7B_QA_AUDIT.md) — Phase 7B pre-fix stability and performance audit
- [`docs/PHASE_7B_QA_REPORT.md`](docs/PHASE_7B_QA_REPORT.md) — Phase 7B final QA report and verification results
- [`docs/YOLO_CUSTOM_TRAINING_GUIDE.md`](docs/YOLO_CUSTOM_TRAINING_GUIDE.md) — Guide for training and loading custom local YOLO ONNX detectors
- [`docs/REPOSITORY_CLEANUP.md`](docs/REPOSITORY_CLEANUP.md) — GitHub preparation audit, cleanup record, and secret scan summary
- [`CONTRIBUTING.md`](CONTRIBUTING.md) — Development workflow and contribution guidelines
- [`SECURITY.md`](SECURITY.md) — Security model, model download safeguards, and vulnerability reporting
- `documentation/` — Historical architectural references (`architecture.md`, `api-reference.md`, `database-schema.md`, `PHASE7A_CLEANING_SETUP.md`)

---

## Contributing & Security

Contributions, bug reports, and stability improvements are welcome. Please read [`CONTRIBUTING.md`](CONTRIBUTING.md) before opening a pull request and [`SECURITY.md`](SECURITY.md) for security-related concerns.
