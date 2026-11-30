import type Database from 'better-sqlite3';
import type {
  ProcessingJobRecord,
  ProcessingJobStatus,
  ProcessingJobType,
} from '../../shared/types/phase5.ts';
import { getDatabase } from '../db/connection.ts';

interface ProcessingJobRow {
  id: string;
  project_id: string;
  chapter_id: string;
  page_id: string;
  job_type: ProcessingJobType;
  provider_id: string;
  status: ProcessingJobStatus;
  stage: string;
  total_items: number;
  completed_items: number;
  failed_items: number;
  target_region_ids_json: string;
  error_message: string | null;
  warnings_json: string;
  created_at: string;
  started_at: string | null;
  completed_at: string | null;
  updated_at: string;
}

function parseJsonArray<T>(raw: string): T[] {
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

function mapRow(row: ProcessingJobRow): ProcessingJobRecord {
  return {
    id: row.id,
    project_id: row.project_id,
    chapter_id: row.chapter_id,
    page_id: row.page_id,
    job_type: row.job_type,
    provider_id: row.provider_id,
    status: row.status,
    stage: row.stage,
    total_items: row.total_items,
    completed_items: row.completed_items,
    failed_items: row.failed_items,
    target_region_ids: parseJsonArray<string>(row.target_region_ids_json),
    error_message: row.error_message,
    warnings: parseJsonArray<string>(row.warnings_json),
    created_at: row.created_at,
    started_at: row.started_at,
    completed_at: row.completed_at,
    updated_at: row.updated_at,
  };
}

export class ProcessingJobRepository {
  private getDb(db?: Database.Database): Database.Database {
    return db ?? getDatabase();
  }

  public findById(id: string, db?: Database.Database): ProcessingJobRecord | null {
    const conn = this.getDb(db);
    const row = conn.prepare('SELECT * FROM processing_jobs WHERE id = ?').get(id) as
      | ProcessingJobRow
      | undefined;
    return row ? mapRow(row) : null;
  }

  public findByPageId(pageId: string, limit = 20, db?: Database.Database): ProcessingJobRecord[] {
    const conn = this.getDb(db);
    const rows = conn
      .prepare('SELECT * FROM processing_jobs WHERE page_id = ? ORDER BY created_at DESC LIMIT ?')
      .all(pageId, limit) as ProcessingJobRow[];
    return rows.map(mapRow);
  }

  public create(job: ProcessingJobRecord, db?: Database.Database): ProcessingJobRecord {
    const conn = this.getDb(db);
    conn
      .prepare(
        `
        INSERT INTO processing_jobs (
          id, project_id, chapter_id, page_id, job_type, provider_id, status, stage,
          total_items, completed_items, failed_items, target_region_ids_json,
          error_message, warnings_json, created_at, started_at, completed_at, updated_at
        ) VALUES (
          @id, @project_id, @chapter_id, @page_id, @job_type, @provider_id, @status, @stage,
          @total_items, @completed_items, @failed_items, @target_region_ids_json,
          @error_message, @warnings_json, @created_at, @started_at, @completed_at, @updated_at
        )
      `
      )
      .run({
        ...job,
        target_region_ids_json: JSON.stringify(job.target_region_ids),
        warnings_json: JSON.stringify(job.warnings),
      });

    return this.findById(job.id, conn)!;
  }

  public update(
    id: string,
    patch: Partial<
      Omit<ProcessingJobRecord, 'id' | 'project_id' | 'chapter_id' | 'page_id' | 'created_at'>
    >,
    db?: Database.Database
  ): ProcessingJobRecord | null {
    const conn = this.getDb(db);
    const existing = this.findById(id, conn);
    if (!existing) return null;

    const merged: ProcessingJobRecord = {
      ...existing,
      ...patch,
      updated_at: patch.updated_at ?? new Date().toISOString(),
    };

    conn
      .prepare(
        `
        UPDATE processing_jobs
        SET
          job_type = @job_type,
          provider_id = @provider_id,
          status = @status,
          stage = @stage,
          total_items = @total_items,
          completed_items = @completed_items,
          failed_items = @failed_items,
          target_region_ids_json = @target_region_ids_json,
          error_message = @error_message,
          warnings_json = @warnings_json,
          started_at = @started_at,
          completed_at = @completed_at,
          updated_at = @updated_at
        WHERE id = @id
      `
      )
      .run({
        id,
        job_type: merged.job_type,
        provider_id: merged.provider_id,
        status: merged.status,
        stage: merged.stage,
        total_items: merged.total_items,
        completed_items: merged.completed_items,
        failed_items: merged.failed_items,
        target_region_ids_json: JSON.stringify(merged.target_region_ids),
        error_message: merged.error_message,
        warnings_json: JSON.stringify(merged.warnings),
        started_at: merged.started_at,
        completed_at: merged.completed_at,
        updated_at: merged.updated_at,
      });

    return this.findById(id, conn);
  }

  public failInterruptedJobs(
    reason = 'Interrupted by server restart. Please retry.',
    db?: Database.Database
  ): number {
    const conn = this.getDb(db);
    const hasTable = conn
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'processing_jobs'")
      .get();
    if (!hasTable) return 0;
    const now = new Date().toISOString();
    const res = conn
      .prepare(
        `
        UPDATE processing_jobs
        SET
          status = 'failed',
          stage = 'Interrupted by server restart',
          error_message = ?,
          completed_at = ?,
          updated_at = ?
        WHERE status IN ('queued', 'running')
      `
      )
      .run(reason, now, now);
    return res.changes;
  }
}

export const processingJobRepository = new ProcessingJobRepository();
