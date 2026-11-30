import path from 'node:path';
import type { Request, Response } from 'express';
import type { HealthStatus } from '../../shared/types/api.ts';
import { env } from '../config/env.ts';
import { checkDatabaseIntegrity, getSqliteVersion } from '../db/connection.ts';
import { getAppliedMigrationsCount } from '../db/migrator.ts';
import { fileStorageService } from '../services/fileStorageService.ts';
import { sendSuccess } from '../utils/apiResponse.ts';

export function getHealth(_req: Request, res: Response): void {
  let dbConnected = false;
  let sqliteVersion = 'unknown';
  let integrity = 'error';
  let migrationsApplied = 0;

  try {
    sqliteVersion = getSqliteVersion();
    integrity = checkDatabaseIntegrity();
    migrationsApplied = getAppliedMigrationsCount();
    dbConnected = integrity.toLowerCase() === 'ok';
  } catch {
    dbConnected = false;
  }

  const storageInitialized = fileStorageService.isInitialized();

  const status: HealthStatus = {
    status: dbConnected && storageInitialized ? 'healthy' : 'degraded',
    service: 'typebubblex-api',
    version: env.appVersion,
    uptimeSeconds: Math.floor(process.uptime()),
    database: {
      connected: dbConnected,
      driver: 'better-sqlite3',
      sqliteVersion,
      integrity,
      migrationsApplied,
    },
    storage: {
      initialized: storageInitialized,
      rootPath: path.relative(env.rootDir, env.storageDir).split(path.sep).join('/'),
    },
  };

  sendSuccess(res, status, dbConnected ? 200 : 503);
}
