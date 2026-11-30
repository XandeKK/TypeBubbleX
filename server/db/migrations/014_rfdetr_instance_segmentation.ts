import type Database from 'better-sqlite3';
import type { Migration } from './001_initial_schema.ts';

/**
 * Migration 014 — RF-DETR Seg 2XL Instance Segmentation Upgrade
 *
 * Non-destructively upgrades `cleaning_detections` to:
 * 1. Support both RF-DETR Seg 2XL classes (`text`, `onomatopoeia`, `bubble`, `panel`)
 *    and legacy RT-DETR-v2 classes (`bubble`, `text_bubble`, `text_free`).
 * 2. Persist per-instance unexpanded segmentation mask metadata (`has_mask`,
 *    `mask_relative_path`, `mask_bbox_x/y/width/height`, `mask_pixel_count`) so
 *    class toggles, individual inclusion toggles, and circular morphological
 *    expansion (0-15 px) can rebuild the combined cleaning mask instantaneously
 *    without re-running ONNX inference.
 *
 * All existing rows in `cleaning_detections` are preserved untouched.
 */
export const migration014RfdetrInstanceSegmentation: Migration & { disableForeignKeys: boolean } = {
  version: 14,
  name: '014_rfdetr_instance_segmentation',
  disableForeignKeys: true,
  up(db: Database.Database) {
    const existingTable = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'cleaning_detections'")
      .get();

    if (!existingTable) {
      return;
    }

    const columns = db
      .prepare('PRAGMA table_info(cleaning_detections)')
      .all() as Array<{ name: string }>;
    const hasMaskCol = columns.some((c) => c.name === 'has_mask');

    if (hasMaskCol) {
      // Already upgraded
      return;
    }

    db.exec(`
      CREATE TABLE cleaning_detections_v14 (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        chapter_id TEXT NOT NULL,
        page_id TEXT NOT NULL,
        model_id TEXT NOT NULL,
        class_id INTEGER NOT NULL,
        class_name TEXT NOT NULL CHECK (
          class_name IN ('text', 'onomatopoeia', 'bubble', 'panel', 'text_bubble', 'text_free')
        ),
        confidence REAL NOT NULL DEFAULT 0.0,
        x REAL NOT NULL,
        y REAL NOT NULL,
        width REAL NOT NULL,
        height REAL NOT NULL,
        tile_index INTEGER NOT NULL DEFAULT 0,
        included_in_mask INTEGER NOT NULL DEFAULT 1 CHECK (included_in_mask IN (0, 1)),
        has_mask INTEGER NOT NULL DEFAULT 0 CHECK (has_mask IN (0, 1)),
        mask_relative_path TEXT NULL,
        mask_bbox_x INTEGER NULL,
        mask_bbox_y INTEGER NULL,
        mask_bbox_width INTEGER NULL,
        mask_bbox_height INTEGER NULL,
        mask_pixel_count INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
        FOREIGN KEY (chapter_id) REFERENCES chapters(id) ON DELETE CASCADE,
        FOREIGN KEY (page_id) REFERENCES pages(id) ON DELETE CASCADE
      );

      INSERT INTO cleaning_detections_v14 (
        id, project_id, chapter_id, page_id, model_id,
        class_id, class_name, confidence, x, y, width, height,
        tile_index, included_in_mask,
        has_mask, mask_relative_path, mask_bbox_x, mask_bbox_y, mask_bbox_width, mask_bbox_height, mask_pixel_count,
        created_at, updated_at
      )
      SELECT
        id, project_id, chapter_id, page_id, model_id,
        class_id, class_name, confidence, x, y, width, height,
        tile_index, included_in_mask,
        0, NULL, NULL, NULL, NULL, NULL, 0,
        created_at, updated_at
      FROM cleaning_detections;

      DROP TABLE cleaning_detections;
      ALTER TABLE cleaning_detections_v14 RENAME TO cleaning_detections;

      CREATE INDEX IF NOT EXISTS idx_cleaning_detections_page
        ON cleaning_detections(page_id, included_in_mask, y, x);

      CREATE INDEX IF NOT EXISTS idx_cleaning_detections_class
        ON cleaning_detections(page_id, class_name);
    `);
  },
};
