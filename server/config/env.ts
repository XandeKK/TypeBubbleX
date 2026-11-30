import path from 'node:path';
import dotenv from 'dotenv';

dotenv.config({ quiet: true });

export interface ServerConfig {
  nodeEnv: string;
  isProduction: boolean;
  port: number;
  host: string;
  rootDir: string;
  dataDir: string;
  dbPath: string;
  storageDir: string;
  modelsDir: string;
  backupsDir: string;
  distDir: string;
  appVersion: string;
}

const rootDir = process.cwd();
const dataDir = path.resolve(rootDir, process.env.TYPEBUBBLEX_DATA_DIR || 'data');

export const env: ServerConfig = {
  nodeEnv: process.env.NODE_ENV || 'development',
  isProduction: process.env.NODE_ENV === 'production',
  port: Number(process.env.PORT || 3000),
  host: process.env.HOST || '0.0.0.0',
  rootDir,
  dataDir,
  dbPath: path.resolve(dataDir, process.env.TYPEBUBBLEX_DB_FILE || 'db/typebubblex.sqlite'),
  storageDir: path.resolve(dataDir, 'storage'),
  modelsDir: path.resolve(dataDir, 'models'),
  backupsDir: path.resolve(dataDir, 'backups'),
  distDir: path.resolve(rootDir, 'dist'),
  appVersion: '0.1.0-phase1',
};
