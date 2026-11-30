# Contributing to TypeBubbleX

Thank you for your interest in contributing to TypeBubbleX! This project is a local-first, browser-based scanlation and typesetting studio built with React, TypeScript, Vite, PixiJS, Express, SQLite, and `onnxruntime-node`.

## Architecture Principles

- **Local-first & Node.js-native**: Keep AI pipelines (cleaning, segmentation, inpainting, OCR) on `onnxruntime-node` and `sharp`. Do not introduce Python runtime dependencies or mandatory cloud APIs.
- **Non-destructive workflows**: Never overwrite original page images, raw OCR outputs, or user translations silently.
- **Explicit model downloads**: Never auto-download ONNX weights on server startup. All downloadable models must use pinned revisions and verified SHA-256 checksums in `server/services/cleaning/modelCatalog.ts` or `server/services/models/unifiedModelCatalog.ts`.
- **Decoupled layers**: Keep React components focused on UI (`client/src/components/`), PixiJS rendering isolated in `client/src/editor/`, HTTP access behind `client/src/api/` and `client/src/services/`, and SQLite queries inside `server/repositories/`.

## Local Development Setup

```bash
npm install
cp .env.example .env   # optional
npm run db:migrate     # optional (runs automatically on server start)
npm run dev            # starts Express API + Vite frontend on http://localhost:3000
```

For local NVIDIA CUDA development, verify your environment first:

```bash
npm run gpu:check
npm run dev:cuda
```

## Verification Before Opening a Pull Request

Run type checking, production build, and relevant isolated verification scripts before submitting changes:

```bash
npm run lint
npm run build
npx tsx server/scripts/verifyPhase7bQa.ts
```

When adding or fixing a subsystem, run the matching `server/scripts/verify*.ts` script(s) using an isolated data directory so your personal projects remain untouched:

```bash
TYPEBUBBLEX_DATA_DIR=/tmp/typebubblex-test npx tsx server/scripts/<script>.ts
```

## Repository Hygiene

Never commit:
- Local SQLite databases (`data/db/*.sqlite*`) or backups (`data/backups/`)
- User projects, artwork, or copyrighted manga pages (`data/storage/`)
- Downloaded model weights (`*.onnx`, `*.part`, `data/models/`)
- `.env` files containing local secrets or machine-specific paths
- Compiled `dist/` build output
