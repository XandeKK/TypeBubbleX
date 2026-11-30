import type Database from 'better-sqlite3';
import type {
  OcrOrientationMode,
  RegionTranslationStatus,
  TextAttributionType,
  TextRegionClass,
  TextWritingDirection,
} from '../../shared/constants/domain.ts';
import type {
  AssociatedTextDetection,
  OcrLineBox,
  OuterBoundingBox,
  TextRegionOrigin,
  TextRegionRecord,
} from '../../shared/types/phase5.ts';
import { getDatabase } from '../db/connection.ts';

interface TextRegionRow {
  id: string;
  project_id: string;
  chapter_id: string;
  page_id: string;
  origin: TextRegionOrigin;
  region_class: TextRegionClass;
  reading_order: number;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  orientation_mode: OcrOrientationMode;
  outer_bbox_json: string | null;
  segmentation_json: string | null;
  associated_detections_json?: string | null;
  manually_edited?: number | null;
  source_detection_id?: string | null;
  detection_confidence: number | null;
  detection_provider: string | null;
  detection_model_version: string | null;
  crop_asset_path: string | null;
  crop_checksum: string | null;
  ocr_raw_text: string;
  ocr_reconstructed_text: string;
  ocr_line_boxes_json: string | null;
  ocr_confidence: number | null;
  ocr_provider: string | null;
  ocr_language: string;
  ocr_processed_at: string | null;
  corrected_source_text: string;
  writing_direction: TextWritingDirection;
  source_reviewed: number;
  source_modified_after_translation: number;
  attribution_type: TextAttributionType;
  speaker_character_id: string | null;
  attribution_label: string;
  translated_text: string;
  translation_status: RegionTranslationStatus;
  translation_notes: string;
  translation_updated_at: string | null;
  editor_layer_id: string | null;
  last_imported_at: string | null;
  imported_translation_snapshot: string | null;
  created_at: string;
  updated_at: string;
}

function parseJsonSafe<T>(raw: string | null | undefined): T | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function mapRowToRecord(row: TextRegionRow): TextRegionRecord {
  return {
    id: row.id,
    project_id: row.project_id,
    chapter_id: row.chapter_id,
    page_id: row.page_id,
    origin: row.origin,
    region_class: row.region_class,
    reading_order: row.reading_order,
    x: row.x,
    y: row.y,
    width: row.width,
    height: row.height,
    rotation: Number.isFinite(row.rotation) ? row.rotation : 0,
    orientation_mode: row.orientation_mode ?? 'horizontal',
    outer_bbox: parseJsonSafe<OuterBoundingBox>(row.outer_bbox_json),
    segmentation: parseJsonSafe<Array<{ x: number; y: number }>>(row.segmentation_json),
    associated_text_detections: parseJsonSafe<AssociatedTextDetection[]>(
      row.associated_detections_json
    ),
    manually_edited: row.manually_edited === 1,
    source_detection_id: row.source_detection_id ?? null,
    detection_confidence: row.detection_confidence,
    detection_provider: row.detection_provider,
    detection_model_version: row.detection_model_version,
    crop_asset_path: row.crop_asset_path,
    crop_checksum: row.crop_checksum,
    ocr_raw_text: row.ocr_raw_text,
    ocr_reconstructed_text: row.ocr_reconstructed_text ?? '',
    ocr_line_boxes: parseJsonSafe<OcrLineBox[]>(row.ocr_line_boxes_json),
    ocr_confidence: row.ocr_confidence,
    ocr_provider: row.ocr_provider,
    ocr_language: row.ocr_language,
    ocr_processed_at: row.ocr_processed_at,
    corrected_source_text: row.corrected_source_text,
    writing_direction: row.writing_direction,
    source_reviewed: row.source_reviewed === 1,
    source_modified_after_translation: row.source_modified_after_translation === 1,
    attribution_type: row.attribution_type,
    speaker_character_id: row.speaker_character_id,
    attribution_label: row.attribution_label,
    translated_text: row.translated_text,
    translation_status: row.translation_status,
    translation_notes: row.translation_notes,
    translation_updated_at: row.translation_updated_at,
    editor_layer_id: row.editor_layer_id,
    last_imported_at: row.last_imported_at,
    imported_translation_snapshot: row.imported_translation_snapshot,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

export class TextRegionRepository {
  private getDb(db?: Database.Database): Database.Database {
    return db ?? getDatabase();
  }

  public findByPageId(pageId: string, db?: Database.Database): TextRegionRecord[] {
    const conn = this.getDb(db);
    const rows = conn
      .prepare(
        'SELECT * FROM text_regions WHERE page_id = ? ORDER BY reading_order ASC, created_at ASC'
      )
      .all(pageId) as TextRegionRow[];
    return rows.map(mapRowToRecord);
  }

  public findById(id: string, db?: Database.Database): TextRegionRecord | null {
    const conn = this.getDb(db);
    const row = conn.prepare('SELECT * FROM text_regions WHERE id = ?').get(id) as
      | TextRegionRow
      | undefined;
    return row ? mapRowToRecord(row) : null;
  }

  public findByIds(ids: string[], db?: Database.Database): TextRegionRecord[] {
    if (ids.length === 0) return [];
    const conn = this.getDb(db);
    const placeholders = ids.map(() => '?').join(', ');
    const rows = conn
      .prepare(
        `SELECT * FROM text_regions WHERE id IN (${placeholders}) ORDER BY reading_order ASC, created_at ASC`
      )
      .all(...ids) as TextRegionRow[];
    return rows.map(mapRowToRecord);
  }

  public getNextReadingOrder(pageId: string, db?: Database.Database): number {
    const conn = this.getDb(db);
    const row = conn
      .prepare('SELECT COALESCE(MAX(reading_order), 0) AS max_order FROM text_regions WHERE page_id = ?')
      .get(pageId) as { max_order: number };
    return row.max_order + 1;
  }

  public create(record: TextRegionRecord, db?: Database.Database): TextRegionRecord {
    const conn = this.getDb(db);
    conn
      .prepare(
        `
        INSERT INTO text_regions (
          id, project_id, chapter_id, page_id, origin, region_class, reading_order,
          x, y, width, height, rotation, orientation_mode, outer_bbox_json, segmentation_json,
          associated_detections_json, manually_edited, source_detection_id,
          detection_confidence, detection_provider, detection_model_version,
          crop_asset_path, crop_checksum,
          ocr_raw_text, ocr_reconstructed_text, ocr_line_boxes_json,
          ocr_confidence, ocr_provider, ocr_language, ocr_processed_at,
          corrected_source_text, writing_direction, source_reviewed,
          source_modified_after_translation,
          attribution_type, speaker_character_id, attribution_label,
          translated_text, translation_status, translation_notes, translation_updated_at,
          editor_layer_id, last_imported_at, imported_translation_snapshot,
          created_at, updated_at
        ) VALUES (
          @id, @project_id, @chapter_id, @page_id, @origin, @region_class, @reading_order,
          @x, @y, @width, @height, @rotation, @orientation_mode, @outer_bbox_json, @segmentation_json,
          @associated_detections_json, @manually_edited, @source_detection_id,
          @detection_confidence, @detection_provider, @detection_model_version,
          @crop_asset_path, @crop_checksum,
          @ocr_raw_text, @ocr_reconstructed_text, @ocr_line_boxes_json,
          @ocr_confidence, @ocr_provider, @ocr_language, @ocr_processed_at,
          @corrected_source_text, @writing_direction, @source_reviewed,
          @source_modified_after_translation,
          @attribution_type, @speaker_character_id, @attribution_label,
          @translated_text, @translation_status, @translation_notes, @translation_updated_at,
          @editor_layer_id, @last_imported_at, @imported_translation_snapshot,
          @created_at, @updated_at
        )
      `
      )
      .run({
        ...record,
        outer_bbox_json: record.outer_bbox ? JSON.stringify(record.outer_bbox) : null,
        segmentation_json: record.segmentation ? JSON.stringify(record.segmentation) : null,
        associated_detections_json:
          record.associated_text_detections && record.associated_text_detections.length > 0
            ? JSON.stringify(record.associated_text_detections)
            : null,
        manually_edited: record.manually_edited ? 1 : 0,
        source_detection_id: record.source_detection_id ?? null,
        ocr_line_boxes_json: record.ocr_line_boxes ? JSON.stringify(record.ocr_line_boxes) : null,
        source_reviewed: record.source_reviewed ? 1 : 0,
        source_modified_after_translation: record.source_modified_after_translation ? 1 : 0,
      });

    return this.findById(record.id, conn)!;
  }

  public update(
    id: string,
    patch: Partial<Omit<TextRegionRecord, 'id' | 'project_id' | 'chapter_id' | 'page_id' | 'created_at'>>,
    db?: Database.Database
  ): TextRegionRecord | null {
    const conn = this.getDb(db);
    const existing = this.findById(id, conn);
    if (!existing) return null;

    const merged: TextRegionRecord = {
      ...existing,
      ...patch,
      updated_at: patch.updated_at ?? new Date().toISOString(),
    };

    conn
      .prepare(
        `
        UPDATE text_regions
        SET
          origin = @origin,
          region_class = @region_class,
          reading_order = @reading_order,
          x = @x,
          y = @y,
          width = @width,
          height = @height,
          rotation = @rotation,
          orientation_mode = @orientation_mode,
          outer_bbox_json = @outer_bbox_json,
          segmentation_json = @segmentation_json,
          associated_detections_json = @associated_detections_json,
          manually_edited = @manually_edited,
          source_detection_id = @source_detection_id,
          detection_confidence = @detection_confidence,
          detection_provider = @detection_provider,
          detection_model_version = @detection_model_version,
          crop_asset_path = @crop_asset_path,
          crop_checksum = @crop_checksum,
          ocr_raw_text = @ocr_raw_text,
          ocr_reconstructed_text = @ocr_reconstructed_text,
          ocr_line_boxes_json = @ocr_line_boxes_json,
          ocr_confidence = @ocr_confidence,
          ocr_provider = @ocr_provider,
          ocr_language = @ocr_language,
          ocr_processed_at = @ocr_processed_at,
          corrected_source_text = @corrected_source_text,
          writing_direction = @writing_direction,
          source_reviewed = @source_reviewed,
          source_modified_after_translation = @source_modified_after_translation,
          attribution_type = @attribution_type,
          speaker_character_id = @speaker_character_id,
          attribution_label = @attribution_label,
          translated_text = @translated_text,
          translation_status = @translation_status,
          translation_notes = @translation_notes,
          translation_updated_at = @translation_updated_at,
          editor_layer_id = @editor_layer_id,
          last_imported_at = @last_imported_at,
          imported_translation_snapshot = @imported_translation_snapshot,
          updated_at = @updated_at
        WHERE id = @id
      `
      )
      .run({
        id,
        origin: merged.origin,
        region_class: merged.region_class,
        reading_order: merged.reading_order,
        x: merged.x,
        y: merged.y,
        width: merged.width,
        height: merged.height,
        rotation: merged.rotation,
        orientation_mode: merged.orientation_mode,
        outer_bbox_json: merged.outer_bbox ? JSON.stringify(merged.outer_bbox) : null,
        segmentation_json: merged.segmentation ? JSON.stringify(merged.segmentation) : null,
        associated_detections_json:
          merged.associated_text_detections && merged.associated_text_detections.length > 0
            ? JSON.stringify(merged.associated_text_detections)
            : null,
        manually_edited: merged.manually_edited ? 1 : 0,
        source_detection_id: merged.source_detection_id ?? null,
        detection_confidence: merged.detection_confidence,
        detection_provider: merged.detection_provider,
        detection_model_version: merged.detection_model_version,
        crop_asset_path: merged.crop_asset_path,
        crop_checksum: merged.crop_checksum,
        ocr_raw_text: merged.ocr_raw_text,
        ocr_reconstructed_text: merged.ocr_reconstructed_text,
        ocr_line_boxes_json: merged.ocr_line_boxes ? JSON.stringify(merged.ocr_line_boxes) : null,
        ocr_confidence: merged.ocr_confidence,
        ocr_provider: merged.ocr_provider,
        ocr_language: merged.ocr_language,
        ocr_processed_at: merged.ocr_processed_at,
        corrected_source_text: merged.corrected_source_text,
        writing_direction: merged.writing_direction,
        source_reviewed: merged.source_reviewed ? 1 : 0,
        source_modified_after_translation: merged.source_modified_after_translation ? 1 : 0,
        attribution_type: merged.attribution_type,
        speaker_character_id: merged.speaker_character_id,
        attribution_label: merged.attribution_label,
        translated_text: merged.translated_text,
        translation_status: merged.translation_status,
        translation_notes: merged.translation_notes,
        translation_updated_at: merged.translation_updated_at,
        editor_layer_id: merged.editor_layer_id,
        last_imported_at: merged.last_imported_at,
        imported_translation_snapshot: merged.imported_translation_snapshot,
        updated_at: merged.updated_at,
      });

    return this.findById(id, conn);
  }

  public delete(id: string, db?: Database.Database): boolean {
    const conn = this.getDb(db);
    const result = conn.prepare('DELETE FROM text_regions WHERE id = ?').run(id);
    return result.changes > 0;
  }

  public deleteAiRegionsByPageId(pageId: string, db?: Database.Database): number {
    const conn = this.getDb(db);
    const result = conn
      .prepare("DELETE FROM text_regions WHERE page_id = ? AND origin = 'ai'")
      .run(pageId);
    return result.changes;
  }

  /**
   * Deletes only unmodified AI-generated regions so manually created regions
   * AND manually edited/reviewed/translated AI regions are always preserved.
   */
  public deleteUneditedAiRegionsByPageId(pageId: string, db?: Database.Database): number {
    const conn = this.getDb(db);
    const result = conn
      .prepare(
        `DELETE FROM text_regions
         WHERE page_id = ?
           AND origin = 'ai'
           AND COALESCE(manually_edited, 0) = 0
           AND source_reviewed = 0
           AND TRIM(COALESCE(corrected_source_text, '')) = ''
           AND TRIM(COALESCE(translated_text, '')) = ''
           AND editor_layer_id IS NULL`
      )
      .run(pageId);
    return result.changes;
  }

  public updateReadingOrders(
    pageId: string,
    orderedRegionIds: string[],
    db?: Database.Database
  ): TextRegionRecord[] {
    const conn = this.getDb(db);
    const stmt = conn.prepare(
      'UPDATE text_regions SET reading_order = ?, updated_at = ? WHERE id = ? AND page_id = ?'
    );
    const now = new Date().toISOString();
    orderedRegionIds.forEach((regionId, idx) => {
      stmt.run(idx + 1, now, regionId, pageId);
    });
    return this.findByPageId(pageId, conn);
  }
}

export const textRegionRepository = new TextRegionRepository();
