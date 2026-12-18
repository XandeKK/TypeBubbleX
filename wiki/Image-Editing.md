# Image Editing

## Purpose

**Image Editing** is TypeBubbleX's hardware-accelerated **PixiJS v8** typesetting and compositing studio. Use it to style synced translations, add custom text or image layers, curve or warp sound effects, paint per-layer masks, switch non-destructively between Original and Approved Clean backgrounds, and render finished edited pages.

## Prerequisites

- At least one page imported into your chapter (see [Page Manager](Page-Manager)).
- A WebGL-capable browser (Chrome, Edge, Firefox, or Safari).
- **Recommended**:
  - Approve a clean version in [Cleaning](Cleaning) first if you want to typeset over a cleaned background.
  - Sync translated text from [Translation](Translation) if you want text layers pre-positioned automatically.
  - Import custom lettering fonts in **Font Manager** (or click **Open Font Manager** inside the editor).

---

## Workspace Layout

- **Top Toolbar**: Page switcher, **Add Pages**, **Import Image** (as a layer), locked **Original / Clean** background toggle (when an Approved Clean version exists), **Undo / Redo**, zoom controls (`Fit`, `100%`, center), **Grid / Rulers / Guides**, **Original Preview**, page workflow status selector, **Save**, **Render Edited Page**, fullscreen expand, and panel toggles.
- **Left Tools Panel**: Interactive canvas tools, quick layer creation buttons, and duplicate/delete actions.
- **Center Canvas**: Hardware-accelerated PixiJS v8 viewport with optional pixel rulers, draggable alignment guides, pixel grid, and live inline text editing.
- **Right Resizable Panel**: Split vertically into collapsible **Properties** (top) and **Layers** (bottom) panels.

---

## Step 1: Choose Your Locked Page Background

Every page document has a structurally **locked page background** so you never accidentally move, erase, or corrupt the underlying page artwork while typesetting.

1. If you approved a cleaned page in [Cleaning](Cleaning), a **Original | Clean** toggle appears in the editor toolbar (and in the Layers panel).
2. Click **Clean** to switch the locked background to your Approved Clean image. All editable text layers, masks, and transforms remain completely intact.
3. Click **Original Preview** (or press **`O`**) at any time to temporarily overlay the original raw artwork on top of all text and overlays so you can check placement against the original lettering. Press **`Esc`** or click **Exit Preview (Esc)** to return to editing.

---

## Step 2: Create or Edit Text Layers

If you synced regions from [Translation](Translation), your translated text layers are already placed on the canvas. To add new text manually:

1. Select the **Text Box Tool (`T`)** and drag on the canvas to define a text box size—or click **New Text Layer** in the left panel.
2. Double-click a text layer on the canvas to type or edit directly inside the synchronized inline text overlay.
3. Select any text layer and customize its typography in the **Properties** panel:
   - **Font Family, Weight & Style**: Choose from built-in or imported local fonts in **Font Manager** (click **Open Font Manager** to browse or import `.ttf`/`.otf`/`.woff`/`.woff2`/`.zip` fonts without leaving the editor).
   - **Layout & Spacing**: Alignment, line height, letter spacing, word wrap, **4-side box padding** (top, right, bottom, left), and **horizontal or vertical RTL manga text**.
   - **Fills**: Solid color, linear gradient, radial gradient, or uploaded image pattern texture.
   - **Outlines**: Multi-layer outside, center, or inside strokes/outlines.
   - **Effects**: Directional or bidirectional motion blur filters.

### Missing Font Protection
If a page references a custom font that was later removed from Font Manager, TypeBubbleX displays a consolidated **Missing font** banner at the top of the canvas. Affected layers render temporarily with **DM Sans** while preserving their original font references, and you can either re-import the font in **Font Manager** or click **Replace** to remap all affected layers at once.

---

## Step 3: Curved Text, Perspective Warp, and Layer Masks

### Curved Text (`C`)
1. Select a text layer and choose the **Curved Text Path Tool (`C`)**.
2. Adjust the editable cubic Bezier curve control points directly on the canvas to bend dialogue or sound effects along curves and arcs.

### 4-Corner Perspective Warp (`P`)
1. Select a layer and activate the **Perspective Transform Tool (`P`)**.
2. Drag the four corner handles to match signs, screens, walls, or angled SFX planes.

### Per-Layer Masks (`B`)
1. Select a layer and click **Paint Layer Mask** (or activate **Mask Brush (`B`)**).
2. A dedicated **Mask Brush** bar appears above the canvas with brush size, hardness, and opacity/erase controls.
3. Paint to hide or reveal parts of the layer (for example, making SFX tuck cleanly behind a character's arm or hair).
4. Click **Done** when finished editing the mask.

---

## Step 4: Organize Layers, Guides, and Images

- **Import Image Layer**: Click **Import Image** (or drag and drop `PNG`, `JPG`, `JPEG`, or `WebP` files onto the canvas) to add overlays, redraw patches, or custom SFX art as movable layers.
- **Adjustment / Effect Layers**: Click **New Effect Layer** in the left panel to add non-destructive adjustment layers (such as brightness).
- **Groups**: Select multiple layers and click **Group Selected Layers** to organize related elements into nested folders.
- **Rulers, Guides & Grid**: Toggle **Grid**, **Rulers**, and **Guides** in the toolbar. Drag directly from the top or left pixel ruler—or use the **Add Guide Line (`G`)** tool—to place alignment guides.

---

## Step 5: Save & Render the Edited Page

1. **Autosave & Manual Save**: Editor documents autosave to SQLite automatically and flush before switching pages or tabs. You can also click **Save\*** at any time to save immediately.
2. **Render Edited Page**: Click **Render Edited Page** in the top-right toolbar to flatten the PixiJS canvas (excluding guides, grid, and selection handles) and save it as the page's edited output image.
   - Once rendered, the page shows as **Edited** in [Page Manager](Page-Manager) and becomes visible when **Prefer Edited** is enabled in [Reading & Preview](Reading-and-Preview).
3. Update the **Page Status** dropdown in the top-right toolbar to track progress.

> **Tip:** You do not need to click **Render Edited Page** on every page just to export a chapter—the chapter **Export** modal's **PixiJS Editor Composite** pipeline renders directly from every page's saved PixiJS editor document automatically!

---

## Keyboard Shortcuts & Tools Reference

| Tool / Action | Shortcut |
| --- | --- |
| **Select & Transform** | `V` |
| **Pan** | `H` (or hold `Space` + drag) |
| **Text Box Tool** | `T` |
| **Perspective Transform Tool** | `P` |
| **Curved Text Path Tool** | `C` |
| **Mask Brush** | `B` |
| **Add Guide Line** | `G` |
| **Zoom Tool** | `Z` |
| **Original Image Preview** | `O` (`Esc` to exit) |
| **Undo / Redo** | `Ctrl+Z` / `Ctrl+Shift+Z` |
| **Duplicate Selected** | `Ctrl+D` |
| **Delete Selected** | `Del` / `Backspace` |
| **Nudge Selected Layer** | Arrow keys (hold `Shift` for larger step) |
| **Fit to Viewport / 100%** | `Ctrl+0` / `Ctrl+1` |

---

## Expected Results

- Your page layers, typography, curves, perspective warps, and layer masks are saved non-destructively in SQLite.
- Clicking **Render Edited Page** produces a clean, flattened edited image visible in Page Manager and Reading / Preview.

## Limitations

- **WebGL required**: Because the editor uses PixiJS v8, browsers with hardware acceleration / WebGL disabled may fail to mount the canvas or perform slowly.
- **Background removed via Storage Cleanup**: If a page's background image was permanently removed via Storage Cleanup, the editor displays a warning banner, keeps all text layers, fonts, styling, and padding intact and editable, and lets you switch to **Approved Clean** if one still exists.

---

## Related Tutorials

- **[Cleaning](Cleaning)**
- **[Translation](Translation)**
- **[Reading & Preview](Reading-and-Preview)**
- **[Page Manager](Page-Manager)**
