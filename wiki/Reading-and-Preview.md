# Reading & Preview

## Purpose

**Reading / Preview** lets you inspect and proofread an entire chapter the way a reader will experience it—either page-by-page or as a continuous vertical webtoon scroll—while jumping directly back to **Translation** or **Image Editing** whenever you spot a typo or layout issue.

## Prerequisites

- At least one page imported into your chapter (see [Page Manager](Page-Manager)).
- To preview typeset results, render pages with **Render Edited Page** inside [Image Editing](Image-Editing) first (otherwise, Reading / Preview automatically falls back to showing the Original page image).

---

## Step 1: Choose Reading Layout Mode

1. Open the **Reading / Preview** tab in the chapter header.
2. In the top-left toolbar, pick your layout mode:
   - **Single Page** *(default for Right-to-Left and Left-to-Right projects)* — Displays one page at a time with subtle bottom **Prev** / **Next** corner buttons.
   - **Vertical Scroll** *(default for Vertical / Webtoon projects)* — Stacks all chapter pages continuously in a single scrollable column.

---

## Step 2: Adjust Zoom and Fit Controls

Use the center toolbar controls (or keyboard shortcuts) to inspect typography at reading size or close up:

- **Fit Page (`0`)**: Fits the entire page inside the viewport (Single Page mode).
- **Fit Width**: Scales pages to match the reader column width (up to 960 px in Single Page mode, 820 px in Vertical Scroll mode).
- **100%**: Displays at 100% baseline width.
- **Zoom Out (`-`) / Zoom In (`+` or `=`)**: Steps custom zoom between **30%** and **250%** in 15% increments.

---

## Step 3: Compare Original vs. Edited Pages

1. Click **Prefer Edited** in the top-right toolbar to toggle between:
   - **Prefer Edited (ON)** — Displays each page's rendered **Edited** output whenever available, automatically falling back to **Original** for pages that have not been rendered yet.
   - **Prefer Edited (OFF)** — Displays the **Original** raw artwork for every page so you can verify pacing, artwork continuity, or translation fidelity.
2. Check the bottom status bar (`Showing Edited` or `Showing Original`) or the right-side **Pages** panel to see which version is active on the current page.

---

## Step 4: Navigate & Jump to Fixes

- **Keyboard Navigation (Single Page mode)**:
  - In **Left-to-Right (LTR)** projects: **`→`** advances to the next page and **`←`** goes to the previous page.
  - In **Right-to-Left (RTL)** manga projects: **`←`** advances to the next page and **`→`** goes to the previous page, matching natural manga reading flow.
- **Right-Side Pages Panel**: Click the panel toggle icon in the top-right toolbar to show or hide the collapsible **Pages** sidebar. Clicking any thumbnail jumps directly to that page (and smoothly scrolls to it in Vertical Scroll mode).
- **Quick Edit Jumps**: Spot an issue while proofreading? Click **Edit Page** in the top toolbar—or **Translate** / **Typeset** in the right-side page info box—to jump straight to that exact page in [Translation](Translation) or [Image Editing](Image-Editing).

---

## Keyboard Shortcuts

| Shortcut | Action |
| --- | --- |
| `←` / `→` | Previous / Next page in **Single Page** mode (automatically respects RTL vs. LTR project reading direction) |
| `+` or `=` | Zoom in (+15%, up to 250%) |
| `-` | Zoom out (−15%, down to 30%) |
| `0` | Reset to **Fit Page** |

---

## Expected Results

- You can review full-chapter flow, dialogue pacing, and visual consistency rapidly before final export.
- Any page whose image was removed via Storage Cleanup displays a clear placeholder reminding you that all translations, text layers, fonts, and styling remain preserved, with direct buttons to open Translation or Image Editing.

## Limitations

- **Edited preview requires rendered pages**: Reading / Preview displays saved `edited` page renders rather than running a live PixiJS canvas for every page. If you edited layers in [Image Editing](Image-Editing) without clicking **Render Edited Page**, Reading / Preview will show the previous edited render or the Original image until you render the page.
- **No two-page spread pairing**: Single Page mode renders one page at a time. To view or export two manga pages side-by-side as a spread, combine them using **Merge** in [Page Manager](Page-Manager).

---

## Related Tutorials

- **[Image Editing](Image-Editing)**
- **[Page Manager](Page-Manager)**
- **[Chapter Workflow](Chapter-Workflow)**
