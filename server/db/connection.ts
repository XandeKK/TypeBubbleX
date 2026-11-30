import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { env } from '../config/env.ts';

let dbInstance: Database.Database | null = null;

export function getDatabase(): Database.Database {
  if (dbInstance) {
    return dbInstance;
  }

  const dbDir = path.dirname(env.dbPath);
  if (!fs.existsSync(dbDir)) {
    fs.mkdirSync(dbDir, { recursive: true });
  }

  const db = new Database(env.dbPath);

  // Enforce relational integrity and production-safe WAL journaling
  db.pragma('foreign_keys = ON');
  db.pragma('journal_mode = WAL');
  db.pragma('synchronous = NORMAL');
  db.pragma('busy_timeout = 5000');

  dbInstance = db;
  return dbInstance;
}

export function closeDatabase(): void {
  if (dbInstance) {
    dbInstance.close();
    dbInstance = null;
  }
}

export function reopenDatabase(): Database.Database {
  closeDatabase();
  return getDatabase();
}

export function withTransaction<T>(fn: (db: Database.Database) => T): T {
  const db = getDatabase();
  const tx = db.transaction(() => fn(db));
  return tx();
}

export function checkDatabaseIntegrity(): string {
  const db = getDatabase();
  const row = db.pragma('integrity_check', { simple: true }) as string;
  return row;
}

export function getSqliteVersion(): string {
  const db = getDatabase();
  const row = db.prepare('SELECT sqlite_version() AS version').get() as { version: string };
  return row.version;
}
