import type Database from 'better-sqlite3';
import type { Migration } from './001_initial_schema.ts';

function hasColumn(db: Database.Database, table: string, column: string): boolean {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  return columns.some((c) => c.name === column);
}

/**
 * Adds a normalized, indexed family_key column plus composite search/filter/sort indexes
 * on the `fonts` table so pagination, filtering, sorting, and duplicate detection remain
 * millisecond-fast across thousands of installed fonts without modifying existing font files.
 */
export const migration020FontManagerScalabilityIndexes: Migration & {
  disableForeignKeys?: boolean;
} = {
  version: 20,
  name: '020_font_manager_scalability_indexes',
  up: (db: Database.Database) => {
    if (!hasColumn(db, 'fonts', 'family_key')) {
      db.exec(`ALTER TABLE fonts ADD COLUMN family_key TEXT NOT NULL DEFAULT ''`);
    }

    db.exec(`
      UPDATE fonts
      SET family_key = LOWER(
        COALESCE(
          NULLIF(TRIM(metadata_family_name), ''),
          NULLIF(TRIM(display_name), ''),
          family_name
        )
      )
      WHERE TRIM(family_key) = '';

      CREATE INDEX IF NOT EXISTS idx_fonts_family_key ON fonts(family_key);
      CREATE INDEX IF NOT EXISTS idx_fonts_family_key_fav ON fonts(family_key, is_favorite DESC);
      CREATE INDEX IF NOT EXISTS idx_fonts_format ON fonts(format);
      CREATE INDEX IF NOT EXISTS idx_fonts_file_name_nocase ON fonts(file_name COLLATE NOCASE);
      CREATE INDEX IF NOT EXISTS idx_fonts_display_name_nocase ON fonts(display_name COLLATE NOCASE);
      CREATE INDEX IF NOT EXISTS idx_fonts_created_at ON fonts(created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_fonts_cat_family_key ON fonts(category_id, family_key);
      CREATE INDEX IF NOT EXISTS idx_fonts_family_sub_fmt
        ON fonts(metadata_family_name COLLATE NOCASE, subfamily_name COLLATE NOCASE, format COLLATE NOCASE);
    `);
  },
};
