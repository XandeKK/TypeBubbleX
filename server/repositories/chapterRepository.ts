import type Database from 'better-sqlite3';
import type { ChapterStatus } from '../../shared/constants/domain.ts';
import type { ChapterEntity } from '../../shared/types/database.ts';
import type { ChapterSummary, RecentChapterItem, UpdateChapterInput } from '../../shared/types/project.ts';
import { getDatabase } from '../db/connection.ts';

const CHAPTER_PREVIEW_ASSET_SUBQUERY = `
  COALESCE(
    c.cover_asset_id,
    (
      SELECT COALESCE(pg.edited_asset_id, pg.original_asset_id)
      FROM pages pg
      WHERE pg.chapter_id = c.id
        AND COALESCE(pg.edited_asset_id, pg.original_asset_id) IS NOT NULL
      ORDER BY pg.page_number ASC
      LIMIT 1
    )
  ) AS preview_asset_id
`;

const CHAPTER_SUMMARY_SELECT = `
  SELECT
    c.*,
    (SELECT COUNT(*) FROM pages pg WHERE pg.chapter_id = c.id) AS page_count,
    (SELECT COUNT(*) FROM pages pg WHERE pg.chapter_id = c.id AND pg.status IN ('translated', 'editing', 'completed')) AS translated_page_count,
    (SELECT COUNT(*) FROM pages pg WHERE pg.chapter_id = c.id AND pg.edited_asset_id IS NOT NULL) AS edited_page_count,
    ${CHAPTER_PREVIEW_ASSET_SUBQUERY}
  FROM chapters c
`;

export class ChapterRepository {
  private getDb(db?: Database.Database): Database.Database {
    return db ?? getDatabase();
  }

  public findByProjectId(projectId: string, db?: Database.Database): ChapterSummary[] {
    const conn = this.getDb(db);
    return conn
      .prepare(
        `${CHAPTER_SUMMARY_SELECT} WHERE c.project_id = ? ORDER BY c.sort_order ASC, c.chapter_number ASC, c.created_at ASC`
      )
      .all(projectId) as ChapterSummary[];
  }

  public findById(id: string, db?: Database.Database): ChapterSummary | null {
    const conn = this.getDb(db);
    const row = conn.prepare(`${CHAPTER_SUMMARY_SELECT} WHERE c.id = ?`).get(id) as
      | ChapterSummary
      | undefined;
    return row ?? null;
  }

  public findRecent(limit: number, db?: Database.Database): RecentChapterItem[] {
    const conn = this.getDb(db);
    return conn
      .prepare(
        `
        SELECT
          c.*,
          p.title AS project_title,
          p.format AS project_format,
          (SELECT COUNT(*) FROM pages pg WHERE pg.chapter_id = c.id) AS page_count,
          (SELECT COUNT(*) FROM pages pg WHERE pg.chapter_id = c.id AND pg.status IN ('translated', 'editing', 'completed')) AS translated_page_count,
          (SELECT COUNT(*) FROM pages pg WHERE pg.chapter_id = c.id AND pg.edited_asset_id IS NOT NULL) AS edited_page_count,
          ${CHAPTER_PREVIEW_ASSET_SUBQUERY}
        FROM chapters c
        INNER JOIN projects p ON c.project_id = p.id
        ORDER BY c.updated_at DESC
        LIMIT ?
      `
      )
      .all(limit) as RecentChapterItem[];
  }

  public findByStatuses(statuses: ChapterStatus[], limit: number, db?: Database.Database): RecentChapterItem[] {
    const conn = this.getDb(db);
    const placeholders = statuses.map(() => '?').join(', ');
    return conn
      .prepare(
        `
        SELECT
          c.*,
          p.title AS project_title,
          p.format AS project_format,
          (SELECT COUNT(*) FROM pages pg WHERE pg.chapter_id = c.id) AS page_count,
          (SELECT COUNT(*) FROM pages pg WHERE pg.chapter_id = c.id AND pg.status IN ('translated', 'editing', 'completed')) AS translated_page_count,
          (SELECT COUNT(*) FROM pages pg WHERE pg.chapter_id = c.id AND pg.edited_asset_id IS NOT NULL) AS edited_page_count,
          ${CHAPTER_PREVIEW_ASSET_SUBQUERY}
        FROM chapters c
        INNER JOIN projects p ON c.project_id = p.id
        WHERE c.status IN (${placeholders})
        ORDER BY c.updated_at DESC
        LIMIT ?
      `
      )
      .all(...statuses, limit) as RecentChapterItem[];
  }

  public getNextSortOrder(projectId: string, db?: Database.Database): number {
    const conn = this.getDb(db);
    const row = conn
      .prepare('SELECT COALESCE(MAX(sort_order), -1) AS max_order FROM chapters WHERE project_id = ?')
      .get(projectId) as { max_order: number };
    return row.max_order + 1;
  }

  public getNextAvailableChapterNumber(projectId: string, baseNumber: number, db?: Database.Database): number {
    const conn = this.getDb(db);
    const existing = conn
      .prepare('SELECT chapter_number FROM chapters WHERE project_id = ?')
      .all(projectId) as Array<{ chapter_number: number }>;
    const set = new Set(existing.map((item) => item.chapter_number));
    let candidate = Math.floor(baseNumber * 10) / 10;
    while (set.has(candidate)) {
      candidate = Number((candidate + 0.1).toFixed(1));
    }
    return candidate;
  }

  public create(entity: ChapterEntity, db?: Database.Database): ChapterSummary {
    const conn = this.getDb(db);
    conn
      .prepare(
        `
        INSERT INTO chapters (
          id, project_id, chapter_number, title, description, cover_asset_id,
          sort_order, status, notes, created_at, updated_at
        ) VALUES (
          @id, @project_id, @chapter_number, @title, @description, @cover_asset_id,
          @sort_order, @status, @notes, @created_at, @updated_at
        )
      `
      )
      .run(entity);

    const created = this.findById(entity.id, conn);
    if (!created) {
      throw new Error('Failed to load created chapter from SQLite.');
    }
    return created;
  }

  public update(id: string, patch: UpdateChapterInput, db?: Database.Database): ChapterSummary | null {
    const conn = this.getDb(db);
    const existing = this.findById(id, conn);
    if (!existing) {
      return null;
    }

    const updatedAt = new Date().toISOString();
    conn
      .prepare(
        `
        UPDATE chapters
        SET
          chapter_number = @chapter_number,
          title = @title,
          description = @description,
          cover_asset_id = @cover_asset_id,
          sort_order = @sort_order,
          status = @status,
          notes = @notes,
          updated_at = @updated_at
        WHERE id = @id
      `
      )
      .run({
        id,
        chapter_number: patch.chapter_number ?? existing.chapter_number,
        title: patch.title ?? existing.title,
        description: patch.description ?? existing.description,
        cover_asset_id:
          patch.cover_asset_id !== undefined ? patch.cover_asset_id : existing.cover_asset_id,
        sort_order: patch.sort_order ?? existing.sort_order,
        status: patch.status ?? existing.status,
        notes: patch.notes ?? existing.notes,
        updated_at: updatedAt,
      });

    return this.findById(id, conn);
  }

  public reorder(projectId: string, orderedChapterIds: string[], db?: Database.Database): void {
    const conn = this.getDb(db);
    const stmt = conn.prepare(
      'UPDATE chapters SET sort_order = ?, updated_at = ? WHERE id = ? AND project_id = ?'
    );
    const now = new Date().toISOString();
    orderedChapterIds.forEach((chapterId, index) => {
      stmt.run(index, now, chapterId, projectId);
    });
  }

  public delete(id: string, db?: Database.Database): boolean {
    const conn = this.getDb(db);
    const result = conn.prepare('DELETE FROM chapters WHERE id = ?').run(id);
    return result.changes > 0;
  }
}

export const chapterRepository = new ChapterRepository();
