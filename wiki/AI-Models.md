# AI Models

TypeBubbleX runs all AI inference locally in Node.js via **ONNX Runtime (`onnxruntime-node`)**. No Python environment, external cloud API, or account is required.

> **No Silent Downloads:** TypeBubbleX **never** downloads models automatically on startup. Every model is optional and downloaded only when you explicitly click **Download** in the Model Manager, **Cleaning**, or **Translation**.

---

## What AI Models Do (and Do Not Do)

- **Implemented locally via ONNX Runtime:**
  - **Object Detection & Segmentation** — Finds speech bubbles, dialogue text, onomatopoeia/SFX, and panels to generate cleaning masks or OCR regions.
  - **Image Cleaning (Inpainting)** — Reconstructs artwork behind masked text using neural inpainting, plus a built-in non-AI **Flat-Background Fill**.
  - **Optical Character Recognition (OCR)** — Reads Japanese, Chinese, Korean, English, and Latin-script source text from detected or manual text regions.
- **Intentionally NOT included:**
  - **No automatic machine translation (LLM / DeepL / Google Translate).** TypeBubbleX extracts source text with OCR, while all translation writing is done manually by you.
  - **No automatic downloading of unverified YOLO weights.** Custom YOLO models are supplied locally by the user.

---

## Complete Model Catalog

TypeBubbleX includes **15 catalog entries** (14 downloadable ONNX models/bundles + 1 local custom YOLO configuration) plus **1 built-in non-AI cleaning strategy** (**Flat-Background Fill**).

### 1. Object Detection & Segmentation

Used by **Cleaning** (to generate text and SFX masks) and **Translation** (**Detect Bubbles** uses **Koharu RF-DETR Seg 2XL**; **Detect Text** uses your configured detector).

| Model | Size | Type | Detected Classes | License | Best For |
| --- | --- | --- | --- | --- | --- |
| **Koharu RF-DETR Seg 2XL (Instance Segmentation)** *(Recommended / Default)* | ~141.6 MB | Instance Segmentation (FP32, 1152×1152) | `text`, `onomatopoeia`, `bubble`, `panel` | `other` *(see [license notice](Third-Party-Licenses-and-Model-Notices))* | Default choice for pixel-accurate irregular text & SFX masks and **Detect Bubbles** in Translation. |
| **Comic Text & Bubble Detector v4-S (INT8, Bounding Boxes)** | ~10.6 MB | Bounding Box (RT-DETR-v2 INT8, 640×640) | `bubble`, `text_bubble`, `text_free` | Apache-2.0 | Very fast, lightweight detection on low-RAM CPU systems. |
| **Comic Text & Bubble Detector (INT8 Standard, Bounding Boxes)** | ~41.8 MB | Bounding Box (RT-DETR-v2 r50vd INT8, 640×640) | `bubble`, `text_bubble`, `text_free` | Apache-2.0 | Higher recall than v4-S while staying CPU-friendly. |
| **Comic Text & Bubble Detector (FP32 Full, Bounding Boxes)** | ~160.7 MB | Bounding Box (RT-DETR-v2 r50vd FP32, 640×640) | `bubble`, `text_bubble`, `text_free` | Apache-2.0 | Full-precision bounding-box detection on dense screentones or GPU systems. |
| **Configured YOLO Bubble & Text Detector (Local ONNX)** | Local file | Bounding Box (YOLO26 NMS-free or YOLO11/v8) | User-mapped (`Class #0`–`#7`) | User-provided | Teams using custom-trained YOLO `.onnx` weights placed under `data/models/`. |

> **Important License Note for Koharu RF-DETR Seg 2XL:** The RF-DETR code is Apache-2.0, while the fine-tuned weights were trained on **Manga109** under academic-use terms. Review [Third-Party Licenses and Model Notices](Third-Party-Licenses-and-Model-Notices) before commercial redistribution.

---

### 2. Image Cleaning (Inpainting)

Used by the **Cleaning** workspace to remove masked text and restore the underlying artwork.

| Model / Strategy | Size | Architecture | License | Best For |
| --- | --- | --- | --- | --- |
| **LaMa Manga Inpainting (ONNX)** *(Recommended)* | ~197.9 MB | Big-LaMa FFCResNetGenerator (FP32, 512×512 tiled) | Apache-2.0 *(verify upstream terms)* | Primary quality option; excels at screentones, gradients, line art, and complex illustrated backgrounds. |
| **AOT Manga Inpainting (ONNX)** | ~22.0 MB | AOT-GAN (FP32, dynamic H×W) | MIT | ~3× faster on CPU than LaMa; ideal for quick iteration or lower-RAM machines. |
| **Flat-Background Fill** *(Built-in)* | 0 MB | Deterministic border-sampling fill (no AI) | MIT (TypeBubbleX) | Instant, zero-download cleaning for plain white or solid-color speech bubbles. Includes border-variance protection to avoid flat-filling textured art. |

---

### 3. OCR — Manga OCR (Japanese)

Purpose-built vision encoder-decoder bundles for Japanese manga, supporting vertical text, horizontal text, furigana, and stylized dialogue fonts. Each bundle includes an encoder `.onnx`, a decoder `.onnx`, and a shared WordPiece `vocab.txt`.

| Model | Total Size | Architecture | Languages | License | Best For |
| --- | --- | --- | --- | --- | --- |
| **Manga OCR Base (INT8 Quantized)** *(Recommended)* | ~111.2 MB | ViT Encoder + BERT Decoder (INT8) | `ja` | Apache-2.0 | Default Japanese manga OCR on CPU; compact and fast. |
| **Manga OCR Base (FP32 Full Precision)** | ~439.6 MB | ViT Encoder + BERT Decoder (FP32) | `ja` | Apache-2.0 | Maximum recognition fidelity on noisy scans, complex kanji, or GPU-accelerated systems. |

---

### 4. OCR — PaddleOCR Line Detection (Optional Helper)

Optional DBNet line detectors that split multi-line speech bubbles into ordered lines before PaddleOCR recognition runs.

| Model | Size | Architecture | Languages | License | Best For |
| --- | --- | --- | --- | --- | --- |
| **PaddleOCR Text Detection (PP-OCRv3 Mobile)** *(Recommended)* | ~2.3 MB | DBNet Mobile (PP-OCRv3) | `zh`, `ja`, `ko`, `en`, `latin` | Apache-2.0 | Tiny, ultra-fast line splitting for multi-line bubbles. |
| **PaddleOCR Text Detection (PP-OCRv5 Server)** | ~84.0 MB | DBNet Server (PP-OCRv5) | `zh`, `ja`, `ko`, `en`, `latin` | Apache-2.0 | Dense multi-line dialogue, vertical columns, and low-contrast typography. |

> **Standby Behavior:** If your active global OCR engine is **Manga OCR**, an installed PaddleOCR Line Detection model remains in **Standby** (it does not become the main OCR engine). It takes effect whenever a **PaddleOCR Recognition Pack** is active.

---

### 5. OCR — PaddleOCR Recognition Packs (Multi-Language)

Required to run **PaddleOCR** as your active OCR engine. Each pack downloads both the SVTR/PP-OCRv5 `.onnx` recognizer and its exact matched CTC character dictionary `.txt`.

| Model | Total Size | Languages | Dictionary Size | License | Best For |
| --- | --- | --- | --- | --- | --- |
| **PaddleOCR Recognition — Chinese & Japanese (PP-OCRv5)** *(Recommended)* | ~80.6 MB | `zh`, `ja`, `en` | 18,383 chars | Apache-2.0 | Manhua (Simplified/Traditional Chinese) and mixed CJK/English text. |
| **PaddleOCR Recognition — English (PP-OCRv5)** | ~7.5 MB | `en` | 436 chars | Apache-2.0 | Western comics and English scanlation QA. |
| **PaddleOCR Recognition — Korean (PP-OCRv5)** | ~12.8 MB | `ko` | 11,945 chars | Apache-2.0 | Korean manhwa and vertical webtoons. |
| **PaddleOCR Recognition — Latin / European (PP-OCRv5)** | ~7.5 MB | `fr`, `es`, `pt`, `de`, `it`, `en` | 502 chars | Apache-2.0 | European comics with accented Latin characters. |

---

## Recommended Model Setups by Workflow

Choose only what matches your series and hardware:

- **Japanese Manga (Balanced CPU Setup):**
  - Detector: **Koharu RF-DETR Seg 2XL**
  - Inpainter: **LaMa Manga Inpainting** (or **AOT Manga Inpainting** on slower CPUs)
  - OCR: **Manga OCR Base (INT8 Quantized)**
- **Korean Manhwa / Webtoon:**
  - Detector: **Koharu RF-DETR Seg 2XL** (or **Comic Text & Bubble Detector v4-S INT8** for speed)
  - Inpainter: **LaMa Manga Inpainting** or **AOT Manga Inpainting**
  - OCR: **PaddleOCR Recognition — Korean (PP-OCRv5)** + **PaddleOCR Text Detection (PP-OCRv3 Mobile)**
- **Chinese Manhua:**
  - Detector: **Koharu RF-DETR Seg 2XL**
  - Inpainter: **LaMa Manga Inpainting**
  - OCR: **PaddleOCR Recognition — Chinese & Japanese (PP-OCRv5)** + **PaddleOCR Text Detection (PP-OCRv3 Mobile)**
- **Western / European Comics:**
  - Detector: **Comic Text & Bubble Detector (INT8 Standard)** or **Koharu RF-DETR Seg 2XL**
  - Inpainter: **Flat-Background Fill** (solid bubbles) or **LaMa Manga Inpainting** (illustrated backgrounds)
  - OCR: **PaddleOCR Recognition — English (PP-OCRv5)** or **Latin / European (PP-OCRv5)** + **PaddleOCR Text Detection (PP-OCRv3 Mobile)**

---

## Execution Providers (CPU vs. GPU)

In **Settings**, you can configure the ONNX Execution Provider separately for **AI Text Region Detection**, **OCR Provider Configuration**, and **Node.js Native AI Cleaning Engine**:

- **`cpu`** *(Default)* — Works out of the box on Windows, macOS, and Linux.
- **`cuda`** *(NVIDIA GPU, Strict)* — Requires NVIDIA CUDA 12.x + cuDNN 9.x. Start the app with `npm run dev:cuda` or `npm run start:cuda` and verify readiness with `npm run gpu:check`.
- **`dml`** *(DirectML, Strict — Windows)* — Windows GPU acceleration via DirectML.
- **`coreml`** *(CoreML, Strict — macOS, Cleaning Engine)* — macOS acceleration in the Cleaning engine.

> **Strict GPU Policy:** When a GPU execution provider (`cuda`, `dml`, or `coreml`) is selected, TypeBubbleX does **not** silently fall back to CPU if GPU initialization fails. Instead, it displays a diagnostic error so you know whether your GPU is actually being used. Switch back to **CPU** in **Settings** at any time if you prefer portable CPU execution.

---

## Custom Local YOLO Models

If you have custom-trained YOLO26 (NMS-free) or YOLO11/YOLOv8 `.onnx` detection weights:

1. Place the `.onnx` file inside `<TYPEBUBBLEX_DATA_DIR>/models/` (by default `data/models/`).
2. Open **Settings** → **AI Text Region Detection (ONNX Runtime)**.
3. Set **Provider Adapter** to **Standard YOLO ONNX (Legacy / Custom)** or **Custom YOLO Weights**, choose **Model Architecture** (`YOLO26`, `YOLO11 / YOLOv8`, or `Custom YOLO ONNX`), and enter the relative or absolute **ONNX Model Path (.onnx)**.
4. Map your model's numeric class IDs (`Class #0` through `Class #7`) under **YOLO Class ID Mapping** (including `Outer Bubble Container` when your model predicts outer bubble containers).
5. Click **Validate Model Paths** and save your settings.

For training and export instructions, refer to `docs/YOLO_CUSTOM_TRAINING_GUIDE.md` in the repository.

---

## Related Pages

- [Model Installation and Management](Model-Installation-and-Management) — How to download, pause/resume, validate, switch, and remove models.
- [Cleaning](Cleaning) — Using detection masks and inpainting models on chapter pages.
- [Translation](Translation) — Using bubble detection and OCR models in the translation workspace.
- [System Requirements](System-Requirements) — Hardware and GPU requirements.
- [Third-Party Licenses and Model Notices](Third-Party-Licenses-and-Model-Notices) — Upstream model repositories and licensing terms.
