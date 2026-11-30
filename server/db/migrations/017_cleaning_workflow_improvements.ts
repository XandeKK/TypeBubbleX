import type Database from 'better-sqlite3';
import type { Migration } from './001_initial_schema.ts';

/**
 * Migration 017 — Image Cleaning Workflow Improvements & Manual Edit Preservation
 *
 * Non-destructively adds:
 * 1. `review_status` ('pending' | 'approved' | 'rejected') on `cleaning_detections`
 *    so users can approve or reject individual detections while preserving raw
 *    segmentation metadata and instance mask files for caching / undo.
 * 2. `base_mask_asset_id` and `manual_delta_asset_id` on `cleaning_masks` so
 *    the expanded model-generated mask and user-created manual edits (brush,
 *    straight-line, magic wand add/subtract) remain cleanly separated and
 *    survive Mask Expansion changes, page switches, and project save/reload.
 */
export const migration017CleaningWorkflowImprovements: Migration = {
  version: 17,
  name: '017_cleaning_workflow_improvements',
  up(db: Database.Database) {
    const detectionsTable = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'cleaning_detections'")
      .get();

    if (detectionsTable) {
      const detCols = db
        .prepare('PRAGMA table_info(cleaning_detections)')
        .all() as Array<{ name: string }>;
      if (!detCols.some((col) => col.name === 'review_status')) {
        db.exec(`
          ALTER TABLE cleaning_detections
            ADD COLUMN review_status TEXT NOT NULL DEFAULT 'pending';
        `);
      }
      db.exec(`
        CREATE INDEX IF NOT EXISTS idx_cleaning_detections_review
          ON cleaning_detections(page_id, review_status, y, x);
      `);
    }

    const masksTable = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'cleaning_masks'")
      .get();

    if (masksTable) {
      const maskCols = db
        .prepare('PRAGMA table_info(cleaning_masks)')
        .all() as Array<{ name: string }>;
      if (!maskCols.some((col) => col.name === 'base_mask_asset_id')) {
        db.exec(`
          ALTER TABLE cleaning_masks
            ADD COLUMN base_mask_asset_id TEXT NULL;
        `);
      }
      if (!maskCols.some((col) => col.name === 'manual_delta_asset_id')) {
        db.exec(`
          ALTER TABLE cleaning_masks
            ADD COLUMN manual_delta_asset_id TEXT NULL;
        `);
      }
    }
  },
};
