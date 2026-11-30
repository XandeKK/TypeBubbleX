import type Database from 'better-sqlite3';
import type { Migration } from './001_initial_schema.ts';

/**
 * Migration 015 — Shared RF-DETR Seg 2XL Detection Cache Metadata
 *
 * Persists source-image checksum, model SHA-256/version, and threshold signatures
 * alongside `cleaning_detections` so Image Cleaning and Translation/OCR safely
 * reuse valid cached RF-DETR segmentation outputs without duplicate inference
 * and automatically invalidate cached detections whenever the page image,
 * installed model, or detection thresholds change.
 *
 * Also migrates unconfigured legacy default `detection_config` entries
 * (`providerId: 'yolo_onnx'` with empty `modelPath`) to `rfdetr_seg_2xl` while
 * preserving any explicitly configured YOLO weights path intact.
 */
export const migration015RfdetrSharedDetectionCache: Migration = {
  version: 15,
  name: '015_rfdetr_shared_detection_cache',
  up(db: Database.Database) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS rfdetr_page_cache (
        page_id TEXT PRIMARY KEY REFERENCES pages(id) ON DELETE CASCADE,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        chapter_id TEXT NOT NULL REFERENCES chapters(id) ON DELETE CASCADE,
        source_asset_id TEXT NOT NULL,
        source_checksum TEXT NOT NULL,
        model_id TEXT NOT NULL,
        model_sha256 TEXT NOT NULL DEFAULT '',
        model_version TEXT NOT NULL DEFAULT '',
        confidence_threshold REAL NOT NULL DEFAULT 0.25,
        iou_threshold REAL NOT NULL DEFAULT 0.45,
        image_width INTEGER NOT NULL DEFAULT 0,
        image_height INTEGER NOT NULL DEFAULT 0,
        detection_count INTEGER NOT NULL DEFAULT 0,
        bubble_count INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_rfdetr_page_cache_asset
        ON rfdetr_page_cache(source_asset_id, source_checksum);
    `);

    const hasSettingsTable = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'application_settings'")
      .get();

    const row = hasSettingsTable
      ? (db
          .prepare("SELECT value FROM application_settings WHERE key = 'detection_config'")
          .get() as { value?: string } | undefined)
      : undefined;

    if (row?.value) {
      try {
        const parsed = JSON.parse(row.value) as Record<string, unknown>;
        if (
          parsed &&
          parsed.providerId === 'yolo_onnx' &&
          (!parsed.modelPath || String(parsed.modelPath).trim() === '')
        ) {
          parsed.providerId = 'rfdetr_seg_2xl';
          db.prepare(
            "UPDATE application_settings SET value = ?, updated_at = ? WHERE key = 'detection_config'"
          ).run(JSON.stringify(parsed), new Date().toISOString());
        }
      } catch {
        // Leave malformed user setting untouched
      }
    }
  },
};
