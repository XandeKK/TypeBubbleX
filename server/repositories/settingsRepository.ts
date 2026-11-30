import type Database from 'better-sqlite3';
import type { ApplicationSettingEntity } from '../../shared/types/database.ts';
import { getDatabase } from '../db/connection.ts';

export class SettingsRepository {
  private getDb(db?: Database.Database): Database.Database {
    return db ?? getDatabase();
  }

  public findAll(db?: Database.Database): ApplicationSettingEntity[] {
    const conn = this.getDb(db);
    return conn.prepare('SELECT * FROM application_settings ORDER BY key ASC').all() as ApplicationSettingEntity[];
  }

  public findByKey(key: string, db?: Database.Database): ApplicationSettingEntity | null {
    const conn = this.getDb(db);
    const row = conn.prepare('SELECT * FROM application_settings WHERE key = ?').get(key) as
      | ApplicationSettingEntity
      | undefined;
    return row ?? null;
  }

  public upsert(
    key: string,
    value: string,
    valueType: 'string' | 'number' | 'boolean' | 'json',
    description: string,
    db?: Database.Database
  ): ApplicationSettingEntity {
    const conn = this.getDb(db);
    const now = new Date().toISOString();
    conn
      .prepare(
        `
        INSERT INTO application_settings (key, value, value_type, description, updated_at)
        VALUES (@key, @value, @value_type, @description, @updated_at)
        ON CONFLICT(key) DO UPDATE SET
          value = excluded.value,
          value_type = excluded.value_type,
          description = CASE WHEN excluded.description != '' THEN excluded.description ELSE application_settings.description END,
          updated_at = excluded.updated_at
      `
      )
      .run({
        key,
        value,
        value_type: valueType,
        description,
        updated_at: now,
      });

    const updated = this.findByKey(key, conn);
    if (!updated) {
      throw new Error(`Failed to persist setting: ${key}`);
    }
    return updated;
  }
}

export const settingsRepository = new SettingsRepository();
