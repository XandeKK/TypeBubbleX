import type Database from 'better-sqlite3';
import type { ProjectEntity } from '../../shared/types/database.ts';
import type { ProjectSummary, UpdateProjectInput } from '../../shared/types/project.ts';
import { getDatabase } from '../db/connection.ts';

const PROJECT_SUMMARY_SELECT = `
  SELECT
    p.*,
    (SELECT COUNT(*) FROM chapters c WHERE c.project_id = p.id) AS chapter_count,
    (SELECT COUNT(*) FROM chapters c WHERE c.project_id = p.id AND c.status = 'completed') AS completed_chapter_count,
    (SELECT COUNT(*) FROM pages pg INNER JOIN chapters c ON pg.chapter_id = c.id WHERE c.project_id = p.id) AS page_count,
    (SELECT COUNT(*) FROM characters ch WHERE ch.project_id = p.id) AS character_count,
    (SELECT COUNT(*) FROM locations loc WHERE loc.project_id = p.id) AS location_count,
    (SELECT COUNT(*) FROM glossary_entries gl WHERE gl.project_id = p.id) AS glossary_count,
    (SELECT COUNT(*) FROM project_assets a WHERE a.project_id = p.id) AS asset_count
  FROM projects p
`;

export class ProjectRepository {
  private getDb(db?: Database.Database): Database.Database {
    return db ?? getDatabase();
  }

  public findAll(db?: Database.Database): ProjectSummary[] {
    const conn = this.getDb(db);
    return conn
      .prepare(`${PROJECT_SUMMARY_SELECT} ORDER BY p.updated_at DESC, p.created_at DESC`)
      .all() as ProjectSummary[];
  }

  public findRecent(limit: number, db?: Database.Database): ProjectSummary[] {
    const conn = this.getDb(db);
    return conn
      .prepare(`${PROJECT_SUMMARY_SELECT} ORDER BY p.updated_at DESC LIMIT ?`)
      .all(limit) as ProjectSummary[];
  }

  public findInProgress(limit: number, db?: Database.Database): ProjectSummary[] {
    const conn = this.getDb(db);
    return conn
      .prepare(`${PROJECT_SUMMARY_SELECT} WHERE p.status = 'active' ORDER BY p.updated_at DESC LIMIT ?`)
      .all(limit) as ProjectSummary[];
  }

  public findById(id: string, db?: Database.Database): ProjectSummary | null {
    const conn = this.getDb(db);
    const row = conn.prepare(`${PROJECT_SUMMARY_SELECT} WHERE p.id = ?`).get(id) as
      | ProjectSummary
      | undefined;
    return row ?? null;
  }

  public findBySlug(slug: string, db?: Database.Database): ProjectEntity | null {
    const conn = this.getDb(db);
    const row = conn.prepare('SELECT * FROM projects WHERE slug = ?').get(slug) as ProjectEntity | undefined;
    return row ?? null;
  }

  public create(entity: ProjectEntity, db?: Database.Database): ProjectSummary {
    const conn = this.getDb(db);
    conn
      .prepare(
        `
        INSERT INTO projects (
          id, title, slug, description, author, genre, format, source_language, target_language,
          reading_direction, status, storage_path, cover_asset_id, created_at, updated_at
        ) VALUES (
          @id, @title, @slug, @description, @author, @genre, @format, @source_language, @target_language,
          @reading_direction, @status, @storage_path, @cover_asset_id, @created_at, @updated_at
        )
      `
      )
      .run(entity);

    const created = this.findById(entity.id, conn);
    if (!created) {
      throw new Error('Failed to load created project from SQLite.');
    }
    return created;
  }

  public update(
    id: string,
    patch: UpdateProjectInput & { slug?: string },
    db?: Database.Database
  ): ProjectSummary | null {
    const conn = this.getDb(db);
    const existing = this.findById(id, conn);
    if (!existing) {
      return null;
    }

    const updatedAt = new Date().toISOString();
    const next = {
      id,
      title: patch.title ?? existing.title,
      slug: patch.slug ?? existing.slug,
      description: patch.description ?? existing.description,
      author: patch.author ?? existing.author,
      genre: patch.genre ?? existing.genre,
      format: patch.format ?? existing.format,
      source_language: patch.source_language ?? existing.source_language,
      target_language: patch.target_language ?? existing.target_language,
      reading_direction: patch.reading_direction ?? existing.reading_direction,
      status: patch.status ?? existing.status,
      cover_asset_id: patch.cover_asset_id !== undefined ? patch.cover_asset_id : existing.cover_asset_id,
      updated_at: updatedAt,
    };

    conn
      .prepare(
        `
        UPDATE projects
        SET
          title = @title,
          slug = @slug,
          description = @description,
          author = @author,
          genre = @genre,
          format = @format,
          source_language = @source_language,
          target_language = @target_language,
          reading_direction = @reading_direction,
          status = @status,
          cover_asset_id = @cover_asset_id,
          updated_at = @updated_at
        WHERE id = @id
      `
      )
      .run(next);

    return this.findById(id, conn);
  }

  public delete(id: string, db?: Database.Database): boolean {
    const conn = this.getDb(db);
    const result = conn.prepare('DELETE FROM projects WHERE id = ?').run(id);
    return result.changes > 0;
  }

  public getGlobalStats(db?: Database.Database) {
    const conn = this.getDb(db);
    const row = conn
      .prepare(
        `
        SELECT
          (SELECT COUNT(*) FROM projects) AS totalProjects,
          (SELECT COUNT(*) FROM projects WHERE status = 'active') AS projectsInProgress,
          (SELECT COUNT(*) FROM projects WHERE status = 'archived') AS archivedProjects,
          (SELECT COUNT(*) FROM chapters) AS totalChapters,
          (SELECT COUNT(*) FROM chapters WHERE status = 'completed') AS completedChapters,
          (SELECT COUNT(*) FROM chapters WHERE status IN ('not_started', 'translating')) AS pendingTranslationsCount,
          (SELECT COUNT(*) FROM chapters WHERE status IN ('translation_completed', 'editing')) AS pendingImageEditingCount,
          (SELECT COUNT(*) FROM characters) AS totalCharacters,
          (SELECT COUNT(*) FROM locations) AS totalLocations,
          (SELECT COUNT(*) FROM glossary_entries) AS totalGlossaryEntries
      `
      )
      .get() as {
      totalProjects: number;
      projectsInProgress: number;
      archivedProjects: number;
      totalChapters: number;
      completedChapters: number;
      pendingTranslationsCount: number;
      pendingImageEditingCount: number;
      totalCharacters: number;
      totalLocations: number;
      totalGlossaryEntries: number;
    };
    return row;
  }
}

export const projectRepository = new ProjectRepository();
