import type Database from 'better-sqlite3';

export interface Migration {
  version: number;
  name: string;
  up: (db: Database.Database) => void;
}

export const migration001InitialSchema: Migration = {
  version: 1,
  name: '001_initial_schema',
  up: (db: Database.Database) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS projects (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        slug TEXT NOT NULL UNIQUE,
        description TEXT NOT NULL DEFAULT '',
        format TEXT NOT NULL CHECK (format IN ('manga', 'manhwa', 'manhua', 'webtoon', 'comic')),
        source_language TEXT NOT NULL DEFAULT 'ja',
        target_language TEXT NOT NULL DEFAULT 'en',
        reading_direction TEXT NOT NULL DEFAULT 'rtl' CHECK (reading_direction IN ('rtl', 'ltr', 'vertical')),
        status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived', 'completed')),
        storage_path TEXT NOT NULL,
        cover_asset_id TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_projects_status ON projects(status);
      CREATE INDEX IF NOT EXISTS idx_projects_format ON projects(format);
      CREATE INDEX IF NOT EXISTS idx_projects_updated_at ON projects(updated_at DESC);

      CREATE TABLE IF NOT EXISTS chapters (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        chapter_number REAL NOT NULL,
        title TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'translating', 'typesetting', 'proofreading', 'completed')),
        notes TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
        UNIQUE (project_id, chapter_number)
      );

      CREATE INDEX IF NOT EXISTS idx_chapters_project_id ON chapters(project_id);
      CREATE INDEX IF NOT EXISTS idx_chapters_number ON chapters(project_id, chapter_number);

      CREATE TABLE IF NOT EXISTS project_assets (
        id TEXT PRIMARY KEY,
        project_id TEXT,
        chapter_id TEXT,
        asset_type TEXT NOT NULL CHECK (asset_type IN ('original_page', 'edited_page', 'font', 'reference_image', 'export', 'temp')),
        file_name TEXT NOT NULL,
        relative_path TEXT NOT NULL UNIQUE,
        mime_type TEXT NOT NULL,
        size_bytes INTEGER NOT NULL DEFAULT 0,
        checksum_sha256 TEXT,
        metadata_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
        FOREIGN KEY (chapter_id) REFERENCES chapters(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_project_assets_project_id ON project_assets(project_id);
      CREATE INDEX IF NOT EXISTS idx_project_assets_chapter_id ON project_assets(chapter_id);
      CREATE INDEX IF NOT EXISTS idx_project_assets_type ON project_assets(asset_type);

      CREATE TABLE IF NOT EXISTS characters (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        name TEXT NOT NULL,
        original_name TEXT NOT NULL DEFAULT '',
        aliases TEXT NOT NULL DEFAULT '',
        role TEXT NOT NULL DEFAULT '',
        speech_style TEXT NOT NULL DEFAULT '',
        notes TEXT NOT NULL DEFAULT '',
        reference_asset_id TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
        FOREIGN KEY (reference_asset_id) REFERENCES project_assets(id) ON DELETE SET NULL
      );

      CREATE INDEX IF NOT EXISTS idx_characters_project_id ON characters(project_id);
      CREATE INDEX IF NOT EXISTS idx_characters_name ON characters(project_id, name);

      CREATE TABLE IF NOT EXISTS locations (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        name TEXT NOT NULL,
        original_name TEXT NOT NULL DEFAULT '',
        description TEXT NOT NULL DEFAULT '',
        reference_asset_id TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
        FOREIGN KEY (reference_asset_id) REFERENCES project_assets(id) ON DELETE SET NULL
      );

      CREATE INDEX IF NOT EXISTS idx_locations_project_id ON locations(project_id);
      CREATE INDEX IF NOT EXISTS idx_locations_name ON locations(project_id, name);

      CREATE TABLE IF NOT EXISTS glossary_entries (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        source_term TEXT NOT NULL,
        translated_term TEXT NOT NULL,
        category TEXT NOT NULL DEFAULT 'general',
        notes TEXT NOT NULL DEFAULT '',
        case_sensitive INTEGER NOT NULL DEFAULT 0 CHECK (case_sensitive IN (0, 1)),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
        UNIQUE (project_id, source_term)
      );

      CREATE INDEX IF NOT EXISTS idx_glossary_project_id ON glossary_entries(project_id);
      CREATE INDEX IF NOT EXISTS idx_glossary_category ON glossary_entries(project_id, category);

      CREATE TABLE IF NOT EXISTS pages (
        id TEXT PRIMARY KEY,
        chapter_id TEXT NOT NULL,
        page_number INTEGER NOT NULL,
        original_asset_id TEXT,
        edited_asset_id TEXT,
        width INTEGER,
        height INTEGER,
        status TEXT NOT NULL DEFAULT 'pending',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (chapter_id) REFERENCES chapters(id) ON DELETE CASCADE,
        FOREIGN KEY (original_asset_id) REFERENCES project_assets(id) ON DELETE SET NULL,
        FOREIGN KEY (edited_asset_id) REFERENCES project_assets(id) ON DELETE SET NULL,
        UNIQUE (chapter_id, page_number)
      );

      CREATE INDEX IF NOT EXISTS idx_pages_chapter_id ON pages(chapter_id);
      CREATE INDEX IF NOT EXISTS idx_pages_number ON pages(chapter_id, page_number);

      CREATE TABLE IF NOT EXISTS translations (
        id TEXT PRIMARY KEY,
        page_id TEXT NOT NULL,
        region_index INTEGER NOT NULL,
        source_text TEXT NOT NULL DEFAULT '',
        translated_text TEXT NOT NULL DEFAULT '',
        speaker_character_id TEXT,
        font_family TEXT,
        font_size REAL,
        position_json TEXT NOT NULL DEFAULT '{}',
        notes TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (page_id) REFERENCES pages(id) ON DELETE CASCADE,
        FOREIGN KEY (speaker_character_id) REFERENCES characters(id) ON DELETE SET NULL
      );

      CREATE INDEX IF NOT EXISTS idx_translations_page_id ON translations(page_id);
      CREATE INDEX IF NOT EXISTS idx_translations_speaker ON translations(speaker_character_id);

      CREATE TABLE IF NOT EXISTS application_settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        value_type TEXT NOT NULL CHECK (value_type IN ('string', 'number', 'boolean', 'json')),
        description TEXT NOT NULL DEFAULT '',
        updated_at TEXT NOT NULL
      );
    `);

    const now = new Date().toISOString();
    const insertSetting = db.prepare(`
      INSERT OR IGNORE INTO application_settings (key, value, value_type, description, updated_at)
      VALUES (@key, @value, @value_type, @description, @updated_at)
    `);

    const defaults = [
      {
        key: 'default_source_language',
        value: 'ja',
        value_type: 'string',
        description: 'Default source language code for new scanlation projects',
        updated_at: now,
      },
      {
        key: 'default_target_language',
        value: 'en',
        value_type: 'string',
        description: 'Default target translation language code for new projects',
        updated_at: now,
      },
      {
        key: 'default_reading_direction',
        value: 'rtl',
        value_type: 'string',
        description: 'Default reading order for newly created projects (rtl, ltr, vertical)',
        updated_at: now,
      },
      {
        key: 'default_export_format',
        value: 'png',
        value_type: 'string',
        description: 'Default output image format for future page exports',
        updated_at: now,
      },
      {
        key: 'auto_backup_on_startup',
        value: 'false',
        value_type: 'boolean',
        description: 'Automatically create a SQLite backup snapshot when the server starts',
        updated_at: now,
      },
      {
        key: 'workspace_density',
        value: 'compact',
        value_type: 'string',
        description: 'UI layout density preference (compact or comfortable)',
        updated_at: now,
      },
    ];

    for (const item of defaults) {
      insertSetting.run(item);
    }
  },
};
