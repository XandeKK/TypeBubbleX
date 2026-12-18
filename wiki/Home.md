# TypeBubbleX Documentation & Tutorials

Welcome to the **TypeBubbleX** Wiki. TypeBubbleX is a local-first, browser-based studio for **manga, manhwa, manhua, and webtoon** scanlation, image cleaning, OCR, translation tracking, and typesetting.

Everything runs on your own machine using Node.js, SQLite, and `onnxruntime-node`—no Python setup and no mandatory cloud accounts. Your original page images, masks, cleaned outputs, translations, fonts, and project backups remain stored locally on your computer.

---

## Quick Navigation

### Setup & Onboarding
- **[System Requirements](System-Requirements)** — Hardware, Node.js version, browser, disk space, and optional GPU requirements.
- **[Installation](Installation)** — Step-by-step setup, optional `.env` configuration, and starting TypeBubbleX in development, production, or CUDA mode.
- **[Getting Started](Getting-Started)** — Create your first work, set up series references (Characters, Locations, Glossary), import fonts, and navigate the app.

### Chapter Production Tutorials
- **[Chapter Workflow](Chapter-Workflow)** — How the six unified chapter tools fit together from raw pages to final export.
- **[Page Manager](Page-Manager)** — Import pages, reorder by drag-and-drop, merge spreads, recover removed assets, and export chapters.
- **[Cleaning](Cleaning)** — Run AI text/layout segmentation, refine masks with brush/line/Magic Wand tools, inpaint or flat-fill, compare Original vs. Clean, and approve clean pages.
- **[Translation](Translation)** — Detect speech bubbles or draw regions, run local Manga OCR or PaddleOCR, review source text, write manual translations, assign speakers, and sync to the editor.
- **[Image Editing](Image-Editing)** — Typeset on the PixiJS v8 canvas with custom fonts, outlines, gradients, curved text, perspective warp, layer masks, and background switching.
- **[Reading & Preview](Reading-and-Preview)** — Proofread chapters in Single Page or Vertical Scroll layouts and toggle between Original and Edited pages.
- **[Stitch & Split](Stitch-and-Split)** — Stitch pages into a continuous vertical strip or import tall strips, place cut lines, and generate clean chapter pages.

### Local AI Models
- **[AI Models](AI-Models)** — Overview of all 15 catalog models (detection, segmentation, inpainting, OCR), built-in Flat-Background Fill, and hardware trade-offs.
- **[Model Installation and Management](Model-Installation-and-Management)** — Download, pause/resume, verify, activate, switch, and remove models from Settings, Cleaning, or Translation.

### Reference, Support & Licensing
- **[Troubleshooting](Troubleshooting)** — Fixes for model installation errors, CUDA/cuDNN issues, port conflicts, CORS errors, and interrupted jobs.
- **[FAQ](FAQ)** — Answers to common questions about privacy, data storage, translation scope, backups, and performance.
- **[Third-Party Licenses and Model Notices](Third-Party-Licenses-and-Model-Notices)** — TypeBubbleX's MIT License, third-party package/font licenses, and upstream AI model terms (including Manga109 academic-use terms).

---

## Core Design Principles

Understanding three behaviors up front will save you time across every tutorial:

1. **Non-destructive by default**: Original imported page images are kept separately from segmentation masks, cleaned page versions, and flattened edited outputs. Removing a page from a chapter sequence keeps the underlying image file recoverable until you explicitly delete it permanently.
2. **Explicit AI model downloads**: TypeBubbleX never downloads AI weights automatically in the background. You choose which models to install, and every download is verified with a SHA-256 checksum before activation.
3. **Human-driven translation**: TypeBubbleX provides local OCR to extract source text and tools to keep character names, locations, and glossary terms consistent. It does **not** include built-in machine translation or cloud LLM translation.

---

## Where to Go First

- **New to TypeBubbleX?** Start with **[System Requirements](System-Requirements)** → **[Installation](Installation)** → **[Getting Started](Getting-Started)**.
- **Already running locally?** Jump to **[Chapter Workflow](Chapter-Workflow)** or **[Model Installation and Management](Model-Installation-and-Management)**.
