# Model Installation and Management

This tutorial explains how to download, activate, validate, switch, and remove local ONNX AI models in TypeBubbleX.

## Purpose

TypeBubbleX lets you manage AI models centrally in **Settings** or directly inside the **Cleaning** and **Translation** workspaces without leaving your chapter. Every download is verified with SHA-256 checksums and ONNX graph inspection before activation.

## Prerequisites

- TypeBubbleX is running (`npm run dev` or `npm run start`).
- An active internet connection during download (once downloaded, all models run completely offline).
- Enough free disk space under your data directory (`data/models/` by default; see [System Requirements](System-Requirements)).

---

## Where You Can Manage Models

You can install and switch models from three places—all three stay synchronized with the same SQLite settings and `data/models/` storage directory:

1. **Settings → Download Models** — Full catalog view with category tabs (**All Models**, **Object Detection & Segmentation**, **Image Cleaning**, **OCR**), **Technical details** drawers, **Validate ONNX**, and **Remove** controls.
2. **Cleaning workspace** — Inline pickers inside the collapsible **Segment Text & Layout** section (for detection/segmentation models) and **Run Inpainting** section (for **LaMa**, **AOT**, and **Flat-Background Fill**).
3. **Translation workspace → Models tab** — Inline management for **Bubble Detection (RF-DETR Seg 2XL)**, your single active global **OCR Engine**, and optional **PaddleOCR Line Detection**.

---

## Step-by-Step: Installing and Activating Models from Settings

1. Open **Settings** from the left navigation sidebar.
2. Scroll to the **Download Models** section inside **Node.js Native AI Cleaning Engine (ONNX Runtime)**.
3. *(Optional)* Use the category filter bar (**All Models**, **Object Detection & Segmentation**, **Image Cleaning**, or **OCR**) to narrow the list. Each tab shows `installed/total` counts.
4. Locate the model you want (recommended defaults are marked **Recommended**).
5. Click **Download** on the model row.
   - Progress updates live with percentage, bytes transferred, and transfer speed.
   - Click **Pause** to pause a download; TypeBubbleX keeps partial `.part` files on disk so you can click **Resume** later via HTTP `Range` requests.
   - Click the **X** (**Cancel download**) button to cancel and clean up temporary partial files.
   - After bytes finish downloading, the status changes to **Verifying…** while TypeBubbleX checks the **SHA-256 checksum** and inspects the ONNX graph.
6. Once installed, click the activation button on the row (for example, **Activate** / **Use Flat Fill**) to make it the active model for its role. Active models display a green **Active** indicator.
7. Click **Refresh** at the top right of the category bar if you manually placed or updated files in `data/models/`.

---

## Step-by-Step: Managing Models Directly in Cleaning & Translation

### In the Cleaning Workspace

1. Open a chapter and switch to the **Cleaning** tab.
2. Expand **Segment Text & Layout** to view available detection/segmentation models inline, or expand **Run Inpainting** to view **LaMa Manga Inpainting**, **AOT Manga Inpainting**, and **Flat-Background Fill**.
3. Click **Download** on any missing model, or select an already-installed model to switch immediately—no modal popup or redirect to Settings required.

### In the Translation Workspace

1. Open a chapter and switch to the **Translation** tab.
2. Click the **Models** tab in the right-hand panel.
3. From here you can:
   - Download or validate **Koharu RF-DETR Seg 2XL** for **Detect Bubbles**.
   - Download and activate your **single active global OCR engine** (**Manga OCR INT8/FP32** or one of the **PaddleOCR PP-OCRv5 Recognition Packs**).
   - Optionally download a **PaddleOCR Line Detection** model (**PP-OCRv3 Mobile** or **PP-OCRv5 Server**) to split multi-line bubbles when using PaddleOCR.

> **Single-Active Global OCR Rule:** Only **one** main OCR engine is active at a time across TypeBubbleX. Activating a PaddleOCR recognition pack automatically replaces Manga OCR as the active OCR engine (and vice versa). If Manga OCR is active, any installed PaddleOCR Line Detection model stays in **Standby** until you switch to a PaddleOCR recognition pack.

---

## Inspecting Technical Details, Validating, and Removing Models

Click **Technical details** on any model card in **Settings → Download Models** to expand its drawer:

- **Metadata shown:** Architecture, Precision, Input Resolution, License, Upstream Repository link, Version/ID, Detected Classes (when applicable), exact Model Files with per-file install status, Tensor Input Specification, Training/License notes, and SHA-256 / ONNX validation status.
- **Validate ONNX:** Click **Validate ONNX** on any installed model to re-verify its checksum and ONNX graph compatibility. If a file is reported as **Corrupted / Checksum Failed** or **Incompatible Graph**, click **Re-download**.
- **Remove:** Click **Remove** → **Confirm** to delete local model files and reclaim disk space.
  - **Shared-file safety:** When two models share an artifact (for example, **Manga OCR INT8** and **Manga OCR FP32** share `manga-ocr/vocab.txt`), removing one variant preserves the shared file while the other variant remains installed.

---

## Runtime Diagnostics in Settings

In addition to per-model validation, **Settings** provides two runtime check buttons:

- **Validate Model Paths** *(in AI Text Region Detection)* — Persists your detection and OCR settings and validates both Detection and OCR ONNX paths, reporting any missing files or configuration issues.
- **Inspect ONNX Runtime** *(in Node.js Native AI Cleaning Engine)* — Displays Node.js version, `onnxruntime-node` version, platform/architecture, process RSS memory, models directory path, and **CUDA GPU Diagnostics** (detected NVIDIA GPU, CUDA EP binary, `cudart` / `cudnn` libraries, `Conv.0` probe result, and actionable recommendations).

---

## Storage Layout & Security Safeguards

All downloaded models are stored locally under `<TYPEBUBBLEX_DATA_DIR>/models/` (by default `data/models/`):

| Subdirectory | Stored Models |
| --- | --- |
| `data/models/cleaning/` | Koharu RF-DETR Seg 2XL, RT-DETR-v2 detectors, LaMa Manga, AOT Inpainting |
| `data/models/manga-ocr/` | Manga OCR INT8/FP32 encoders & decoders + shared `vocab.txt` |
| `data/models/paddleocr/det/` | PaddleOCR DBNet line detection models (`ppocr_v3_det.onnx`, `ppocr_v5_det.onnx`) |
| `data/models/paddleocr/rec/` | PaddleOCR PP-OCRv5 recognition models and matched `*_dict.txt` files |

Built-in download security safeguards:

- **Allowlisted HTTPS hosts only:** Downloads are strictly restricted to pinned HuggingFace/LFS hosts (`huggingface.co`, `hf.co`, `cas-bridge.xethub.hf.co`, `cdn-lfs*.huggingface.co`, `cdn-lfs*.hf.co`).
- **Pinned commit revisions:** Every catalog entry targets an immutable upstream commit hash rather than a mutable branch.
- **Network hardening:** Private and loopback IP addresses are blocked on outbound model download redirects.
- **SHA-256 verification:** Every downloaded artifact must match its catalog SHA-256 digest before it is finalized and made selectable.

---

## Expected Results

- Downloaded models show **Installed** or **Active** with **ONNX Validated** and **SHA-256: Verified** inside **Technical details**.
- Selected models immediately become available for **Segment Text & Layout**, **Run Inpainting**, **Detect Bubbles**, **Detect Text**, and **Run OCR** completely offline.

## Limitations & Data Safety

- Model files are **not** included in `.zip` project/workspace backup archives to keep backups manageable; you can re-download them anytime from the Model Manager.
- Removing a model deletes only the `.onnx`/dictionary files under `data/models/`—it never deletes your chapters, cleaned pages, OCR regions, or translations.

## Related Pages

- [AI Models](AI-Models) — Detailed comparison of all 15 models and recommendations by comic type.
- [Cleaning](Cleaning) — Running detection and inpainting in a chapter.
- [Translation](Translation) — Running bubble detection and OCR in a chapter.
- [Troubleshooting](Troubleshooting) — Fixing download errors, checksum mismatches, and CUDA GPU issues.
- [Third-Party Licenses and Model Notices](Third-Party-Licenses-and-Model-Notices) — Licenses for every catalog model.
