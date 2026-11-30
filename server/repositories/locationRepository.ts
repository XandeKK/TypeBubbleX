import type Database from 'better-sqlite3';
import type { LocationEntity } from '../../shared/types/database.ts';
import type { UpdateLocationInput } from '../../shared/types/project.ts';
import { getDatabase } from '../db/connection.ts';

export class LocationRepository {
  private getDb(db?: Database.Database): Database.Database {
    return db ?? getDatabase();
  }

  public findByProjectId(projectId: string, db?: Database.Database): LocationEntity[] {
    const conn = this.getDb(db);
    return conn
      .prepare('SELECT * FROM locations WHERE project_id = ? ORDER BY name COLLATE NOCASE ASC')
      .all(projectId) as LocationEntity[];
  }

  public findById(id: string, db?: Database.Database): LocationEntity | null {
    const conn = this.getDb(db);
    const row = conn.prepare('SELECT * FROM locations WHERE id = ?').get(id) as LocationEntity | undefined;
    return row ?? null;
  }

  public create(entity: LocationEntity, db?: Database.Database): LocationEntity {
    const conn = this.getDb(db);
    conn
      .prepare(
        `
        INSERT INTO locations (
          id, project_id, name, original_name, alternative_names, description,
          translation_rules, notes, reference_asset_id, created_at, updated_at
        ) VALUES (
          @id, @project_id, @name, @original_name, @alternative_names, @description,
          @translation_rules, @notes, @reference_asset_id, @created_at, @updated_at
        )
      `
      )
      .run(entity);

    const created = this.findById(entity.id, conn);
    if (!created) {
      throw new Error('Failed to load created location.');
    }
    return created;
  }

  public update(id: string, patch: UpdateLocationInput, db?: Database.Database): LocationEntity | null {
    const conn = this.getDb(db);
    const existing = this.findById(id, conn);
    if (!existing) {
      return null;
    }

    const updatedAt = new Date().toISOString();
    conn
      .prepare(
        `
        UPDATE locations
        SET
          name = @name,
          original_name = @original_name,
          alternative_names = @alternative_names,
          description = @description,
          translation_rules = @translation_rules,
          notes = @notes,
          reference_asset_id = @reference_asset_id,
          updated_at = @updated_at
        WHERE id = @id
      `
      )
      .run({
        id,
        name: patch.name ?? existing.name,
        original_name: patch.original_name ?? existing.original_name,
        alternative_names: patch.alternative_names ?? existing.alternative_names,
        description: patch.description ?? existing.description,
        translation_rules: patch.translation_rules ?? existing.translation_rules,
        notes: patch.notes ?? existing.notes,
        reference_asset_id:
          patch.reference_asset_id !== undefined
            ? patch.reference_asset_id
            : existing.reference_asset_id,
        updated_at: updatedAt,
      });

    return this.findById(id, conn);
  }

  public delete(id: string, db?: Database.Database): boolean {
    const conn = this.getDb(db);
    const result = conn.prepare('DELETE FROM locations WHERE id = ?').run(id);
    return result.changes > 0;
  }
}

export const locationRepository = new LocationRepository();
