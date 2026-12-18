# Installation

## Purpose

This guide explains how to install TypeBubbleX on your computer, configure optional environment variables, and start the server in development, production, or NVIDIA CUDA mode.

## Prerequisites

- Review **[System Requirements](System-Requirements)** first.
- **Node.js `v22.0.0` or newer** and **`npm`** installed. Verify with:
  ```bash
  node -v
  npm -v
  ```
- **Git** installed (to clone the repository), or a downloaded source archive of TypeBubbleX.
- Standard native build tools if prebuilt binaries are unavailable on your platform for `better-sqlite3`, `sharp`, or `onnxruntime-node`.

---

## Step 1: Clone the Repository and Install Dependencies

1. Clone the repository and move into the project folder:
   ```bash
   git clone <repository-url> typebubblex
   cd typebubblex
   ```
2. Install all frontend and backend dependencies:
   ```bash
   npm install
   ```

> **Note:** `npm install` installs the application runtime, including `onnxruntime-node`, `better-sqlite3`, and `sharp`. It does **not** download any AI model weights.

---

## Step 2: Configure Environment Variables (Optional)

TypeBubbleX works out of the box with zero configuration, storing all data in `./data/` and serving on `http://localhost:3000`.

If you want to customize the port, bind address, or data directory:

1. Copy `.env.example` to `.env`:
   ```bash
   cp .env.example .env
   ```
   *(On Windows PowerShell: `Copy-Item .env.example .env`)*
2. Edit `.env` with any settings you need:

| Variable | Default | Purpose |
| --- | --- | --- |
| `HOST` | `0.0.0.0` | Network interface to bind to. Set `127.0.0.1` to restrict access strictly to your local machine. |
| `PORT` | `3000` | Port serving both the web UI and the REST API. |
| `CORS_ALLOWED_ORIGINS` | *(unset)* | Comma-separated list of extra allowed browser origins when accessing from a custom LAN or proxy origin. Loopback origins (`localhost`, `127.0.0.1`, `[::1]`) are allowed by default. |
| `TYPEBUBBLEX_DATA_DIR` | `data` | Root directory where SQLite databases, project images, fonts, backups, and downloaded AI models are stored. |
| `TYPEBUBBLEX_DB_FILE` | `db/typebubblex.sqlite` | SQLite database file path relative to `TYPEBUBBLEX_DATA_DIR`. |
| `TYPEBUBBLEX_CUDA_LIB_DIR` | *(unset)* | Optional directory path(s) to local NVIDIA CUDA / cuDNN 9.x shared libraries. |
| `NODE_ENV` | `development` | Server runtime mode (`development` or `production`). |
| `API_ONLY` | *(unset)* | Set to `true` to run only the Express API without Vite middleware. |
| `VITE_API_BASE_URL` | *(unset)* | Optional API URL if serving the frontend separately. |
| `DISABLE_HMR` | *(unset)* | Set to `true` to disable Vite file watching / HMR in dev mode. |

---

## Step 3: Initialize the Database (Optional)

TypeBubbleX automatically creates storage directories and applies all SQLite schema migrations when the server starts. If you prefer to run migrations manually beforehand:

```bash
npm run db:migrate
```

---

## Step 4: Start TypeBubbleX

Choose the startup mode that fits your setup:

### Standard Development Mode (Recommended for Local Use)

```bash
npm run dev
```

This launches the unified Node.js server (`server.ts`) serving both the API and React frontend on **`http://localhost:3000`**.

### Production Build & Start

For faster page loads without Vite dev overhead:

```bash
npm run build
npm start
```

### Starting with NVIDIA CUDA GPU Support

Before enabling `cuda` in Settings, verify that your local GPU driver, CUDA Toolkit, and cuDNN 9.x libraries are detected:

```bash
npm run gpu:check
```

Then start TypeBubbleX through the CUDA launcher wrapper, which automatically discovers local CUDA/cuDNN library paths (and creates user-local cuDNN symlink bridges on Linux when needed):

```bash
# Development mode with CUDA library discovery
npm run dev:cuda

# Production mode with CUDA library discovery (after npm run build)
npm run start:cuda
```

---

## Step 5: Open the Application

Open **`http://localhost:3000`** (or your custom `PORT`) in a modern web browser.

---

## Useful Maintenance Commands

| Command | What It Does |
| --- | --- |
| `npm run db:backup` | Creates a manual SQLite backup snapshot in `<TYPEBUBBLEX_DATA_DIR>/backups/`. |
| `npm run gpu:check` | Prints detailed NVIDIA GPU, CUDA, and cuDNN 9.x diagnostic results. |
| `npm run lint` | Runs TypeScript type checking (`tsc --noEmit`). |
| `npm run build` | Builds the production frontend bundle into `dist/`. |
| `npm run clean` | Removes compiled `dist/` build output. |

---

## Expected Results

- The terminal confirms the server is listening on port `3000` (or your configured `PORT`).
- Navigating to `http://localhost:3000` loads the **Work Manager** screen without errors.
- A local `data/` directory (or your `TYPEBUBBLEX_DATA_DIR`) is created containing `db/typebubblex.sqlite` and structured asset folders.

## Limitations & Important Notes

- **No standalone desktop installer**: TypeBubbleX runs as a local Node.js server accessed through your browser; native Electron/Tauri installers are not provided.
- **No Python required**: Do not install Python or PyTorch for TypeBubbleX—all AI inference runs natively through `onnxruntime-node`.
- **Upgrading**: Before updating TypeBubbleX to a newer version, run `npm run db:backup` or create a workspace backup in **Storage & Backups**.

---

## Related Guides

- **[System Requirements](System-Requirements)**
- **[Getting Started](Getting-Started)**
- **[Model Installation and Management](Model-Installation-and-Management)**
- **[Troubleshooting](Troubleshooting)**
