import type Database from 'better-sqlite3';
import type { PageStatus } from '../../shared/constants/domain.ts';
import type { PageEntity, ProjectAssetEntity, TranslationEntity } from '../../shared/types/database.ts';
import type { PageDetail, UpdateTranslationInput } from '../../shared/types/project.ts';
import { getDatabase } from '../db/connection.ts';
import { cleaningRepository } from './cleaningRepository.ts';

export class PageRepository {
  private getDb(db?: Database.Database): Database.Database {
    return db ?? getDatabase();
  }

  public findByChapterId(chapterId: string, db?: Database.Database): PageDetail[] {
    const conn = this.getDb(db);
    const pages = conn
      .prepare('SELECT * FROM pages WHERE chapter_id = ? ORDER BY page_number ASC')
      .all(chapterId) as PageEntity[];

    const assetStmt = conn.prepare('SELECT * FROM project_assets WHERE id = ?');
    const translationCountStmt = conn.prepare(
      'SELECT COUNT(*) AS count FROM translations WHERE page_id = ?'
    );
    const includeCleaning = cleaningRepository.hasCleaningTables(conn);

    return pages.map((page) => {
      const originalAsset = page.original_asset_id
        ? ((assetStmt.get(page.original_asset_id) as ProjectAssetEntity | undefined) ?? null)
        : null;
      const editedAsset = page.edited_asset_id
        ? ((assetStmt.get(page.edited_asset_id) as ProjectAssetEntity | undefined) ?? null)
        : null;
      const countRow = translationCountStmt.get(page.id) as { count: number };

      return {
        ...page,
        original_asset: originalAsset,
        edited_asset: editedAsset,
        translation_count: countRow.count,
        cleaning_summary: includeCleaning
          ? cleaningRepository.buildPageCleaningSummary(page.id, conn)
          : undefined,
      };
    });
  }

  public findById(id: string, db?: Database.Database): PageEntity | null {
    const conn = this.getDb(db);
    const row = conn.prepare('SELECT * FROM pages WHERE id = ?').get(id) as PageEntity | undefined;
    return row ?? null;
  }

  public getNextPageNumber(chapterId: string, db?: Database.Database): number {
    const conn = this.getDb(db);
    const row = conn
      .prepare('SELECT COALESCE(MAX(page_number), 0) AS max_page FROM pages WHERE chapter_id = ?')
      .get(chapterId) as { max_page: number };
    return row.max_page + 1;
  }

  public create(entity: PageEntity, db?: Database.Database): PageEntity {
    const conn = this.getDb(db);
    conn
      .prepare(
        `
        INSERT INTO pages (
          id, chapter_id, page_number, original_asset_id, edited_asset_id,
          width, height, status, created_at, updated_at
        ) VALUES (
          @id, @chapter_id, @page_number, @original_asset_id, @edited_asset_id,
          @width, @height, @status, @created_at, @updated_at
        )
      `
      )
      .run(entity);
    return entity;
  }

  public update(
    id: string,
    patch: {
      page_number?: number;
      edited_asset_id?: string | null;
      status?: PageStatus;
      width?: number | null;
      height?: number | null;
    },
    db?: Database.Database
  ): PageEntity | null {
    const conn = this.getDb(db);
    const existing = this.findById(id, conn);
    if (!existing) return null;

    const updatedAt = new Date().toISOString();
    conn
      .prepare(
        `
        UPDATE pages
        SET
          page_number = @page_number,
          edited_asset_id = @edited_asset_id,
          status = @status,
          width = @width,
          height = @height,
          updated_at = @updated_at
        WHERE id = @id
      `
      )
      .run({
        id,
        page_number: patch.page_number ?? existing.page_number,
        edited_asset_id:
          patch.edited_asset_id !== undefined ? patch.edited_asset_id : existing.edited_asset_id,
        status: patch.status ?? existing.status,
        width: patch.width !== undefined ? patch.width : existing.width,
        height: patch.height !== undefined ? patch.height : existing.height,
        updated_at: updatedAt,
      });

    return this.findById(id, conn);
  }

  public delete(id: string, db?: Database.Database): boolean {
    const conn = this.getDb(db);
    const result = conn.prepare('DELETE FROM pages WHERE id = ?').run(id);
    return result.changes > 0;
  }

  public reorder(chapterId: string, orderedPageIds: string[], db?: Database.Database): void {
    const conn = this.getDb(db);
    const existing = conn
      .prepare('SELECT id FROM pages WHERE chapter_id = ? ORDER BY page_number ASC')
      .all(chapterId) as Array<{ id: string }>;

    const existingSet = new Set(existing.map((r) => r.id));
    const finalOrder: string[] = [];
    for (const id of orderedPageIds) {
      if (existingSet.has(id) && !finalOrder.includes(id)) {
        finalOrder.push(id);
      }
    }
    for (const row of existing) {
      if (!finalOrder.includes(row.id)) {
        finalOrder.push(row.id);
      }
    }

    const now = new Date().toISOString();
    // Phase 1: shift to non-colliding positive range
    const shiftStmt = conn.prepare(
      'UPDATE pages SET page_number = page_number + 1000000 WHERE chapter_id = ?'
    );
    shiftStmt.run(chapterId);

    // Phase 2: assign clean 1..N sequence
    const updateStmt = conn.prepare(
      'UPDATE pages SET page_number = ?, updated_at = ? WHERE id = ? AND chapter_id = ?'
    );
    finalOrder.forEach((id, index) => {
      updateStmt.run(index + 1, now, id, chapterId);
    });
  }

  public placePagesInSequence(
    chapterId: string,
    newPageIds: string[],
    placementMode: 'replace_selected' | 'insert_before' | 'insert_after' | 'append_end',
    anchorPageIds: string[],
    db?: Database.Database
  ): void {
    const conn = this.getDb(db);
    const allCurrent = (
      conn
        .prepare('SELECT id FROM pages WHERE chapter_id = ? ORDER BY page_number ASC')
        .all(chapterId) as Array<{ id: string }>
    ).map((r) => r.id);

    const newSet = new Set(newPageIds);
    const oldOrder = allCurrent.filter((id) => !newSet.has(id));
    const anchorSet = new Set(anchorPageIds.filter((id) => oldOrder.includes(id)));

    if (anchorSet.size === 0 || placementMode === 'append_end') {
      this.reorder(chapterId, [...oldOrder, ...newPageIds], conn);
      return;
    }

    let firstIdx = -1;
    let lastIdx = -1;
    oldOrder.forEach((id, idx) => {
      if (anchorSet.has(id)) {
        if (firstIdx === -1) firstIdx = idx;
        lastIdx = idx;
      }
    });

    if (placementMode === 'replace_selected') {
      const delStmt = conn.prepare('DELETE FROM pages WHERE id = ? AND chapter_id = ?');
      for (const anchorId of anchorSet) {
        delStmt.run(anchorId, chapterId);
      }
      const before = oldOrder.slice(0, firstIdx).filter((id) => !anchorSet.has(id));
      const after = oldOrder.slice(firstIdx).filter((id) => !anchorSet.has(id));
      this.reorder(chapterId, [...before, ...newPageIds, ...after], conn);
      return;
    }

    if (placementMode === 'insert_before') {
      const finalOrder = [
        ...oldOrder.slice(0, firstIdx),
        ...newPageIds,
        ...oldOrder.slice(firstIdx),
      ];
      this.reorder(chapterId, finalOrder, conn);
      return;
    }

    // insert_after
    const finalOrder = [
      ...oldOrder.slice(0, lastIdx + 1),
      ...newPageIds,
      ...oldOrder.slice(lastIdx + 1),
    ];
    this.reorder(chapterId, finalOrder, conn);
  }

  public findTranslationsByPageId(pageId: string, db?: Database.Database): TranslationEntity[] {
    const conn = this.getDb(db);
    return conn
      .prepare('SELECT * FROM translations WHERE page_id = ? ORDER BY region_index ASC, created_at ASC')
      .all(pageId) as TranslationEntity[];
  }

  public findTranslationById(id: string, db?: Database.Database): TranslationEntity | null {
    const conn = this.getDb(db);
    const row = conn.prepare('SELECT * FROM translations WHERE id = ?').get(id) as
      | TranslationEntity
      | undefined;
    return row ?? null;
  }

  public getNextRegionIndex(pageId: string, db?: Database.Database): number {
    const conn = this.getDb(db);
    const row = conn
      .prepare('SELECT COALESCE(MAX(region_index), 0) AS max_idx FROM translations WHERE page_id = ?')
      .get(pageId) as { max_idx: number };
    return row.max_idx + 1;
  }

  public createTranslation(entity: TranslationEntity, db?: Database.Database): TranslationEntity {
    const conn = this.getDb(db);
    conn
      .prepare(
        `
        INSERT INTO translations (
          id, page_id, region_index, source_text, translated_text, speaker_character_id,
          font_family, font_size, position_json, notes, created_at, updated_at
        ) VALUES (
          @id, @page_id, @region_index, @source_text, @translated_text, @speaker_character_id,
          @font_family, @font_size, @position_json, @notes, @created_at, @updated_at
        )
      `
      )
      .run(entity);
    return entity;
  }

  public updateTranslation(
    id: string,
    patch: UpdateTranslationInput,
    db?: Database.Database
  ): TranslationEntity | null {
    const conn = this.getDb(db);
    const existing = this.findTranslationById(id, conn);
    if (!existing) return null;

    const updatedAt = new Date().toISOString();
    conn
      .prepare(
        `
        UPDATE translations
        SET
          region_index = @region_index,
          source_text = @source_text,
          translated_text = @translated_text,
          speaker_character_id = @speaker_character_id,
          font_family = @font_family,
          font_size = @font_size,
          position_json = @position_json,
          notes = @notes,
          updated_at = @updated_at
        WHERE id = @id
      `
      )
      .run({
        id,
        region_index: patch.region_index ?? existing.region_index,
        source_text: patch.source_text ?? existing.source_text,
        translated_text: patch.translated_text ?? existing.translated_text,
        speaker_character_id:
          patch.speaker_character_id !== undefined
            ? patch.speaker_character_id
            : existing.speaker_character_id,
        font_family: patch.font_family !== undefined ? patch.font_family : existing.font_family,
        font_size: patch.font_size !== undefined ? patch.font_size : existing.font_size,
        position_json: patch.position_json ?? existing.position_json,
        notes: patch.notes ?? existing.notes,
        updated_at: updatedAt,
      });

    return this.findTranslationById(id, conn);
  }

  public deleteTranslation(id: string, db?: Database.Database): boolean {
    const conn = this.getDb(db);
    const result = conn.prepare('DELETE FROM translations WHERE id = ?').run(id);
    return result.changes > 0;
  }
}

export const pageRepository = new PageRepository();
