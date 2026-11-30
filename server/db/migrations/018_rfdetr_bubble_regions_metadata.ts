import type Database from 'better-sqlite3';
import type { Migration } from './001_initial_schema.ts';

/**
 * Migration 018: RF-DETR Bubble Region Metadata & Manual Edit Protection
 *
 * Adds additive, backwards-compatible columns to `text_regions`:
 * 1. `associated_detections_json`: optional child text/onomatopoeia detections
 *    enclosed within a class-2 speech bubble region.
 * 2. `manually_edited`: tracks whether an AI-generated region was manually modified
 *    by the user so re-running RF-DETR detection never overwrites user edits.
 * 3. `source_detection_id`: optional link back to the originating RF-DETR detection ID
 *    for clean deduplication and linkage across Cleaning and Translation.
 */
export const migration018RfdetrBubbleRegionsMetadata: Migration = {
  version: 18,
  name: '018_rfdetr_bubble_regions_metadata',
  up(db: Database.Database) {
    const cols = db
      .prepare('PRAGMA table_info(text_regions)')
      .all() as Array<{ name: string }>;

    if (!cols.some((c) => c.name === 'associated_detections_json')) {
      db.exec(`
        ALTER TABLE text_regions
        ADD COLUMN associated_detections_json TEXT NULL;
      `);
    }

    if (!cols.some((c) => c.name === 'manually_edited')) {
      db.exec(`
        ALTER TABLE text_regions
        ADD COLUMN manually_edited INTEGER NOT NULL DEFAULT 0;
      `);
    }

    if (!cols.some((c) => c.name === 'source_detection_id')) {
      db.exec(`
        ALTER TABLE text_regions
        ADD COLUMN source_detection_id TEXT NULL;
      `);
    }
  },
};
