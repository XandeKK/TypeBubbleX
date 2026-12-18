# Frequently Asked Questions (FAQ)

Answers to common questions about how TypeBubbleX works, how your files are stored, and what is supported.

---

## General & Privacy

### Does TypeBubbleX work completely offline?
Yes. TypeBubbleX runs locally on your own machine with an embedded SQLite database and local file storage. You only need an internet connection when you explicitly download AI models from the Model Manager (or when loading the optional Google Fonts stylesheet for UI typography). Once models are downloaded, detection, cleaning, OCR, translation, typesetting, and export all run offline.

### Does TypeBubbleX send my manga pages or translations to any external server?
No. All images, SQLite records, OCR inference, and neural inpainting run locally in Node.js on your machine. Outbound network requests occur only when you explicitly click **Download** on a model in the Model Manager (restricted to allowlisted HuggingFace hosts).

### Do I need Python, Conda, or PyTorch installed?
No. All AI inference (detection, segmentation, inpainting, and OCR) runs natively inside Node.js via **ONNX Runtime (`onnxruntime-node`)**. You only need **Node.js `>=22.0.0`**.

---

## Features & Scope

### Why does TypeBubbleX not include automatic machine translation?
This is an intentional design choice. TypeBubbleX provides local OCR to extract source text accurately, plus character profiles, locations, and glossaries to keep terminology consistent, while keeping all translation writing human-authored.

### Can I use TypeBubbleX without downloading any AI models?
Yes. You can import pages, organize chapters, stitch/split webtoons, clean solid bubbles with built-in **Flat-Background Fill**, draw manual text regions for translation, typeset pages in the **Image Editing** canvas, read previews, and export finished chapters without downloading any AI model.

### Can I import pages that I already cleaned in Photoshop, Clip Studio Paint, or another editor?
Yes. In **Page Manager**, use **Import Cleaned** to attach externally cleaned images directly to existing chapter pages while keeping the original raw pages intact.

### Does TypeBubbleX support vertical webtoons and long-strip manhwa?
Yes. Use the **Stitch & Split** tab to combine multiple source strips, place or adjust cut lines interactively on a virtualized preview canvas, preview the resulting slices, and replace or append chapter pages.

---

## Data Safety, Storage & Backups

### Where are my projects, images, fonts, and models stored?
Everything lives inside `TYPEBUBBLEX_DATA_DIR` (defaults to `./data` in the repository root):
- `data/database/` — SQLite database (`typebubblex.db`)
- `data/storage/` — Organized project/chapter page images (originals, cleaned versions, masks, edited renders)
- `data/fonts/` — Uploaded custom fonts
- `data/exports/` — Chapters saved via **Save to Workspace Exports**
- `data/backups/` — Complete `.zip` backup archives and SQLite snapshots
- `data/models/` — Downloaded ONNX models and dictionaries
- `data/temp/` — Temporary cache files (safe to clear via **Storage & Backups → Clear Temp Cache**)

### Does TypeBubbleX overwrite my original raw pages?
By default, **no**. Cleaning saves new versioned clean outputs, Image Editing renders separate edited images, and **Page Manager** keeps originals intact.

However, a few **explicitly labeled actions are destructive** and require confirmation:
- **Page Manager → Merge Pages → Replace & Delete Originals**
- **Stitch & Split → Delete Original Assets**
- **Page Manager → Chapter Storage Cleanup** (permanently deletes selected original, intermediate, or mask files to reclaim disk space)
- **Storage & Backups → Confirm Full Workspace Restore** or **Overwrite Existing Project**

Always create a backup archive first before using destructive cleanup options.

### What is the difference between a `.zip` Backup Archive and a SQLite Snapshot?
- **Complete Backup Archives (`.zip`)** *(in Storage & Backups or per-project backup)* bundle the SQLite database **and** all images, custom fonts, editor documents, translations, OCR regions, and Long Page Splitter data, with SHA-256 checksum verification. Use `.zip` archives to back up or move work to another computer.
- **SQLite Database Snapshots** back up only the SQLite database file (fast, lightweight rollback point for metadata/translations/editor JSON). They do not include image files or fonts.

Note: Downloaded AI models (`data/models/`) are excluded from `.zip` archives to avoid multi-hundred-megabyte duplicates.

### Can I restore a project backup without overwriting my existing project?
Yes. In **Storage & Backups**, click **Validate & Restore** (or **Import & Validate .zip**). If a project with the same ID already exists, TypeBubbleX detects the conflict and offers **Restore as Copy (Keep Existing)** alongside **Overwrite Existing Project**.

### How can I enable automatic backups on startup?
Open **Settings → Workspace & Project Defaults**, check **Automatic startup database backup**, and click save. TypeBubbleX will save a SQLite snapshot in `data/backups/` each time the server starts.

---

## Hardware & Performance

### Do I need an NVIDIA GPU to run TypeBubbleX?
No. All models run on **CPU** by default. On CPU-only systems, **AOT Manga Inpainting** (~22 MB), **Comic Text & Bubble Detector v4-S INT8** (~10.6 MB), and **Manga OCR Base INT8** (~111 MB) offer much faster turnaround than the larger FP32 models.

If you have an NVIDIA GPU with CUDA 12.x + cuDNN 9.x, you can enable strict CUDA acceleration—see [System Requirements](System-Requirements) and [Troubleshooting](Troubleshooting).

### Can multiple users edit the same TypeBubbleX instance at the same time?
TypeBubbleX is designed as a **single-user local desktop web application** backed by a local SQLite database. It does not include user accounts, authentication, or real-time multi-user conflict resolution.

---

## Licensing

### What license is TypeBubbleX released under? Does it cover the AI models too?
TypeBubbleX's own source code is released under the **MIT License** (`Copyright (c) 2026 XandeKK`). Third-party dependencies, web fonts, and downloaded AI models carry their **own separate licenses**—for example, **Koharu RF-DETR Seg 2XL** weights were fine-tuned on Manga109 under academic-use terms. See [Third-Party Licenses and Model Notices](Third-Party-Licenses-and-Model-Notices) for the complete breakdown.

---

## Related Pages

- [Home](Home) — Wiki index and quick navigation.
- [Getting Started](Getting-Started) — First-time walkthrough.
- [AI Models](AI-Models) — Model comparison and workflow recommendations.
- [Troubleshooting](Troubleshooting) — Solving common issues.
- [Third-Party Licenses and Model Notices](Third-Party-Licenses-and-Model-Notices) — Full licensing reference.
