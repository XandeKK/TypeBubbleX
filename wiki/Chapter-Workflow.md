# Chapter Workflow

## Purpose

This guide explains how the six chapter workspace sections connect into one cohesive localization workflow—from importing raw pages to exporting finished chapters.

## Prerequisites

- At least one work and chapter created in **Work Manager** (see [Getting Started](Getting-Started)).

---

## The Unified Chapter Workspace

When you open any chapter, the top header stays fixed across all tools and gives you:

- **Breadcrumb & Context**: Back button to your work, chapter number and title, total page count, and series reading direction.
- **Live Save Status**: Shows when page order, translations, or PixiJS editor documents are saving, saved, or have unsaved edits.
- **Chapter Status Selector**: Track chapter progress directly from the header.
- **Chapter-Level Actions**:
  - **Import** — Open the page importer (you can also drag and drop image files onto the chapter workspace outside of Image Editing).
  - **Merge** — Combine 2 or more pages horizontally or vertically (appears when the chapter has at least 2 pages).
  - **Export** — Batch render and export chapter pages as PNG, WebP, or JPEG (appears when the chapter has at least 1 page).
  - **Storage** — Open **Chapter Storage Cleanup** to reclaim disk space for this chapter only while preserving translations and typesetting layers.
  - **Edit** — Update chapter metadata (number, title, notes, etc.).
- **6-Tab Section Navigation Strip**: Switch freely between **Page Manager**, **Cleaning**, **Translation**, **Image Editing**, **Reading / Preview**, and **Stitch & Split**. Your currently selected page is preserved across tabs.

---

## Recommended End-to-End Production Flow

You can use the six sections in any order, or skip steps you do not need (for example, importing externally cleaned pages or skipping Stitch & Split on standard manga pages). A typical full chapter follows these steps:

```text
1. Page Manager     → Import raw pages, reorder, or merge double-page spreads
        ↓
2. Stitch & Split   → (Optional, webtoons/manhwa) Stitch raw slices & split into clean page heights
        ↓
3. Cleaning         → Detect/segment text, refine masks, inpaint or flat-fill, approve Clean Versions
        ↓
4. Translation      → Detect bubbles/text, run local OCR, review source text, translate, sync to editor
        ↓
5. Image Editing    → Switch background to Approved Clean, style synced text layers, render edited pages
        ↓
6. Reading / Preview → Proofread full chapter (Single Page or Vertical Scroll)
        ↓
   Chapter Export   → Batch render final PNG / WebP / JPEG files (ZIP, Workspace Exports, or Local Folder)
```

---

## Step-by-Step Overview

### Step 1: Prepare Pages in [Page Manager](Page-Manager)
- Import raw page images (`PNG`, `JPG`, `JPEG`, `WebP`) via file picker, folder selection, or drag-and-drop.
- Drag thumbnails to fix page order, merge double-page spreads if needed, or import externally cleaned pages via **Import Cleaned**.

### Step 2: Re-Slice Long Strips in [Stitch & Split](Stitch-and-Split) *(Optional)*
- For webtoons or manhwa split awkwardly across speech bubbles, stitch pages into one continuous vertical strip, place horizontal cut lines between panels, and generate cleanly sliced chapter pages.

### Step 3: Clean Pages in [Cleaning](Cleaning)
- Run **Segment Text & Layout** (single page or batch across the chapter), refine the mask with Brush, Straight-Line, or Magic Wand tools, and run **LaMa**, **AOT**, or **Flat-Background Fill**.
- Inspect **Original vs. Clean** side-by-side and click **Approve Clean Version** so the cleaned image becomes available to the Image Editor.

### Step 4: Extract & Translate Text in [Translation](Translation)
- Use **Detect Bubbles** or **Detect Text** (or draw manual regions), run local **Manga OCR** or **PaddleOCR**, and verify/correct the extracted source text (raw OCR is always preserved).
- Write your translations with live **Characters**, **Locations**, and **Glossary** reference highlighting, then click **Sync to Editor** to generate editable PixiJS text layers positioned over each bubble.

### Step 5: Typeset in [Image Editing](Image-Editing)
- Switch the locked page background to **Clean** (when an Approved Clean version exists) without disturbing your text layers.
- Adjust fonts, padding, outlines, gradients, curves, perspective, or layer masks, then click **Render Edited Page** to save the flattened edited preview for that page.

### Step 6: Proofread in [Reading & Preview](Reading-and-Preview) & Export
- Open **Reading / Preview**, enable **Prefer Edited**, and read through the chapter in **Single Page** or **Vertical Scroll** mode.
- Click **Export** in the chapter header to batch-render all or selected pages through the **PixiJS Editor Composite** pipeline (excluding all guides, grids, and editing overlays) into a downloadable `.zip`, your local workspace exports folder, or a picked local folder.

---

## How Non-Destructive Data Safety Works

| Layer / File Type | Stored Independently? | Overwrites Original? |
| --- | --- | --- |
| **Original Page Image** | Yes (exact uploaded bytes preserved) | Never modified by cleaning, OCR, or editing |
| **Cleaning Masks & Clean Versions** | Yes (multiple versions kept until approved/rejected) | Never overwrites Original |
| **Raw OCR vs. Corrected Source Text** | Yes (two separate fields per text region) | Human edits never erase raw OCR output |
| **PixiJS Editor Document** | Yes (saved in SQLite with autosave) | Non-destructive vector/layer stack above locked background |
| **Rendered Edited Output** | Yes (separate edited asset per page) | Never overwrites Original or Clean |

> **Warning — Explicit Destructive Actions:** While everyday editing is non-destructive, a few actions **permanently delete files from disk** when you explicitly opt in and confirm:
> - **Replace & permanently delete original source images** inside **Merge** or **Stitch & Split**.
> - **Permanent delete** inside **Recover Assets** in Page Manager.
> - **Chapter Storage Cleanup** (`Storage` button in header) and project-wide **Storage Cleanup** (note: both preserve translations, text boxes, fonts, and styling).
> - **Delete Work** in Work Manager.

---

## Related Tutorials

- **[Page Manager](Page-Manager)**
- **[Cleaning](Cleaning)**
- **[Translation](Translation)**
- **[Image Editing](Image-Editing)**
- **[Reading & Preview](Reading-and-Preview)**
- **[Stitch & Split](Stitch-and-Split)**
