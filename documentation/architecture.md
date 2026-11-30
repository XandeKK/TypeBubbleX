# TypeBubbleX — Phase 1 Architecture

## Overview

TypeBubbleX is structured as a decoupled full-stack TypeScript application with strict separation between the React frontend (`client/`), the Node.js/Express backend (`server/`), shared domain contracts (`shared/`), local persistence (`data/`), and technical documentation (`documentation/`).

## Directory Responsibilities

- `client/` — React + TypeScript + Vite desktop-style application UI.
  - `client/src/api/` — Centralized HTTP client (`httpClient.ts`) using relative `/api` paths (zero hardcoded localhost URLs).
  - `client/src/services/` — `IDataService` abstraction (`dataService.ts`) and HTTP adapter (`httpDataService.ts`).
  - `client/src/components/` — Modular layout, project management, storage/backup, and settings views.
- `server/` — Express REST API, business services, SQLite repositories, and filesystem managers.
  - `server/config/` — Environment and directory resolution (`env.ts`).
  - `server/db/` — `better-sqlite3` connection singleton, WAL/FK pragmas, transaction helper, and versioned SQL migrations.
  - `server/repositories/` — Pure SQLite queries completely decoupled from Express `Request`/`Response` objects.
  - `server/services/` — Domain orchestration (`ProjectService`, `ChapterService`, `FileStorageService`, `BackupService`, `SettingsService`).
  - `server/controllers/` & `server/routes/` — HTTP request validation (`zod`), response formatting, and centralized error handling.
- `shared/` — Framework-agnostic TypeScript types and domain constants imported by both `client/` and `server/`.
- `data/` — Local runtime persistence root:
  - `data/db/typebubblex.sqlite` — Primary SQLite database.
  - `data/storage/projects/<projectId>/` — Per-project `original_pages`, `edited_pages`, `reference_images`, `fonts`, and `exports`.
  - `data/storage/fonts/`, `reference_images/`, `exports/`, `temp/` — Shared global asset directories.
  - `data/backups/` — Online SQLite snapshots.

## Tauri 2 Compatibility Strategy

1. **Frontend Independence**: React components depend only on `IDataService` (`client/src/services/dataService.ts`), never on `fetch` directly or Node.js modules.
2. **Backend Isolation**: Repositories have zero dependency on Express HTTP primitives and can be invoked directly by a Node.js sidecar, an IPC bridge, or replaced by Rust/Tauri commands.
3. **No Hardcoded Hosts**: All API requests use relative `/api/*` paths (with optional `VITE_API_BASE_URL` override for sidecar mode).

## PixiJS v8 Image Editor Core (`client/src/editor/`)

The Image Editing workspace isolates PixiJS v8 rendering logic from React UI components via a modular engine:
- `EditorDocument` — Independent serializable document model (layers, transforms, grid, guides, viewport metadata).
- `EditorEngine` — Central orchestrator exposing reactive snapshots to React via `useSyncExternalStore`.
- `SceneManager` — Diffs and renders `EditorDocument` layers (image, rich text / `PerspectiveMesh`, effect & GPU motion blur filters, `AlphaMask` sprites, groups), grids, guides, Bezier/perspective/brush overlays on PixiJS.
- `RichTextRenderer` — Renders solid, linear/radial gradient, procedural/image pattern fills, vertical manga RTL columns, curved cubic Bezier text, and multi-layer outside/center/inside outlines to crisp GPU textures.
- `MotionBlurFilter` — Custom PixiJS v8 GLSL 300 es directional/bidirectional motion blur shader filter.
- `MaskRenderer` — Generates red-channel `AlphaMask` textures from vector shapes and quadratic-smoothed soft/hard Brush & Eraser strokes plus ruby-lith editing overlays.
- `FontRegistry` — Manages browser `FontFace` registration synchronized with SQLite `/api/fonts` library state.
- `LayerManager`, `SelectionManager`, `TransformManager`, `ToolManager`, `InputManager`, `HistoryManager` (command-based undo/redo), `AssetManager` (texture/image caching & pruning), and `RendererManager` (on-demand rendering + PNG extraction).
