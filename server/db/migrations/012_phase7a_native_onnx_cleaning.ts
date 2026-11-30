import type Database from 'better-sqlite3';
import type { Migration } from './001_initial_schema.ts';

/**
 * Migration 012: Phase 7A Node.js Native ONNX Cleaning Engine.
 * - Adds `cleaning_models` table for tracking downloaded/validated ONNX cleaning models.
 * - Adds `cleaning_detections` table for persisting RT-DETR-v2 comic text & bubble detections
 *   (`bubble`, `text_bubble`, `text_free`) separately from masks and OCR text_regions.
 * - Non-destructively upgrades `cleaning_jobs` CHECK constraints to support
 *   `detect_text`, `generate_mask`, `inpaint`, `flat_fill` and `detecting`, `detection_review`.
 */
export const migration012Phase7aNativeOnnxCleaning: Migration & { disableForeignKeys: boolean } = {
  version: 12,
  name: '012_phase7a_native_onnx_cleaning',
  disableForeignKeys: true,
  up(db: Database.Database): void {
    db.exec(`
      CREATE TABLE IF NOT EXISTS cleaning_models (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL CHECK (kind IN ('detector', 'inpainter')),
        repo_id TEXT NOT NULL,
        revision TEXT NOT NULL,
        file_name TEXT NOT NULL,
        local_path TEXT NOT NULL,
        expected_sha256 TEXT NOT NULL,
        actual_sha256 TEXT NULL,
        sha256_verified INTEGER NOT NULL DEFAULT 0 CHECK (sha256_verified IN (0, 1)),
        size_bytes INTEGER NOT NULL DEFAULT 0,
        license TEXT NOT NULL DEFAULT '',
        validation_status TEXT NOT NULL DEFAULT 'unverified' CHECK (validation_status IN ('unverified', 'valid', 'invalid', 'corrupted')),
        validation_error TEXT NULL,
        onnx_metadata_json TEXT NULL,
        installed_at TEXT NOT NULL,
        verified_at TEXT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS cleaning_detections (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        chapter_id TEXT NOT NULL,
        page_id TEXT NOT NULL,
        model_id TEXT NOT NULL,
        class_id INTEGER NOT NULL,
        class_name TEXT NOT NULL CHECK (class_name IN ('bubble', 'text_bubble', 'text_free')),
        confidence REAL NOT NULL,
        x REAL NOT NULL,
        y REAL NOT NULL,
        width REAL NOT NULL,
        height REAL NOT NULL,
        tile_index INTEGER NOT NULL DEFAULT 0,
        included_in_mask INTEGER NOT NULL DEFAULT 0 CHECK (included_in_mask IN (0, 1)),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
        FOREIGN KEY (chapter_id) REFERENCES chapters(id) ON DELETE CASCADE,
        FOREIGN KEY (page_id) REFERENCES pages(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_cleaning_detections_page
        ON cleaning_detections(page_id, class_name, confidence DESC);
      CREATE INDEX IF NOT EXISTS idx_cleaning_detections_chapter
        ON cleaning_detections(chapter_id);

      CREATE TABLE cleaning_jobs_v12 (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        chapter_id TEXT NOT NULL,
        page_id TEXT NOT NULL,
        provider_id TEXT NOT NULL,
        provider_version TEXT NULL,
        job_type TEXT NOT NULL CHECK (job_type IN ('detect_text', 'generate_mask', 'inpaint', 'flat_fill')),
        input_image_path TEXT NOT NULL,
        mask_id TEXT NULL,
        mask_path TEXT NULL,
        output_asset_id TEXT NULL,
        output_image_path TEXT NULL,
        config_json TEXT NOT NULL DEFAULT '{}',
        status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN (
          'pending',
          'detecting',
          'detection_review',
          'generating_mask',
          'mask_review',
          'inpainting',
          'completed',
          'failed',
          'cancelled'
        )),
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

      INSERT INTO cleaning_jobs_v12 (
        id, project_id, chapter_id, page_id, provider_id, provider_version,
        job_type, input_image_path, mask_id, mask_path, output_asset_id, output_image_path,
        config_json, status, progress, stage, error_code, error_message, logs,
        created_at, started_at, completed_at, updated_at
      )
      SELECT
        id, project_id, chapter_id, page_id, provider_id, provider_version,
        job_type, input_image_path, mask_id, mask_path, output_asset_id, output_image_path,
        config_json, status, progress, stage, error_code, error_message, logs,
        created_at, started_at, completed_at, updated_at
      FROM cleaning_jobs;

      DROP TABLE cleaning_jobs;
      ALTER TABLE cleaning_jobs_v12 RENAME TO cleaning_jobs;

      CREATE INDEX IF NOT EXISTS idx_cleaning_jobs_page ON cleaning_jobs(page_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_cleaning_jobs_chapter ON cleaning_jobs(chapter_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_cleaning_jobs_status ON cleaning_jobs(status);
    `);

    // Migrate any legacy Python cleaning_config setting to clean Node.js ONNX defaults
    const legacyRow = db
      .prepare("SELECT value FROM application_settings WHERE key = 'cleaning_config'")
      .get() as { value: string } | undefined;
    if (legacyRow) {
      try {
        const parsed = JSON.parse(legacyRow.value) as Record<string, unknown>;
        if ('pythonPath' in parsed || 'pcleanerExecutable' in parsed || 'providerId' in parsed) {
          db.prepare("DELETE FROM application_settings WHERE key = 'cleaning_config'").run();
        }
      } catch {
        db.prepare("DELETE FROM application_settings WHERE key = 'cleaning_config'").run();
      }
    }
  },
};
