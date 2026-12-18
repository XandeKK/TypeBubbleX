# Translation

## Purpose

The **Translation** workspace lets you detect speech bubbles and text regions, extract source text locally via **Manga OCR** or **PaddleOCR**, proofread and correct source text without overwriting raw OCR output, write manual translations with live series reference highlighting, assign speakers, manage reading order, and sync translated regions straight into the PixiJS **Image Editing** canvas.

> **Important Scope Note:** TypeBubbleX intentionally performs **local OCR extraction only**. It does **not** include built-in machine translation or cloud LLM translation—all translations are written and controlled manually by you.

## Prerequisites

- At least one page imported into your chapter (see [Page Manager](Page-Manager)).
- **Optional (for AI detection & OCR)**:
  - **Koharu RF-DETR Seg 2XL** for **Detect Bubbles** / default **Detect Text**.
  - An active OCR engine (**Manga OCR** for Japanese manga, or a **PaddleOCR Recognition** language pack + optional **PaddleOCR Line Detection** helper for Chinese, Japanese, Korean, English, or Latin/European languages).
  - You can install and select these models directly inside the **Models** tab of the Translation workspace—no redirect to Settings is required.
- **Optional (for reference highlighting & speaker attribution)**: Add series **Characters**, **Locations**, and **Glossary** entries in your project tabs.

---

## Workspace Overview

The Translation workspace uses a resizable split layout:
- **Left Pane**: Interactive page canvas displaying speech bubble overlays and numbered text regions (`#1`, `#2`, …). Supports selecting, moving, resizing, rotating, drawing manual regions, and **`Ctrl+Z` / `Ctrl+Shift+Z` (`Ctrl+Y`)** undo/redo for region geometry changes.
- **Right Pane** (four tabs + persistent **Prev / Next** region stepper):
  1. **Translate** — Active region source review, orientation/rotation controls, speaker attribution, and manual translation editor (with automatic debounced autosave).
  2. **Regions & OCR** — Ordered list of all regions on the page, reading-order reordering, class labels, bulk speaker attribution, and detected bubble list.
  3. **Reference** — Quick context drawer with tabs for **Neighbors** (surrounding bubbles), **Glossary**, **Characters**, **Locations**, and legacy translations, plus live search.
  4. **Models** — Inline installation and selection for Bubble Detection, the single active global OCR engine, and the optional PaddleOCR Line Detection helper.

---

## Step 1: Install or Select Detection & OCR Models (If Needed)

1. Click the **Models** tab on the right (or click the **RF-DETR / OCR** readiness indicator in the top toolbar).
2. Under **Bubble & Text Detection**, download and activate **Koharu RF-DETR Seg 2XL** (recommended default).
3. Under **OCR Recognition Engine**, download and select **one** active global OCR model:
   - **Manga OCR (Japanese)**: Choose **Manga OCR Base (INT8 Quantized)** for fast CPU use or **FP32 Full Precision** for maximum fidelity / GPU use.
   - **PaddleOCR Recognition (By Language)**: Choose the pack matching your source language (**Chinese & Japanese**, **English**, **Korean**, or **Latin / European**).
   - Selecting any Manga OCR or PaddleOCR recognition model automatically replaces the previous active OCR engine so there is never ambiguity about which engine will run.
4. *(Optional, for PaddleOCR only)* Under **PaddleOCR Line Detection (Optional Helper)**, install and assign **PP-OCRv3 Mobile** (~2.3 MB) or **PP-OCRv5 Server** (~84 MB) to split multi-line speech bubbles before PaddleOCR recognition. When Manga OCR is active, any assigned PaddleOCR line detector shows as **Standby (for PaddleOCR)** and does not override Manga OCR.

---

## Step 2: Detect Speech Bubbles or Draw Text Regions

You have three ways to create text regions on a page:

1. **Detect Bubbles** *(primary button)*: Runs **Koharu RF-DETR Seg 2XL** (reusing cached results if already run in Cleaning) to detect speech bubbles (`Class 2`) with segmentation masks and insert them as page regions.
2. **Detect Text**: Runs the configured detection provider (RF-DETR Seg 2XL by default, or a configured local YOLO ONNX model from Settings) to detect bubble and standalone text regions.
   - Toggle **Replace AI** on or off before running to control whether previously AI-generated regions are replaced (manual regions are preserved).
3. **Manual Region**: Click **Manual Region** (toggles drawing mode), then click and drag on the page canvas to draw a custom bounding box—ideal for missed SFX, narration boxes, or handwritten notes.

### Adjust Region Geometry & Reading Order
- Click any region box on the canvas to move, resize, or rotate it. Use **`Ctrl+Z`** / **`Ctrl+Y`** to undo or redo geometry transforms.
- Click **Order** in the toolbar to auto-suggest reading order based on your project's reading direction (e.g., Right-to-Left for manga, Left-to-Right for comics, Vertical for webtoons).
- In the **Regions & OCR** tab, use the up/down arrows to fine-tune reading order manually.

---

## Step 3: Run Local OCR & Review Source Text

1. Click **Run OCR** in the toolbar to extract text for all regions on the page—or select specific regions first (`Ctrl`/`Cmd` + click) and click **Run OCR (N)** to process only those regions.
2. Track live progress in the job banner above the canvas (you can **Cancel** a running job or **Retry** a failed one).
3. Select a region and open the **Translate** tab:
   - **Raw OCR Output** is preserved read-only so you can always compare against what the model read.
   - Edit **Corrected Source Text** to fix any OCR typos or line breaks.
   - Adjust **Orientation Mode** (`horizontal`, `vertical`, etc.), **Writing Direction**, or **Rotation (°)**, and use **Reconstruct Lines** if line ordering needs re-assembly.
   - Save source review changes and mark the source text as reviewed when verified.

---

## Step 4: Write Translations & Assign Speakers

1. In the **Translate** tab, review highlighted series terms (Characters, Locations, and Glossary matches are highlighted directly in the source text and browsable in the **Reference** tab).
2. Type your translation in the **Translated Text** box, choose a **Translation Status** (e.g., pending, translated, reviewed), and add optional **Translation Notes**.
   - **Autosave**: Translation text, status, and notes save automatically shortly after you stop typing (650 ms debounce) and flush automatically before switching regions or pages. Watch the header status indicator (**Saving…** / **Saved** / **Save failed**).
3. Assign **Speaker / Attribution**:
   - Choose attribution type (e.g., Character, Narration, SFX, Unknown Speaker), pick a project Character, or enter a custom label.
   - To tag multiple dialogue bubbles for the same speaker at once, multi-select regions and use the bulk attribution controls in **Regions & OCR**.
4. Use **Prev** and **Next** at the top of the right panel to step cleanly through regions in reading order.

---

## Step 5: Sync Translations to Image Editing

1. Once one or more regions have translated text, click **Sync to Editor (N)** in the top-right toolbar.
2. TypeBubbleX flushes any pending autosave and creates or updates linked PixiJS text layers positioned to match each translated region's coordinates and size.
3. Click **Open Editor** (appears after syncing) or switch to the **Image Editing** tab to style and position your typeset text over the cleaned page.

---

## Expected Results

- Every speech bubble or text region has verified source text (with raw OCR preserved), optional speaker attribution, and saved manual translations.
- Clicking **Sync to Editor** populates editable PixiJS text layers automatically, eliminating manual copy-pasting between translation scripts and typesetting.

## Limitations

- **No machine translation**: TypeBubbleX does not translate text automatically via cloud APIs or local LLMs.
- **RF-DETR requirement for Detect Bubbles**: The **Detect Bubbles** button specifically requires **Koharu RF-DETR Seg 2XL** (it does not fall back to YOLO or auto-download weights). If you use a custom local YOLO detector configured in Settings, use **Detect Text** instead.
- **Global OCR engine**: Only one primary OCR engine (Manga OCR or one PaddleOCR recognition language pack) is active at a time globally across the app; switch packs in the **Models** tab whenever you change source languages.

---

## Related Tutorials

- **[AI Models](AI-Models)**
- **[Model Installation and Management](Model-Installation-and-Management)**
- **[Cleaning](Cleaning)**
- **[Image Editing](Image-Editing)**
