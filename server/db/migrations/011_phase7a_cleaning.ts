import type Database from 'better-sqlite3';
import type { Migration } from './001_initial_schema.ts';

export const migration011Phase7aCleaning: Migration = {
  version: 11,
  name: '011_phase7a_cleaning',
  up(db: Database.Database): void {
    db.exec(`
      CREATE TABLE IF NOT EXISTS cleaning_masks (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        chapter_id TEXT NOT NULL,
        page_id TEXT NOT NULL,
        asset_id TEXT NOT NULL,
        source_type TEXT NOT NULL CHECK (source_type IN ('provider_generated', 'manual', 'edited_from_provider')),
        provider_id TEXT NULL,
        width INTEGER NOT NULL,
        height INTEGER NOT NULL,
        is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
        metadata_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
        FOREIGN KEY (chapter_id) REFERENCES chapters(id) ON DELETE CASCADE,
        FOREIGN KEY (page_id) REFERENCES pages(id) ON DELETE CASCADE,
        FOREIGN KEY (asset_id) REFERENCES project_assets(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_cleaning_masks_page ON cleaning_masks(page_id, is_active DESC, updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_cleaning_masks_chapter ON cleaning_masks(chapter_id);

      CREATE TABLE IF NOT EXISTS page_clean_versions (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        chapter_id TEXT NOT NULL,
        page_id TEXT NOT NULL,
        asset_id TEXT NOT NULL,
        mask_id TEXT NULL,
        job_id TEXT NULL,
        source_type TEXT NOT NULL CHECK (source_type IN ('inpainting', 'external_import', 'manual_edit')),
        provider_id TEXT NULL,
        provider_version TEXT NULL,
        status TEXT NOT NULL DEFAULT 'candidate' CHECK (status IN ('candidate', 'approved', 'rejected')),
        is_approved INTEGER NOT NULL DEFAULT 0 CHECK (is_approved IN (0, 1)),
        width INTEGER NOT NULL,
        height INTEGER NOT NULL,
        dimension_mismatch INTEGER NOT NULL DEFAULT 0 CHECK (dimension_mismatch IN (0, 1)),
        metadata_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
        FOREIGN KEY (chapter_id) REFERENCES chapters(id) ON DELETE CASCADE,
        FOREIGN KEY (page_id) REFERENCES pages(id) ON DELETE CASCADE,
        FOREIGN KEY (asset_id) REFERENCES project_assets(id) ON DELETE CASCADE,
        FOREIGN KEY (mask_id) REFERENCES cleaning_masks(id) ON DELETE SET NULL
      );

      CREATE INDEX IF NOT EXISTS idx_page_clean_versions_page ON page_clean_versions(page_id, is_approved DESC, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_page_clean_versions_chapter ON page_clean_versions(chapter_id);

      CREATE TABLE IF NOT EXISTS cleaning_jobs (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        chapter_id TEXT NOT NULL,
        page_id TEXT NOT NULL,
        provider_id TEXT NOT NULL,
        provider_version TEXT NULL,
        job_type TEXT NOT NULL CHECK (job_type IN ('generate_mask', 'inpaint')),
        input_image_path TEXT NOT NULL,
        mask_id TEXT NULL,
        mask_path TEXT NULL,
        output_asset_id TEXT NULL,
        output_image_path TEXT NULL,
        config_json TEXT NOT NULL DEFAULT '{}',
        status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'generating_mask', 'mask_review', 'inpainting', 'completed', 'failed', 'cancelled')),
        progress REAL NOT NULL DEFAULT 0,
        stage TEXT NOT NULL DEFAULT '',
        error_code TEXT NULL,
        error_message TEXT NULL,
        logs TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        started_at TEXT NULL,
        completed_at TEXT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
        FOREIGN KEY (chapter_id) REFERENCES chapters(id) ON DELETE CASCADE,
        FOREIGN KEY (page_id) REFERENCES pages(id) ON DELETE CASCADE,
        FOREIGN KEY (mask_id) REFERENCES cleaning_masks(id) ON DELETE SET NULL,
        FOREIGN KEY (output_asset_id) REFERENCES project_assets(id) ON DELETE SET NULL
      );

      CREATE INDEX IF NOT EXISTS idx_cleaning_jobs_page ON cleaning_jobs(page_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_cleaning_jobs_chapter ON cleaning_jobs(chapter_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_cleaning_jobs_status ON cleaning_jobs(status);
    `);
  },
};
