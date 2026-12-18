# Third-Party Licenses and Model Notices

This page summarizes the licensing of TypeBubbleX itself and distinguishes it clearly from third-party libraries, fonts, and optional AI models.

> **Important:** The MIT License in the repository's root `LICENSE` file applies **only** to TypeBubbleX's own source code. Third-party npm dependencies, external web fonts, and downloaded AI model weights are governed by their own respective upstream licenses and terms of use.

---

## 1. TypeBubbleX Source Code

- **License:** MIT License
- **Copyright:** `Copyright (c) 2026 XandeKK`
- **Full text:** See the `LICENSE` file in the repository root.

---

## 2. Optional AI Model Weights & Upstream Notices

TypeBubbleX does **not** bundle AI model weights in the repository and **never** downloads them automatically. When you choose to download a model through the Model Manager, it is fetched directly from its pinned upstream HuggingFace repository under that model's upstream license.

### Object Detection & Segmentation

| Model Name (`ID`) | Upstream Repository | Declared License | Important Notice |
| --- | --- | --- | --- |
| **Koharu RF-DETR Seg 2XL (Instance Segmentation)** (`koharu-rfdetr-seg-2xl-onnx`) | `ShiniShiho/koharu-layout-rfdetr-seg-2xl-1152-onnx` | `other` | RF-DETR code is Apache-2.0, but weights are fine-tuned on **Manga109** under **academic-use terms**. Review upstream license before any commercial use or redistribution. |
| **Comic Text & Bubble Detector v4-S (INT8, Bounding Boxes)** (`comic-text-bubble-detector-v4-s-int8`) | `ogkalu/comic-text-and-bubble-detector` | Apache-2.0 | RT-DETR-v2 fine-tuned by `ogkalu`. |
| **Comic Text & Bubble Detector (INT8 Standard, Bounding Boxes)** (`comic-text-bubble-detector-int8`) | `ogkalu/comic-text-and-bubble-detector` | Apache-2.0 | RT-DETR-v2 r50vd INT8 export by `ogkalu`. |
| **Comic Text & Bubble Detector (FP32 Full, Bounding Boxes)** (`comic-text-bubble-detector-fp32`) | `ogkalu/comic-text-and-bubble-detector` | Apache-2.0 | RT-DETR-v2 r50vd FP32 export by `ogkalu`. |
| **Configured YOLO Bubble & Text Detector (Local ONNX)** (`yolo-configured-local`) | User-supplied local file | User-provided | Not downloaded by TypeBubbleX. If you train weights with Ultralytics YOLO, note that Ultralytics is licensed under **AGPL-3.0** unless you hold a separate commercial license. |

### Image Cleaning (Inpainting)

| Model Name (`ID`) | Upstream Repository | Declared License | Important Notice |
| --- | --- | --- | --- |
| **LaMa Manga Inpainting (ONNX)** (`lama-manga-onnx`) | `mayocream/lama-manga-onnx` | Apache-2.0 *(declared)* | ONNX export by `mayocream` of `dreMaz/AnimeMangaInpainting` (Big-LaMa based on `advimman/lama`). Verify upstream checkpoint terms before redistribution. |
| **AOT Manga Inpainting (ONNX)** (`aot-inpainting-onnx`) | `ogkalu/aot-inpainting` | MIT | ONNX export by `ogkalu` of AOT-GAN trained by `zyddnys` for `manga-image-translator`. |
| **Flat-Background Fill** *(built-in)* | TypeBubbleX (built-in) | MIT | Pure deterministic algorithm included in TypeBubbleX source code; no external model weights. |

### OCR — Manga OCR (Japanese)

| Model Name (`ID`) | Upstream Repository | Declared License | Important Notice |
| --- | --- | --- | --- |
| **Manga OCR Base (INT8 Quantized)** (`manga-ocr-int8`) | `onnx-community/manga-ocr-base-ONNX` + `vocab.txt` from `mayocream/manga-ocr-onnx` | Apache-2.0 | INT8 ONNX export of `kha-white/manga-ocr-base`. |
| **Manga OCR Base (FP32 Full Precision)** (`manga-ocr-fp32`) | `mayocream/manga-ocr-onnx` | Apache-2.0 | FP32 ONNX export of `kha-white/manga-ocr-base`. |

### OCR — PaddleOCR Line Detection & Recognition Packs

All six PaddleOCR ONNX artifacts are hosted by `monkt/paddleocr-onnx` (ONNX exports of PaddleOCR PP-OCRv3 / PP-OCRv5 models and matched CTC dictionaries):

| Model Name (`ID`) | Upstream Repository | Declared License |
| --- | --- | --- |
| **PaddleOCR Text Detection (PP-OCRv3 Mobile)** (`paddleocr-det-v3-mobile`) | `monkt/paddleocr-onnx` | Apache-2.0 |
| **PaddleOCR Text Detection (PP-OCRv5 Server)** (`paddleocr-det-v5-server`) | `monkt/paddleocr-onnx` | Apache-2.0 |
| **PaddleOCR Recognition — Chinese & Japanese (PP-OCRv5)** (`paddleocr-rec-v5-zh-ja`) | `monkt/paddleocr-onnx` | Apache-2.0 |
| **PaddleOCR Recognition — English (PP-OCRv5)** (`paddleocr-rec-v5-en`) | `monkt/paddleocr-onnx` | Apache-2.0 |
| **PaddleOCR Recognition — Korean (PP-OCRv5)** (`paddleocr-rec-v5-ko`) | `monkt/paddleocr-onnx` | Apache-2.0 |
| **PaddleOCR Recognition — Latin / European (PP-OCRv5)** (`paddleocr-rec-v5-latin`) | `monkt/paddleocr-onnx` | Apache-2.0 |

You can also view the exact upstream repository URL, pinned commit version, and license notice inside the application by clicking **Technical details** on any model in **Settings → Download Models**.

---

## 3. Notable Third-Party npm Dependencies

Most direct dependencies in TypeBubbleX (such as React, Vite, Express, PixiJS, Tailwind CSS, `better-sqlite3`, `onnxruntime-node`, `multer`, `zod`, and `cors`) use permissive licenses (primarily **MIT**). The following direct and transitive packages carry distinct license terms worth noting when distributing binaries or modified builds:

| Package | Relationship | License | Notes |
| --- | --- | --- | --- |
| `@img/sharp-libvips-*` | Transitive (via `sharp`) | **LGPL-3.0-or-later** | Standard npm/dynamic installation is compatible with MIT applications. If you redistribute statically bundled standalone binaries containing `libvips`, comply with LGPL-3.0 notice and relinking/source requirements for `libvips`. |
| `lightningcss` / `lightningcss-*` | Transitive (via Tailwind CSS v4) | **MPL-2.0** | File-level weak copyleft applying only to modified Lightning CSS source files. |
| `jszip` | Direct | **MIT OR GPL-3.0-or-later** | Dual-licensed; used by TypeBubbleX under the **MIT** option. |
| `sharp`, `typescript` | Direct / Dev | **Apache-2.0** | Permissive license requiring preservation of copyright and NOTICE files when redistributing. |
| `lucide-react` | Direct | **ISC** | Permissive open-source license for UI icons. |
| `dotenv` | Direct | **BSD-2-Clause** | Permissive open-source license. |

---

## 4. Web Fonts & User-Uploaded Fonts

- **Application UI Fonts:** TypeBubbleX's `index.html` references **DM Sans**, **Plus Jakarta Sans**, and **JetBrains Mono** via Google Fonts CDN. These font families are licensed under the **SIL Open Font License 1.1 (OFL-1.1)**.
- **Typesetting Fonts:** TypeBubbleX does **not** bundle proprietary comic lettering fonts. Any `.ttf`, `.otf`, `.woff`, or `.woff2` font you upload to **Font Manager** remains subject to its own font license—ensure you have rights to use and publish it with your chapters.

---

## Related Pages

- [AI Models](AI-Models) — Overview of every model's role and capabilities.
- [Model Installation and Management](Model-Installation-and-Management) — Viewing **Technical details** and upstream repository links in the app.
- [FAQ](FAQ) — Common licensing and usage questions.
- [Home](Home) — Return to Wiki home.
