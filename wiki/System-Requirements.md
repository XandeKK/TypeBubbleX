# System Requirements

## Purpose

This page outlines the software, browser, hardware, disk space, and optional GPU requirements for running TypeBubbleX smoothly on your computer.

---

## Software Requirements

| Component | Requirement | Notes |
| --- | --- | --- |
| **Node.js** | **`v22.0.0` or newer** | Enforced by `package.json` (`"engines": { "node": ">=22.0.0" }`). Includes `npm`. |
| **Operating System** | **Linux, macOS, or Windows** | Must support native Node.js addons (`better-sqlite3`, `sharp`, `onnxruntime-node`). |
| **Web Browser** | **Modern Chromium (Chrome, Edge, Brave), Firefox, or Safari/WebKit** | WebGL support is required for the PixiJS v8 [Image Editing](Image-Editing) canvas. Direct local folder export (`Pick Local Folder`) requires a browser supporting the File System Access API (`showDirectoryPicker`, such as Chromium-based browsers); other browsers can export via **Download ZIP** or **Workspace Exports**. |
| **Python** | **Not required** | All image processing, segmentation, inpainting, and OCR run natively inside Node.js. |

---

## Hardware Recommendations

### CPU & RAM

| Usage Profile | Minimum | Recommended |
| --- | --- | --- |
| **Organization, Manual Translation & Typesetting (No AI Models)** | Dual-core CPU, 4 GB RAM | Quad-core CPU, 8 GB RAM |
| **CPU AI Cleaning & OCR (Lightweight / INT8 Models)** | Quad-core CPU, 8 GB RAM | 6–8 core CPU, 16 GB RAM |
| **Full-Precision AI Cleaning & OCR (RF-DETR Seg 2XL + LaMa + Manga OCR FP32)** | 8 GB RAM (single concurrent job) | 16 GB+ RAM (or NVIDIA GPU with 6–8 GB+ VRAM) |

> **Tip:** In **Settings**, `Max Concurrent Jobs` defaults to `1` (configurable from `1` to `4`). Keep it at `1` on systems with 8–16 GB RAM to avoid memory spikes during large-page inpainting.

### Disk Space

Plan local disk space under `TYPEBUBBLEX_DATA_DIR` (default `./data/`) for:

- **Application dependencies (`node_modules/`)**: ~500 MB–1 GB depending on platform native binaries.
- **Optional AI Models**: Models are downloaded only if you install them (~2.3 MB to ~439.6 MB per model). A typical recommended bundle (**Koharu RF-DETR Seg 2XL** + **LaMa Manga** + **Manga OCR INT8**) uses roughly **450 MB**.
- **Chapter images & backups**: Lossless PNG chapters, cleaned page versions, and `.zip` backups can grow quickly on high-resolution series. You can reclaim disk space anytime using per-chapter or project-wide **Storage Cleanup** without losing translations or typesetting layers.

---

## Optional GPU Acceleration

TypeBubbleX supports local CPU execution out of the box and offers optional hardware-accelerated execution providers through `onnxruntime-node`.

| Execution Provider | Platform | Supported In | Notes |
| --- | --- | --- | --- |
| **`cpu`** | Linux, macOS, Windows | Detection, OCR, Cleaning | Default and most portable. Works with zero extra drivers. |
| **`cuda`** | Linux, Windows (NVIDIA GPU) | Detection, OCR, Cleaning | Requires NVIDIA driver, CUDA Toolkit, and **cuDNN 9.x** shared libraries matching `onnxruntime-node`. Run `npm run gpu:check` and start with `npm run dev:cuda` or `npm run start:cuda`. |
| **`dml`** (DirectML) | Windows (DirectX 12 GPU) | Detection, OCR, Cleaning | Requires a Windows `onnxruntime-node` build with DirectML support. |
| **`coreml`** | macOS | Cleaning | Selectable in Cleaning ONNX runtime settings on supported macOS builds of `onnxruntime-node`. |

> **Strict GPU Policy (No Silent Fallback):** When you explicitly select `cuda`, `dml`, or `coreml`, TypeBubbleX does **not** silently fall back to CPU if the GPU runtime fails to initialize. Instead, it displays diagnostic details so you know whether your GPU is actually being used. Switch the provider back to `cpu` in **Settings** if you want CPU execution.

---

## Network Requirements

- **Day-to-day work**: **100% offline** once installed.
- **Internet required only for**:
  - Installing npm packages (`npm install`).
  - Downloading optional ONNX models from allowlisted HuggingFace hosts via the Model Manager.
  - Loading the UI web fonts (`DM Sans`, `Plus Jakarta Sans`, `JetBrains Mono`) from Google Fonts CDN (the app still works offline using local/system fallback fonts).

---

## Related Guides

- **[Installation](Installation)**
- **[AI Models](AI-Models)**
- **[Troubleshooting](Troubleshooting)**
