# TypeBubbleX

**TypeBubbleX** is a local-first, browser-based studio for **manga, manhwa, manhua, and webtoon** localization, image cleaning, OCR, and typesetting.

Built as a self-hosted Node.js and React application, TypeBubbleX brings page organization, local AI-assisted cleaning, multi-language OCR, manual translation tracking, a PixiJS typesetting editor, reading previews, and long-page stitching/splitting into one unified workspace—without a Python runtime or mandatory cloud services.

---

## Overview

Producing localized chapters typically involves moving pages across separate image editors, OCR scripts, spreadsheets, and file folders. TypeBubbleX keeps the entire chapter pipeline inside a single local workspace backed by SQLite and structured project directories:

- **Local-first data ownership**: All projects, original pages, masks, clean versions, fonts, translations, and backups stay on your machine under `TYPEBUBBLEX_DATA_DIR` (default `./data/`).
- **Non-destructive pipeline**: Original artwork, segmentation masks, cleaned page versions, and editor documents are stored independently so source pages are never silently overwritten.
- **Explicit separation of OCR and human edits**: Raw OCR output is preserved alongside manually corrected source text and manual translations.
- **Native Node.js AI execution**: Text/bubble detection, instance segmentation, mask-guided inpainting, Manga OCR, and PaddleOCR run directly through `onnxruntime-node` on CPU or supported GPU runtimes.

---

## Key Features

### Project & Series Management
- Organize series with metadata (format, reading direction, source/target languages, genre, author, cover artwork, and status) in Grid or List views.
- Maintain series-level **Characters**, **Locations**, and **Glossary** libraries with reference images, duplicate checks, and live term highlighting inside translation editors.
- Create validated `.zip` **Project Backups** and SQLite snapshots with conflict-safe restoration (including restoring alongside an existing project as a copy).
- Reclaim disk space with project-wide or per-chapter **Storage Cleanup** (removing originals, clean versions, masks, or temporary files independently while keeping translations and typesetting layers intact).

### Integrated Chapter Production
- **Six unified chapter sections**—Page Manager, Cleaning, Translation, Image Editing, Reading / Preview, and Stitch & Split—sharing a consistent header, contextual toolbars, page navigation, and side panels.
- Full local **Font Library** supporting `.ttf`, `.otf`, `.woff`, `.woff2`, and `.zip` archive imports with categories, favorites, aliases, and live browser `FontFace` loading.
- Export individual pages or full chapters in **PNG**, **JPEG**, or **WebP** formats (including packaged `.zip` exports).

### Local AI Cleaning & OCR
- On-demand **Model Manager** with explicit user-initiated downloads, pause/resume (HTTP `Range`), SHA-256 verification, ONNX graph validation, and runtime provider selection.
- Instance segmentation (**RF-DETR Seg 2XL**) and bounding-box detection (**RT-DETR-v2**, plus optional local YOLO ONNX weights) for text, SFX/onomatopoeia, bubbles, and panels.
- Mask-guided inpainting (**LaMa Manga ONNX**, **AOT-GAN ONNX**) plus a zero-download deterministic **Flat-Background Fill** option.
- Multi-language local OCR via **Manga OCR** (Japanese vertical/horizontal dialogue) and **PaddleOCR** (Chinese/Japanese, English, Korean, and Latin/European scripts).

### PixiJS v8 Typesetting Editor
- Hardware-accelerated canvas with pan/zoom, grid, snap-to-grid, rulers, and draggable alignment guides.
- Typography controls for font family/weight/style, alignment, line height, letter spacing, per-side box padding, word wrap, and horizontal or vertical RTL manga text.
- Solid, linear/radial gradient, and pattern text fills; multi-layer outside/center/inside outlines; editable cubic Bezier curved text; 4-corner perspective warp; and directional/bidirectional motion blur filters.
- Full layer hierarchy (image, text, adjustment/effect layers, and nested groups), per-layer masks with brush/eraser editing, command-based undo/redo, autosave, and instant Original vs. Clean background toggling.

---

## Screenshots and Interface Preview

Real application captures are tracked in [`docs/screenshots/README.md`](docs/screenshots/README.md) (synthetic or mocked screenshots are intentionally not committed).

| Workspace View | Expected Capture |
| --- | --- |
| Dashboard & Works (Grid / List) | `docs/screenshots/01-dashboard-and-works.png` |
| Chapter Workspace & Page Manager | `docs/screenshots/02-chapter-workspace.png` |
| Cleaning Workspace (Segmentation & Mask Editor) | `docs/screenshots/03-cleaning-workspace.png` |
| Translation & OCR Workspace | `docs/screenshots/04-ocr-and-translation.png` |
| Image Editing (PixiJS Typesetting Editor) | `docs/screenshots/05-typeset-editor.png` |
| Page Merging & Stitch / Split | `docs/screenshots/06-page-manager-stitch-split.png` |
| Unified AI Model Manager | `docs/screenshots/07-model-manager.png` |

---

## Technology Stack

| Layer | Technologies |
| --- | --- |
| **Frontend** | React 19, TypeScript, Vite 8, Tailwind CSS 4 (`@tailwindcss/vite`), PixiJS 8 (`pixi.js`), Lucide Icons (`lucide-react`) |
| **Backend** | Node.js (ESM), Express 4, TypeScript (`tsx` in dev), Zod (`zod`), Multer (`multer`), Sharp (`sharp`) |
| **Database & Storage** | SQLite via `better-sqlite3` (WAL journal mode, enforced foreign keys, 18 versioned schema migrations), local filesystem storage, `archiver`, `yauzl`, and `jszip` |
| **Local AI Runtime** | `onnxruntime-node` for RF-DETR Seg 2XL, RT-DETR-v2, LaMa, AOT-GAN, Manga OCR, PaddleOCR, and optional user-provided YOLO ONNX models |

---

## System Requirements

- **Node.js**: `v22.0.0` or newer (required by `package.json` `engines.node`) with `npm`.
- **Operating System**: Linux, macOS, or Windows with standard native addon support for `better-sqlite3`, `sharp`, and `onnxruntime-node`.
- **Browser**: A modern Chromium, Firefox, or WebKit browser with WebGL support (for the PixiJS v8 editor).
- **Disk Space**: Sufficient local storage for your chapter images, backups, and any optional ONNX models you choose to download (~10 MB to ~440 MB per model).
- **Optional GPU Acceleration**:
  - **NVIDIA CUDA**: Local NVIDIA GPU, driver, CUDA Toolkit, and cuDNN 9.x shared libraries matching the installed `onnxruntime-node` package.
  - **DirectML / CoreML**: Supported Windows or macOS builds of `onnxruntime-node`.

---

## Installation

### 1. Clone the Repository and Install Dependencies

```bash
git clone <your-repo-url> typebubblex
cd typebubblex
npm install
```

### 2. Configure Environment Variables (Optional)

Copy `.env.example` to `.env` if you want to override defaults:

```bash
cp .env.example .env
```

| Variable | Default | Description |
| --- | --- | --- |
| `NODE_ENV` | `development` | Server mode (`development` or `production`) |
| `HOST` | `0.0.0.0` | HTTP bind host (`127.0.0.1` restricts strictly to localhost) |
| `PORT` | `3000` | HTTP server port serving both the API and web UI |
| `CORS_ALLOWED_ORIGINS` | *(unset)* | Optional comma-separated list of additional allowed browser origins |
| `TYPEBUBBLEX_DATA_DIR` | `data` | Root directory for SQLite database, project assets, backups, and models |
| `TYPEBUBBLEX_DB_FILE` | `db/typebubblex.sqlite` | SQLite database path relative to `TYPEBUBBLEX_DATA_DIR` |
| `API_ONLY` | *(unset)* | Set to `true` to run the Express API without Vite dev middleware |
| `TYPEBUBBLEX_CUDA_LIB_DIR` | *(unset)* | Optional path(s) to local CUDA/cuDNN shared libraries |
| `VITE_API_BASE_URL` | *(unset)* | Optional API base URL when serving the frontend separately |
| `DISABLE_HMR` | *(unset)* | Set to `true` to disable Vite HMR and file watching |

### 3. Initialize the Database (Optional)

Storage directories and all SQLite schema migrations run automatically on server startup. To run migrations explicitly beforehand:

```bash
npm run db:migrate
```

---

## Getting Started

TypeBubbleX runs as a single Node.js server (`server.ts`) that serves the API and web interface on **`http://localhost:3000`**.

### Development Mode

```bash
npm run dev
```

With automatic local CUDA/cuDNN library path discovery:

```bash
npm run dev:cuda
```

Backend API only (if serving the frontend separately):

```bash
API_ONLY=true npm run dev
```

### Production Build & Start

```bash
npm run build
npm start
```

Production start with the CUDA launcher wrapper:

```bash
npm run start:cuda
```

### Manual Database Backup

```bash
npm run db:backup
```

Open **`http://localhost:3000`** in your browser once the server is listening.

---

## Chapter Workflow

Opening any chapter brings you into a unified workspace with six specialized sections that share project context, chapter actions, and page selection:

1. **Page Manager**
   Import raw pages (PNG, JPEG, WebP, GIF, AVIF), inspect thumbnails in Grid or List view, multi-select and reorder pages, merge pages horizontally or vertically, delete pages, and export chapters.
2. **Cleaning**
   Run local text/SFX/bubble detection, inspect per-instance segmentation masks, refine masks manually with brush, eraser, and magic wand tools (with customizable overlay color, opacity, expansion, and undo/redo), execute local inpainting or flat-background fill, compare Original vs. Clean versions side-by-side, approve clean versions, or import externally cleaned pages.
3. **Translation**
   Detect or draw text regions, run local Manga OCR or PaddleOCR, edit and review corrected source text without overwriting raw OCR output, write manual translations, assign speakers and statuses, highlight project characters/locations/glossary terms, manage reading order, and sync translated regions into the Image Editing canvas.
4. **Image Editing**
   Typeset and composite pages on the PixiJS v8 canvas with rich typography, curved text, perspective warp, multi-layer outlines, gradients/patterns, adjustment/effect layers, layer masks, rulers/guides, autosave, and instant switching between Original and Approved Clean backgrounds.
5. **Reading / Preview**
   Inspect finished or in-progress chapters in single-page or vertical webtoon scroll layouts with fit-to-page, fit-to-width, and zoom controls, keyboard navigation, and quick toggles between Original and Edited page versions.
6. **Stitch & Split**
   Combine multiple pages into a continuous vertical strip or import tall webtoon strips, position interactive horizontal cut lines with adaptive spacing, reorder segments, and output new chapter pages (optionally replacing source pages safely).

---

## AI Models and Processing

**Model weights are not committed to this repository and are never auto-downloaded on startup.** Models are installed only when you explicitly download them in **Settings → Model Manager** (or from the Cleaning and Translation workspaces).

### Model Manager Safeguards
- Downloads use an allowlist of official HuggingFace hosts with pinned revisions, HTTPS enforcement, private/loopback IP blocking, and **SHA-256** verification before activation.
- Supports live progress tracking, pause (preserving `.part` files), HTTP `Range` resume, cancellation cleanup, ONNX graph inspection, and safe removal (preserving shared artifacts such as Manga OCR `vocab.txt`).
- Installed files are stored locally under `<TYPEBUBBLEX_DATA_DIR>/models/` (`cleaning/`, `manga-ocr/`, `paddleocr/det/`, `paddleocr/rec/`).

### Supported Model Catalog (15 Entries)

| Category | Model ID | Name | Role | Approx. Size | Upstream License |
| --- | --- | --- | --- | ---: | --- |
| **Cleaning Detector** | `koharu-rfdetr-seg-2xl-onnx` | Koharu RF-DETR Seg 2XL (Instance Segmentation) | Default | ~141.6 MB | Other *(see Manga109 notice)* |
| **Cleaning Detector** | `comic-text-bubble-detector-v4-s-int8` | Comic Text & Bubble Detector v4-S (RT-DETR-v2 INT8) | Lightweight alt | ~10.6 MB | Apache-2.0 |
| **Cleaning Detector** | `comic-text-bubble-detector-int8` | Comic Text & Bubble Detector (RT-DETR-v2 INT8) | Alternative | ~41.8 MB | Apache-2.0 |
| **Cleaning Detector** | `comic-text-bubble-detector-fp32` | Comic Text & Bubble Detector (RT-DETR-v2 FP32) | Alternative | ~160.7 MB | Apache-2.0 |
| **Inpainter** | `lama-manga-onnx` | LaMa Manga Inpainting (Big-LaMa ONNX) | Recommended | ~197.9 MB | Apache-2.0 |
| **Inpainter** | `aot-inpainting-onnx` | AOT Manga Inpainting (AOT-GAN ONNX) | Fast alternative | ~22.0 MB | MIT |
| **OCR (Japanese)** | `manga-ocr-int8` | Manga OCR Base (INT8 Quantized) | Recommended | ~111.2 MB | Apache-2.0 |
| **OCR (Japanese)** | `manga-ocr-fp32` | Manga OCR Base (FP32 Full Precision) | High-precision alt | ~439.6 MB | Apache-2.0 |
| **OCR (Line Det)** | `paddleocr-det-v3-mobile` | PaddleOCR Text Detection (PP-OCRv3 Mobile) | Recommended | ~2.3 MB | Apache-2.0 |
| **OCR (Line Det)** | `paddleocr-det-v5-server` | PaddleOCR Text Detection (PP-OCRv5 Server) | High-accuracy alt | ~84.0 MB | Apache-2.0 |
| **OCR (Recognition)** | `paddleocr-rec-v5-zh-ja` | PaddleOCR Recognition — Chinese & Japanese (PP-OCRv5) | Recommended | ~80.6 MB | Apache-2.0 |
| **OCR (Recognition)** | `paddleocr-rec-v5-en` | PaddleOCR Recognition — English (PP-OCRv5) | Language pack | ~7.5 MB | Apache-2.0 |
| **OCR (Recognition)** | `paddleocr-rec-v5-ko` | PaddleOCR Recognition — Korean (PP-OCRv5) | Language pack | ~12.8 MB | Apache-2.0 |
| **OCR (Recognition)** | `paddleocr-rec-v5-latin` | PaddleOCR Recognition — Latin / European (PP-OCRv5) | Language pack | ~7.5 MB | Apache-2.0 |
| **Object Detection** | `yolo-configured-local` | Configured YOLO Bubble & Text Detector (Local ONNX) | User local weights | N/A | User-provided |

*(Built-in **Flat-Background Fill** inpainting requires no model download. For custom local YOLO models, see [`docs/YOLO_CUSTOM_TRAINING_GUIDE.md`](docs/YOLO_CUSTOM_TRAINING_GUIDE.md).)*

### Execution Providers & Current Scope Boundaries
- **CPU (`cpu` / `auto`)**: Supported out of the box on Linux, macOS, and Windows. INT8 models (`manga-ocr-int8`, `comic-text-bubble-detector-v4-s-int8`, `aot-inpainting-onnx`) are recommended on CPU-only machines.
- **NVIDIA CUDA (`cuda`)**: Run `npm run gpu:check` before enabling CUDA, then start the app with `npm run dev:cuda` or `npm run start:cuda`. When `cuda` is explicitly selected and unavailable, TypeBubbleX reports actionable diagnostics instead of silently falling back to CPU.
- **DirectML (`dml`) / CoreML (`coreml`)**: Selectable in runtime settings on supported Windows and macOS `onnxruntime-node` builds.
- **Intentional Scope Boundaries**:
  - **Browser-hosted local app**: Native desktop packaging (e.g., Tauri or Electron) is not implemented.
  - **Manual translation workflow**: Built-in machine or cloud LLM translation is intentionally not included; OCR extraction, source editing, terminology highlighting, and translation tracking are fully local.
  - **Single-user workstation**: SQLite runs in WAL mode inside a single Node.js process; multi-user authentication and concurrent multi-process writes against the same data directory are not supported.

---

## Project Structure

```text
.
├── client/                  # React + TypeScript + Vite frontend and PixiJS v8 editor engine
│   └── src/
│       ├── api/             # Typed HTTP API clients
│       ├── components/      # Works, Chapters, Cleaning, Translation, Editor, Fonts, Models, Settings UI
│       ├── editor/          # PixiJS v8 engine (EditorEngine, SceneManager, RichTextRenderer, MaskRenderer, HistoryManager)
│       ├── hooks/           # Shared React hooks
│       └── services/        # Data service layer
├── server/                  # Express REST API, SQLite repositories, services, and ONNX runtime pipelines
│   ├── config/              # Environment configuration and path resolution
│   ├── controllers/         # HTTP request handlers
│   ├── db/                  # SQLite connection, migrator, and 18 versioned migrations
│   ├── middleware/          # Zod validation, Multer upload filters, centralized error handler
│   ├── repositories/        # SQLite data-access repositories
│   ├── routes/              # Express route definitions
│   ├── scripts/             # Migration, backup, GPU check, and 24 automated verification scripts
│   └── services/            # Cleaning, OCR, detection, model manager, workflows, exports, backups
├── shared/                  # Shared TypeScript domain types, constants, and pure utilities
├── scripts/                 # Local CUDA/cuDNN launcher helpers (`run-with-cuda.mjs`, `cudaEnvHelper.mjs`)
├── docs/                    # Guides, QA audit/verification reports, cleanup notes, and screenshots checklist
├── documentation/           # Architecture, API, database schema, and cleaning setup technical references
├── server.ts                # Unified Express API + Vite dev / production static server entry point
├── .env.example             # Environment variable template
└── package.json             # Scripts, Node engine requirement, and dependencies
```

---

## Development and Testing

### Type Checking and Production Build

```bash
npm run lint
npm run build
```

### GPU / CUDA Runtime Diagnostics

```bash
npm run gpu:check
```

### Automated Verification Scripts

`server/scripts/` contains 24 automated verification scripts covering migrations, persistence, PixiJS editor history, font management, OCR/detection, RF-DETR segmentation, image cleaning, stitch/split workflows, storage cleanup, backup/restore integrity, and API security safeguards.

Run verification suites with an isolated temporary `TYPEBUBBLEX_DATA_DIR` so your local projects remain untouched:

```bash
npx tsx server/scripts/verifyFinalAuditRegressions.ts
npx tsx server/scripts/verifyPhase7bQa.ts
TYPEBUBBLEX_DATA_DIR=/tmp/tbx-test npx tsx server/scripts/verifyCleaningWorkflowImprovements.ts
TYPEBUBBLEX_DATA_DIR=/tmp/tbx-test npx tsx server/scripts/verifyStitchReplaceAndAssetManagement.ts
TYPEBUBBLEX_DATA_DIR=/tmp/tbx-test npx tsx server/scripts/verifyChapterStorageCleanup.ts
TYPEBUBBLEX_DATA_DIR=/tmp/tbx-test npx tsx server/scripts/verifyGpuDiagnosticsAndRuntime.ts
```

Scripts that perform live ONNX weight downloads from HuggingFace (such as `verifyRfDetrSegmentation.ts` and `verifyUnifiedModels.ts`) require internet access and temporary disk space for model weights.

---

## Documentation

### Guides & Policies
- [`CONTRIBUTING.md`](CONTRIBUTING.md) — Architecture principles, local development workflow, and contribution guidelines
- [`SECURITY.md`](SECURITY.md) — Local-first security model, origin/upload/archive safeguards, and vulnerability reporting
- [`docs/YOLO_CUSTOM_TRAINING_GUIDE.md`](docs/YOLO_CUSTOM_TRAINING_GUIDE.md) — Training and configuring custom local YOLO ONNX detection models
- [`docs/screenshots/README.md`](docs/screenshots/README.md) — Screenshot capture checklist

### Technical References & Records
- [System Architecture](documentation/architecture.md) — Application architecture and module boundaries
- [REST API Reference](documentation/api-reference.md) — Backend HTTP API endpoints and payloads
- [Database Schema](documentation/database-schema.md) — SQLite schema and table relationships
- [Local ONNX Cleaning Setup Notes](documentation/PHASE7A_CLEANING_SETUP.md) — Native Node.js ONNX cleaning pipeline configuration
- [QA Stability & Performance Audit](docs/PHASE_7B_QA_AUDIT.md) — Pre-release stability and performance audit record
- [QA Verification Report](docs/PHASE_7B_QA_REPORT.md) — End-to-end QA verification summary and regression results
- [Repository Hygiene Record](docs/REPOSITORY_CLEANUP.md) — Repository cleanup and secret-scan summary

---

## Troubleshooting

- **"Detector / OCR / Inpainting model is not installed"**: Models are never auto-downloaded. Open **Settings → Model Manager**, download the required model (or switch to Flat-Background Fill for cleaning), and verify it shows as installed and valid.
- **CUDA fails to initialize or reports missing cuDNN libraries**: Run `npm run gpu:check` to inspect detected NVIDIA drivers and CUDA/cuDNN paths. Launch with `npm run dev:cuda` or `npm run start:cuda`, or set `TYPEBUBBLEX_CUDA_LIB_DIR` in `.env` to the directory containing your cuDNN 9.x shared libraries. If you do not have a compatible NVIDIA GPU setup, switch the execution provider to `cpu`.
- **Port `3000` is already in use**: Set `PORT=<another-port>` in `.env` (for example `PORT=3005`) and restart the server.
- **Cross-origin requests blocked when running the frontend on a different origin**: Loopback origins (`localhost`, `127.0.0.1`, `[::1]`) and same-host requests are allowed by default. For custom LAN or proxy origins, set `CORS_ALLOWED_ORIGINS=https://your-origin.example` in `.env`.
- **Server stopped during a cleaning or OCR job**: Jobs execute in-process; on the next startup, any interrupted jobs are automatically marked `failed` so they can be retried cleanly without locking the queue.
- **Native dependency installation issues (`better-sqlite3`, `sharp`, `onnxruntime-node`)**: Ensure you are running Node.js `v22+` and have standard C++ build tools installed if prebuilt binaries are unavailable for your platform.

---

## License

TypeBubbleX is released under the [MIT License](LICENSE).

### Third-Party Components & Model Weights

The MIT License covers the TypeBubbleX source code in this repository and does not automatically apply to third-party dependencies, external fonts, or downloadable AI model weights:

- **Dependencies & Assets**: Third-party npm packages (including `sharp` / `libvips` under Apache-2.0 / LGPL-3.0-or-later, `lucide-react` under ISC, `jszip` dual-licensed under MIT OR GPL-3.0-or-later, and `lightningcss` under MPL-2.0) and externally loaded UI fonts (`DM Sans`, `Plus Jakarta Sans`, `JetBrains Mono` via Google Fonts under SIL OFL-1.1) remain subject to their respective licenses and copyright notices.
- **Third-Party AI Model Weights**: ONNX model weights downloaded on demand through the Model Manager are hosted by third-party upstream repositories and remain governed by their respective licenses (including Apache-2.0, MIT, and the Manga109 academic-use terms for Koharu RF-DETR Seg 2XL weights). Review the upstream license notices shown in the Model Manager before commercial use or redistribution.
