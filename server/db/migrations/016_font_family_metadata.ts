import type Database from 'better-sqlite3';
import type { Migration } from './001_initial_schema.ts';

function hasColumn(db: Database.Database, table: string, column: string): boolean {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  return columns.some((c) => c.name === column);
}

export const migration016FontFamilyMetadata: Migration & { disableForeignKeys?: boolean } = {
  version: 16,
  name: '016_font_family_metadata',
  up: (db: Database.Database) => {
    const additions: Array<{ col: string; ddl: string }> = [
      {
        col: 'metadata_family_name',
        ddl: `ALTER TABLE fonts ADD COLUMN metadata_family_name TEXT NOT NULL DEFAULT ''`,
      },
      {
        col: 'subfamily_name',
        ddl: `ALTER TABLE fonts ADD COLUMN subfamily_name TEXT NOT NULL DEFAULT 'Regular'`,
      },
      {
        col: 'full_name',
        ddl: `ALTER TABLE fonts ADD COLUMN full_name TEXT NOT NULL DEFAULT ''`,
      },
      {
        col: 'postscript_name',
        ddl: `ALTER TABLE fonts ADD COLUMN postscript_name TEXT NOT NULL DEFAULT ''`,
      },
      {
        col: 'weight_value',
        ddl: `ALTER TABLE fonts ADD COLUMN weight_value INTEGER NOT NULL DEFAULT 400`,
      },
      {
        col: 'font_style',
        ddl: `ALTER TABLE fonts ADD COLUMN font_style TEXT NOT NULL DEFAULT 'normal'`,
      },
      {
        col: 'content_hash',
        ddl: `ALTER TABLE fonts ADD COLUMN content_hash TEXT NOT NULL DEFAULT ''`,
      },
    ];

    for (const item of additions) {
      if (!hasColumn(db, 'fonts', item.col)) {
        db.exec(item.ddl);
      }
    }

    // Non-destructively initialize metadata_family_name & full_name for pre-existing font records
    // while keeping existing id, family_name (TBX_...), display_name, and alias intact.
    db.exec(`
      UPDATE fonts
      SET
        metadata_family_name = CASE
          WHEN TRIM(metadata_family_name) = '' THEN display_name
          ELSE metadata_family_name
        END,
        full_name = CASE
          WHEN TRIM(full_name) = '' THEN display_name
          ELSE full_name
        END;

      CREATE INDEX IF NOT EXISTS idx_fonts_meta_family ON fonts(metadata_family_name);
      CREATE INDEX IF NOT EXISTS idx_fonts_content_hash ON fonts(content_hash);
    `);
  },
};
