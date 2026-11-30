import type Database from 'better-sqlite3';
import type {
  FontCategoryEntity,
  FontEntity,
  FontFormat,
  FontStyleType,
} from '../../shared/types/font.ts';
import { getDatabase } from '../db/connection.ts';

export interface CreateFontCategoryRecord {
  id: string;
  name: string;
  sort_order: number;
  created_at: string;
}

export interface CreateFontRecord {
  id: string;
  family_name: string;
  display_name: string;
  alias: string;
  metadata_family_name: string;
  subfamily_name: string;
  full_name: string;
  postscript_name: string;
  weight_value: number;
  font_style: FontStyleType;
  content_hash: string;
  file_name: string;
  relative_path: string;
  mime_type: string;
  format: FontFormat;
  size_bytes: number;
  category_id: string | null;
  is_favorite: number;
  notes: string;
  created_at: string;
  updated_at: string;
}

export class FontRepository {
  public listCategories(db: Database.Database = getDatabase()): FontCategoryEntity[] {
    return db
      .prepare('SELECT * FROM font_categories ORDER BY sort_order ASC, name ASC')
      .all() as FontCategoryEntity[];
  }

  public findCategoryById(
    id: string,
    db: Database.Database = getDatabase()
  ): FontCategoryEntity | null {
    const row = db
      .prepare('SELECT * FROM font_categories WHERE id = ?')
      .get(id) as FontCategoryEntity | undefined;
    return row ?? null;
  }

  public findCategoryByName(
    name: string,
    db: Database.Database = getDatabase()
  ): FontCategoryEntity | null {
    const row = db
      .prepare('SELECT * FROM font_categories WHERE LOWER(name) = LOWER(?)')
      .get(name) as FontCategoryEntity | undefined;
    return row ?? null;
  }

  public createCategory(
    record: CreateFontCategoryRecord,
    db: Database.Database = getDatabase()
  ): FontCategoryEntity {
    db.prepare(
      'INSERT INTO font_categories (id, name, sort_order, created_at) VALUES (?, ?, ?, ?)'
    ).run(record.id, record.name, record.sort_order, record.created_at);
    return this.findCategoryById(record.id, db)!;
  }

  public deleteCategory(id: string, db: Database.Database = getDatabase()): boolean {
    const res = db.prepare('DELETE FROM font_categories WHERE id = ?').run(id);
    return res.changes > 0;
  }

  public listFonts(db: Database.Database = getDatabase()): FontEntity[] {
    return db
      .prepare(
        `SELECT * FROM fonts
         ORDER BY is_favorite DESC,
                  LOWER(COALESCE(NULLIF(metadata_family_name, ''), display_name)) ASC,
                  weight_value ASC,
                  font_style ASC,
                  COALESCE(NULLIF(alias, ''), display_name) ASC`
      )
      .all() as FontEntity[];
  }

  public findFontById(id: string, db: Database.Database = getDatabase()): FontEntity | null {
    const row = db.prepare('SELECT * FROM fonts WHERE id = ?').get(id) as FontEntity | undefined;
    return row ?? null;
  }

  public findFontByContentHash(
    contentHash: string,
    db: Database.Database = getDatabase()
  ): FontEntity | null {
    if (!contentHash) return null;
    const row = db
      .prepare('SELECT * FROM fonts WHERE content_hash = ? LIMIT 1')
      .get(contentHash) as FontEntity | undefined;
    return row ?? null;
  }

  public findFontByFamilyVariantFormat(
    metadataFamilyName: string,
    subfamilyName: string,
    format: FontFormat,
    db: Database.Database = getDatabase()
  ): FontEntity | null {
    const row = db
      .prepare(
        `SELECT * FROM fonts
         WHERE LOWER(metadata_family_name) = LOWER(?)
           AND LOWER(subfamily_name) = LOWER(?)
           AND LOWER(format) = LOWER(?)
         LIMIT 1`
      )
      .get(metadataFamilyName, subfamilyName, format) as FontEntity | undefined;
    return row ?? null;
  }

  public createFont(record: CreateFontRecord, db: Database.Database = getDatabase()): FontEntity {
    db.prepare(
      `INSERT INTO fonts (
        id, family_name, display_name, alias,
        metadata_family_name, subfamily_name, full_name, postscript_name,
        weight_value, font_style, content_hash,
        file_name, relative_path, mime_type, format, size_bytes,
        category_id, is_favorite, notes, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      record.id,
      record.family_name,
      record.display_name,
      record.alias,
      record.metadata_family_name,
      record.subfamily_name,
      record.full_name,
      record.postscript_name,
      record.weight_value,
      record.font_style,
      record.content_hash,
      record.file_name,
      record.relative_path,
      record.mime_type,
      record.format,
      record.size_bytes,
      record.category_id,
      record.is_favorite,
      record.notes,
      record.created_at,
      record.updated_at
    );
    return this.findFontById(record.id, db)!;
  }

  public updateFont(
    id: string,
    patch: Partial<{
      display_name: string;
      alias: string;
      metadata_family_name: string;
      subfamily_name: string;
      full_name: string;
      postscript_name: string;
      weight_value: number;
      font_style: FontStyleType;
      content_hash: string;
      file_name: string;
      relative_path: string;
      mime_type: string;
      format: FontFormat;
      size_bytes: number;
      category_id: string | null;
      is_favorite: number;
      notes: string;
      updated_at: string;
    }>,
    db: Database.Database = getDatabase()
  ): FontEntity | null {
    const existing = this.findFontById(id, db);
    if (!existing) return null;

    const next = {
      display_name: patch.display_name ?? existing.display_name,
      alias: patch.alias ?? existing.alias,
      metadata_family_name: patch.metadata_family_name ?? existing.metadata_family_name,
      subfamily_name: patch.subfamily_name ?? existing.subfamily_name,
      full_name: patch.full_name ?? existing.full_name,
      postscript_name: patch.postscript_name ?? existing.postscript_name,
      weight_value: patch.weight_value ?? existing.weight_value,
      font_style: patch.font_style ?? existing.font_style,
      content_hash: patch.content_hash ?? existing.content_hash,
      file_name: patch.file_name ?? existing.file_name,
      relative_path: patch.relative_path ?? existing.relative_path,
      mime_type: patch.mime_type ?? existing.mime_type,
      format: patch.format ?? existing.format,
      size_bytes: patch.size_bytes ?? existing.size_bytes,
      category_id: patch.category_id !== undefined ? patch.category_id : existing.category_id,
      is_favorite: patch.is_favorite ?? existing.is_favorite,
      notes: patch.notes ?? existing.notes,
      updated_at: patch.updated_at ?? new Date().toISOString(),
    };

    db.prepare(
      `UPDATE fonts
       SET display_name = ?,
           alias = ?,
           metadata_family_name = ?,
           subfamily_name = ?,
           full_name = ?,
           postscript_name = ?,
           weight_value = ?,
           font_style = ?,
           content_hash = ?,
           file_name = ?,
           relative_path = ?,
           mime_type = ?,
           format = ?,
           size_bytes = ?,
           category_id = ?,
           is_favorite = ?,
           notes = ?,
           updated_at = ?
       WHERE id = ?`
    ).run(
      next.display_name,
      next.alias,
      next.metadata_family_name,
      next.subfamily_name,
      next.full_name,
      next.postscript_name,
      next.weight_value,
      next.font_style,
      next.content_hash,
      next.file_name,
      next.relative_path,
      next.mime_type,
      next.format,
      next.size_bytes,
      next.category_id,
      next.is_favorite,
      next.notes,
      next.updated_at,
      id
    );

    return this.findFontById(id, db);
  }

  public deleteFont(id: string, db: Database.Database = getDatabase()): boolean {
    const res = db.prepare('DELETE FROM fonts WHERE id = ?').run(id);
    return res.changes > 0;
  }
}

export const fontRepository = new FontRepository();
