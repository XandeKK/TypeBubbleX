# Page Manager

## Purpose

**Page Manager** is the central hub for importing, inspecting, reordering, merging, recovering, and exporting pages inside a chapter. From here, you can also jump straight into Cleaning, Translation, or Image Editing for any page.

## Prerequisites

- An open chapter inside TypeBubbleX (see [Getting Started](Getting-Started)).
- Local page images in **`PNG`**, **`JPG`**, **`JPEG`**, or **`WebP`** format (the backend upload filter also accepts `GIF` and `AVIF` when uploaded directly, while the Page Import picker targets `PNG`, `JPG`, `JPEG`, and `WebP`).

---

## Step 1: Import Pages into the Chapter

1. Click **Import Pages** in the Page Manager toolbar (or **Import** in the chapter header). You can also drag and drop image files anywhere onto the chapter workspace (outside of Image Editing) to open the import modal automatically.
2. Select individual image files or a whole folder. TypeBubbleX preserves original image bytes without unnecessary recompression and performs SHA-256 duplicate checks.
3. Review the file list and confirm import. Imported pages appear as numbered thumbnails (`#1`, `#2`, `#3`, …) in the grid.

---

## Step 2: Select, Inspect, and Reorder Pages

### Multi-Selection Controls
- **Click** a thumbnail to select a single page.
- **`Ctrl` / `Cmd` + Click** to toggle individual pages in or out of your selection.
- **`Shift` + Click** to select a contiguous range from the last clicked anchor page.
- Use **Select All** or **Deselect** in the top-right toolbar for batch actions.

### Drag-and-Drop Reordering
1. Drag any single thumbnail—or drag any thumbnail inside a multi-selected group—across the grid.
2. Watch the blue vertical drop bar on the left or right edge of the target thumbnail to see whether the moved page(s) will land before or after it.
3. Release to save the new order. The header status briefly shows **Saving order…**, and chapter page numbers update automatically.

### Preview & Quick Launch
- **Double-click** any thumbnail (or select it and click **Preview**) to open the full-size lightbox preview. Use **`←`** and **`→`** arrow keys to step through pages.
- Hover over a thumbnail—or use the collapsible **Right Inspector**—to inspect dimensions, workflow status, cleaning state, and edited status, or jump directly to:
  - **Cleaning Workspace**
  - **Translation Workspace**
  - **Image Editor** (or choose **Image Editor (Approved Clean)** vs. **Image Editor (Original)** when an approved clean version exists)

---

## Step 3: Merge Two or More Pages

Use **Merge** to join split double-page spreads horizontally or combine short pages vertically.

1. Select **2 or more pages** in Page Manager and click **Merge** (or click **Merge** in the chapter header).
2. In **Merge Chapter Pages**:
   - **1. Select Pages** and **2. Merge Order**: Adjust which pages are included and use the up/down arrows to set their order.
   - **Direction**: Choose **Vertical** or **Horizontal**.
   - **Spacing (px)**, **Alignment** (`Start`, `Center`, `End`), and **Cross-Axis Scaling** (`None (Native Resolution)`, `Fit to Smallest Page`, `Fit to Largest Page`, or `Custom Width / Height`).
   - **Crop Merged Output** *(optional)*: Check to specify `X`, `Y`, `Width`, and `Height` coordinates.
   - **Output Format & Quality**: Choose `PNG (Lossless)`, `WebP`, or `JPEG`, plus **Canvas Fill** color (or **Transparent** for PNG/WebP) and **Asset Name**.
   - **Chapter Sequence Placement**: Choose whether to add the merged image to the chapter sequence (`Replace selected pages in sequence`, `Insert before selected pages`, `Insert after selected pages`, or `Add at end of chapter`).
3. Click **Render Preview** to verify the combined dimensions and layout.
4. Click **Confirm & Save Merged Asset**.

> **Warning — Replace & Permanently Delete Original Source Images:** By default, merging preserves all original source files on disk. If you enable **Replace & permanently delete original source images**, TypeBubbleX switches placement to replace mode and asks for a final confirmation. Original files are deleted **only after** the merged image saves successfully (and files still referenced elsewhere are skipped), and permanent deletion **cannot be undone**.

---

## Step 4: Import Externally Cleaned Pages

If you cleaned pages in an external editor (such as Photoshop, Clip Studio Paint, or GIMP):

1. Click **Import Cleaned** in the Page Manager toolbar.
2. Match your cleaned image file(s) to the corresponding chapter pages and confirm.
3. Externally cleaned images are stored as clean versions without overwriting your original chapter pages.

---

## Step 5: Remove Pages & Recover Preserved Assets

1. Select one or more pages and click **Remove**.
2. Confirm removal. The pages are removed from the chapter's active sequence, **but their underlying image files remain preserved on disk**.
3. Whenever preserved/unlinked chapter assets exist, a **Recover (N)** button appears in the toolbar:
   - Click **Recover (N)** to restore any preserved asset back into the chapter as an active page.
   - You can also permanently delete unreferenced recoverable assets from this dialog to free disk space.

> **Warning:** Permanently deleting an asset inside **Recover Assets** removes the file from disk permanently and cannot be undone.

---

## Step 6: Export Chapter Pages

1. Click **Export** in the chapter header to open **Export & Batch Render Chapter Pages**.
2. Select which pages to include (**All** / **None** or individual checkboxes).
3. Configure export options:
   - **Format**: `PNG (Lossless + Alpha)`, `WebP (Quality / Alpha)`, or `JPG / JPEG` + quality slider (10–100% for WebP/JPEG).
   - **Rendering Pipeline**:
     - **PixiJS Editor Composite** *(default)* — Renders the full PixiJS canvas (background + text/image/effect layers and masks), automatically excluding all guides, selection outlines, and editing overlays.
     - **Raw / Edited Page Asset** — Exports saved edited page assets (or originals if no edited render exists) directly.
   - **Resolution**: `Original Resolution` or `Custom Resolution` (`Width`, `Height`, and `Keep Aspect`).
   - **Transparency / Fill Color**: Enable **Transparent Background (PNG/WebP)** or pick a background fill color.
   - **Output Destination**:
     - **Download ZIP** — Packages all rendered pages into a single `.zip` download in your browser.
     - **Workspace Exports** — Saves rendered files inside `<TYPEBUBBLEX_DATA_DIR>/.../exports/<chapterId>/` (with an optional subfolder name).
     - **Pick Local Folder** — Writes directly to a local folder on your computer *(available in browsers that support the File System Access API, such as Chrome or Edge)*.
4. Click **Export N Page(s)**. Progress updates per page; if any individual page fails, click **Retry Failed** without re-exporting completed pages.

---

## Important Toolbar Controls Summary

| Control | Purpose |
| --- | --- |
| **Original / Clean / Edited** | Switch which page version is shown in grid thumbnails (`Edited` falls back to Clean, then Original). |
| **S / M / L** | Adjust thumbnail grid density (Small, Medium, Large). |
| **Stitch & Split** | Send selected pages (or all pages) straight into the [Stitch & Split](Stitch-and-Split) workspace. |
| **Right Inspector toggle** | Show or hide the right-side summary and quick-launch panel. |
| **Storage** *(chapter header)* | Open **Chapter Storage Cleanup** to permanently delete selected heavy file categories for this chapter while preserving all translations, regions, editor documents, fonts, and other chapters. |

---

## Expected Results

- Your chapter pages are cleanly ordered, properly merged (if needed), and ready for Cleaning, Translation, or Image Editing.
- Exported files match your chosen format, resolution, and destination, with per-page completion confirmation.

## Limitations

- **Pick Local Folder** is disabled in browsers that do not implement `window.showDirectoryPicker` (such as Firefox or Safari); use **Download ZIP** or **Workspace Exports** instead.
- **Chapter Storage Cleanup** permanently deletes selected image/mask/temp files from disk after a two-step irreversible confirmation checkbox; deleted files cannot be restored through **Recover Assets**.

---

## Related Tutorials

- **[Chapter Workflow](Chapter-Workflow)**
- **[Stitch & Split](Stitch-and-Split)**
- **[Cleaning](Cleaning)**
- **[Reading & Preview](Reading-and-Preview)**
