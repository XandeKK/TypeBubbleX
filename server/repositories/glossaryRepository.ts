import type Database from 'better-sqlite3';
import type { GlossaryCategoryEntity, GlossaryEntryEntity } from '../../shared/types/database.ts';
import type { UpdateGlossaryInput } from '../../shared/types/project.ts';
import { getDatabase } from '../db/connection.ts';

export class GlossaryRepository {
  private getDb(db?: Database.Database): Database.Database {
    return db ?? getDatabase();
  }

  public findByProjectId(projectId: string, db?: Database.Database): GlossaryEntryEntity[] {
    const conn = this.getDb(db);
    return conn
      .prepare('SELECT * FROM glossary_entries WHERE project_id = ? ORDER BY source_term COLLATE NOCASE ASC')
      .all(projectId) as GlossaryEntryEntity[];
  }

  public findById(id: string, db?: Database.Database): GlossaryEntryEntity | null {
    const conn = this.getDb(db);
    const row = conn.prepare('SELECT * FROM glossary_entries WHERE id = ?').get(id) as
      | GlossaryEntryEntity
      | undefined;
    return row ?? null;
  }

  public findBySourceTerm(
    projectId: string,
    sourceTerm: string,
    excludeId?: string,
    db?: Database.Database
  ): GlossaryEntryEntity | null {
    const conn = this.getDb(db);
    const normalized = sourceTerm.trim().toLowerCase();
    const rows = conn
      .prepare('SELECT * FROM glossary_entries WHERE project_id = ? AND LOWER(TRIM(source_term)) = ?')
      .all(projectId, normalized) as GlossaryEntryEntity[];

    const match = rows.find((row) => row.id !== excludeId);
    return match ?? null;
  }

  public findSimilarTerms(
    projectId: string,
    sourceTerm: string,
    excludeId?: string,
    db?: Database.Database
  ): GlossaryEntryEntity[] {
    const conn = this.getDb(db);
    const q = sourceTerm.trim().toLowerCase();
    if (!q) return [];
    const rows = conn
      .prepare(
        `
        SELECT * FROM glossary_entries
        WHERE project_id = ?
          AND (LOWER(source_term) LIKE ? OR LOWER(translated_term) LIKE ?)
        ORDER BY source_term COLLATE NOCASE ASC
        LIMIT 10
      `
      )
      .all(projectId, `%${q}%`, `%${q}%`) as GlossaryEntryEntity[];

    return rows.filter((row) => row.id !== excludeId);
  }

  public create(entity: GlossaryEntryEntity, db?: Database.Database): GlossaryEntryEntity {
    const conn = this.getDb(db);
    conn
      .prepare(
        `
        INSERT INTO glossary_entries (
          id, project_id, source_term, translated_term, alternative_translations,
          definition, context, category, notes, reference_chapter_id, case_sensitive,
          created_at, updated_at
        ) VALUES (
          @id, @project_id, @source_term, @translated_term, @alternative_translations,
          @definition, @context, @category, @notes, @reference_chapter_id, @case_sensitive,
          @created_at, @updated_at
        )
      `
      )
      .run(entity);

    const created = this.findById(entity.id, conn);
    if (!created) {
      throw new Error('Failed to load created glossary entry.');
    }
    return created;
  }

  public update(id: string, patch: UpdateGlossaryInput, db?: Database.Database): GlossaryEntryEntity | null {
    const conn = this.getDb(db);
    const existing = this.findById(id, conn);
    if (!existing) {
      return null;
    }

    const updatedAt = new Date().toISOString();
    conn
      .prepare(
        `
        UPDATE glossary_entries
        SET
          source_term = @source_term,
          translated_term = @translated_term,
          alternative_translations = @alternative_translations,
          definition = @definition,
          context = @context,
          category = @category,
          notes = @notes,
          reference_chapter_id = @reference_chapter_id,
          case_sensitive = @case_sensitive,
          updated_at = @updated_at
        WHERE id = @id
      `
      )
      .run({
        id,
        source_term: patch.source_term ?? existing.source_term,
        translated_term: patch.translated_term ?? existing.translated_term,
        alternative_translations: patch.alternative_translations ?? existing.alternative_translations,
        definition: patch.definition ?? existing.definition,
        context: patch.context ?? existing.context,
        category: patch.category ?? existing.category,
        notes: patch.notes ?? existing.notes,
        reference_chapter_id:
          patch.reference_chapter_id !== undefined
            ? patch.reference_chapter_id
            : existing.reference_chapter_id,
        case_sensitive:
          patch.case_sensitive !== undefined ? (patch.case_sensitive ? 1 : 0) : existing.case_sensitive,
        updated_at: updatedAt,
      });

    return this.findById(id, conn);
  }

  public delete(id: string, db?: Database.Database): boolean {
    const conn = this.getDb(db);
    const result = conn.prepare('DELETE FROM glossary_entries WHERE id = ?').run(id);
    return result.changes > 0;
  }

  public findCategoriesByProjectId(projectId: string, db?: Database.Database): GlossaryCategoryEntity[] {
    const conn = this.getDb(db);
    return conn
      .prepare('SELECT * FROM glossary_categories WHERE project_id = ? ORDER BY name COLLATE NOCASE ASC')
      .all(projectId) as GlossaryCategoryEntity[];
  }

  public findCategoryByName(
    projectId: string,
    name: string,
    db?: Database.Database
  ): GlossaryCategoryEntity | null {
    const conn = this.getDb(db);
    const row = conn
      .prepare('SELECT * FROM glossary_categories WHERE project_id = ? AND LOWER(TRIM(name)) = ?')
      .get(projectId, name.trim().toLowerCase()) as GlossaryCategoryEntity | undefined;
    return row ?? null;
  }

  public createCategory(entity: GlossaryCategoryEntity, db?: Database.Database): GlossaryCategoryEntity {
    const conn = this.getDb(db);
    conn
      .prepare('INSERT INTO glossary_categories (id, project_id, name, created_at) VALUES (@id, @project_id, @name, @created_at)')
      .run(entity);
    return entity;
  }

  public deleteCategory(id: string, projectId: string, db?: Database.Database): boolean {
    const conn = this.getDb(db);
    const result = conn
      .prepare('DELETE FROM glossary_categories WHERE id = ? AND project_id = ?')
      .run(id, projectId);
    return result.changes > 0;
  }
}

export const glossaryRepository = new GlossaryRepository();
