# TypeBubbleX — Custom YOLO Training & ONNX Integration Guide

This guide documents how to prepare datasets, annotate comic and manga pages, train custom **YOLO26** or **YOLO11** object detection models offline, evaluate them for real-world comic workflows, export them to **ONNX**, and integrate them into TypeBubbleX's **Node.js ONNX Runtime** detection pipeline.

> **Runtime Boundary Notice:** TypeBubbleX's application runtime is **100% Node.js (`onnxruntime-node` + `sharp`)** with **zero Python dependencies**. The Python / PyTorch / Ultralytics environment described in Sections 6–7 is strictly an **external offline training environment** used to produce a portable `.onnx` artifact that you copy into `data/models/`.

---

## 1. Training Objective

### 1.1 What the Model Detects
A custom TypeBubbleX YOLO model locates text containers and text regions on comic pages across manga, manhwa, manhua, webtoons, and Western comics. In practice, there are two complementary spatial targets:

1. **Balloon / Container Outline (`bubble`)**: The full enclosed speech bubble, thought cloud, or caption box (useful for layout analysis, reading-order grouping, and typesetting fit-inside-bubble boundaries).
2. **Text Region (`text_bubble` and `text_free`)**: The tight pixel region occupied by actual glyphs inside a bubble (`text_bubble`) or floating directly over artwork/screentones/SFX (`text_free`).

### 1.2 Bounding-Box Detection vs. Instance Segmentation
- **Object Detection (Recommended First Pass — `yolo26*-det` / `yolo11*-det`)**: Outputs fast, reliable axis-aligned bounding boxes `[x1, y1, x2, y2]` with class IDs and confidence scores. Fully supported out of the box by TypeBubbleX's `YoloOnnxDetectionProvider` (`server/services/detection/detectionProvider.ts`).
- **Instance Segmentation (Optional Advanced Variant — `yolo*-seg`)**: Outputs per-instance polygon/pixel masks in addition to boxes. Helpful when bubbles have highly irregular tails or diagonal overlapping shapes, though bounding boxes combined with TypeBubbleX's Phase 7A mask refinement and manual brush tools are usually faster to annotate and train. Note that TypeBubbleX's Phase 5 `YoloOnnxDetectionProvider` decodes box outputs (including stripping trailing mask coefficients if a `*-seg` ONNX model is supplied) while Phase 7A's cleaning pipeline uses `text_bubble` / `text_free` boxes + expansion/merging to construct cleaning masks.

### 1.3 How Outputs Feed Into OCR and Cleaning Masks
- **Phase 5 Detection → OCR**: Detected boxes become editable `TextRegion` records on the page. Tight `text_bubble` and `text_free` boxes produce cleaner OCR crops (less bubble border noise, fewer clipped characters) for Manga OCR and PaddleOCR.
- **Phase 7A Cleaning Masks**: Text-focused boxes (`text_bubble`, `text_free`) drive text-removal masks without blindly erasing intact balloon outlines. Overly loose boxes erase bubble borders; overly tight boxes leave residual glyph edges that corrupt inpainting.

---

## 2. Dataset Preparation

### 2.1 Format Diversity
To avoid overfitting to a single comic style, collect balanced training pages across every format you intend to process:
- **Japanese Manga**: High-contrast monochrome ink, dense Ben-Day/halftone screentones, vertical right-to-left (RTL) dialogue, furigana ruby text, speed lines, and hand-lettered sound effects.
- **Korean Manhwa & Webtoons**: Full-color RGB panels, long vertical scrolling strips (slice into overlapping page-sized tiles before training — see Section 9.5), horizontal Hangul text, soft gradients, and translucent floating narration boxes.
- **Chinese Manhua**: Full-color pages with dense CJK characters, mixed vertical/horizontal bubbles, and heavily stylized combat effects.
- **Western Comics**: Full-color CMYK/RGB artwork, uppercase hand-lettered horizontal dialogue, jagged shout balloons, rectangular narration captions, and bold multi-color SFX.

### 2.2 Text & Visual Edge Cases to Include
Ensure your dataset explicitly contains:
- Vertical text (top-to-bottom, right-to-left columns) and horizontal text.
- Very small text (whispers, footnotes, background chatter, furigana).
- Rotated, curved, or perspective-warped text.
- Outlined text, white text on black backgrounds, and text over busy screentones or dark action art.
- Handwritten margin notes outside bubbles (`text_free`).
- Clean/empty pages or textless action spreads (5–10% negative/background samples help suppress false positives on screentones, eyes, and geometric backgrounds).

### 2.3 Copyright & Licensing Discipline
- **Do not distribute copyrighted scans or commercial comic pages** as part of any public dataset or repository.
- Prefer open-licensed comic corpora (e.g., Creative Commons / public-domain comics), creator-authorized pages, or private internal datasets retained strictly on local storage.
- Document dataset provenance and license restrictions in a local `DATASET_LICENSE.md` alongside your training workspace.

---

## 3. Annotation Guidelines

### 3.1 Recommended Annotation Tools
- **CVAT** (open-source, self-hosted or cloud, native YOLO 1.1 export).
- **Label Studio** (open-source, local-first, customizable label schemas, YOLO export).
- **Roboflow** (hosted workspace with dataset health checks, versioning, and YOLO export).

### 3.2 Tightness & Class Boundary Rules
Follow consistent geometric rules across every annotator:

```text
  +-------------------------------+  <-- 0: bubble (full speech balloon boundary)
  |     +-------------------+     |
  |     |  HELLO,           |     |  <-- 1: text_bubble (tight around ALL glyphs
  |     |  TYPEBUBBLEX!     |     |      inside the balloon; 2-4 px breathing room)
  |     +-------------------+     |
  +------------\   /--------------+
                \ /  (tail: include small tails in `bubble` if clean;
                 v    NEVER include tail inside `text_bubble`)

       [BOOM!!]  <-- 2: text_free (text/SFX/narration NOT inside a bubble)
```

### 3.3 Edge-Case Policies (Must Be Consistent!)
1. **Multi-paragraph text inside a single balloon**:
   - Label the whole balloon once as `0: bubble`.
   - Label the unified dialogue block inside it as a single `1: text_bubble` box (unless clearly separated into distinct speaker halves of a split double-bubble, in which case create two `text_bubble` boxes).
2. **Double / Connected Balloons**:
   - If two balloons are joined by a narrow bridge and contain two distinct speech utterances, draw separate `bubble` and `text_bubble` boxes for each lobe.
3. **Furigana (Ruby Characters)**:
   - Always include furigana inside the `text_bubble` (or `text_free`) box so OCR crops and cleaning masks do not slice ruby characters in half.
4. **Overlapping Boxes**:
   - `text_bubble` will naturally sit **inside** `bubble` — this is expected and correct. Because they have different class IDs, class-aware NMS preserves both.
5. **Ambiguous Background Signage / Tiny Distant Art Text**:
   - Decide up front whether background signs (shop signs, T-shirt logos) are labeled as `text_free` or ignored. Inconsistent labeling of background signs causes unstable recall and higher false-positive rates.

---

## 4. Recommended Class Schema

### 4.1 Core 3-Class Baseline (Recommended Starting Point)
Use this clean, high-signal 3-class schema aligned with both comic detection benchmarks and TypeBubbleX's cleaning/OCR separation:

| Class ID | Class Name | Description | Primary Consumer in TypeBubbleX |
| :---: | :--- | :--- | :--- |
| `0` | `bubble` | Enclosed speech bubble, thought cloud, or caption container | Layout analysis, reading order, typesetting container bounds |
| `1` | `text_bubble` | Tight text block located inside a bubble/container | Phase 5 OCR crops & Phase 7A safe interior cleaning masks |
| `2` | `text_free` | Free-floating text, narration, margin notes, or SFX over artwork | Phase 5 OCR crops & Phase 7A neural inpainting masks |

### 4.2 Mapping to TypeBubbleX `detection_config.classMapping`
TypeBubbleX maps numeric YOLO class IDs to its internal `TextRegionClass` values via `detection_config.classMapping` in **Settings → Text Region Detection**:

```json
{
  "0": "speech_bubble",
  "1": "general_text",
  "2": "text_outside_bubble"
}
```

### 4.3 Future Extensibility & Backward Compatibility
If you later expand the dataset to finer semantic classes, **append new class IDs at the end** rather than renumbering `0`, `1`, `2`:
- `3: thought_bubble` → map to `"thought_bubble"`
- `4: narration_box` → map to `"narration_box"`
- `5: sfx` → map to `"sfx"`

Keeping `0`, `1`, `2` stable ensures older checkpoints and `detection_config.classMapping` presets remain backward-compatible.

---

## 5. Dataset Directory Structure & Splitting

### 5.1 Standard Ultralytics YOLO Folder Layout

```text
dataset/
├── data.yaml
├── images/
│   ├── train/
│   │   ├── mangaA_ch01_p001.png
│   │   └── ...
│   ├── val/
│   │   ├── mangaA_ch09_p001.png
│   │   └── ...
│   └── test/
│       ├── mangaB_ch01_p001.png
│       └── ...
└── labels/
    ├── train/
    │   ├── mangaA_ch01_p001.txt
    │   └── ...
    ├── val/
    │   ├── mangaA_ch09_p001.txt
    │   └── ...
    └── test/
        ├── mangaB_ch01_p001.txt
        └── ...
```

### 5.2 YOLO Label Format (`.txt`)
Each image has a matching `.txt` file with one object per line using normalized `[0.0, 1.0]` center coordinates:

```text
<class_id> <x_center> <y_center> <width> <height>
```

Example (`mangaA_ch01_p001.txt`):
```text
0 0.742188 0.215625 0.195312 0.162500
1 0.741406 0.214062 0.132812 0.118750
2 0.312500 0.684375 0.240000 0.085000
```
For textless/background pages, keep an **empty `.txt` file** (0 bytes) so Ultralytics treats the image as a true negative sample.

### 5.3 Example `data.yaml`

```yaml
# Replace with the absolute path to your local dataset directory
path: /path/to/dataset
train: images/train
val: images/val
test: images/test

names:
  0: bubble
  1: text_bubble
  2: text_free
```

### 5.4 Leak-Free Splitting Rules
- **Recommended Split Ratio**: ~80% `train`, ~10% `val`, ~10% `test`.
- **Group by Chapter / Series (CRITICAL)**: Never randomly shuffle individual pages from the same chapter across `train` and `val`. Consecutive comic pages share identical fonts, bubble styles, character faces, and screentone patterns — random page splits artificially inflate validation mAP while hiding real generalization errors.
- Keep at least one completely unseen series or art style in `test/` to measure out-of-domain robustness.

---

## 6. Training Environment (Offline Python Environment)

> **Important:** Install Python, PyTorch, and Ultralytics in an **isolated virtual environment outside TypeBubbleX**. TypeBubbleX itself never imports or executes Python at runtime.

### 6.1 Hardware Recommendations
- **GPU (Strongly Recommended)**: NVIDIA GPU with CUDA 12.x and at least **8 GB VRAM** (for `n`/`s` models at `imgsz=640–1024`) or **16–24 GB VRAM** (for `m`/`l` models or `imgsz=1280`).
- **CPU-Only Training**: Technically possible for tiny smoke tests, but full comic datasets (5,000+ pages) will be ~20–50× slower on CPU.
- **Disk Space**: Allocate 20–50 GB for uncompressed training images, Ultralytics label caches, intermediate checkpoints (`last.pt`, `best.pt`), and exported `.onnx` builds.

### 6.2 Comic-Safe Hyperparameters & Augmentations
- **Image Resolution (`imgsz`)**:
  - `640`: Fast inference on CPU; matches TypeBubbleX's default `detection_config.inputSize = 640`.
  - `1024` or `1280`: Strongly improves recall on tiny furigana, dense manga spreads, and small background text (update `detection_config.inputSize` in TypeBubbleX to match if exporting static shapes).
- **Batch Size (`batch`)**: Use `batch=16` (or `batch=-1` for Ultralytics AutoBatch targeting ~60% GPU memory).
- **Epochs (`epochs`)**: Start with `100` epochs with `patience=25` early stopping.
- **Augmentations for Comics**:
  - **Disable vertical flip (`flipud=0.0`)**: Upside-down text never appears naturally in comic dialogue.
  - **Use caution with horizontal flip (`fliplr=0.0` or low `0.2`)**: Mirrored glyphs distort real character stroke geometry; disabling `fliplr=0.0` is safest when distinguishing text vs. intricate line art.
  - **Moderate scale/translate/HSV (`scale=0.35`, `translate=0.1`, `hsv_v=0.3`)**: Helps generalize across scan brightness, contrast, and page zoom levels.
  - **Close mosaic late (`close_mosaic=15`)**: Disables mosaic stitching in the final 15 epochs so the model calibrates on full-page aspect ratios.

---

## 7. Verified Ultralytics Training & Export Commands

The commands below follow the official **Ultralytics** CLI and Python API syntax for both **YOLO26** (end-to-end NMS-free architecture) and **YOLO11** (classic anchor-free detection head). Replace `<PLACEHOLDER>` paths with your local paths.

### 7.1 Isolated Python Environment Setup

```bash
# Create an isolated training virtualenv OUTSIDE your TypeBubbleX directory
python3 -m venv ~/yolo-train-env
source ~/yolo-train-env/bin/activate

# Upgrade pip and install Ultralytics + ONNX export dependencies
pip install --upgrade pip
pip install ultralytics onnx onnxslim onnxruntime
```

Verify CUDA availability before training:
```bash
python3 -c "import torch; print('CUDA:', torch.cuda.is_available(), torch.cuda.get_device_name(0) if torch.cuda.is_available() else 'CPU')"
```

### 7.2 Training Commands (CLI)

**Option A — YOLO26 (End-to-End NMS-Free, Recommended for Fast Node.js CPU Inference):**
```bash
yolo detect train \
  model=yolo26s.pt \
  data=/path/to/dataset/data.yaml \
  epochs=100 \
  imgsz=640 \
  batch=16 \
  device=0 \
  patience=25 \
  flipud=0.0 \
  fliplr=0.0 \
  close_mosaic=15 \
  project=runs/typebubblex \
  name=yolo26s_comic_v1
```

**Option B — YOLO11 (Widely Tested Standard Head):**
```bash
yolo detect train \
  model=yolo11s.pt \
  data=/path/to/dataset/data.yaml \
  epochs=100 \
  imgsz=640 \
  batch=16 \
  device=0 \
  patience=25 \
  flipud=0.0 \
  fliplr=0.0 \
  close_mosaic=15 \
  project=runs/typebubblex \
  name=yolo11s_comic_v1
```

### 7.3 Resuming an Interrupted Training Run

```bash
yolo detect train \
  resume=True \
  model=runs/typebubblex/yolo26s_comic_v1/weights/last.pt
```

### 7.4 Validation & Visual Prediction Check

```bash
# Quantitative evaluation on validation or held-out test split
yolo detect val \
  model=runs/typebubblex/yolo26s_comic_v1/weights/best.pt \
  data=/path/to/dataset/data.yaml \
  split=test \
  imgsz=640

# Render bounding boxes onto unseen comic pages for visual QA
yolo detect predict \
  model=runs/typebubblex/yolo26s_comic_v1/weights/best.pt \
  source=/path/to/unseen_test_pages/ \
  imgsz=640 \
  conf=0.35 \
  save=True
```

### 7.5 Exporting to ONNX (CLI & Python)

**CLI Export (Recommended Static 640×640 for TypeBubbleX):**
```bash
yolo export \
  model=runs/typebubblex/yolo26s_comic_v1/weights/best.pt \
  format=onnx \
  imgsz=640 \
  opset=17 \
  simplify=True \
  dynamic=False
```

**Equivalent Python Export:**
```python
from ultralytics import YOLO

model = YOLO("runs/typebubblex/yolo26s_comic_v1/weights/best.pt")
exported_path = model.export(
    format="onnx",
    imgsz=640,
    opset=17,
    simplify=True,
    dynamic=False,
)
print("Exported ONNX:", exported_path)
```

> **Note on `nms=True`:** For **YOLO26**, end-to-end inference already produces `[1, N, 6]` post-processed detections natively. For **YOLO11**, exporting with default `nms=False` produces `[1, 4+C, anchors]` which TypeBubbleX decodes and filters with its built-in IoU NMS in `YoloOnnxDetectionProvider`.

---

## 8. Model Evaluation

### 8.1 Core Quantitative Metrics
Track all four Ultralytics metrics per class (`bubble`, `text_bubble`, `text_free`):
- **Precision**: Fraction of predicted boxes that are genuinely bubbles/text (low precision = false alarms on screentones, eyes, clothing patterns).
- **Recall**: Fraction of true bubbles/text successfully found (low recall = missed dialogue or clipped small text).
- **mAP@50**: Mean Average Precision at IoU ≥ 0.50 (measures general detection coverage).
- **mAP@50-95**: Strict average across IoU 0.50 to 0.95 (measures **box tightness**, which directly impacts OCR crop quality and cleaning mask accuracy).

### 8.2 Why mAP Alone Is Not Enough for Cleaning Masks & OCR
A model can achieve **0.92 mAP@50** and still fail in production comic translation if:
- **Box edges clip 2–3 pixels off tall kanji or punctuation** → OCR drops characters and cleaning masks leave ghost stroke fragments along the edge.
- **Box padding spills onto black bubble outlines** → inpainting damages the balloon border.
- **False positives fire on detailed hair/screentone textures** → unwanted clean patches erase artwork.
- **Tall webtoon strips shrink too aggressively** when letterboxed into `640×640` → small vertical text becomes unreadable pixels.

### 8.3 Visual Validation Checklist Before Deployment
Inspect at least 30 unseen pages across manga, webtoon, and color comics and verify:
- [ ] Small whisper text and furigana inside bubbles are fully enclosed.
- [ ] Speech bubble borders remain outside `text_bubble` boxes.
- [ ] Sound effects (`text_free`) are distinguished from panel borders and speed lines.
- [ ] Textless action panels produce zero (or near-zero) false detections at `conf=0.35`.

---

## 9. ONNX Export & TypeBubbleX Node.js Compatibility

TypeBubbleX runs YOLO models directly inside Node.js using `onnxruntime-node` in `server/services/detection/detectionProvider.ts` (`YoloOnnxDetectionProvider`). Ensure exported models conform to this exact contract:

### 9.1 Supported Tensor Contract

| Property | TypeBubbleX Specification |
| :--- | :--- |
| **ONNX Opset** | **Opset 13–18** (recommended: **`opset=17`**) for broad `onnxruntime-node` CPU/CUDA/DirectML compatibility |
| **Input Tensor** | `float32[1, 3, S, S]` (default `S = 640`, configurable via `detection_config.inputSize`), **RGB**, normalized to **`[0.0, 1.0]`**, aspect-ratio preserving **letterbox padded with RGB `(114, 114, 114)`** |
| **Output — YOLO26** | End-to-end tensor `[1, N, 6]` (or `[1, N, 6 + maskDim]`): `[x1, y1, x2, y2, score, classId]` in letterboxed pixel coordinates (or normalized `[0,1]` if max coord ≤ 1.5, automatically scaled by TypeBubbleX) |
| **Output — YOLO11 / YOLOv8** | Standard head tensor `[1, 4 + C, anchors]` (or `[1, anchors, 4 + C]`): `[cx, cy, w, h, cls0..clsC-1]`, automatically decoded with built-in class-aware IoU NMS using `confidenceThreshold` and `iouThreshold` |
| **NMS Handling** | YOLO26: end-to-end (built into graph). YOLO11: handled automatically by TypeBubbleX's Node.js NMS pass (`iouThreshold` in Settings). |

### 9.2 Installing & Validating Your Exported Model in TypeBubbleX
1. Copy your exported `.onnx` file into TypeBubbleX's managed models directory (never commit `.onnx` binaries to Git):
   ```text
   data/models/yolo/tbx_yolo26s_comic_v1.0.onnx
   ```
2. Open **Settings → Text Region Detection** in TypeBubbleX:
   - **Detection Provider**: `YOLO ONNX` (or `Custom YOLO ONNX`)
   - **YOLO Model Variant**: `YOLO26 (End-to-End NMS-Free)` or `YOLO11 (Classic NMS)`
   - **Model Path**: `yolo/tbx_yolo26s_comic_v1.0.onnx` (resolved automatically relative to `data/models/`)
   - **Input Size**: `640` (must match your exported `imgsz`)
   - **Class ID Mapping**: Map `0`, `1`, `2` to your desired TypeBubbleX classes.
3. Click **Save Settings**, then open **Unified AI Model Manager → Object Detection** and click **Validate ONNX** to verify `onnxruntime-node` loads the graph cleanly and prints its exact input/output tensor signatures.
4. Click **Test Detection & OCR Providers** and run detection on a single test chapter page before batch-processing a full chapter.

### 9.3 Tall Webtoon / Manhwa Tiling Consideration
Because YOLO resizes inputs into a square `S×S` letterbox (`640×640`), extremely tall vertical webtoon images (e.g., `800×12000`) lose horizontal resolution if fed directly. Always split long scrolling chapters into standard page segments first using TypeBubbleX's **Phase 6 Long Page Splitter** before running YOLO detection.

---

## 10. Model Versioning & Fallback Discipline

Adopt a strict, deterministic naming convention for custom weights stored in `data/models/yolo/`:

```text
tbx_<arch>_<datasetTag>_<imgsz>_v<major>.<minor>.onnx
```

Examples:
- `tbx_yolo26s_manga3c_640_v1.0.onnx`
- `tbx_yolo26s_manga3c_640_v1.1.onnx`
- `tbx_yolo11m_webtoon3c_1024_v2.0.onnx`

**Best Practices:**
- Keep a matching `.meta.json` or notes log alongside each trained model recording: dataset commit/date, class ID table, `imgsz`, validation mAP50/mAP50-95, and Ultralytics version.
- **Never overwrite a known-good `.onnx` file in place.** Save the new version under a new filename, test it on a benchmark chapter, and keep the previous version on disk so rolling back is a one-field path change in Settings.
- Do not commit `.onnx` or `.pt` binary weights to source control (`data/models/` is excluded from Git).

---

## 11. Troubleshooting

| Issue | Likely Cause | Fix |
| :--- | :--- | :--- |
| **CUDA Out of Memory (OOM)** | `batch` or `imgsz` too large for GPU VRAM | Lower `batch` (e.g., `16 → 8 → 4`), use `batch=-1`, switch to a smaller scale (`yolo26n.pt` / `yolo26s.pt`), or lower `imgsz` (`1280 → 640`). |
| **Bad / Missing Labels Warning** | Coordinates outside `[0, 1]`, corrupt `.txt` rows, or mismatched filenames | Inspect Ultralytics `train.cache` warnings; ensure every `.txt` basename matches its image basename and all `cx cy w h` values are normalized within `[0, 1]`. |
| **Overfitting (High Train mAP, Low Val mAP)** | Too few unique chapters or too many epochs | Add more visually diverse chapters, enable `patience=25`, lower epochs, and verify chapters are not leaked between train/val. |
| **Poor Small-Text / Furigana Recall** | Training at low `imgsz=640` on high-res 3000px pages | Train at `imgsz=1024` (or tile large spreads) and ensure tiny bubbles were consistently annotated in the training set. |
| **ONNX Runtime Load Error (`Unsupported opset` / `NotImplemented`)** | Exported with an unsupported opset or custom operator | Re-export with `opset=17 simplify=True dynamic=False` using current `ultralytics` + `onnxslim`. |
| **Zero Detections or Scrambled Boxes in TypeBubbleX** | Wrong `modelVariant` selected (`yolo26` vs `yolo11`) or mismatched `inputSize` | Verify whether your ONNX output tensor is `[1, N, 6]` (`yolo26`) or `[1, 4+C, anchors]` (`yolo11`) via **Validate ONNX** in the Unified AI Model Manager, and match `inputSize` to export `imgsz`. |
| **Wrong Region Types Assigned** | `detection_config.classMapping` IDs do not match `data.yaml` `names` | Align Settings → Text Region Detection class mapping IDs (`0`, `1`, `2`, ...) with `data.yaml`. |
| **Too Many False Positives / Missed Bubbles** | Uncalibrated confidence or IoU threshold | Increase `confidenceThreshold` (e.g., `0.35 → 0.50`) to suppress screentone noise, or lower it (`0.35 → 0.25`) to recover faint whispers; adjust `iouThreshold` (`0.45`) if adjacent bubbles merge incorrectly. |
