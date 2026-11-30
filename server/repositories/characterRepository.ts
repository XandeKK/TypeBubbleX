import type Database from 'better-sqlite3';
import type { CharacterEntity } from '../../shared/types/database.ts';
import type { UpdateCharacterInput } from '../../shared/types/project.ts';
import { getDatabase } from '../db/connection.ts';

export class CharacterRepository {
  private getDb(db?: Database.Database): Database.Database {
    return db ?? getDatabase();
  }

  public findByProjectId(projectId: string, db?: Database.Database): CharacterEntity[] {
    const conn = this.getDb(db);
    return conn
      .prepare('SELECT * FROM characters WHERE project_id = ? ORDER BY name COLLATE NOCASE ASC')
      .all(projectId) as CharacterEntity[];
  }

  public findById(id: string, db?: Database.Database): CharacterEntity | null {
    const conn = this.getDb(db);
    const row = conn.prepare('SELECT * FROM characters WHERE id = ?').get(id) as
      | CharacterEntity
      | undefined;
    return row ?? null;
  }

  public create(entity: CharacterEntity, db?: Database.Database): CharacterEntity {
    const conn = this.getDb(db);
    conn
      .prepare(
        `
        INSERT INTO characters (
          id, project_id, name, original_name, aliases, gender, pronouns, role,
          description, speech_style, translation_preferences, notes, reference_asset_id,
          created_at, updated_at
        ) VALUES (
          @id, @project_id, @name, @original_name, @aliases, @gender, @pronouns, @role,
          @description, @speech_style, @translation_preferences, @notes, @reference_asset_id,
          @created_at, @updated_at
        )
      `
      )
      .run(entity);

    const created = this.findById(entity.id, conn);
    if (!created) {
      throw new Error('Failed to load created character.');
    }
    return created;
  }

  public update(id: string, patch: UpdateCharacterInput, db?: Database.Database): CharacterEntity | null {
    const conn = this.getDb(db);
    const existing = this.findById(id, conn);
    if (!existing) {
      return null;
    }

    const updatedAt = new Date().toISOString();
    conn
      .prepare(
        `
        UPDATE characters
        SET
          name = @name,
          original_name = @original_name,
          aliases = @aliases,
          gender = @gender,
          pronouns = @pronouns,
          role = @role,
          description = @description,
          speech_style = @speech_style,
          translation_preferences = @translation_preferences,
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
        aliases: patch.aliases ?? existing.aliases,
        gender: patch.gender ?? existing.gender,
        pronouns: patch.pronouns ?? existing.pronouns,
        role: patch.role ?? existing.role,
        description: patch.description ?? existing.description,
        speech_style: patch.speech_style ?? existing.speech_style,
        translation_preferences: patch.translation_preferences ?? existing.translation_preferences,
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
    const result = conn.prepare('DELETE FROM characters WHERE id = ?').run(id);
    return result.changes > 0;
  }
}

export const characterRepository = new CharacterRepository();
