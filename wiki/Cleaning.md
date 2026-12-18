# Cleaning

## Purpose

The **Cleaning** workspace removes original dialogue, narration, and sound effects (SFX) from manga, manhwa, and comic pages using local ONNX segmentation/detection, manual mask editing tools, and neural inpainting or deterministic flat-background fill—without ever altering your original page image.

## Prerequisites

- At least one page imported into your chapter (see [Page Manager](Page-Manager)).
- **Optional (for AI cleaning)**: Install a detector/segmentation model (recommended: **Koharu RF-DETR Seg 2XL**) and an inpainting model (recommended: **LaMa Manga Inpainting** or lightweight **AOT Manga Inpainting**). You can install and select these models directly inside the Cleaning workspace without leaving the page, or use built-in **Flat-Background Fill** with zero downloads (see [Model Installation and Management](Model-Installation-and-Management)).

---

## Workspace Overview

The Cleaning workspace has three main parts:
1. **Top Toolbar**: Page switcher, view mode selector (**Original**, **Detections**, **Mask Editor**, **Clean**, **Approved**, **Compare**), zoom controls, and inspector toggle.
2. **Center Canvas**: Displays the page, detection boxes/contours, interactive mask overlay, or synchronized side-by-side **Original vs. Clean** comparison.
3. **Right Collapsible & Resizable Inspector** (two tabs):
   - **Pipeline** — Step-by-step controls for **1. Segment Text & Layout**, **2. Cleaning Mask**, and **3. Run Inpainting** (both **Segment Text & Layout** and **Run Inpainting** can be collapsed/expanded while preserving all settings).
   - **Clean Versions** — History of generated or externally imported clean versions, where you can preview, **Approve Clean Version**, or **Reject Clean Version**.

---

## Step 1: Detect or Segment Text & Layout

1. Open the **Cleaning** tab and select the page you want to clean.
2. In the right panel, expand **Segment Text & Layout**:
   - Review the currently selected detection/segmentation model. If none is installed (or you want to switch), open the inline model picker to download or select one directly:
     - **Koharu RF-DETR Seg 2XL** *(default, ~141.6 MB)* — Pixel-accurate instance segmentation for `text`, `onomatopoeia`, `bubble`, and `panel`.
     - **Comic Text & Bubble Detector** (`v4-S INT8`, `INT8 Standard`, or `FP32 Full`) — Bounding-box detection for `bubble`, `text_bubble`, and `text_free`.
   - Click the run button to detect/segment the current page, **or** click **Batch Detect** to run detection sequentially across multiple pages in the chapter or work.
3. When detection finishes, TypeBubbleX automatically generates an initial cleaning mask and switches to **Mask Editor** (or **Detections** if no mask was produced). Speech bubbles detected by RF-DETR are also stored so they can be reused in [Translation](Translation).

> **Tip:** In **Detections** view, click any individual detected box/region to include or exclude it from the cleaning mask. Drag anywhere (or hold **`Space`** + drag) to pan the viewport.

---

## Step 2: Refine the Cleaning Mask

Switch to **Mask Editor** to verify and fine-tune exactly which pixels will be cleaned.

### Automatic Mask Adjustments (Non-Destructive)
- **Class Toggles**: Enable or disable which detected classes (e.g., `text`, `onomatopoeia`, `bubble`) contribute to the base mask.
- **Mask Expansion (`0–15 px`, default `8 px`)**: Expands the detected mask slightly outward to catch anti-aliased text edges and outlines.
- **Merge Text Boxes (`px`)**: Merges nearby detections before masking.
- Adjusting class toggles or expansion recomputes the base mask from unexpanded detections **while preserving all of your manual brush, straight-line, and Magic Wand edits**.

### Manual Mask Editing Tools
When **Mask Editor** is active, a contextual mask toolbar appears above the canvas:

| Tool | What It Does |
| --- | --- |
| **Add Brush** | Freehand circular brush that adds pixels to the cleaning mask. |
| **Erase Brush** | Freehand circular brush that erases pixels from the cleaning mask (protects underlying artwork). |
| **Straight-Line Add** | Click and drag to paint a crisp straight stroke onto the mask (useful along panel borders or straight speech lines). |
| **Straight-Line Erase** | Click and drag to erase a straight line from the mask. |
| **Magic Wand** | Click pixels on the original image to select contiguous or color-matched text pixels without altering the mask until applied. Configure **Tolerance**, **Contiguous**, **Expand (px)**, and **Replace / Add** (or hold **`Shift`** while clicking to add regions), then apply to add or erase from the mask. |
| **Pan** | Drag to pan the viewport (you can also hold **`Space`** temporarily to pan while using any tool). |

### Mask Display & History Controls
- **Brush Size**: Adjust circular brush diameter (shown as a true-size hover cursor over the image).
- **Mask Color & Opacity**: Customize the overlay tint color (saved across sessions) and opacity so the mask stands out clearly against both black-and-white manga and full-color webtoons. Changing overlay color is purely visual and never alters the binary mask.
- **Show / Hide Mask Overlay**: Toggle visibility to check artwork underneath.
- **Undo (`Ctrl+Z`) / Redo (`Ctrl+Y`)**: Step backward or forward through up to 30 mask edits.
- **Escape (`Esc`)**: Clears an active Magic Wand selection or cancels an in-flight stroke.
- **Clear Mask**: Clears the active mask (asks for confirmation first).
- **Save Mask**: Saves manual mask edits to disk/SQLite.

---

## Step 3: Run Inpainting (or Flat-Background Fill)

1. Expand **3. Run Inpainting** in the right inspector.
2. Select your cleaning strategy inline (no modal required):
   - **LaMa Manga Inpainting (ONNX)** *(recommended, ~197.9 MB)* — Best quality for screentones, gradients, line art, and complex backgrounds using tiled 512×512 context blending.
   - **AOT Manga Inpainting (ONNX)** *(~22.0 MB)* — Compact and roughly ~3× faster on CPU than LaMa; ideal for quick passes or lower-RAM machines.
   - **Flat-Background Fill** *(built-in, zero download)* — Deterministic uniform fill designed for solid white or flat-colored speech bubbles only (no AI model needed).
   - If a neural model is not installed yet, click **Download** directly on its inline card; once installed, click **Select**.
3. Click **Run Inpainting** (or **Run Flat-Background Fill**).
4. TypeBubbleX runs the job locally and automatically switches to **Compare** (side-by-side) when complete.

> **Alternative:** Have a page cleaned in Photoshop or Clip Studio Paint? Click the external import option in Cleaning (or **Import Cleaned** in Page Manager) to attach your externally cleaned file as a Clean Version.

---

## Step 4: Compare, Approve, or Reject Clean Versions

1. In **Compare** view, pan and zoom either pane—both **Original** and **Clean** move in sync so you can inspect fine details pixel-for-pixel.
2. If you want to try another model or refine the mask further, go back to **Mask Editor**, adjust the mask, and run inpainting again. Each run is saved as a separate entry in the **Clean Versions** tab.
3. Once satisfied with a result, click **Approve Clean Version**:
   - The approved clean version becomes available as the selectable **Clean** locked background inside [Image Editing](Image-Editing).
   - A quick prompt offers to advance to the next page or jump to Image Editing.
4. Click **Reject Clean Version** on any unsatisfactory run to hide it from default previews (it remains marked rejected in version history rather than silently overwriting earlier approved work).

---

## Expected Results

- The page reaches **Clean approved** status in Page Manager and Cleaning.
- Your original raw page remains completely untouched.
- Opening the page in **Image Editing** lets you toggle between **Original** and **Clean** backgrounds at any time.

## Limitations

- **Flat-Background Fill** works best on plain single-color speech bubbles; on textured screentones, gradients, or artwork behind SFX, use **LaMa** or **AOT**.
- **In-process execution**: Jobs run inside the local Node.js server. If the server stops mid-job, interrupted jobs are automatically marked `failed` on next startup so you can retry cleanly.
- **GPU execution**: Selecting `cuda`, `dml`, or `coreml` in **Settings** is strict (no silent CPU fallback). If GPU initialization fails, inspect diagnostics via **Settings → Inspect ONNX Runtime** or switch to `cpu`.

---

## Related Tutorials

- **[AI Models](AI-Models)**
- **[Model Installation and Management](Model-Installation-and-Management)**
- **[Translation](Translation)**
- **[Image Editing](Image-Editing)**
