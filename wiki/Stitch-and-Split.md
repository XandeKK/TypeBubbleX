# Stitch & Split

## Purpose

**Stitch & Split** is designed for tall webtoons, manhwa, manhua, and inconsistently sliced chapters. It lets you stitch multiple chapter pages into one continuous vertical strip (or upload an external tall strip), place interactive horizontal cut lines safely between panels and speech bubbles, reorder resulting segments if needed, and output cleanly proportioned chapter pages.

## Prerequisites

- An open chapter containing pages you want to re-slice—**or** an external tall strip image (`PNG`, `JPG`, `JPEG`, or `WebP`) on your computer.

---

## Stage 1: Select & Stitch Pages

Open the **Stitch & Split** tab (or select specific pages in [Page Manager](Page-Manager) and click **Stitch & Split** to pre-select them).

1. **Choose Source Pages**:
   - Click thumbnails in the grid to toggle pages in or out (each selected page displays a numbered badge showing its stitch order).
   - Use **All**, **Clear**, or the **Range** (`Page #X to Page #Y` → **Apply**) controls in the sub-toolbar for fast selection.
   - **Alternative (External Strip)**: If your chapter has no pages yet (or you want to split an external vertical strip directly), click **Load External Strip** to upload a single `PNG`/`JPG`/`JPEG`/`WebP` strip and jump straight to Stage 2.
2. **Configure Vertical Stitch Settings** (in the right inspector's **Settings & Order** tab):
   - **Order**: Reorder selected pages if needed.
   - **Spacing (px)**: Vertical gap between stitched pages (default `0` for seamless webtoon strips).
   - **Width Policy**: Choose how pages of different widths are handled (`native_max`, `fit_max`, `fit_min`, or `custom` width in pixels).
   - **Alignment** (`start`, `center`, `end`) and **Background Color** (default `#000000`).
   - Check the live estimated dimensions (`N selected · Est. W × H px`) in the top-right sub-toolbar.
3. Click **Stitch & Cut** in the top-right toolbar. TypeBubbleX stitches the selected pages on the server into a continuous strip (keeping your original source pages untouched) and advances to Stage 2.

---

## Stage 2: Place & Adjust Horizontal Cut Lines

In **2. Split Image**, the continuous strip loads inside a banded virtualized scrolling canvas so even very tall webtoon strips stay responsive.

### Automatic Cut Distribution
1. Set your **Target Page Height (px)** (default `1600 px`) and optional **Final Page Height (px)**.
2. Toggle **Adaptive Spacing** on or off:
   - When **Adaptive Spacing** is enabled, dragging a cut line smoothly redistributes neighboring unlocked cut lines to keep output heights balanced.
3. Run automatic distribution to generate evenly spaced cut lines across the entire strip.

### Interactive Manual Cut Editing
Use the center toolbar in **Cutting Workspace** view:

| Control | What It Does |
| --- | --- |
| **Add Cut** | Toggles click-to-place mode; click anywhere on the strip to insert a horizontal cut line. |
| **+ Center** | Inserts a cut line at the vertical center of your current scroll viewport. |
| **Drag Cut Line** | Click and drag any horizontal cut line up or down to avoid slicing through speech bubbles or characters. |
| **Arrow Keys (`↑` / `↓`)** | Nudge the selected cut line by `1 px` (hold **`Shift`** for `10 px` increments). |
| **Lock / Unlock Cut** | Lock individual cut lines in place so adaptive spacing does not move them. |
| **Delete Cut (`Del` / `Backspace`)** | Remove the currently selected cut line. |
| **Pan** | Drag-to-pan mode for navigating zoomed strips. |
| **Undo (`Ctrl+Z`) / Redo (`Ctrl+Y` or `Ctrl+Shift+Z`)** | Step through up to 50 cut/order changes. |
| **Zoom Out / In** | Zoom from `10%` up to `300%`, plus a zoomed cut-seam inspection preview for the selected cut line. |
| **OCR Region Reference Overlay** | Toggle read-only boxes showing existing [Translation](Translation) OCR regions mapped onto the stitched strip so you never cut through detected dialogue. |

### Preview & Reorder Segments
- Switch the center toggle from **Cutting Workspace** to **Split Preview (N)** to inspect every resulting output page with its exact pixel dimensions.
- Click any segment to open a zoomed inspection modal, or reorder output segments using the up/down controls.
- Click **Save Draft** in the top-right toolbar at any time to save your cut layout and resume later from the **Saved operations…** dropdown.

---

## Stage 3: Execute Split & Apply to Chapter

1. Choose **Chapter Sequence Placement**:
   - **Replace selected pages** *(default for stitched chapter pages)* — Replaces the stitched source pages in the chapter's sequence with the new split pages.
   - **Insert before / Insert after / Append at end** — Adds the new split pages while keeping the source pages in the sequence.
2. If you previously executed this split operation, choose whether to **Replace previous outputs**.
3. Confirm and execute the split. TypeBubbleX slices the strip into new chapter pages and updates your chapter sequence immediately.

> **Warning — Permanently Delete Original Source Images:** By default, executing a split **preserves all original source assets on disk** (they can even be recovered from [Page Manager](Page-Manager) if replaced in sequence). If you explicitly enable **Delete original source assets** while using **Replace selected pages**, TypeBubbleX permanently deletes unreferenced source image files from disk after the new split pages are created. Any file still referenced elsewhere is safely skipped. Permanent deletion **cannot be undone**.

---

## Expected Results

- Your stitched strip is divided into clean, uniformly sized chapter pages that avoid cutting through dialogue or panels.
- The operation record is saved in the **Saved operations…** dropdown so you can inspect or re-adjust cuts later.

## Limitations

- **OCR overlay is read-only**: Toggling the OCR overlay helps you avoid cutting through existing text regions, but splitting generates new page assets—run Cleaning and Translation **after** finalizing your chapter's page slices whenever possible to avoid duplicating work.
- **Very large strips**: Extremely tall stitched strips consume proportionally more disk space and memory during server-side `sharp` compositing; stitch in logical scene chunks if a chapter spans dozens of high-resolution files.

---

## Related Tutorials

- **[Page Manager](Page-Manager)**
- **[Chapter Workflow](Chapter-Workflow)**
- **[Cleaning](Cleaning)**
- **[Reading & Preview](Reading-and-Preview)**
