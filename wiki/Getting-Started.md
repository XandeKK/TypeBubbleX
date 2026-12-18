# Getting Started

## Purpose

This guide walks you through your first session in TypeBubbleX: navigating the interface, creating your first work (series), organizing series-level references, importing custom fonts, and opening your first chapter.

## Prerequisites

- TypeBubbleX is installed and running locally at **`http://localhost:3000`** (see [Installation](Installation)).
- A folder of sample manga, manhwa, manhua, or webtoon page images (`PNG`, `JPG`, `JPEG`, or `WebP`) ready to test.
- Optional: any custom font files (`.ttf`, `.otf`, `.woff`, `.woff2`, or `.zip` packs) you plan to use for typesetting.

---

## 1. Understand the Main Interface

When you open `http://localhost:3000`, the left sidebar organizes the application into four top-level sections:

| Sidebar Section | What It Does |
| --- | --- |
| **Work Manager** | Browse, search, create, edit, duplicate, archive, or delete your series (works) in Grid or List view. |
| **Font Manager** | Import local font files or `.zip` font packs, organize them into categories, mark favorites, and inspect where fonts are used. |
| **Storage & Backups** | View disk usage, run project-wide storage cleanup, create/restore `.zip` project or full-workspace backups, and manage SQLite database snapshots. |
| **Settings** | Set default languages/reading direction, configure AI execution providers (`CPU`, `CUDA`, `DirectML`, `CoreML`), inspect runtime diagnostics, and download AI models. |

> **Tip:** Your active chapter workspace stays mounted in the background when you switch to **Font Manager**, **Storage & Backups**, or **Settings**. Use the return button in the top toolbar or the **Ch. X Workspace** link in the sidebar to jump right back without losing your place.

---

## 2. Create Your First Work (Series)

1. In **Work Manager**, click the button to create a new work.
2. Fill in the series details:
   - **Title** (required)
   - **Format / Type**, **Reading Direction** (e.g., Right-to-Left for manga, Left-to-Right for Western comics, or Vertical for webtoons)
   - **Source Language** and **Target Language**
   - Optional metadata such as **Author**, **Genre**, **Description**, **Status**, and a **Cover Image**.
3. Confirm to create the work. TypeBubbleX opens the new project automatically.

Inside an open project, the sidebar displays four project tabs:
- **Chapters** — Create, edit, and open chapters for production.
- **Characters** — Track character names, original names, aliases, notes, and reference images (also used for speaker attribution in Translation).
- **Locations** — Store recurring place names, original names, alternative names, and notes.
- **Glossary** — Maintain series-specific terminology pairs (source term → translated term + definitions). Terms added here are highlighted automatically in the [Translation](Translation) workspace.

---

## 3. Configure Defaults and Fonts (Recommended)

Before starting a full chapter, take two minutes to set your defaults:

1. Open **Settings** from the left sidebar.
2. Under **Workspace & Project Defaults**, set your preferred:
   - **Default Source Language** and **Default Target Language**
   - **Default Reading Direction**
   - **Default Export Format** (`PNG`, `WebP`, or `JPEG`)
   - **Automatic startup database backup** (optional: creates a SQLite snapshot in `data/backups` whenever the server starts)
3. Click **Save** to persist your preferences to SQLite.
4. Open **Font Manager** to import your lettering fonts (`.ttf`, `.otf`, `.woff`, `.woff2`, or `.zip` archives). Once imported, they appear immediately inside the [Image Editing](Image-Editing) canvas.

---

## 4. Create and Open Your First Chapter

1. Return to your work and select **Chapters**.
2. Click to create a new chapter, entering a **Chapter Number** and **Title**.
3. Click the chapter to open the **Chapter Workspace**.
4. You will land in **Page Manager**. Click **Import Pages** (or drag and drop image files onto the chapter workspace) to load your raw pages.

---

## Expected Results

By the end of this walkthrough, you have:
- A created work with matching reading direction and language defaults.
- Optional Characters, Locations, Glossary entries, and custom fonts ready for use.
- An open chapter containing your imported raw pages.

## Limitations to Keep in Mind

- TypeBubbleX is a **single-user local workstation** backed by SQLite. Do not point two separate server processes at the same `TYPEBUBBLEX_DATA_DIR` simultaneously.
- No AI models are pre-installed. You can manage pages, edit masks manually, run Flat-Background Fill, write translations manually, and typeset right away—or install local AI models on demand whenever you want automated detection, inpainting, or OCR.

---

## Next Steps

- Learn the full 6-step production flow in **[Chapter Workflow](Chapter-Workflow)**.
- Set up local AI models in **[Model Installation and Management](Model-Installation-and-Management)**.
- Dive straight into organizing pages in **[Page Manager](Page-Manager)**.
