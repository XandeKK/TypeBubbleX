import type Database from 'better-sqlite3';
import type { Migration } from './001_initial_schema.ts';

export const migration008RemoveOcrPostprocessing: Migration = {
  version: 8,
  name: '008_remove_ocr_postprocessing',
  up(db: Database.Database): void {
    const columns = db
      .prepare('PRAGMA table_info(text_regions)')
      .all() as Array<{ name: string }>;
    const existingCols = new Set(columns.map((c) => c.name));

    const columnsToRemove = [
      'ocr_processed_text',
      'ocr_lines_json',
      'source_manually_edited',
      'postprocess_metadata_json',
    ];

    for (const col of columnsToRemove) {
      if (existingCols.has(col)) {
        db.exec(`ALTER TABLE text_regions DROP COLUMN ${col};`);
      }
    }

    db.exec(`
      DROP INDEX IF EXISTS idx_ocr_custom_vocab_project;
      DROP INDEX IF EXISTS idx_ocr_custom_vocab_unique;
      DROP TABLE IF EXISTS ocr_custom_vocabulary;
    `);

    db.prepare("DELETE FROM application_settings WHERE key = 'ocr_postprocess_config'").run();
  },
};
