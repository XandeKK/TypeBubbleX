import type Database from 'better-sqlite3';
import type { Migration } from './001_initial_schema.ts';

/**
 * Migration 013 — Unified AI Model Registry
 *
 * Non-destructively introduces `ai_model_registry` to track installed models across
 * Image Cleaning, OCR (Manga OCR & PaddleOCR components), and Object Detection
 * while preserving the existing `cleaning_models` table untouched for full
 * backward compatibility.
 */
export const migration013UnifiedAiModelRegistry: Migration = {
  version: 13,
  name: '013_unified_ai_model_registry',
  up: (db: Database.Database) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS ai_model_registry (
        id TEXT PRIMARY KEY,
        category TEXT NOT NULL CHECK (category IN ('image_cleaning', 'ocr', 'object_detection')),
        provider TEXT NOT NULL CHECK (provider IN ('cleaning_onnx', 'manga_ocr_onnx', 'paddle_ocr_onnx', 'yolo_onnx')),
        task TEXT NOT NULL,
        version TEXT NOT NULL DEFAULT '',
        repo_id TEXT NOT NULL DEFAULT '',
        revision TEXT NOT NULL DEFAULT '',
        local_dir TEXT NOT NULL DEFAULT '',
        artifacts_json TEXT NOT NULL DEFAULT '[]',
        size_bytes INTEGER NOT NULL DEFAULT 0,
        license TEXT NOT NULL DEFAULT '',
        sha256_verified INTEGER NOT NULL DEFAULT 0,
        validation_status TEXT NOT NULL DEFAULT 'unverified' CHECK (
          validation_status IN ('unverified', 'valid', 'invalid', 'corrupted')
        ),
        validation_error TEXT,
        validation_details_json TEXT,
        installed_at TEXT NOT NULL,
        verified_at TEXT,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_ai_model_registry_category
        ON ai_model_registry (category);

      CREATE INDEX IF NOT EXISTS idx_ai_model_registry_provider
        ON ai_model_registry (provider);
    `);

    // Non-destructively backfill any already-installed cleaning_models rows
    const cleaningTable = db
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='cleaning_models'")
      .get();

    if (cleaningTable) {
      const existingRows = db.prepare('SELECT * FROM cleaning_models').all() as Array<{
        id: string;
        kind: string;
        repo_id: string;
        revision: string;
        file_name: string;
        local_path: string;
        expected_sha256: string;
        actual_sha256: string | null;
        sha256_verified: number;
        size_bytes: number;
        license: string;
        validation_status: string;
        validation_error: string | null;
        onnx_metadata_json: string | null;
        installed_at: string;
        verified_at: string | null;
        updated_at: string;
      }>;

      const insertStmt = db.prepare(`
        INSERT OR IGNORE INTO ai_model_registry (
          id, category, provider, task, version, repo_id, revision, local_dir,
          artifacts_json, size_bytes, license, sha256_verified, validation_status,
          validation_error, validation_details_json, installed_at, verified_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);

      for (const row of existingRows) {
        const task = row.kind === 'detector' ? 'cleaning_detector' : 'cleaning_inpainter';
        const artifacts = [
          {
            role: 'onnx_model',
            fileName: row.file_name,
            localPath: row.local_path,
            expectedSha256: row.expected_sha256,
            actualSha256: row.actual_sha256,
            sha256Verified: row.sha256_verified === 1,
            sizeBytes: row.size_bytes,
          },
        ];
        const validationDetails = row.onnx_metadata_json
          ? JSON.stringify({
              graphs: [
                {
                  role: 'onnx_model',
                  fileName: row.file_name,
                  metadata: JSON.parse(row.onnx_metadata_json),
                },
              ],
            })
          : null;

        insertStmt.run(
          row.id,
          'image_cleaning',
          'cleaning_onnx',
          task,
          '',
          row.repo_id,
          row.revision,
          'cleaning',
          JSON.stringify(artifacts),
          row.size_bytes,
          row.license,
          row.sha256_verified,
          row.validation_status,
          row.validation_error,
          validationDetails,
          row.installed_at,
          row.verified_at,
          row.updated_at
        );
      }
    }
  },
};
