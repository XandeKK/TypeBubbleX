import type Database from 'better-sqlite3';
import type { Migration } from './001_initial_schema.ts';

export const migration009Phase6ImageWorkflows: Migration = {
  version: 9,
  name: '009_phase6_image_workflows',
  up(db: Database.Database): void {
    db.exec(`
      CREATE TABLE IF NOT EXISTS long_page_splits (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        chapter_id TEXT NOT NULL,
        source_asset_id TEXT NOT NULL,
        name TEXT NOT NULL DEFAULT '',
        image_width INTEGER NOT NULL,
        image_height INTEGER NOT NULL,
        target_page_height INTEGER NOT NULL DEFAULT 1600,
        final_page_height INTEGER NULL,
        adaptive_spacing INTEGER NOT NULL DEFAULT 1 CHECK (adaptive_spacing IN (0, 1)),
        cuts_json TEXT NOT NULL DEFAULT '[]',
        segment_order_json TEXT NOT NULL DEFAULT '[]',
        output_pages_json TEXT NOT NULL DEFAULT '[]',
        status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'completed')),
        metadata_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
        FOREIGN KEY (chapter_id) REFERENCES chapters(id) ON DELETE CASCADE,
        FOREIGN KEY (source_asset_id) REFERENCES project_assets(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_long_page_splits_chapter ON long_page_splits(chapter_id, updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_long_page_splits_source ON long_page_splits(source_asset_id);

      CREATE TABLE IF NOT EXISTS page_merges (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        chapter_id TEXT NOT NULL,
        direction TEXT NOT NULL CHECK (direction IN ('vertical', 'horizontal')),
        config_json TEXT NOT NULL DEFAULT '{}',
        output_asset_id TEXT NULL,
        output_page_id TEXT NULL,
        width INTEGER NOT NULL,
        height INTEGER NOT NULL,
        created_at TEXT NOT NULL,
        FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
        FOREIGN KEY (chapter_id) REFERENCES chapters(id) ON DELETE CASCADE,
        FOREIGN KEY (output_asset_id) REFERENCES project_assets(id) ON DELETE SET NULL,
        FOREIGN KEY (output_page_id) REFERENCES pages(id) ON DELETE SET NULL
      );

      CREATE INDEX IF NOT EXISTS idx_page_merges_chapter ON page_merges(chapter_id, created_at DESC);
    `);
  },
};
