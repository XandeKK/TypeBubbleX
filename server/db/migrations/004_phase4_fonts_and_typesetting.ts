import type Database from 'better-sqlite3';
import type { Migration } from './001_initial_schema.ts';

export const migration004Phase4FontsAndTypesetting: Migration & { disableForeignKeys?: boolean } = {
  version: 4,
  name: '004_phase4_fonts_and_typesetting',
  up: (db: Database.Database) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS font_categories (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL UNIQUE,
        sort_order INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS fonts (
        id TEXT PRIMARY KEY,
        family_name TEXT NOT NULL,
        display_name TEXT NOT NULL,
        alias TEXT NOT NULL DEFAULT '',
        file_name TEXT NOT NULL,
        relative_path TEXT NOT NULL UNIQUE,
        mime_type TEXT NOT NULL,
        format TEXT NOT NULL,
        size_bytes INTEGER NOT NULL,
        category_id TEXT NULL,
        is_favorite INTEGER NOT NULL DEFAULT 0,
        notes TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (category_id) REFERENCES font_categories(id) ON DELETE SET NULL
      );

      CREATE INDEX IF NOT EXISTS idx_fonts_category ON fonts(category_id);
      CREATE INDEX IF NOT EXISTS idx_fonts_favorite ON fonts(is_favorite);
      CREATE INDEX IF NOT EXISTS idx_fonts_family ON fonts(family_name);
    `);

    const now = new Date().toISOString();
    const defaultCategories = [
      { id: 'font-cat-dialogue', name: 'Dialogue', sort_order: 0 },
      { id: 'font-cat-sfx', name: 'SFX & Action', sort_order: 1 },
      { id: 'font-cat-narration', name: 'Narration', sort_order: 2 },
      { id: 'font-cat-titles', name: 'Titles & Credits', sort_order: 3 },
    ];

    const insertStmt = db.prepare(
      'INSERT OR IGNORE INTO font_categories (id, name, sort_order, created_at) VALUES (?, ?, ?, ?)'
    );
    for (const cat of defaultCategories) {
      insertStmt.run(cat.id, cat.name, cat.sort_order, now);
    }
  },
};
