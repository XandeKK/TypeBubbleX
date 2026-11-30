import type Database from 'better-sqlite3';
import type { ProjectAssetEntity } from '../../shared/types/database.ts';
import { getDatabase } from '../db/connection.ts';

export class AssetRepository {
  private getDb(db?: Database.Database): Database.Database {
    return db ?? getDatabase();
  }

  public findById(id: string, db?: Database.Database): ProjectAssetEntity | null {
    const conn = this.getDb(db);
    const row = conn.prepare('SELECT * FROM project_assets WHERE id = ?').get(id) as
      | ProjectAssetEntity
      | undefined;
    return row ?? null;
  }

  public findByProjectId(projectId: string, db?: Database.Database): ProjectAssetEntity[] {
    const conn = this.getDb(db);
    return conn
      .prepare('SELECT * FROM project_assets WHERE project_id = ? ORDER BY created_at DESC')
      .all(projectId) as ProjectAssetEntity[];
  }

  public findByChapterId(chapterId: string, db?: Database.Database): ProjectAssetEntity[] {
    const conn = this.getDb(db);
    return conn
      .prepare('SELECT * FROM project_assets WHERE chapter_id = ? ORDER BY created_at DESC')
      .all(chapterId) as ProjectAssetEntity[];
  }

  public create(asset: ProjectAssetEntity, db?: Database.Database): ProjectAssetEntity {
    const conn = this.getDb(db);
    conn
      .prepare(
        `
        INSERT INTO project_assets (
          id, project_id, chapter_id, asset_type, file_name, relative_path,
          mime_type, size_bytes, checksum_sha256, metadata_json, created_at
        ) VALUES (
          @id, @project_id, @chapter_id, @asset_type, @file_name, @relative_path,
          @mime_type, @size_bytes, @checksum_sha256, @metadata_json, @created_at
        )
      `
      )
      .run(asset);

    return asset;
  }

  public delete(id: string, db?: Database.Database): boolean {
    const conn = this.getDb(db);
    const result = conn.prepare('DELETE FROM project_assets WHERE id = ?').run(id);
    return result.changes > 0;
  }
}

export const assetRepository = new AssetRepository();
