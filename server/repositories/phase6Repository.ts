import type Database from 'better-sqlite3';
import type {
  LongPageSplitRecord,
  PageMergeConfig,
  PageMergeDirection,
  PageMergeRecord,
  SequencePlacementMode,
  SplitCutLine,
  SplitOutputPageRef,
  StitchConfig,
} from '../../shared/types/phase6.ts';
import { getDatabase } from '../db/connection.ts';

interface RawSplitRow {
  id: string;
  project_id: string;
  chapter_id: string;
  operation_mode?: 'stitch_and_split' | 'single_image';
  source_asset_id: string;
  source_file_name?: string;
  source_page_ids_json?: string;
  stitch_config_json?: string | null;
  placement_mode?: SequencePlacementMode;
  name: string;
  image_width: number;
  image_height: number;
  target_page_height: number;
  final_page_height: number | null;
  adaptive_spacing: number;
  cuts_json: string;
  segment_order_json: string;
  output_pages_json: string;
  status: 'draft' | 'completed';
  metadata_json: string;
  created_at: string;
  updated_at: string;
}

interface RawMergeRow {
  id: string;
  project_id: string;
  chapter_id: string;
  direction: PageMergeDirection;
  config_json: string;
  output_asset_id: string | null;
  output_page_id: string | null;
  width: number;
  height: number;
  created_at: string;
}

function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function toSplitRecord(row: RawSplitRow): LongPageSplitRecord {
  const sourcePageIds = safeJsonParse<string[]>(row.source_page_ids_json, []);
  return {
    id: row.id,
    project_id: row.project_id,
    chapter_id: row.chapter_id,
    operation_mode:
      row.operation_mode === 'stitch_and_split' || sourcePageIds.length > 0
        ? 'stitch_and_split'
        : 'single_image',
    source_asset_id: row.source_asset_id,
    source_file_name: row.source_file_name ?? '',
    source_page_ids: sourcePageIds,
    stitch_config: row.stitch_config_json
      ? safeJsonParse<StitchConfig | null>(row.stitch_config_json, null)
      : null,
    placement_mode: row.placement_mode ?? 'append_end',
    name: row.name,
    image_width: row.image_width,
    image_height: row.image_height,
    target_page_height: row.target_page_height,
    final_page_height: row.final_page_height,
    adaptive_spacing: Boolean(row.adaptive_spacing),
    cuts: safeJsonParse<SplitCutLine[]>(row.cuts_json, []),
    segment_order: safeJsonParse<number[]>(row.segment_order_json, []),
    output_pages: safeJsonParse<SplitOutputPageRef[]>(row.output_pages_json, []),
    status: row.status,
    metadata: safeJsonParse<Record<string, unknown>>(row.metadata_json, {}),
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

function toMergeRecord(row: RawMergeRow): PageMergeRecord {
  return {
    id: row.id,
    project_id: row.project_id,
    chapter_id: row.chapter_id,
    direction: row.direction,
    config: safeJsonParse<PageMergeConfig>(row.config_json, {
      pageIds: [],
      direction: row.direction,
      spacing: 0,
      alignment: 'center',
      scaling: 'none',
      backgroundColor: '#000000',
      outputFormat: 'png',
    }),
    output_asset_id: row.output_asset_id,
    output_page_id: row.output_page_id,
    width: row.width,
    height: row.height,
    created_at: row.created_at,
  };
}

export class Phase6Repository {
  private getDb(db?: Database.Database): Database.Database {
    return db ?? getDatabase();
  }

  public listSplitsByChapter(chapterId: string, db?: Database.Database): LongPageSplitRecord[] {
    const conn = this.getDb(db);
    const rows = conn
      .prepare(
        `
        SELECT s.*, COALESCE(a.file_name, '') AS source_file_name
        FROM long_page_splits s
        LEFT JOIN project_assets a ON a.id = s.source_asset_id
        WHERE s.chapter_id = ?
        ORDER BY s.updated_at DESC
      `
      )
      .all(chapterId) as RawSplitRow[];
    return rows.map(toSplitRecord);
  }

  public listSplitsByProject(projectId: string, db?: Database.Database): LongPageSplitRecord[] {
    const conn = this.getDb(db);
    const rows = conn
      .prepare(
        `
        SELECT s.*, COALESCE(a.file_name, '') AS source_file_name
        FROM long_page_splits s
        LEFT JOIN project_assets a ON a.id = s.source_asset_id
        WHERE s.project_id = ?
        ORDER BY s.updated_at DESC
      `
      )
      .all(projectId) as RawSplitRow[];
    return rows.map(toSplitRecord);
  }

  public findSplitById(id: string, db?: Database.Database): LongPageSplitRecord | null {
    const conn = this.getDb(db);
    const row = conn
      .prepare(
        `
        SELECT s.*, COALESCE(a.file_name, '') AS source_file_name
        FROM long_page_splits s
        LEFT JOIN project_assets a ON a.id = s.source_asset_id
        WHERE s.id = ?
      `
      )
      .get(id) as RawSplitRow | undefined;
    return row ? toSplitRecord(row) : null;
  }

  public createSplit(record: LongPageSplitRecord, db?: Database.Database): LongPageSplitRecord {
    const conn = this.getDb(db);
    conn
      .prepare(
        `
        INSERT INTO long_page_splits (
          id, project_id, chapter_id, operation_mode, source_asset_id,
          source_page_ids_json, stitch_config_json, placement_mode, name,
          image_width, image_height, target_page_height, final_page_height,
          adaptive_spacing, cuts_json, segment_order_json, output_pages_json,
          status, metadata_json, created_at, updated_at
        ) VALUES (
          @id, @project_id, @chapter_id, @operation_mode, @source_asset_id,
          @source_page_ids_json, @stitch_config_json, @placement_mode, @name,
          @image_width, @image_height, @target_page_height, @final_page_height,
          @adaptive_spacing, @cuts_json, @segment_order_json, @output_pages_json,
          @status, @metadata_json, @created_at, @updated_at
        )
      `
      )
      .run({
        id: record.id,
        project_id: record.project_id,
        chapter_id: record.chapter_id,
        operation_mode: record.operation_mode,
        source_asset_id: record.source_asset_id,
        source_page_ids_json: JSON.stringify(record.source_page_ids ?? []),
        stitch_config_json: record.stitch_config ? JSON.stringify(record.stitch_config) : null,
        placement_mode: record.placement_mode ?? 'append_end',
        name: record.name,
        image_width: record.image_width,
        image_height: record.image_height,
        target_page_height: record.target_page_height,
        final_page_height: record.final_page_height,
        adaptive_spacing: record.adaptive_spacing ? 1 : 0,
        cuts_json: JSON.stringify(record.cuts),
        segment_order_json: JSON.stringify(record.segment_order),
        output_pages_json: JSON.stringify(record.output_pages),
        status: record.status,
        metadata_json: JSON.stringify(record.metadata),
        created_at: record.created_at,
        updated_at: record.updated_at,
      });
    return this.findSplitById(record.id, conn)!;
  }

  public updateSplit(
    id: string,
    patch: Partial<{
      operation_mode: 'stitch_and_split' | 'single_image';
      source_asset_id: string;
      source_page_ids: string[];
      stitch_config: StitchConfig | null;
      placement_mode: SequencePlacementMode;
      name: string;
      image_width: number;
      image_height: number;
      target_page_height: number;
      final_page_height: number | null;
      adaptive_spacing: boolean;
      cuts: SplitCutLine[];
      segment_order: number[];
      output_pages: SplitOutputPageRef[];
      status: 'draft' | 'completed';
      metadata: Record<string, unknown>;
    }>,
    db?: Database.Database
  ): LongPageSplitRecord | null {
    const conn = this.getDb(db);
    const existing = this.findSplitById(id, conn);
    if (!existing) return null;

    const updatedAt = new Date().toISOString();
    conn
      .prepare(
        `
        UPDATE long_page_splits
        SET
          operation_mode = @operation_mode,
          source_asset_id = @source_asset_id,
          source_page_ids_json = @source_page_ids_json,
          stitch_config_json = @stitch_config_json,
          placement_mode = @placement_mode,
          name = @name,
          image_width = @image_width,
          image_height = @image_height,
          target_page_height = @target_page_height,
          final_page_height = @final_page_height,
          adaptive_spacing = @adaptive_spacing,
          cuts_json = @cuts_json,
          segment_order_json = @segment_order_json,
          output_pages_json = @output_pages_json,
          status = @status,
          metadata_json = @metadata_json,
          updated_at = @updated_at
        WHERE id = @id
      `
      )
      .run({
        id,
        operation_mode: patch.operation_mode ?? existing.operation_mode,
        source_asset_id: patch.source_asset_id ?? existing.source_asset_id,
        source_page_ids_json: JSON.stringify(patch.source_page_ids ?? existing.source_page_ids),
        stitch_config_json:
          patch.stitch_config !== undefined
            ? patch.stitch_config
              ? JSON.stringify(patch.stitch_config)
              : null
            : existing.stitch_config
              ? JSON.stringify(existing.stitch_config)
              : null,
        placement_mode: patch.placement_mode ?? existing.placement_mode,
        name: patch.name !== undefined ? patch.name : existing.name,
        image_width: patch.image_width ?? existing.image_width,
        image_height: patch.image_height ?? existing.image_height,
        target_page_height: patch.target_page_height ?? existing.target_page_height,
        final_page_height:
          patch.final_page_height !== undefined
            ? patch.final_page_height
            : existing.final_page_height,
        adaptive_spacing:
          (patch.adaptive_spacing !== undefined
            ? patch.adaptive_spacing
            : existing.adaptive_spacing)
            ? 1
            : 0,
        cuts_json: JSON.stringify(patch.cuts ?? existing.cuts),
        segment_order_json: JSON.stringify(patch.segment_order ?? existing.segment_order),
        output_pages_json: JSON.stringify(patch.output_pages ?? existing.output_pages),
        status: patch.status ?? existing.status,
        metadata_json: JSON.stringify(patch.metadata ?? existing.metadata),
        updated_at: updatedAt,
      });

    return this.findSplitById(id, conn);
  }

  public deleteSplit(id: string, db?: Database.Database): boolean {
    const conn = this.getDb(db);
    const res = conn.prepare('DELETE FROM long_page_splits WHERE id = ?').run(id);
    return res.changes > 0;
  }

  public listMergesByChapter(chapterId: string, db?: Database.Database): PageMergeRecord[] {
    const conn = this.getDb(db);
    const rows = conn
      .prepare('SELECT * FROM page_merges WHERE chapter_id = ? ORDER BY created_at DESC')
      .all(chapterId) as RawMergeRow[];
    return rows.map(toMergeRecord);
  }

  public listMergesByProject(projectId: string, db?: Database.Database): PageMergeRecord[] {
    const conn = this.getDb(db);
    const rows = conn
      .prepare('SELECT * FROM page_merges WHERE project_id = ? ORDER BY created_at DESC')
      .all(projectId) as RawMergeRow[];
    return rows.map(toMergeRecord);
  }

  public createMerge(record: PageMergeRecord, db?: Database.Database): PageMergeRecord {
    const conn = this.getDb(db);
    conn
      .prepare(
        `
        INSERT INTO page_merges (
          id, project_id, chapter_id, direction, config_json,
          output_asset_id, output_page_id, width, height, created_at
        ) VALUES (
          @id, @project_id, @chapter_id, @direction, @config_json,
          @output_asset_id, @output_page_id, @width, @height, @created_at
        )
      `
      )
      .run({
        id: record.id,
        project_id: record.project_id,
        chapter_id: record.chapter_id,
        direction: record.direction,
        config_json: JSON.stringify(record.config),
        output_asset_id: record.output_asset_id,
        output_page_id: record.output_page_id,
        width: record.width,
        height: record.height,
        created_at: record.created_at,
      });
    return record;
  }
}

export const phase6Repository = new Phase6Repository();
