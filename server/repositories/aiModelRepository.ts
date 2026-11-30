import type {
  AiModelArtifactRole,
  AiModelCategory,
  AiModelProvider,
  AiModelTask,
  AiModelValidationDetails,
} from '../../shared/types/models.ts';
import type { CleaningModelValidationStatus } from '../../shared/types/phase7a.ts';
import { getDatabase } from '../db/connection.ts';

export interface StoredAiModelArtifactRecord {
  role: AiModelArtifactRole;
  fileName: string;
  localPath: string;
  expectedSha256: string;
  actualSha256: string | null;
  sha256Verified: boolean;
  sizeBytes: number;
}

export interface InstalledAiModelRow {
  id: string;
  category: AiModelCategory;
  provider: AiModelProvider;
  task: AiModelTask;
  version: string;
  repo_id: string;
  revision: string;
  local_dir: string;
  artifacts: StoredAiModelArtifactRecord[];
  size_bytes: number;
  license: string;
  sha256_verified: boolean;
  validation_status: CleaningModelValidationStatus;
  validation_error: string | null;
  validation_details: AiModelValidationDetails | null;
  installed_at: string;
  verified_at: string | null;
  updated_at: string;
}

interface RawAiModelRegistryRow {
  id: string;
  category: AiModelCategory;
  provider: AiModelProvider;
  task: AiModelTask;
  version: string;
  repo_id: string;
  revision: string;
  local_dir: string;
  artifacts_json: string;
  size_bytes: number;
  license: string;
  sha256_verified: number;
  validation_status: CleaningModelValidationStatus;
  validation_error: string | null;
  validation_details_json: string | null;
  installed_at: string;
  verified_at: string | null;
  updated_at: string;
}

function safeParseJson<T>(raw: string | null, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function mapRow(row: RawAiModelRegistryRow): InstalledAiModelRow {
  return {
    id: row.id,
    category: row.category,
    provider: row.provider,
    task: row.task,
    version: row.version,
    repo_id: row.repo_id,
    revision: row.revision,
    local_dir: row.local_dir,
    artifacts: safeParseJson<StoredAiModelArtifactRecord[]>(row.artifacts_json, []),
    size_bytes: row.size_bytes,
    license: row.license,
    sha256_verified: row.sha256_verified === 1,
    validation_status: row.validation_status,
    validation_error: row.validation_error,
    validation_details: safeParseJson<AiModelValidationDetails | null>(
      row.validation_details_json,
      null
    ),
    installed_at: row.installed_at,
    verified_at: row.verified_at,
    updated_at: row.updated_at,
  };
}

export class AiModelRepository {
  public listAll(): InstalledAiModelRow[] {
    const db = getDatabase();
    const rows = db
      .prepare('SELECT * FROM ai_model_registry ORDER BY category ASC, id ASC')
      .all() as RawAiModelRegistryRow[];
    return rows.map(mapRow);
  }

  public listByCategory(category: AiModelCategory): InstalledAiModelRow[] {
    const db = getDatabase();
    const rows = db
      .prepare('SELECT * FROM ai_model_registry WHERE category = ? ORDER BY id ASC')
      .all(category) as RawAiModelRegistryRow[];
    return rows.map(mapRow);
  }

  public findById(id: string): InstalledAiModelRow | null {
    const db = getDatabase();
    const row = db
      .prepare('SELECT * FROM ai_model_registry WHERE id = ?')
      .get(id) as RawAiModelRegistryRow | undefined;
    return row ? mapRow(row) : null;
  }

  public upsert(record: InstalledAiModelRow): InstalledAiModelRow {
    const db = getDatabase();
    db.prepare(
      `
      INSERT INTO ai_model_registry (
        id, category, provider, task, version, repo_id, revision, local_dir,
        artifacts_json, size_bytes, license, sha256_verified, validation_status,
        validation_error, validation_details_json, installed_at, verified_at, updated_at
      ) VALUES (
        @id, @category, @provider, @task, @version, @repo_id, @revision, @local_dir,
        @artifacts_json, @size_bytes, @license, @sha256_verified, @validation_status,
        @validation_error, @validation_details_json, @installed_at, @verified_at, @updated_at
      )
      ON CONFLICT(id) DO UPDATE SET
        category = excluded.category,
        provider = excluded.provider,
        task = excluded.task,
        version = excluded.version,
        repo_id = excluded.repo_id,
        revision = excluded.revision,
        local_dir = excluded.local_dir,
        artifacts_json = excluded.artifacts_json,
        size_bytes = excluded.size_bytes,
        license = excluded.license,
        sha256_verified = excluded.sha256_verified,
        validation_status = excluded.validation_status,
        validation_error = excluded.validation_error,
        validation_details_json = excluded.validation_details_json,
        installed_at = excluded.installed_at,
        verified_at = excluded.verified_at,
        updated_at = excluded.updated_at
      `
    ).run({
      id: record.id,
      category: record.category,
      provider: record.provider,
      task: record.task,
      version: record.version,
      repo_id: record.repo_id,
      revision: record.revision,
      local_dir: record.local_dir,
      artifacts_json: JSON.stringify(record.artifacts),
      size_bytes: record.size_bytes,
      license: record.license,
      sha256_verified: record.sha256_verified ? 1 : 0,
      validation_status: record.validation_status,
      validation_error: record.validation_error,
      validation_details_json: record.validation_details
        ? JSON.stringify(record.validation_details)
        : null,
      installed_at: record.installed_at,
      verified_at: record.verified_at,
      updated_at: record.updated_at,
    });

    return this.findById(record.id)!;
  }

  public deleteById(id: string): void {
    const db = getDatabase();
    db.prepare('DELETE FROM ai_model_registry WHERE id = ?').run(id);
  }
}

export const aiModelRepository = new AiModelRepository();
