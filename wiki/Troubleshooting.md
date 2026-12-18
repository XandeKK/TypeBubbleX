# Troubleshooting

This guide helps you diagnose and fix common setup, runtime, AI model, GPU, and browser issues in TypeBubbleX.

## Purpose

Use the symptom sections below to identify the root cause quickly and apply the verified fix without risking your project data.

---

## 1. AI Model Is Not Installed or Unavailable

**Symptom:** Clicking **Segment Text & Layout**, **Run Inpainting**, **Detect Bubbles**, **Detect Text**, or **Run OCR** reports that a required model is missing or unavailable.

**Cause:** TypeBubbleX never auto-downloads AI models on startup.

**Fix:**
1. Open **Settings → Download Models** (or open the inline selector in **Cleaning** or **Translation → Models**).
2. Download the required model for your task (for example, **Koharu RF-DETR Seg 2XL** for segmentation/bubble detection, **LaMa** or **AOT** for neural inpainting, or **Manga OCR** / a **PaddleOCR Recognition Pack** for OCR).
3. Activate the installed model.
4. For custom YOLO weights, confirm the file exists under `data/models/` and click **Validate Model Paths** in **Settings**.

---

## 2. NVIDIA CUDA GPU Initialization Fails

**Symptom:** Selecting **NVIDIA CUDA GPU (Strict)** in **Settings** fails during inference or diagnostics instead of accelerating jobs.

**Cause:** TypeBubbleX enforces a **strict GPU policy** with no silent CPU fallback. Common causes are:
- Launching with `npm run dev` or `npm run start` instead of the CUDA wrapper scripts on Linux/Windows.
- Missing **CUDA 12.x** runtime or **cuDNN 9.x** libraries (`cudart` / `cudnn` / `libcudnn.so` on Linux).
- Non-NVIDIA GPU or outdated NVIDIA driver.

**Fix:**
1. Run the built-in diagnostic command from the repository root:
   ```bash
   npm run gpu:check
   ```
   You can also click **Inspect ONNX Runtime** in **Settings** to view live CUDA diagnostics (GPU name, CUDA EP binary, `cudart`/`cudnn` status, `Conv.0` probe, and recommendations).
2. Launch TypeBubbleX using the CUDA-aware scripts so library paths are configured automatically:
   ```bash
   npm run dev:cuda
   # or for production builds:
   npm run start:cuda
   ```
3. If your CUDA/cuDNN libraries are installed in a non-standard folder, set `TYPEBUBBLEX_CUDA_LIB_DIR` in your `.env` file to that directory and restart the server.
4. If your machine does not have a supported CUDA 12.x + cuDNN 9.x setup, switch **Execution Provider** back to **CPU** in **Settings** and save.

---

## 3. Port 3000 Already in Use (`EADDRINUSE`)

**Symptom:** The server fails to start with an `EADDRINUSE` error on port `3000`.

**Cause:** Another local service or an older TypeBubbleX terminal process is already bound to port `3000`.

**Fix:**
1. Stop the conflicting process, **or** set a different port in `.env`:
   ```env
   PORT=3001
   ```
2. Restart the server and open `http://localhost:3001` in your browser.

---

## 4. Browser Requests Blocked by CORS

**Symptom:** API calls fail in the browser console with a CORS policy error when accessing TypeBubbleX from a custom hostname or LAN URL.

**Cause:** By default, the server allows requests from `http://localhost:3000` and `http://127.0.0.1:3000` (configured via `CORS_ALLOWED_ORIGINS`).

**Fix:**
1. Add your frontend origin to `.env` as a comma-separated list:
   ```env
   CORS_ALLOWED_ORIGINS=http://localhost:3000,http://127.0.0.1:3000,http://192.168.1.20:3000
   ```
2. Restart the TypeBubbleX server.

---

## 5. Native Dependency Installation Errors (`better-sqlite3`, `sharp`, `onnxruntime-node`)

**Symptom:** `npm install` fails while compiling or loading native binaries, or the server crashes on startup with a native module ABI error.

**Cause:** Unsupported Node.js version (older than Node 22) or missing platform build tools.

**Fix:**
1. Check your Node.js version:
   ```bash
   node -v
   ```
   TypeBubbleX requires **Node.js `>=22.0.0`**. Upgrade Node.js if needed.
2. Reinstall dependencies cleanly after switching Node versions:
   ```bash
   npm install
   ```
3. On Linux, ensure standard C++ build tools (`build-essential`, `python3` for `node-gyp` if prebuilds are unavailable) are installed. On Windows, install the Visual Studio C++ Build Tools if prebuilt binaries cannot be downloaded.

---

## 6. Model Download Fails or Reports Corrupted / Checksum Failed

**Symptom:** A model card displays **Download failed**, **Corrupted / Checksum Failed**, or **Incompatible Graph**.

**Cause:** Interrupted network connection, corporate proxy/firewall blocking HuggingFace LFS hosts, or a truncated file on disk.

**Fix:**
1. Click **Retry** (or **Re-download**) on the model card.
2. If you paused a download and want to start completely fresh, click the **X** (**Cancel download**) button to remove `.part` files, then click **Download** again.
3. Ensure outbound HTTPS access is allowed to `huggingface.co`, `hf.co`, `cas-bridge.xethub.hf.co`, and `cdn-lfs*.huggingface.co` / `cdn-lfs*.hf.co`.
4. Expand **Technical details** and click **Validate ONNX** to confirm **ONNX Validated** and **SHA-256: Verified**.

---

## 7. Cleaning or OCR Jobs Marked `failed` After a Server Restart

**Symptom:** A cleaning or batch job that was running when the server closed now shows a `failed` status.

**Cause:** On startup, TypeBubbleX automatically marks interrupted in-flight jobs as `failed` so the job queue never hangs permanently.

**Fix:**
- Simply re-run the detection, inpainting, or OCR action on the affected page(s). Already-completed pages and saved clean versions are preserved.

---

## 8. Image Editing Canvas Blank, Slow, or WebGL Error

**Symptom:** The **Image Editing** tab fails to render the canvas or feels sluggish on high-resolution pages.

**Cause:** The editor uses **PixiJS v8** with WebGL hardware acceleration. Disabled browser hardware acceleration, outdated GPU drivers, or very large uncompressed canvases can affect rendering.

**Fix:**
1. Enable hardware acceleration in your browser settings and restart the browser.
2. Update your graphics drivers.
3. Test in a recent Chromium-based browser (Chrome, Edge, Brave).
4. Close extra heavy tabs if GPU memory is constrained.

---

## 9. Missing Font Banner in Image Editing

**Symptom:** Opening a page in **Image Editing** shows a warning banner listing one or more missing fonts.

**Cause:** A text layer references a custom font that was deleted from **Font Manager** or is not present after moving/restoring files.

**Fix:**
1. Re-upload the font in **Font Manager** (`.ttf`, `.otf`, `.woff`, or `.woff2`), **or**
2. Use the bulk replacement action directly inside the Missing Font banner to reassign affected layers to an installed font.

---

## 10. Missing Background Banner After Storage Cleanup

**Symptom:** A page in **Image Editing** warns that its background asset is missing.

**Cause:** The **Chapter Storage Cleanup** tool was run with an option that deleted original or intermediate clean images, or a file was manually removed from `data/storage/`.

**Fix:**
1. If an alternate image exists (for example, Clean instead of Original), toggle the background source in **Image Editing**.
2. If you removed a page inside **Page Manager**, check **Recover Assets** in **Page Manager** to restore orphaned page files.
3. If files were permanently deleted by cleanup, restore them from a `.zip` backup archive in **Storage & Backups**.

---

## 11. "Pick Local Folder" Export Option Unavailable

**Symptom:** Inside **Page Manager → Export Chapter**, the **Pick Local Folder** destination is disabled or unavailable.

**Cause:** Direct local folder writing relies on the browser File System Access API (`window.showDirectoryPicker`), which is currently supported in Chromium-based desktop browsers (Chrome, Edge, Brave) and not in Firefox or Safari.

**Fix:**
- Use **Download ZIP Archive** or **Save to Workspace Exports** (both work in every browser), or open TypeBubbleX in Chrome/Edge/Brave when exporting directly into a local folder.

---

## 12. Database Integrity Check or Recovery

**Symptom:** You suspect database corruption or want to verify SQLite health.

**Fix:**
1. Open **Storage & Backups** from the sidebar and check the **Integrity Check** card (should show `OK`).
2. Before making risky changes, click **Backup Full Workspace** (creates a SHA-256 verified `.zip` archive) or **Create SQLite Snapshot**.
3. If needed, restore a verified archive or snapshot from **Storage & Backups**—TypeBubbleX automatically creates a pre-restore safety snapshot before replacing your active database.

---

## Related Pages

- [Installation](Installation) — Environment variables, migrations, and launch scripts.
- [System Requirements](System-Requirements) — Supported Node.js, browsers, and GPU requirements.
- [Model Installation and Management](Model-Installation-and-Management) — Verifying and re-downloading models.
- [FAQ](FAQ) — Common questions about storage, backups, and workflow behavior.
