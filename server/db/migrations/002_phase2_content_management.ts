import crypto from 'node:crypto';
import type Database from 'better-sqlite3';
import { DEFAULT_GLOSSARY_CATEGORIES } from '../../../shared/constants/domain.ts';
import type { Migration } from './001_initial_schema.ts';

export const migration002Phase2ContentManagement: Migration & { disableForeignKeys?: boolean } = {
  version: 2,
  name: '002_phase2_content_management',
  disableForeignKeys: true,
  up: (db: Database.Database) => {
    db.exec(`
      ALTER TABLE projects ADD COLUMN author TEXT NOT NULL DEFAULT '';
      ALTER TABLE projects ADD COLUMN genre TEXT NOT NULL DEFAULT '';

      CREATE INDEX IF NOT EXISTS idx_projects_author ON projects(author);
      CREATE INDEX IF NOT EXISTS idx_projects_title ON projects(title);

      CREATE TABLE chapters_new (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        chapter_number REAL NOT NULL,
        title TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        cover_asset_id TEXT,
        sort_order INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'not_started' CHECK (
          status IN ('not_started', 'translating', 'translation_completed', 'editing', 'completed')
        ),
        notes TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
        FOREIGN KEY (cover_asset_id) REFERENCES project_assets(id) ON DELETE SET NULL,
        UNIQUE (project_id, chapter_number)
      );

      INSERT INTO chapters_new (
        id, project_id, chapter_number, title, description, cover_asset_id,
        sort_order, status, notes, created_at, updated_at
      )
      SELECT
        id,
        project_id,
        chapter_number,
        title,
        '',
        NULL,
        CAST(chapter_number * 10 AS INTEGER),
        CASE status
          WHEN 'draft' THEN 'not_started'
          WHEN 'translating' THEN 'translating'
          WHEN 'typesetting' THEN 'editing'
          WHEN 'proofreading' THEN 'editing'
          WHEN 'completed' THEN 'completed'
          ELSE 'not_started'
        END,
        notes,
        created_at,
        updated_at
      FROM chapters;

      DROP TABLE chapters;
      ALTER TABLE chapters_new RENAME TO chapters;

      CREATE INDEX IF NOT EXISTS idx_chapters_project_id ON chapters(project_id);
      CREATE INDEX IF NOT EXISTS idx_chapters_sort_order ON chapters(project_id, sort_order, chapter_number);
      CREATE INDEX IF NOT EXISTS idx_chapters_status ON chapters(status);

      ALTER TABLE characters ADD COLUMN gender TEXT NOT NULL DEFAULT '';
      ALTER TABLE characters ADD COLUMN pronouns TEXT NOT NULL DEFAULT '';
      ALTER TABLE characters ADD COLUMN description TEXT NOT NULL DEFAULT '';
      ALTER TABLE characters ADD COLUMN translation_preferences TEXT NOT NULL DEFAULT '';

      ALTER TABLE locations ADD COLUMN alternative_names TEXT NOT NULL DEFAULT '';
      ALTER TABLE locations ADD COLUMN translation_rules TEXT NOT NULL DEFAULT '';
      ALTER TABLE locations ADD COLUMN notes TEXT NOT NULL DEFAULT '';

      CREATE TABLE IF NOT EXISTS glossary_categories (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        name TEXT NOT NULL,
        created_at TEXT NOT NULL,
        FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
        UNIQUE (project_id, name)
      );

      CREATE INDEX IF NOT EXISTS idx_glossary_categories_project_id ON glossary_categories(project_id);

      ALTER TABLE glossary_entries ADD COLUMN alternative_translations TEXT NOT NULL DEFAULT '';
      ALTER TABLE glossary_entries ADD COLUMN definition TEXT NOT NULL DEFAULT '';
      ALTER TABLE glossary_entries ADD COLUMN context TEXT NOT NULL DEFAULT '';
      ALTER TABLE glossary_entries ADD COLUMN reference_chapter_id TEXT REFERENCES chapters(id) ON DELETE SET NULL;

      CREATE INDEX IF NOT EXISTS idx_glossary_reference_chapter ON glossary_entries(reference_chapter_id);
    `);

    const existingProjects = db.prepare('SELECT id FROM projects').all() as Array<{ id: string }>;
    const insertCategory = db.prepare(
      'INSERT OR IGNORE INTO glossary_categories (id, project_id, name, created_at) VALUES (?, ?, ?, ?)'
    );
    const now = new Date().toISOString();
    for (const proj of existingProjects) {
      for (const categoryName of DEFAULT_GLOSSARY_CATEGORIES) {
        insertCategory.run(crypto.randomUUID(), proj.id, categoryName, now);
      }
    }
  },
};
