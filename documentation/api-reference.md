# TypeBubbleX — REST API Reference

All responses use a standardized JSON envelope:
- Success: `{ "success": true, "data": ..., "meta": { "timestamp": "..." } }`
- Error: `{ "success": false, "error": { "code": "...", "message": "...", "details": [...] }, "meta": { "timestamp": "..." } }`

## Endpoints

### System, Dashboard & Assets
- `GET /api/health` — SQLite connection, integrity, migration count, and storage status
- `GET /api/dashboard` — Global stats, recent works, works in progress, recent chapters, pending translations/editing queues, completed chapters
- `GET /api/assets/:assetId/file` — Serve stored project image file safely

### Works (Projects)
- `GET /api/projects` — List all works with chapter, page, character, location, glossary, and asset counts
- `GET /api/projects/:id` — Fetch work detail, chapters, and provisioned directory paths
- `POST /api/projects` — Create work in SQLite and provision local directories + default glossary categories
- `PATCH /api/projects/:id` — Update/rename/archive work metadata
- `POST /api/projects/:id/cover` — Upload or replace work cover image (`multipart/form-data`, `file`)
- `POST /api/projects/:id/duplicate` — Transactionally duplicate a work including chapters, pages, translations, characters, locations, glossary, and files
- `DELETE /api/projects/:id` — Delete work from SQLite (cascading all child rows) and remove its local directory tree

### Chapters, Pages, Image Editor & Translations
- `GET /api/projects/:projectId/chapters` — List chapters ordered by `sort_order`
- `GET /api/projects/:projectId/chapters/:chapterId` — Fetch chapter detail with pages & linked assets
- `POST /api/projects/:projectId/chapters` — Create a chapter
- `PATCH /api/projects/:projectId/chapters/:chapterId` — Update chapter metadata/status
- `POST /api/projects/:projectId/chapters/:chapterId/cover` — Upload chapter cover image
- `POST /api/projects/:projectId/chapters/reorder` — Persist chapter sort order
- `POST /api/projects/:projectId/chapters/:chapterId/duplicate` — Transactionally duplicate chapter, pages, editor documents, and translations
- `DELETE /api/projects/:projectId/chapters/:chapterId` — Delete chapter and associated page assets
- `POST /api/projects/:projectId/chapters/:chapterId/pages/import` — Multi-file image import (`files[]`)
- `POST /api/projects/:projectId/chapters/:chapterId/pages/:pageId/edited` — Upload edited page image
- `PATCH /api/projects/:projectId/chapters/:chapterId/pages/:pageId/status` — Update page status
- `DELETE /api/projects/:projectId/chapters/:chapterId/pages/:pageId` — Delete page and its asset files
- `GET /api/projects/:projectId/chapters/:chapterId/pages/:pageId/editor` — Load (or auto-seed) persistent PixiJS `EditorDocument` JSON from SQLite
- `PUT /api/projects/:projectId/chapters/:chapterId/pages/:pageId/editor` — Persist `EditorDocument` structure, layers, guides, grid, and viewport state to SQLite
- `POST /api/projects/:projectId/chapters/:chapterId/editor/assets` — Upload PNG/JPG/JPEG/WebP image layer asset via file storage service & SQLite metadata
- `GET /api/projects/:projectId/chapters/:chapterId/pages/:pageId/translations` — List page dialogue/script entries
- `POST /api/projects/:projectId/chapters/:chapterId/pages/:pageId/translations` — Create translation entry
- `PATCH /api/projects/:projectId/chapters/:chapterId/pages/:pageId/translations/:translationId` — Update translation entry
- `DELETE /api/projects/:projectId/chapters/:chapterId/pages/:pageId/translations/:translationId` — Delete translation entry

### Characters, Locations & Glossary
- `GET / POST /api/projects/:projectId/characters` · `PATCH / DELETE .../characters/:characterId` · `POST .../characters/:characterId/image`
- `GET / POST /api/projects/:projectId/locations` · `PATCH / DELETE .../locations/:locationId` · `POST .../locations/:locationId/image`
- `GET / POST /api/projects/:projectId/glossary` · `PATCH / DELETE .../glossary/:entryId`
- `GET /api/projects/:projectId/glossary/duplicates?term=...&excludeId=...`
- `POST /api/projects/:projectId/glossary/import`
- `POST /api/projects/:projectId/glossary/categories` · `DELETE .../glossary/categories/:categoryId`

### Storage, Backups & Settings
- `GET /api/storage/overview` · `POST /api/storage/backups` · `POST /api/storage/backups/:fileName/restore` · `DELETE /api/storage/backups/:fileName` · `POST /api/storage/temp/clear`
- `GET / PATCH /api/settings`

### Font Manager
- `GET /api/fonts` — List imported fonts (`TTF`, `OTF`, `WOFF`) and font categories
- `POST /api/fonts/import` — Import multi-file font packages (`multipart/form-data`, `files[]`, optional `category_id`) into `data/storage/fonts/` and SQLite
- `PATCH /api/fonts/:fontId` — Update display name, alias, category, favorite status, or notes
- `DELETE /api/fonts/:fontId` — Remove font metadata from SQLite and delete font file from disk
- `GET /api/fonts/:fontId/file` — Serve font binary with immutable caching headers for browser `FontFace` loading
- `POST /api/fonts/categories` · `DELETE /api/fonts/categories/:categoryId` — Manage font organization categories
