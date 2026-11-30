import type Database from 'better-sqlite3';
import type {
  CleaningDetectionClass,
  CleaningDetectionRecord,
  CleaningDetectionReviewStatus,
  CleaningJobRecord,
  CleaningJobStatus,
  CleaningJobType,
  CleaningMaskRecord,
  CleaningMaskSourceType,
  CleaningModelKind,
  CleaningModelOnnxMetadata,
  CleaningModelValidationStatus,
  CleanVersionSourceType,
  CleanVersionStatus,
  PageCleaningStatus,
  PageCleaningSummary,
  PageCleanVersionRecord,
} from '../../shared/types/phase7a.ts';
import { getDatabase } from '../db/connection.ts';

export interface StoredCleaningModelRow {
  id: string;
  kind: CleaningModelKind;
  repo_id: string;
  revision: string;
  file_name: string;
  local_path: string;
  expected_sha256: string;
  actual_sha256: string | null;
  sha256_verified: boolean;
  size_bytes: number;
  license: string;
  validation_status: CleaningModelValidationStatus;
  validation_error: string | null;
  onnx_metadata: CleaningModelOnnxMetadata | null;
  installed_at: string;
  verified_at: string | null;
  updated_at: string;
}

interface RawModelRow {
  id: string;
  kind: CleaningModelKind;
  repo_id: string;
  revision: string;
  file_name: string;
  local_path: string;
  expected_sha256: string;
  actual_sha256: string | null;
  sha256_verified: number;
  size_bytes: number;
  license: string;
  validation_status: CleaningModelValidationStatus;
  validation_error: string | null;
  onnx_metadata_json: string | null;
  installed_at: string;
  verified_at: string | null;
  updated_at: string;
}

interface RawDetectionRow {
  id: string;
  project_id: string;
  chapter_id: string;
  page_id: string;
  model_id: string;
  class_id: number;
  class_name: CleaningDetectionClass;
  confidence: number;
  x: number;
  y: number;
  width: number;
  height: number;
  tile_index: number;
  included_in_mask: number;
  review_status?: CleaningDetectionReviewStatus | null;
  has_mask?: number;
  mask_relative_path?: string | null;
  mask_bbox_x?: number | null;
  mask_bbox_y?: number | null;
  mask_bbox_width?: number | null;
  mask_bbox_height?: number | null;
  mask_pixel_count?: number;
  created_at: string;
  updated_at: string;
}

interface RawMaskRow {
  id: string;
  project_id: string;
  chapter_id: string;
  page_id: string;
  asset_id: string;
  base_mask_asset_id?: string | null;
  manual_delta_asset_id?: string | null;
  source_type: CleaningMaskSourceType;
  provider_id: string | null;
  width: number;
  height: number;
  is_active: number;
  metadata_json: string;
  created_at: string;
  updated_at: string;
}

interface RawCleanVersionRow {
  id: string;
  project_id: string;
  chapter_id: string;
  page_id: string;
  asset_id: string;
  file_name?: string | null;
  mask_id: string | null;
  job_id: string | null;
  source_type: CleanVersionSourceType;
  provider_id: string | null;
  provider_version: string | null;
  status: CleanVersionStatus;
  is_approved: number;
  width: number;
  height: number;
  dimension_mismatch: number;
  metadata_json: string;
  created_at: string;
  updated_at: string;
}

interface RawJobRow {
  id: string;
  project_id: string;
  chapter_id: string;
  page_id: string;
  provider_id: string;
  provider_version: string | null;
  job_type: CleaningJobType;
  input_image_path: string;
  mask_id: string | null;
  mask_path: string | null;
  output_asset_id: string | null;
  output_image_path: string | null;
  config_json: string;
  status: CleaningJobStatus;
  progress: number;
  stage: string;
  error_code: string | null;
  error_message: string | null;
  logs: string;
  created_at: string;
  started_at: string | null;
  completed_at: string | null;
  updated_at: string;
}

function parseJsonObject(raw: string | null | undefined): Record<string, unknown> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function parseOnnxMetadata(raw: string | null | undefined): CleaningModelOnnxMetadata | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as CleaningModelOnnxMetadata;
    if (parsed && Array.isArray(parsed.inputs) && Array.isArray(parsed.outputs)) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

function toModelRow(row: RawModelRow): StoredCleaningModelRow {
  return {
    id: row.id,
    kind: row.kind,
    repo_id: row.repo_id,
    revision: row.revision,
    file_name: row.file_name,
    local_path: row.local_path,
    expected_sha256: row.expected_sha256,
    actual_sha256: row.actual_sha256,
    sha256_verified: row.sha256_verified === 1,
    size_bytes: row.size_bytes,
    license: row.license,
    validation_status: row.validation_status,
    validation_error: row.validation_error,
    onnx_metadata: parseOnnxMetadata(row.onnx_metadata_json),
    installed_at: row.installed_at,
    verified_at: row.verified_at,
    updated_at: row.updated_at,
  };
}

function normalizeReviewStatus(raw: unknown): CleaningDetectionReviewStatus {
  if (raw === 'approved' || raw === 'rejected') return raw;
  return 'pending';
}

function toDetectionRecord(row: RawDetectionRow): CleaningDetectionRecord {
  return {
    id: row.id,
    project_id: row.project_id,
    chapter_id: row.chapter_id,
    page_id: row.page_id,
    model_id: row.model_id,
    class_id: row.class_id,
    class_name: row.class_name,
    confidence: row.confidence,
    x: row.x,
    y: row.y,
    width: row.width,
    height: row.height,
    tile_index: row.tile_index,
    included_in_mask: row.included_in_mask === 1,
    review_status: normalizeReviewStatus(row.review_status),
    has_mask: row.has_mask === 1,
    mask_relative_path: row.mask_relative_path ?? null,
    mask_bbox_x: row.mask_bbox_x ?? null,
    mask_bbox_y: row.mask_bbox_y ?? null,
    mask_bbox_width: row.mask_bbox_width ?? null,
    mask_bbox_height: row.mask_bbox_height ?? null,
    mask_pixel_count: row.mask_pixel_count ?? 0,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

function toMaskRecord(row: RawMaskRow): CleaningMaskRecord {
  return {
    id: row.id,
    project_id: row.project_id,
    chapter_id: row.chapter_id,
    page_id: row.page_id,
    asset_id: row.asset_id,
    base_mask_asset_id: row.base_mask_asset_id ?? null,
    manual_delta_asset_id: row.manual_delta_asset_id ?? null,
    source_type: row.source_type,
    provider_id: row.provider_id,
    width: row.width,
    height: row.height,
    is_active: row.is_active === 1,
    metadata: parseJsonObject(row.metadata_json),
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

function toCleanVersionRecord(row: RawCleanVersionRow): PageCleanVersionRecord {
  return {
    id: row.id,
    project_id: row.project_id,
    chapter_id: row.chapter_id,
    page_id: row.page_id,
    asset_id: row.asset_id,
    file_name: row.file_name ?? null,
    mask_id: row.mask_id,
    job_id: row.job_id,
    source_type: row.source_type,
    provider_id: row.provider_id,
    provider_version: row.provider_version,
    status: row.status,
    is_approved: row.is_approved === 1,
    width: row.width,
    height: row.height,
    dimension_mismatch: row.dimension_mismatch === 1,
    metadata: parseJsonObject(row.metadata_json),
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

function toJobRecord(row: RawJobRow): CleaningJobRecord {
  return {
    id: row.id,
    project_id: row.project_id,
    chapter_id: row.chapter_id,
    page_id: row.page_id,
    provider_id: row.provider_id,
    provider_version: row.provider_version,
    job_type: row.job_type,
    input_image_path: row.input_image_path,
    mask_id: row.mask_id,
    mask_path: row.mask_path,
    output_asset_id: row.output_asset_id,
    output_image_path: row.output_image_path,
    config: parseJsonObject(row.config_json),
    status: row.status,
    progress: row.progress,
    stage: row.stage,
    error_code: row.error_code,
    error_message: row.error_message,
    logs: row.logs,
    created_at: row.created_at,
    started_at: row.started_at,
    completed_at: row.completed_at,
    updated_at: row.updated_at,
  };
}

export class CleaningRepository {
  private getDb(db?: Database.Database): Database.Database {
    return db ?? getDatabase();
  }

  public hasCleaningTables(db?: Database.Database): boolean {
    const conn = this.getDb(db);
    const row = conn
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'cleaning_masks'")
      .get();
    return Boolean(row);
  }

  public hasTable(
    tableName: 'cleaning_models' | 'cleaning_detections' | 'rfdetr_page_cache',
    db?: Database.Database
  ): boolean {
    const conn = this.getDb(db);
    const row = conn
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?")
      .get(tableName);
    return Boolean(row);
  }

  // ---------------------------------------------------------------------------
  // INSTALLED CLEANING ONNX MODELS
  // ---------------------------------------------------------------------------

  public upsertInstalledModel(
    record: StoredCleaningModelRow,
    db?: Database.Database
  ): StoredCleaningModelRow {
    const conn = this.getDb(db);
    conn
      .prepare(
        `
        INSERT INTO cleaning_models (
          id, kind, repo_id, revision, file_name, local_path,
          expected_sha256, actual_sha256, sha256_verified, size_bytes, license,
          validation_status, validation_error, onnx_metadata_json,
          installed_at, verified_at, updated_at
        ) VALUES (
          @id, @kind, @repo_id, @revision, @file_name, @local_path,
          @expected_sha256, @actual_sha256, @sha256_verified, @size_bytes, @license,
          @validation_status, @validation_error, @onnx_metadata_json,
          @installed_at, @verified_at, @updated_at
        )
        ON CONFLICT(id) DO UPDATE SET
          kind = excluded.kind,
          repo_id = excluded.repo_id,
          revision = excluded.revision,
          file_name = excluded.file_name,
          local_path = excluded.local_path,
          expected_sha256 = excluded.expected_sha256,
          actual_sha256 = excluded.actual_sha256,
          sha256_verified = excluded.sha256_verified,
          size_bytes = excluded.size_bytes,
          license = excluded.license,
          validation_status = excluded.validation_status,
          validation_error = excluded.validation_error,
          onnx_metadata_json = excluded.onnx_metadata_json,
          verified_at = excluded.verified_at,
          updated_at = excluded.updated_at
      `
      )
      .run({
        id: record.id,
        kind: record.kind,
        repo_id: record.repo_id,
        revision: record.revision,
        file_name: record.file_name,
        local_path: record.local_path,
        expected_sha256: record.expected_sha256,
        actual_sha256: record.actual_sha256,
        sha256_verified: record.sha256_verified ? 1 : 0,
        size_bytes: record.size_bytes,
        license: record.license,
        validation_status: record.validation_status,
        validation_error: record.validation_error,
        onnx_metadata_json: record.onnx_metadata ? JSON.stringify(record.onnx_metadata) : null,
        installed_at: record.installed_at,
        verified_at: record.verified_at,
        updated_at: record.updated_at,
      });
    return this.findInstalledModelById(record.id, conn)!;
  }

  public findInstalledModelById(
    id: string,
    db?: Database.Database
  ): StoredCleaningModelRow | null {
    const conn = this.getDb(db);
    if (!this.hasTable('cleaning_models', conn)) return null;
    const row = conn.prepare('SELECT * FROM cleaning_models WHERE id = ?').get(id) as
      | RawModelRow
      | undefined;
    return row ? toModelRow(row) : null;
  }

  public listInstalledModels(db?: Database.Database): StoredCleaningModelRow[] {
    const conn = this.getDb(db);
    if (!this.hasTable('cleaning_models', conn)) return [];
    const rows = conn
      .prepare('SELECT * FROM cleaning_models ORDER BY kind ASC, id ASC')
      .all() as RawModelRow[];
    return rows.map(toModelRow);
  }

  public deleteInstalledModel(id: string, db?: Database.Database): void {
    const conn = this.getDb(db);
    if (!this.hasTable('cleaning_models', conn)) return;
    conn.prepare('DELETE FROM cleaning_models WHERE id = ?').run(id);
  }

  // ---------------------------------------------------------------------------
  // COMIC TEXT & BUBBLE DETECTIONS
  // ---------------------------------------------------------------------------

  public replacePageDetections(
    pageId: string,
    detections: CleaningDetectionRecord[],
    db?: Database.Database
  ): CleaningDetectionRecord[] {
    const conn = this.getDb(db);
    const tx = conn.transaction(() => {
      conn.prepare('DELETE FROM cleaning_detections WHERE page_id = ?').run(pageId);
      const insertStmt = conn.prepare(`
        INSERT INTO cleaning_detections (
          id, project_id, chapter_id, page_id, model_id,
          class_id, class_name, confidence, x, y, width, height,
          tile_index, included_in_mask, review_status,
          has_mask, mask_relative_path, mask_bbox_x, mask_bbox_y,
          mask_bbox_width, mask_bbox_height, mask_pixel_count,
          created_at, updated_at
        ) VALUES (
          @id, @project_id, @chapter_id, @page_id, @model_id,
          @class_id, @class_name, @confidence, @x, @y, @width, @height,
          @tile_index, @included_in_mask, @review_status,
          @has_mask, @mask_relative_path, @mask_bbox_x, @mask_bbox_y,
          @mask_bbox_width, @mask_bbox_height, @mask_pixel_count,
          @created_at, @updated_at
        )
      `);
      for (const det of detections) {
        insertStmt.run({
          id: det.id,
          project_id: det.project_id,
          chapter_id: det.chapter_id,
          page_id: det.page_id,
          model_id: det.model_id,
          class_id: det.class_id,
          class_name: det.class_name,
          confidence: det.confidence,
          x: det.x,
          y: det.y,
          width: det.width,
          height: det.height,
          tile_index: det.tile_index,
          included_in_mask: det.included_in_mask ? 1 : 0,
          review_status: det.review_status ?? 'approved',
          has_mask: det.has_mask ? 1 : 0,
          mask_relative_path: det.mask_relative_path ?? null,
          mask_bbox_x: det.mask_bbox_x ?? null,
          mask_bbox_y: det.mask_bbox_y ?? null,
          mask_bbox_width: det.mask_bbox_width ?? null,
          mask_bbox_height: det.mask_bbox_height ?? null,
          mask_pixel_count: det.mask_pixel_count ?? 0,
          created_at: det.created_at,
          updated_at: det.updated_at,
        });
      }
    });
    tx();
    return this.listDetectionsByPageId(pageId, conn);
  }

  public listDetectionsByPageId(
    pageId: string,
    db?: Database.Database
  ): CleaningDetectionRecord[] {
    const conn = this.getDb(db);
    if (!this.hasTable('cleaning_detections', conn)) return [];
    const rows = conn
      .prepare(
        'SELECT * FROM cleaning_detections WHERE page_id = ? ORDER BY y ASC, x ASC, confidence DESC'
      )
      .all(pageId) as RawDetectionRow[];
    return rows.map(toDetectionRecord);
  }

  public findDetectionById(
    pageId: string,
    detectionId: string,
    db?: Database.Database
  ): CleaningDetectionRecord | null {
    const conn = this.getDb(db);
    if (!this.hasTable('cleaning_detections', conn)) return null;
    const row = conn
      .prepare('SELECT * FROM cleaning_detections WHERE id = ? AND page_id = ?')
      .get(detectionId, pageId) as RawDetectionRow | undefined;
    return row ? toDetectionRecord(row) : null;
  }

  public updateDetectionIncludedInMask(
    pageId: string,
    detectionId: string,
    includedInMask: boolean,
    db?: Database.Database
  ): CleaningDetectionRecord | null {
    const conn = this.getDb(db);
    conn
      .prepare(
        'UPDATE cleaning_detections SET included_in_mask = ?, updated_at = ? WHERE id = ? AND page_id = ?'
      )
      .run(includedInMask ? 1 : 0, new Date().toISOString(), detectionId, pageId);
    return this.findDetectionById(pageId, detectionId, conn);
  }

  public updateDetectionReviewState(
    pageId: string,
    detectionId: string,
    patch: {
      review_status?: CleaningDetectionReviewStatus;
      included_in_mask?: boolean;
    },
    db?: Database.Database
  ): CleaningDetectionRecord | null {
    const conn = this.getDb(db);
    const existing = this.findDetectionById(pageId, detectionId, conn);
    if (!existing) return null;

    const nextReviewStatus = patch.review_status ?? existing.review_status;
    // Rejecting a detection always excludes it from the final effective mask.
    const nextIncluded =
      nextReviewStatus === 'rejected'
        ? false
        : patch.included_in_mask !== undefined
          ? patch.included_in_mask
          : existing.included_in_mask;

    conn
      .prepare(
        `UPDATE cleaning_detections
         SET review_status = ?, included_in_mask = ?, updated_at = ?
         WHERE id = ? AND page_id = ?`
      )
      .run(
        nextReviewStatus,
        nextIncluded ? 1 : 0,
        new Date().toISOString(),
        detectionId,
        pageId
      );

    return this.findDetectionById(pageId, detectionId, conn);
  }

  public approveAllPendingDetectionsForPage(
    pageId: string,
    db?: Database.Database
  ): number {
    const conn = this.getDb(db);
    if (!this.hasTable('cleaning_detections', conn)) return 0;
    const res = conn
      .prepare(
        `UPDATE cleaning_detections
         SET review_status = 'approved', updated_at = ?
         WHERE page_id = ? AND review_status = 'pending'`
      )
      .run(new Date().toISOString(), pageId);
    return res.changes;
  }

  public setClassIncludedInMask(
    pageId: string,
    classNames: CleaningDetectionClass[],
    includedInMask: boolean,
    db?: Database.Database
  ): void {
    if (classNames.length === 0) return;
    const conn = this.getDb(db);
    const now = new Date().toISOString();
    // Never re-enable detections that were explicitly rejected during review
    const stmt = conn.prepare(
      `UPDATE cleaning_detections
       SET included_in_mask = ?, updated_at = ?
       WHERE page_id = ? AND class_name = ? AND review_status != 'rejected'`
    );
    const tx = conn.transaction(() => {
      for (const cls of classNames) {
        stmt.run(includedInMask ? 1 : 0, now, pageId, cls);
      }
    });
    tx();
  }

  public clearDetectionsForPage(pageId: string, db?: Database.Database): void {
    const conn = this.getDb(db);
    if (this.hasTable('cleaning_detections', conn)) {
      conn.prepare('DELETE FROM cleaning_detections WHERE page_id = ?').run(pageId);
    }
    if (this.hasTable('rfdetr_page_cache', conn)) {
      conn.prepare('DELETE FROM rfdetr_page_cache WHERE page_id = ?').run(pageId);
    }
  }

  // ---------------------------------------------------------------------------
  // MASKS
  // ---------------------------------------------------------------------------

  public createMask(record: CleaningMaskRecord, db?: Database.Database): CleaningMaskRecord {
    const conn = this.getDb(db);
    if (record.is_active) {
      conn
        .prepare('UPDATE cleaning_masks SET is_active = 0, updated_at = ? WHERE page_id = ?')
        .run(record.updated_at, record.page_id);
    }
    conn
      .prepare(
        `
        INSERT INTO cleaning_masks (
          id, project_id, chapter_id, page_id, asset_id,
          base_mask_asset_id, manual_delta_asset_id,
          source_type, provider_id,
          width, height, is_active, metadata_json, created_at, updated_at
        ) VALUES (
          @id, @project_id, @chapter_id, @page_id, @asset_id,
          @base_mask_asset_id, @manual_delta_asset_id,
          @source_type, @provider_id,
          @width, @height, @is_active, @metadata_json, @created_at, @updated_at
        )
      `
      )
      .run({
        id: record.id,
        project_id: record.project_id,
        chapter_id: record.chapter_id,
        page_id: record.page_id,
        asset_id: record.asset_id,
        base_mask_asset_id: record.base_mask_asset_id ?? null,
        manual_delta_asset_id: record.manual_delta_asset_id ?? null,
        source_type: record.source_type,
        provider_id: record.provider_id,
        width: record.width,
        height: record.height,
        is_active: record.is_active ? 1 : 0,
        metadata_json: JSON.stringify(record.metadata ?? {}),
        created_at: record.created_at,
        updated_at: record.updated_at,
      });
    return this.findMaskById(record.id, conn)!;
  }

  public findMaskById(id: string, db?: Database.Database): CleaningMaskRecord | null {
    const conn = this.getDb(db);
    const row = conn.prepare('SELECT * FROM cleaning_masks WHERE id = ?').get(id) as
      | RawMaskRow
      | undefined;
    return row ? toMaskRecord(row) : null;
  }

  public findActiveMaskByPageId(pageId: string, db?: Database.Database): CleaningMaskRecord | null {
    const conn = this.getDb(db);
    const row = conn
      .prepare(
        'SELECT * FROM cleaning_masks WHERE page_id = ? AND is_active = 1 ORDER BY updated_at DESC LIMIT 1'
      )
      .get(pageId) as RawMaskRow | undefined;
    return row ? toMaskRecord(row) : null;
  }

  public listMasksByPageId(pageId: string, db?: Database.Database): CleaningMaskRecord[] {
    const conn = this.getDb(db);
    const rows = conn
      .prepare('SELECT * FROM cleaning_masks WHERE page_id = ? ORDER BY is_active DESC, updated_at DESC')
      .all(pageId) as RawMaskRow[];
    return rows.map(toMaskRecord);
  }

  public deactivateMasksForPage(pageId: string, db?: Database.Database): void {
    const conn = this.getDb(db);
    conn
      .prepare('UPDATE cleaning_masks SET is_active = 0, updated_at = ? WHERE page_id = ?')
      .run(new Date().toISOString(), pageId);
  }

  public setActiveMask(pageId: string, maskId: string, db?: Database.Database): CleaningMaskRecord | null {
    const conn = this.getDb(db);
    const now = new Date().toISOString();
    conn.prepare('UPDATE cleaning_masks SET is_active = 0, updated_at = ? WHERE page_id = ?').run(now, pageId);
    conn
      .prepare('UPDATE cleaning_masks SET is_active = 1, updated_at = ? WHERE id = ? AND page_id = ?')
      .run(now, maskId, pageId);
    return this.findMaskById(maskId, conn);
  }

  // ---------------------------------------------------------------------------
  // CLEAN PAGE VERSIONS
  // ---------------------------------------------------------------------------

  public createCleanVersion(
    record: Omit<PageCleanVersionRecord, 'file_name'>,
    db?: Database.Database
  ): PageCleanVersionRecord {
    const conn = this.getDb(db);
    if (record.is_approved) {
      conn
        .prepare(
          `UPDATE page_clean_versions
           SET is_approved = 0,
               status = CASE WHEN status = 'approved' THEN 'candidate' ELSE status END,
               updated_at = ?
           WHERE page_id = ?`
        )
        .run(record.updated_at, record.page_id);
    }

    conn
      .prepare(
        `
        INSERT INTO page_clean_versions (
          id, project_id, chapter_id, page_id, asset_id, mask_id, job_id,
          source_type, provider_id, provider_version, status, is_approved,
          width, height, dimension_mismatch, metadata_json, created_at, updated_at
        ) VALUES (
          @id, @project_id, @chapter_id, @page_id, @asset_id, @mask_id, @job_id,
          @source_type, @provider_id, @provider_version, @status, @is_approved,
          @width, @height, @dimension_mismatch, @metadata_json, @created_at, @updated_at
        )
      `
      )
      .run({
        id: record.id,
        project_id: record.project_id,
        chapter_id: record.chapter_id,
        page_id: record.page_id,
        asset_id: record.asset_id,
        mask_id: record.mask_id,
        job_id: record.job_id,
        source_type: record.source_type,
        provider_id: record.provider_id,
        provider_version: record.provider_version,
        status: record.status,
        is_approved: record.is_approved ? 1 : 0,
        width: record.width,
        height: record.height,
        dimension_mismatch: record.dimension_mismatch ? 1 : 0,
        metadata_json: JSON.stringify(record.metadata ?? {}),
        created_at: record.created_at,
        updated_at: record.updated_at,
      });

    return this.findCleanVersionById(record.id, conn)!;
  }

  public findCleanVersionById(id: string, db?: Database.Database): PageCleanVersionRecord | null {
    const conn = this.getDb(db);
    const row = conn
      .prepare(
        `
        SELECT v.*, a.file_name
        FROM page_clean_versions v
        LEFT JOIN project_assets a ON a.id = v.asset_id
        WHERE v.id = ?
      `
      )
      .get(id) as RawCleanVersionRow | undefined;
    return row ? toCleanVersionRecord(row) : null;
  }

  public listCleanVersionsByPageId(pageId: string, db?: Database.Database): PageCleanVersionRecord[] {
    const conn = this.getDb(db);
    const rows = conn
      .prepare(
        `
        SELECT v.*, a.file_name
        FROM page_clean_versions v
        LEFT JOIN project_assets a ON a.id = v.asset_id
        WHERE v.page_id = ?
        ORDER BY v.is_approved DESC, v.created_at DESC
      `
      )
      .all(pageId) as RawCleanVersionRow[];
    return rows.map(toCleanVersionRecord);
  }

  public findApprovedCleanVersionByPageId(
    pageId: string,
    db?: Database.Database
  ): PageCleanVersionRecord | null {
    const conn = this.getDb(db);
    const row = conn
      .prepare(
        `
        SELECT v.*, a.file_name
        FROM page_clean_versions v
        LEFT JOIN project_assets a ON a.id = v.asset_id
        WHERE v.page_id = ? AND v.is_approved = 1
        ORDER BY v.updated_at DESC
        LIMIT 1
      `
      )
      .get(pageId) as RawCleanVersionRow | undefined;
    return row ? toCleanVersionRecord(row) : null;
  }

  public approveCleanVersion(
    pageId: string,
    versionId: string,
    db?: Database.Database
  ): PageCleanVersionRecord | null {
    const conn = this.getDb(db);
    const now = new Date().toISOString();
    conn
      .prepare(
        `UPDATE page_clean_versions
         SET is_approved = 0,
             status = CASE WHEN status = 'approved' THEN 'candidate' ELSE status END,
             updated_at = ?
         WHERE page_id = ?`
      )
      .run(now, pageId);
    conn
      .prepare(
        `UPDATE page_clean_versions
         SET is_approved = 1, status = 'approved', updated_at = ?
         WHERE id = ? AND page_id = ?`
      )
      .run(now, versionId, pageId);
    return this.findCleanVersionById(versionId, conn);
  }

  public rejectCleanVersion(
    pageId: string,
    versionId: string,
    db?: Database.Database
  ): PageCleanVersionRecord | null {
    const conn = this.getDb(db);
    const now = new Date().toISOString();
    conn
      .prepare(
        `UPDATE page_clean_versions
         SET is_approved = 0, status = 'rejected', updated_at = ?
         WHERE id = ? AND page_id = ?`
      )
      .run(now, versionId, pageId);
    return this.findCleanVersionById(versionId, conn);
  }

  // ---------------------------------------------------------------------------
  // CLEANING JOBS
  // ---------------------------------------------------------------------------

  public createJob(record: CleaningJobRecord, db?: Database.Database): CleaningJobRecord {
    const conn = this.getDb(db);
    conn
      .prepare(
        `
        INSERT INTO cleaning_jobs (
          id, project_id, chapter_id, page_id, provider_id, provider_version,
          job_type, input_image_path, mask_id, mask_path, output_asset_id, output_image_path,
          config_json, status, progress, stage, error_code, error_message, logs,
          created_at, started_at, completed_at, updated_at
        ) VALUES (
          @id, @project_id, @chapter_id, @page_id, @provider_id, @provider_version,
          @job_type, @input_image_path, @mask_id, @mask_path, @output_asset_id, @output_image_path,
          @config_json, @status, @progress, @stage, @error_code, @error_message, @logs,
          @created_at, @started_at, @completed_at, @updated_at
        )
      `
      )
      .run({
        id: record.id,
        project_id: record.project_id,
        chapter_id: record.chapter_id,
        page_id: record.page_id,
        provider_id: record.provider_id,
        provider_version: record.provider_version,
        job_type: record.job_type,
        input_image_path: record.input_image_path,
        mask_id: record.mask_id,
        mask_path: record.mask_path,
        output_asset_id: record.output_asset_id,
        output_image_path: record.output_image_path,
        config_json: JSON.stringify(record.config ?? {}),
        status: record.status,
        progress: record.progress,
        stage: record.stage,
        error_code: record.error_code,
        error_message: record.error_message,
        logs: record.logs,
        created_at: record.created_at,
        started_at: record.started_at,
        completed_at: record.completed_at,
        updated_at: record.updated_at,
      });
    return this.findJobById(record.id, conn)!;
  }

  public findJobById(id: string, db?: Database.Database): CleaningJobRecord | null {
    const conn = this.getDb(db);
    const row = conn.prepare('SELECT * FROM cleaning_jobs WHERE id = ?').get(id) as
      | RawJobRow
      | undefined;
    return row ? toJobRecord(row) : null;
  }

  public listJobsByPageId(pageId: string, limit = 30, db?: Database.Database): CleaningJobRecord[] {
    const conn = this.getDb(db);
    const rows = conn
      .prepare('SELECT * FROM cleaning_jobs WHERE page_id = ? ORDER BY created_at DESC LIMIT ?')
      .all(pageId, limit) as RawJobRow[];
    return rows.map(toJobRecord);
  }

  public updateJob(
    id: string,
    patch: Partial<{
      provider_version: string | null;
      mask_id: string | null;
      mask_path: string | null;
      output_asset_id: string | null;
      output_image_path: string | null;
      status: CleaningJobStatus;
      progress: number;
      stage: string;
      error_code: string | null;
      error_message: string | null;
      logs: string;
      started_at: string | null;
      completed_at: string | null;
    }>,
    db?: Database.Database
  ): CleaningJobRecord | null {
    const conn = this.getDb(db);
    const existing = this.findJobById(id, conn);
    if (!existing) return null;

    const now = new Date().toISOString();
    conn
      .prepare(
        `
        UPDATE cleaning_jobs
        SET
          provider_version = @provider_version,
          mask_id = @mask_id,
          mask_path = @mask_path,
          output_asset_id = @output_asset_id,
          output_image_path = @output_image_path,
          status = @status,
          progress = @progress,
          stage = @stage,
          error_code = @error_code,
          error_message = @error_message,
          logs = @logs,
          started_at = @started_at,
          completed_at = @completed_at,
          updated_at = @updated_at
        WHERE id = @id
      `
      )
      .run({
        id,
        provider_version:
          patch.provider_version !== undefined ? patch.provider_version : existing.provider_version,
        mask_id: patch.mask_id !== undefined ? patch.mask_id : existing.mask_id,
        mask_path: patch.mask_path !== undefined ? patch.mask_path : existing.mask_path,
        output_asset_id:
          patch.output_asset_id !== undefined ? patch.output_asset_id : existing.output_asset_id,
        output_image_path:
          patch.output_image_path !== undefined ? patch.output_image_path : existing.output_image_path,
        status: patch.status ?? existing.status,
        progress: patch.progress !== undefined ? patch.progress : existing.progress,
        stage: patch.stage !== undefined ? patch.stage : existing.stage,
        error_code: patch.error_code !== undefined ? patch.error_code : existing.error_code,
        error_message: patch.error_message !== undefined ? patch.error_message : existing.error_message,
        logs: patch.logs !== undefined ? patch.logs : existing.logs,
        started_at: patch.started_at !== undefined ? patch.started_at : existing.started_at,
        completed_at: patch.completed_at !== undefined ? patch.completed_at : existing.completed_at,
        updated_at: now,
      });

    return this.findJobById(id, conn);
  }

  public failInterruptedJobs(
    reason = 'Interrupted by server restart. Please retry.',
    db?: Database.Database
  ): number {
    const conn = this.getDb(db);
    if (!this.hasCleaningTables(conn)) return 0;
    const now = new Date().toISOString();
    const res = conn
      .prepare(
        `
        UPDATE cleaning_jobs
        SET
          status = 'failed',
          stage = 'Interrupted by server restart',
          error_code = 'SERVER_RESTART_INTERRUPTED',
          error_message = ?,
          completed_at = ?,
          updated_at = ?,
          logs = logs || ?
        WHERE status IN ('pending', 'detecting', 'generating_mask', 'inpainting')
      `
      )
      .run(reason, now, now, `[${now}] ERROR: ${reason}\n`);
    return res.changes;
  }

  // ---------------------------------------------------------------------------
  // SUMMARY COMPUTATION FOR PAGE MANAGER & WORKSPACE (6 states)
  // ---------------------------------------------------------------------------

  public buildPageCleaningSummary(pageId: string, db?: Database.Database): PageCleaningSummary {
    const conn = this.getDb(db);
    if (!this.hasCleaningTables(conn)) {
      return {
        status: 'original_only',
        detections_count: 0,
        text_detections_count: 0,
        onomatopoeia_detections_count: 0,
        bubble_detections_count: 0,
        panel_detections_count: 0,
        segmentation_masks_count: 0,
        pending_detections_count: 0,
        approved_detections_count: 0,
        rejected_detections_count: 0,
        active_mask_id: null,
        active_mask_asset_id: null,
        mask_count: 0,
        approved_clean_version_id: null,
        approved_clean_asset_id: null,
        latest_clean_version_id: null,
        latest_clean_asset_id: null,
        clean_versions_count: 0,
        active_job_id: null,
        active_job_status: null,
      };
    }

    const detections = this.listDetectionsByPageId(pageId, conn);
    const activeDetections = detections.filter((d) => d.review_status !== 'rejected');
    const textDetectionsCount = activeDetections.filter(
      (d) =>
        d.class_name === 'text' ||
        d.class_name === 'text_bubble' ||
        d.class_name === 'text_free'
    ).length;
    const onomatopoeiaDetectionsCount = activeDetections.filter(
      (d) => d.class_name === 'onomatopoeia'
    ).length;
    const bubbleDetectionsCount = activeDetections.filter((d) => d.class_name === 'bubble').length;
    const panelDetectionsCount = activeDetections.filter((d) => d.class_name === 'panel').length;
    const segmentationMasksCount = activeDetections.filter((d) => d.has_mask).length;
    const pendingDetectionsCount = detections.filter((d) => d.review_status === 'pending').length;
    const approvedDetectionsCount = detections.filter((d) => d.review_status === 'approved').length;
    const rejectedDetectionsCount = detections.filter((d) => d.review_status === 'rejected').length;

    const masks = this.listMasksByPageId(pageId, conn);
    const activeMask = masks.find((m) => m.is_active) ?? null;

    const versions = this.listCleanVersionsByPageId(pageId, conn);
    const approvedVersion = versions.find((v) => v.is_approved && v.status === 'approved') ?? null;
    const newestByCreated =
      [...versions].sort((a, b) => b.created_at.localeCompare(a.created_at))[0] ?? null;
    const latestUsableVersion =
      approvedVersion ??
      (newestByCreated && newestByCreated.status !== 'rejected' ? newestByCreated : null);

    const activeJob = conn
      .prepare(
        `SELECT id, status FROM cleaning_jobs
         WHERE page_id = ? AND status IN ('pending', 'detecting', 'generating_mask', 'inpainting')
         ORDER BY created_at DESC LIMIT 1`
      )
      .get(pageId) as { id: string; status: CleaningJobStatus } | undefined;

    let status: PageCleaningStatus = 'original_only';
    if (activeJob) {
      status = 'inpainting_in_progress';
    } else if (approvedVersion) {
      status = 'clean_approved';
    } else if (latestUsableVersion) {
      status = 'clean_available';
    } else if (activeMask) {
      status = 'mask_available';
    } else if (activeDetections.length > 0) {
      status = 'detection_available';
    }

    return {
      status,
      detections_count: activeDetections.length,
      text_detections_count: textDetectionsCount,
      onomatopoeia_detections_count: onomatopoeiaDetectionsCount,
      bubble_detections_count: bubbleDetectionsCount,
      panel_detections_count: panelDetectionsCount,
      segmentation_masks_count: segmentationMasksCount,
      pending_detections_count: pendingDetectionsCount,
      approved_detections_count: approvedDetectionsCount,
      rejected_detections_count: rejectedDetectionsCount,
      active_mask_id: activeMask?.id ?? null,
      active_mask_asset_id: activeMask?.asset_id ?? null,
      mask_count: masks.length,
      approved_clean_version_id: approvedVersion?.id ?? null,
      approved_clean_asset_id: approvedVersion?.asset_id ?? null,
      latest_clean_version_id: latestUsableVersion?.id ?? null,
      latest_clean_asset_id: latestUsableVersion?.asset_id ?? null,
      clean_versions_count: versions.filter((v) => v.status !== 'rejected').length,
      active_job_id: activeJob?.id ?? null,
      active_job_status: activeJob?.status ?? null,
    };
  }

  // ---------------------------------------------------------------------------
  // SHARED RF-DETR PAGE DETECTION CACHE METADATA
  // ---------------------------------------------------------------------------

  public getRfDetrPageCache(
    pageId: string,
    db?: Database.Database
  ): RfDetrPageCacheRecord | null {
    const conn = this.getDb(db);
    if (!this.hasTable('rfdetr_page_cache', conn)) return null;
    const row = conn
      .prepare('SELECT * FROM rfdetr_page_cache WHERE page_id = ?')
      .get(pageId) as RfDetrPageCacheRecord | undefined;
    return row ?? null;
  }

  public upsertRfDetrPageCache(
    record: RfDetrPageCacheRecord,
    db?: Database.Database
  ): RfDetrPageCacheRecord {
    const conn = this.getDb(db);
    if (!this.hasTable('rfdetr_page_cache', conn)) {
      return record;
    }
    conn
      .prepare(
        `
        INSERT INTO rfdetr_page_cache (
          page_id, project_id, chapter_id, source_asset_id, source_checksum,
          model_id, model_sha256, model_version, confidence_threshold, iou_threshold,
          image_width, image_height, detection_count, bubble_count, created_at, updated_at
        ) VALUES (
          @page_id, @project_id, @chapter_id, @source_asset_id, @source_checksum,
          @model_id, @model_sha256, @model_version, @confidence_threshold, @iou_threshold,
          @image_width, @image_height, @detection_count, @bubble_count, @created_at, @updated_at
        )
        ON CONFLICT(page_id) DO UPDATE SET
          project_id = excluded.project_id,
          chapter_id = excluded.chapter_id,
          source_asset_id = excluded.source_asset_id,
          source_checksum = excluded.source_checksum,
          model_id = excluded.model_id,
          model_sha256 = excluded.model_sha256,
          model_version = excluded.model_version,
          confidence_threshold = excluded.confidence_threshold,
          iou_threshold = excluded.iou_threshold,
          image_width = excluded.image_width,
          image_height = excluded.image_height,
          detection_count = excluded.detection_count,
          bubble_count = excluded.bubble_count,
          updated_at = excluded.updated_at
      `
      )
      .run(record);
    return this.getRfDetrPageCache(record.page_id, conn) ?? record;
  }

  public deleteRfDetrPageCache(pageId: string, db?: Database.Database): void {
    const conn = this.getDb(db);
    if (!this.hasTable('rfdetr_page_cache', conn)) return;
    conn.prepare('DELETE FROM rfdetr_page_cache WHERE page_id = ?').run(pageId);
  }
}

export interface RfDetrPageCacheRecord {
  page_id: string;
  project_id: string;
  chapter_id: string;
  source_asset_id: string;
  source_checksum: string;
  model_id: string;
  model_sha256: string;
  model_version: string;
  confidence_threshold: number;
  iou_threshold: number;
  image_width: number;
  image_height: number;
  detection_count: number;
  bubble_count: number;
  created_at: string;
  updated_at: string;
}

export const cleaningRepository = new CleaningRepository();
