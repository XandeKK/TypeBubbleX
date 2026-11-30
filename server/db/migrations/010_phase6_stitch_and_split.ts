import type Database from 'better-sqlite3';
import type { Migration } from './001_initial_schema.ts';

export const migration010Phase6StitchAndSplit: Migration = {
  version: 10,
  name: '010_phase6_stitch_and_split',
  up(db: Database.Database): void {
    const existingColumns = db
      .prepare('PRAGMA table_info(long_page_splits)')
      .all() as Array<{ name: string }>;
    const colNames = new Set(existingColumns.map((c) => c.name));

    if (!colNames.has('operation_mode')) {
      db.exec(
        "ALTER TABLE long_page_splits ADD COLUMN operation_mode TEXT NOT NULL DEFAULT 'single_image'"
      );
    }
    if (!colNames.has('source_page_ids_json')) {
      db.exec(
        "ALTER TABLE long_page_splits ADD COLUMN source_page_ids_json TEXT NOT NULL DEFAULT '[]'"
      );
    }
    if (!colNames.has('stitch_config_json')) {
      db.exec('ALTER TABLE long_page_splits ADD COLUMN stitch_config_json TEXT NULL');
    }
    if (!colNames.has('placement_mode')) {
      db.exec(
        "ALTER TABLE long_page_splits ADD COLUMN placement_mode TEXT NOT NULL DEFAULT 'append_end'"
      );
    }
  },
};
