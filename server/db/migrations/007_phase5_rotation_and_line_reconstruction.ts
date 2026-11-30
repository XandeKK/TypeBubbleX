import type Database from 'better-sqlite3';
import type { Migration } from './001_initial_schema.ts';

export const migration007Phase5RotationAndLineReconstruction: Migration = {
  version: 7,
  name: '007_phase5_rotation_and_line_reconstruction',
  up(db: Database.Database): void {
    const columns = db
      .prepare('PRAGMA table_info(text_regions)')
      .all() as Array<{ name: string }>;
    const existing = new Set(columns.map((c) => c.name));

    if (!existing.has('rotation')) {
      db.exec(`ALTER TABLE text_regions ADD COLUMN rotation REAL NOT NULL DEFAULT 0;`);
    }
    if (!existing.has('orientation_mode')) {
      db.exec(
        `ALTER TABLE text_regions ADD COLUMN orientation_mode TEXT NOT NULL DEFAULT 'horizontal';`
      );
    }
    if (!existing.has('ocr_reconstructed_text')) {
      db.exec(
        `ALTER TABLE text_regions ADD COLUMN ocr_reconstructed_text TEXT NOT NULL DEFAULT '';`
      );
    }
    if (!existing.has('ocr_line_boxes_json')) {
      db.exec(`ALTER TABLE text_regions ADD COLUMN ocr_line_boxes_json TEXT NULL;`);
    }

    // Backfill orientation_mode cleanly for any pre-existing vertical regions
    db.exec(`
      UPDATE text_regions
      SET orientation_mode = 'vertical'
      WHERE writing_direction IN ('vertical_rtl', 'vertical_ltr')
        AND orientation_mode = 'horizontal';
    `);
  },
};
