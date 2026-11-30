import type Database from 'better-sqlite3';
import type { Migration } from './001_initial_schema.ts';

export const migration003Phase3ImageEditor: Migration & { disableForeignKeys?: boolean } = {
  version: 3,
  name: '003_phase3_image_editor',
  up: (db: Database.Database) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS editor_documents (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        chapter_id TEXT NOT NULL,
        page_id TEXT NOT NULL UNIQUE,
        width INTEGER NOT NULL DEFAULT 1200,
        height INTEGER NOT NULL DEFAULT 1800,
        document_json TEXT NOT NULL,
        version INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
        FOREIGN KEY (chapter_id) REFERENCES chapters(id) ON DELETE CASCADE,
        FOREIGN KEY (page_id) REFERENCES pages(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_editor_documents_project ON editor_documents(project_id);
      CREATE INDEX IF NOT EXISTS idx_editor_documents_chapter ON editor_documents(chapter_id);
      CREATE INDEX IF NOT EXISTS idx_editor_documents_page ON editor_documents(page_id);
    `);
  },
};
