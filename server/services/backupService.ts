import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ZipArchive } from 'archiver';
import Database from 'better-sqlite3';
import yauzl from 'yauzl';
import type { EditorDocumentData } from '../../shared/types/editor.ts';
import type {
  BackupArchiveRecord,
  BackupArchiveRestoreResult,
  BackupArchiveScope,
  BackupRestoreConflictMode,
  BackupValidationReport,
} from '../../shared/types/phase6.ts';
import type { BackupRecord, StorageOverview } from '../../shared/types/storage.ts';
import { env } from '../config/env.ts';
import {
  checkDatabaseIntegrity,
  closeDatabase,
  getDatabase,
  reopenDatabase,
  withTransaction,
} from '../db/connection.ts';
import { runMigrations } from '../db/migrator.ts';
import { AppError } from '../middleware/errorHandler.ts';
import { fileStorageService } from './fileStorageService.ts';

interface BackupManifest {
  formatVersion: string;
  scope: BackupArchiveScope;
  createdAt: string;
  appVersion: string;
  projectId: string | null;
  projectTitle: string | null;
  projectSlug: string | null;
  counts: BackupValidationReport['counts'];
  files: Record<string, { sha256: string; sizeBytes: number }>;
}

interface ProjectBackupPayload {
  project: Record<string, any>;
  chapters: Array<Record<string, any>>;
  pages: Array<Record<string, any>>;
  assets: Array<Record<string, any>>;
  characters: Array<Record<string, any>>;
  locations: Array<Record<string, any>>;
  glossary_categories: Array<Record<string, any>>;
  glossary_entries: Array<Record<string, any>>;
  translations: Array<Record<string, any>>;
  editor_documents: Array<Record<string, any>>;
  text_regions: Array<Record<string, any>>;
  long_page_splits: Array<Record<string, any>>;
  page_merges: Array<Record<string, any>>;
  cleaning_detections?: Array<Record<string, any>>;
  cleaning_masks?: Array<Record<string, any>>;
  page_clean_versions?: Array<Record<string, any>>;
  cleaning_jobs?: Array<Record<string, any>>;
  font_categories: Array<Record<string, any>>;
  fonts: Array<Record<string, any>>;
}

function sha256File(filePath: string): Promise<{ sha256: string; sizeBytes: number }> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    let sizeBytes = 0;
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => {
      sizeBytes += chunk.length;
      hash.update(chunk);
    });
    stream.on('end', () => resolve({ sha256: hash.digest('hex'), sizeBytes }));
    stream.on('error', reject);
  });
}

const MAX_BACKUP_ZIP_ENTRIES = 20_000;
const MAX_BACKUP_JSON_BYTES = 64 * 1024 * 1024; // 64 MB cap for in-memory JSON manifest/payload parsing
const MAX_BACKUP_TOTAL_UNCOMPRESSED_BYTES = 4 * 1024 * 1024 * 1024; // 4 GB cap per backup archive

function isZipSymlinkEntry(entry: yauzl.Entry): boolean {
  const unixMode = (entry.externalFileAttributes >>> 16) & 0o170000;
  return unixMode === 0o120000;
}

function sanitizeZipEntryName(rawName: string): string {
  const normalized = rawName.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!normalized || normalized.includes('\0') || /^[a-zA-Z]:/.test(normalized)) {
    throw new AppError(400, 'INVALID_BACKUP_ARCHIVE', `Unsafe archive entry path '${rawName}'.`);
  }
  const parts = normalized.split('/');
  for (const part of parts) {
    if (part === '..' || part === '.') {
      throw new AppError(400, 'INVALID_BACKUP_ARCHIVE', `Path traversal entry '${rawName}' rejected.`);
    }
  }
  return normalized;
}

function walkStorageFiles(baseDir: string, currentRel = ''): Array<{ relPath: string; absPath: string }> {
  const abs = currentRel ? path.join(baseDir, currentRel) : baseDir;
  if (!fs.existsSync(abs)) return [];
  const entries = fs.readdirSync(abs, { withFileTypes: true });
  const results: Array<{ relPath: string; absPath: string }> = [];
  for (const entry of entries) {
    const rel = currentRel ? path.posix.join(currentRel, entry.name) : entry.name;
    if (rel === 'temp' || rel.startsWith('temp/')) continue;
    const fullPath = path.join(baseDir, rel);
    if (entry.isDirectory()) {
      results.push(...walkStorageFiles(baseDir, rel));
    } else if (entry.isFile()) {
      results.push({ relPath: rel, absPath: fullPath });
    }
  }
  return results;
}

function readZipStreamToBuffer(
  zipfile: yauzl.ZipFile,
  entry: yauzl.Entry,
  maxBytes = MAX_BACKUP_JSON_BYTES
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    zipfile.openReadStream(entry, (err, stream) => {
      if (err || !stream) {
        reject(err ?? new Error('Failed to open zip entry stream.'));
        return;
      }
      const chunks: Buffer[] = [];
      let total = 0;
      let settled = false;
      const fail = (error: unknown) => {
        if (settled) return;
        settled = true;
        stream.destroy();
        reject(error);
      };
      stream.on('data', (c: Buffer) => {
        total += c.length;
        if (total > maxBytes) {
          fail(
            new AppError(
              400,
              'INVALID_BACKUP_ARCHIVE',
              `Archive entry '${entry.fileName}' exceeds maximum allowed metadata size.`
            )
          );
          return;
        }
        chunks.push(c);
      });
      stream.on('end', () => {
        if (settled) return;
        settled = true;
        resolve(Buffer.concat(chunks));
      });
      stream.on('error', fail);
    });
  });
}

function hashAndOptionalWriteZipEntry(
  zipfile: yauzl.ZipFile,
  entry: yauzl.Entry,
  destPath?: string,
  remainingBytesBudget?: number
): Promise<{ sha256: string; sizeBytes: number }> {
  return new Promise((resolve, reject) => {
    zipfile.openReadStream(entry, (err, stream) => {
      if (err || !stream) {
        reject(err ?? new Error('Failed to open zip entry stream.'));
        return;
      }
      const hash = crypto.createHash('sha256');
      let sizeBytes = 0;
      let outStream: fs.WriteStream | null = null;
      let settled = false;
      const fail = (error: unknown) => {
        if (settled) return;
        settled = true;
        stream.destroy();
        if (outStream) outStream.destroy();
        reject(error);
      };
      if (destPath) {
        const dir = path.dirname(destPath);
        if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
        outStream = fs.createWriteStream(destPath);
        outStream.on('error', fail);
      }
      stream.on('data', (chunk: Buffer) => {
        sizeBytes += chunk.length;
        if (remainingBytesBudget !== undefined && sizeBytes > remainingBytesBudget) {
          fail(
            new AppError(
              400,
              'INVALID_BACKUP_ARCHIVE',
              'Backup archive exceeds maximum allowed uncompressed size.'
            )
          );
          return;
        }
        hash.update(chunk);
        if (outStream) outStream.write(chunk);
      });
      stream.on('end', () => {
        if (settled) return;
        if (outStream) {
          outStream.end(() => {
            if (settled) return;
            settled = true;
            resolve({ sha256: hash.digest('hex'), sizeBytes });
          });
        } else {
          settled = true;
          resolve({ sha256: hash.digest('hex'), sizeBytes });
        }
      });
      stream.on('error', fail);
    });
  });
}

async function readManifestFromArchive(archivePath: string): Promise<BackupManifest | null> {
  return new Promise((resolve) => {
    yauzl.open(archivePath, { lazyEntries: true }, (err, zipfile) => {
      if (err || !zipfile) {
        resolve(null);
        return;
      }
      let resolved = false;
      zipfile.on('entry', (entry) => {
        if (entry.fileName === 'manifest.json') {
          readZipStreamToBuffer(zipfile, entry)
            .then((buf) => {
              resolved = true;
              try {
                resolve(JSON.parse(buf.toString('utf-8')) as BackupManifest);
              } catch {
                resolve(null);
              }
              zipfile.close();
            })
            .catch(() => {
              resolved = true;
              resolve(null);
              zipfile.close();
            });
        } else {
          zipfile.readEntry();
        }
      });
      zipfile.on('end', () => {
        if (!resolved) resolve(null);
      });
      zipfile.on('error', () => {
        if (!resolved) resolve(null);
      });
      zipfile.readEntry();
    });
  });
}

export class BackupService {
  public async createBackup(label?: string): Promise<BackupRecord> {
    fileStorageService.initializeStorage();
    const db = getDatabase();

    const now = new Date();
    const timestamp = now.toISOString().replace(/[:.]/g, '-');
    const safeLabel = label
      ? `-${label.toLowerCase().replace(/[^a-z0-9-_]+/g, '-').replace(/^-|-$/g, '').slice(0, 32)}`
      : '';
    const fileName = `typebubblex-backup-${timestamp}${safeLabel}.sqlite`;
    const targetPath = fileStorageService.resolveSafePath(env.backupsDir, fileName);

    await db.backup(targetPath);

    const stat = fs.statSync(targetPath);
    return {
      fileName,
      relativePath: path.relative(env.rootDir, targetPath).split(path.sep).join('/'),
      sizeBytes: stat.size,
      createdAt: stat.birthtime.toISOString(),
    };
  }

  public listBackups(): BackupRecord[] {
    fileStorageService.initializeStorage();
    if (!fs.existsSync(env.backupsDir)) {
      return [];
    }

    const files = fs
      .readdirSync(env.backupsDir, { withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.endsWith('.sqlite'));

    const records: BackupRecord[] = files.map((entry) => {
      const fullPath = path.join(env.backupsDir, entry.name);
      const stat = fs.statSync(fullPath);
      return {
        fileName: entry.name,
        relativePath: path.relative(env.rootDir, fullPath).split(path.sep).join('/'),
        sizeBytes: stat.size,
        createdAt: stat.mtime.toISOString(),
      };
    });

    return records.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  public async restoreBackup(fileName: string): Promise<{ restoredFrom: string; safetyBackup: BackupRecord; integrity: string }> {
    const sourcePath = fileStorageService.resolveSafePath(env.backupsDir, fileName);
    if (!fs.existsSync(sourcePath)) {
      throw new AppError(404, 'BACKUP_NOT_FOUND', `Backup file '${fileName}' was not found.`);
    }

    const safetyBackup = await this.createBackup('pre-restore');

    closeDatabase();
    try {
      fs.copyFileSync(sourcePath, env.dbPath);
      const walPath = `${env.dbPath}-wal`;
      const shmPath = `${env.dbPath}-shm`;
      if (fs.existsSync(walPath)) fs.rmSync(walPath, { force: true });
      if (fs.existsSync(shmPath)) fs.rmSync(shmPath, { force: true });

      reopenDatabase();
      runMigrations();
      const integrity = checkDatabaseIntegrity();
      if (integrity.toLowerCase() !== 'ok') {
        throw new AppError(500, 'BACKUP_CORRUPT', `Restored database failed integrity check: ${integrity}`);
      }

      return {
        restoredFrom: fileName,
        safetyBackup,
        integrity,
      };
    } catch (error) {
      reopenDatabase();
      throw error;
    }
  }

  public deleteBackup(fileName: string): void {
    const targetPath = fileStorageService.resolveSafePath(env.backupsDir, fileName);
    if (!fs.existsSync(targetPath)) {
      throw new AppError(404, 'BACKUP_NOT_FOUND', `Backup file '${fileName}' was not found.`);
    }
    fs.rmSync(targetPath, { force: true });
  }

  // ===========================================================================
  // COMPLETE BACKUP ARCHIVES (.ZIP: SQLITE + METADATA + IMAGES + FONTS + SPLITS)
  // ===========================================================================

  public async listArchiveBackups(): Promise<BackupArchiveRecord[]> {
    fileStorageService.initializeStorage();
    if (!fs.existsSync(env.backupsDir)) {
      return [];
    }
    const entries = fs
      .readdirSync(env.backupsDir, { withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.endsWith('.zip'));

    const records: BackupArchiveRecord[] = [];
    for (const entry of entries) {
      const fullPath = path.join(env.backupsDir, entry.name);
      const stat = fs.statSync(fullPath);
      const manifest = await readManifestFromArchive(fullPath);
      records.push({
        fileName: entry.name,
        relativePath: path.relative(env.rootDir, fullPath).split(path.sep).join('/'),
        scope: manifest?.scope ?? (entry.name.includes('-project-') ? 'project' : 'full_workspace'),
        projectId: manifest?.projectId ?? null,
        projectTitle: manifest?.projectTitle ?? null,
        sizeBytes: stat.size,
        createdAt: manifest?.createdAt ?? stat.mtime.toISOString(),
      });
    }
    return records.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  public resolveArchivePath(fileName: string): string {
    const abs = fileStorageService.resolveSafePath(env.backupsDir, fileName);
    if (!fs.existsSync(abs) || !fileName.endsWith('.zip')) {
      throw new AppError(404, 'BACKUP_ARCHIVE_NOT_FOUND', `Backup archive '${fileName}' was not found.`);
    }
    return abs;
  }

  public async createProjectArchiveBackup(
    projectId: string,
    label?: string
  ): Promise<BackupArchiveRecord> {
    fileStorageService.initializeStorage();
    const db = getDatabase();

    const project = db.prepare('SELECT * FROM projects WHERE id = ?').get(projectId) as
      | Record<string, any>
      | undefined;
    if (!project) {
      throw new AppError(404, 'PROJECT_NOT_FOUND', `Project '${projectId}' was not found.`);
    }

    const chapters = db
      .prepare('SELECT * FROM chapters WHERE project_id = ? ORDER BY sort_order ASC, chapter_number ASC')
      .all(projectId) as Array<Record<string, any>>;
    const chapterIds = chapters.map((c) => c.id as string);

    const pages =
      chapterIds.length > 0
        ? (db
            .prepare(
              `SELECT * FROM pages WHERE chapter_id IN (${chapterIds.map(() => '?').join(',')}) ORDER BY page_number ASC`
            )
            .all(...chapterIds) as Array<Record<string, any>>)
        : [];
    const pageIds = pages.map((p) => p.id as string);

    const assets = db
      .prepare('SELECT * FROM project_assets WHERE project_id = ? ORDER BY created_at ASC')
      .all(projectId) as Array<Record<string, any>>;
    const characters = db
      .prepare('SELECT * FROM characters WHERE project_id = ?')
      .all(projectId) as Array<Record<string, any>>;
    const locations = db
      .prepare('SELECT * FROM locations WHERE project_id = ?')
      .all(projectId) as Array<Record<string, any>>;
    const glossaryCategories = db
      .prepare('SELECT * FROM glossary_categories WHERE project_id = ?')
      .all(projectId) as Array<Record<string, any>>;
    const glossaryEntries = db
      .prepare('SELECT * FROM glossary_entries WHERE project_id = ?')
      .all(projectId) as Array<Record<string, any>>;
    const translations =
      pageIds.length > 0
        ? (db
            .prepare(
              `SELECT * FROM translations WHERE page_id IN (${pageIds.map(() => '?').join(',')})`
            )
            .all(...pageIds) as Array<Record<string, any>>)
        : [];
    const editorDocuments = db
      .prepare('SELECT * FROM editor_documents WHERE project_id = ?')
      .all(projectId) as Array<Record<string, any>>;
    const textRegions = db
      .prepare('SELECT * FROM text_regions WHERE project_id = ?')
      .all(projectId) as Array<Record<string, any>>;
    const longPageSplits = db
      .prepare('SELECT * FROM long_page_splits WHERE project_id = ?')
      .all(projectId) as Array<Record<string, any>>;
    const pageMerges = db
      .prepare('SELECT * FROM page_merges WHERE project_id = ?')
      .all(projectId) as Array<Record<string, any>>;
    const hasDetectionsTable = Boolean(
      db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'cleaning_detections'")
        .get()
    );
    const cleaningDetections = hasDetectionsTable
      ? (db
          .prepare('SELECT * FROM cleaning_detections WHERE project_id = ? ORDER BY created_at ASC')
          .all(projectId) as Array<Record<string, any>>)
      : [];
    const cleaningMasks = db
      .prepare('SELECT * FROM cleaning_masks WHERE project_id = ? ORDER BY created_at ASC')
      .all(projectId) as Array<Record<string, any>>;
    const pageCleanVersions = db
      .prepare('SELECT * FROM page_clean_versions WHERE project_id = ? ORDER BY created_at ASC')
      .all(projectId) as Array<Record<string, any>>;
    const cleaningJobs = db
      .prepare('SELECT * FROM cleaning_jobs WHERE project_id = ? ORDER BY created_at ASC')
      .all(projectId) as Array<Record<string, any>>;
    const fontCategories = db
      .prepare('SELECT * FROM font_categories')
      .all() as Array<Record<string, any>>;
    const fonts = db.prepare('SELECT * FROM fonts').all() as Array<Record<string, any>>;

    const payload: ProjectBackupPayload = {
      project,
      chapters,
      pages,
      assets,
      characters,
      locations,
      glossary_categories: glossaryCategories,
      glossary_entries: glossaryEntries,
      translations,
      editor_documents: editorDocuments,
      text_regions: textRegions,
      long_page_splits: longPageSplits,
      page_merges: pageMerges,
      cleaning_detections: cleaningDetections,
      cleaning_masks: cleaningMasks,
      page_clean_versions: pageCleanVersions,
      cleaning_jobs: cleaningJobs,
      font_categories: fontCategories,
      fonts,
    };

    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tbx-proj-backup-'));
    const tempDbPath = path.join(tempDir, 'typebubblex.sqlite');

    try {
      await db.backup(tempDbPath);

      const filesToPack: Array<{ archivePath: string; sourcePath?: string; buffer?: Buffer }> = [];
      const manifestFiles: Record<string, { sha256: string; sizeBytes: number }> = {};

      // Add SQLite DB snapshot
      const dbStats = await sha256File(tempDbPath);
      manifestFiles['database/typebubblex.sqlite'] = dbStats;
      filesToPack.push({ archivePath: 'database/typebubblex.sqlite', sourcePath: tempDbPath });

      // Add project relational JSON payload
      const payloadBuf = Buffer.from(JSON.stringify(payload, null, 2), 'utf-8');
      manifestFiles['project-data.json'] = {
        sha256: crypto.createHash('sha256').update(payloadBuf).digest('hex'),
        sizeBytes: payloadBuf.length,
      };
      filesToPack.push({ archivePath: 'project-data.json', buffer: payloadBuf });

      // Verify and pack every project asset file (fail if incomplete!)
      for (const asset of assets) {
        const relPath = String(asset.relative_path || '');
        const absPath = fileStorageService.resolveSafePath(env.storageDir, relPath);
        if (!fs.existsSync(absPath)) {
          throw new AppError(
            422,
            'INCOMPLETE_BACKUP_SOURCE',
            `Cannot create complete project backup: referenced file '${relPath}' is missing from disk.`
          );
        }
        const archivePath = path.posix.join('assets', relPath.replace(/\\/g, '/'));
        const fileHash = await sha256File(absPath);
        manifestFiles[archivePath] = fileHash;
        filesToPack.push({ archivePath, sourcePath: absPath });
      }

      // Pack existing OCR region crops inside project storage if present
      const cropsDir = fileStorageService.resolveSafePath(
        env.storageDir,
        path.posix.join('projects', projectId, 'crops')
      );
      if (fs.existsSync(cropsDir)) {
        const cropFiles = walkStorageFiles(env.storageDir, path.posix.join('projects', projectId, 'crops'));
        for (const cf of cropFiles) {
          const archivePath = path.posix.join('assets', cf.relPath);
          if (!manifestFiles[archivePath]) {
            const fileHash = await sha256File(cf.absPath);
            manifestFiles[archivePath] = fileHash;
            filesToPack.push({ archivePath, sourcePath: cf.absPath });
          }
        }
      }

      // Pack RF-DETR per-instance segmentation mask PNG files referenced by cleaning_detections
      for (const det of cleaningDetections) {
        const maskRel = typeof det.mask_relative_path === 'string' ? det.mask_relative_path.replace(/\\/g, '/') : '';
        if (!maskRel) continue;
        const absMask = fileStorageService.resolveSafePath(env.storageDir, maskRel);
        if (fs.existsSync(absMask)) {
          const archivePath = path.posix.join('assets', maskRel);
          if (!manifestFiles[archivePath]) {
            const fileHash = await sha256File(absMask);
            manifestFiles[archivePath] = fileHash;
            filesToPack.push({ archivePath, sourcePath: absMask });
          }
        }
      }

      // Pack font files referenced by font library
      for (const font of fonts) {
        const fontRel = String(font.relative_path || font.file_path || '');
        if (!fontRel) continue;
        const absFont = fileStorageService.resolveSafePath(env.storageDir, fontRel);
        if (fs.existsSync(absFont)) {
          const archivePath = path.posix.join('fonts', fontRel.replace(/\\/g, '/'));
          if (!manifestFiles[archivePath]) {
            const fileHash = await sha256File(absFont);
            manifestFiles[archivePath] = fileHash;
            filesToPack.push({ archivePath, sourcePath: absFont });
          }
        }
      }

      const now = new Date().toISOString();
      const timestamp = now.replace(/[:.]/g, '-');
      const safeSlug = String(project.slug || 'project').slice(0, 32);
      const safeLabel = label
        ? `-${label.toLowerCase().replace(/[^a-z0-9-_]+/g, '-').replace(/^-|-$/g, '').slice(0, 24)}`
        : '';
      const fileName = `typebubblex-project-${safeSlug}-${timestamp}${safeLabel}.zip`;
      const targetZipPath = fileStorageService.resolveSafePath(env.backupsDir, fileName);

      const manifest: BackupManifest = {
        formatVersion: '1.0',
        scope: 'project',
        createdAt: now,
        appVersion: env.appVersion,
        projectId,
        projectTitle: String(project.title || 'Project'),
        projectSlug: String(project.slug || safeSlug),
        counts: {
          projects: 1,
          chapters: chapters.length,
          pages: pages.length,
          assets: assets.length,
          fonts: fonts.length,
          editorDocuments: editorDocuments.length,
          textRegions: textRegions.length,
          translations: translations.length,
          longPageSplits: longPageSplits.length,
          pageMerges: pageMerges.length,
          cleaningMasks: cleaningMasks.length,
          cleanVersions: pageCleanVersions.length,
          cleaningJobs: cleaningJobs.length,
        },
        files: manifestFiles,
      };

      await this.writeZipArchive(targetZipPath, manifest, filesToPack);
      const stat = fs.statSync(targetZipPath);
      return {
        fileName,
        relativePath: path.relative(env.rootDir, targetZipPath).split(path.sep).join('/'),
        scope: 'project',
        projectId,
        projectTitle: String(project.title || 'Project'),
        sizeBytes: stat.size,
        createdAt: now,
      };
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  }

  public async createFullArchiveBackup(label?: string): Promise<BackupArchiveRecord> {
    fileStorageService.initializeStorage();
    const db = getDatabase();

    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tbx-full-backup-'));
    const tempDbPath = path.join(tempDir, 'typebubblex.sqlite');

    try {
      await db.backup(tempDbPath);

      const filesToPack: Array<{ archivePath: string; sourcePath?: string; buffer?: Buffer }> = [];
      const manifestFiles: Record<string, { sha256: string; sizeBytes: number }> = {};

      const dbStats = await sha256File(tempDbPath);
      manifestFiles['database/typebubblex.sqlite'] = dbStats;
      filesToPack.push({ archivePath: 'database/typebubblex.sqlite', sourcePath: tempDbPath });

      const storageFiles = walkStorageFiles(env.storageDir);
      for (const sf of storageFiles) {
        const archivePath = path.posix.join('storage', sf.relPath.replace(/\\/g, '/'));
        const fileHash = await sha256File(sf.absPath);
        manifestFiles[archivePath] = fileHash;
        filesToPack.push({ archivePath, sourcePath: sf.absPath });
      }

      const countScalar = (table: string): number =>
        (db.prepare(`SELECT COUNT(*) AS c FROM ${table}`).get() as { c: number }).c;

      const now = new Date().toISOString();
      const timestamp = now.replace(/[:.]/g, '-');
      const safeLabel = label
        ? `-${label.toLowerCase().replace(/[^a-z0-9-_]+/g, '-').replace(/^-|-$/g, '').slice(0, 24)}`
        : '';
      const fileName = `typebubblex-workspace-${timestamp}${safeLabel}.zip`;
      const targetZipPath = fileStorageService.resolveSafePath(env.backupsDir, fileName);

      const manifest: BackupManifest = {
        formatVersion: '1.0',
        scope: 'full_workspace',
        createdAt: now,
        appVersion: env.appVersion,
        projectId: null,
        projectTitle: 'Full TypeBubbleX Workspace',
        projectSlug: null,
        counts: {
          projects: countScalar('projects'),
          chapters: countScalar('chapters'),
          pages: countScalar('pages'),
          assets: countScalar('project_assets'),
          fonts: countScalar('fonts'),
          editorDocuments: countScalar('editor_documents'),
          textRegions: countScalar('text_regions'),
          translations: countScalar('translations'),
          longPageSplits: countScalar('long_page_splits'),
          pageMerges: countScalar('page_merges'),
          cleaningMasks: countScalar('cleaning_masks'),
          cleanVersions: countScalar('page_clean_versions'),
          cleaningJobs: countScalar('cleaning_jobs'),
        },
        files: manifestFiles,
      };

      await this.writeZipArchive(targetZipPath, manifest, filesToPack);
      const stat = fs.statSync(targetZipPath);
      return {
        fileName,
        relativePath: path.relative(env.rootDir, targetZipPath).split(path.sep).join('/'),
        scope: 'full_workspace',
        projectId: null,
        projectTitle: 'Full TypeBubbleX Workspace',
        sizeBytes: stat.size,
        createdAt: now,
      };
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  }

  private writeZipArchive(
    targetZipPath: string,
    manifest: BackupManifest,
    files: Array<{ archivePath: string; sourcePath?: string; buffer?: Buffer }>
  ): Promise<void> {
    return new Promise((resolve, reject) => {
      const tempZipPath = `${targetZipPath}.${crypto.randomUUID().slice(0, 8)}.tmp`;
      const output = fs.createWriteStream(tempZipPath);
      const archive = new ZipArchive({ zlib: { level: 6 } });
      let settled = false;

      const cleanupTemp = () => {
        try {
          if (fs.existsSync(tempZipPath)) {
            fs.rmSync(tempZipPath, { force: true });
          }
        } catch {
          // Ignore cleanup errors
        }
      };

      const fail = (err: unknown) => {
        if (settled) return;
        settled = true;
        output.destroy();
        cleanupTemp();
        reject(err);
      };

      output.on('close', () => {
        if (settled) return;
        try {
          fs.renameSync(tempZipPath, targetZipPath);
          settled = true;
          resolve();
        } catch (renameErr) {
          fail(renameErr);
        }
      });
      output.on('error', fail);
      archive.on('error', fail);

      archive.pipe(output);
      archive.append(JSON.stringify(manifest, null, 2), { name: 'manifest.json' });

      for (const item of files) {
        if (item.buffer) {
          archive.append(item.buffer, { name: item.archivePath });
        } else if (item.sourcePath) {
          archive.file(item.sourcePath, { name: item.archivePath });
        }
      }

      void archive.finalize();
    });
  }

  public async validateBackupArchive(
    archivePath: string,
    displayFileName?: string
  ): Promise<BackupValidationReport> {
    if (!fs.existsSync(archivePath)) {
      throw new AppError(404, 'BACKUP_ARCHIVE_NOT_FOUND', 'Backup archive file does not exist.');
    }

    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tbx-validate-'));
    const tempDbPath = path.join(tempDir, 'verify.sqlite');
    const errors: string[] = [];
    const checksumErrors: string[] = [];
    const relationshipErrors: string[] = [];

    let manifest: BackupManifest | null = null;
    let projectPayload: ProjectBackupPayload | null = null;
    let hasDatabaseFile = false;
    const seenEntries = new Set<string>();
    const entryHashes = new Map<string, { sha256: string; sizeBytes: number }>();
    let entryCount = 0;
    let totalUncompressedBytes = 0;

    try {
      await new Promise<void>((resolve) => {
        yauzl.open(archivePath, { lazyEntries: true }, (err, zipfile) => {
          if (err || !zipfile) {
            errors.push(err instanceof Error ? err.message : 'Unable to open ZIP archive.');
            resolve();
            return;
          }

          let finished = false;
          const done = () => {
            if (finished) return;
            finished = true;
            resolve();
          };

          zipfile.on('entry', (entry) => {
            if (finished) return;
            entryCount += 1;
            if (entryCount > MAX_BACKUP_ZIP_ENTRIES) {
              errors.push(`Backup archive exceeds maximum allowed entry count (${MAX_BACKUP_ZIP_ENTRIES}).`);
              zipfile.close();
              done();
              return;
            }
            if (isZipSymlinkEntry(entry)) {
              errors.push(`Symbolic link entry '${entry.fileName}' is not permitted in backup archives.`);
              zipfile.close();
              done();
              return;
            }
            if (entry.fileName.endsWith('/')) {
              zipfile.readEntry();
              return;
            }
            let safeName: string;
            try {
              safeName = sanitizeZipEntryName(entry.fileName);
            } catch (e) {
              errors.push(e instanceof Error ? e.message : String(e));
              zipfile.close();
              done();
              return;
            }
            seenEntries.add(safeName);

            const remainingBudget = MAX_BACKUP_TOTAL_UNCOMPRESSED_BYTES - totalUncompressedBytes;
            if (remainingBudget <= 0) {
              errors.push('Backup archive exceeds maximum allowed uncompressed size.');
              zipfile.close();
              done();
              return;
            }

            if (safeName === 'manifest.json') {
              readZipStreamToBuffer(zipfile, entry, Math.min(MAX_BACKUP_JSON_BYTES, remainingBudget))
                .then((buf) => {
                  totalUncompressedBytes += buf.length;
                  try {
                    manifest = JSON.parse(buf.toString('utf-8')) as BackupManifest;
                  } catch {
                    errors.push('manifest.json is malformed JSON.');
                  }
                  zipfile.readEntry();
                })
                .catch((e) => {
                  errors.push(`Failed reading manifest.json: ${e instanceof Error ? e.message : String(e)}`);
                  zipfile.close();
                  done();
                });
            } else if (safeName === 'project-data.json') {
              readZipStreamToBuffer(zipfile, entry, Math.min(MAX_BACKUP_JSON_BYTES, remainingBudget))
                .then((buf) => {
                  totalUncompressedBytes += buf.length;
                  entryHashes.set(safeName, {
                    sha256: crypto.createHash('sha256').update(buf).digest('hex'),
                    sizeBytes: buf.length,
                  });
                  try {
                    projectPayload = JSON.parse(buf.toString('utf-8')) as ProjectBackupPayload;
                  } catch {
                    errors.push('project-data.json is malformed JSON.');
                  }
                  zipfile.readEntry();
                })
                .catch((e) => {
                  errors.push(`Failed reading project-data.json: ${e instanceof Error ? e.message : String(e)}`);
                  zipfile.close();
                  done();
                });
            } else if (safeName === 'database/typebubblex.sqlite') {
              hasDatabaseFile = true;
              hashAndOptionalWriteZipEntry(zipfile, entry, tempDbPath, remainingBudget)
                .then((h) => {
                  totalUncompressedBytes += h.sizeBytes;
                  entryHashes.set(safeName, h);
                  zipfile.readEntry();
                })
                .catch((e) => {
                  errors.push(`Failed reading SQLite database entry: ${e instanceof Error ? e.message : String(e)}`);
                  zipfile.close();
                  done();
                });
            } else {
              hashAndOptionalWriteZipEntry(zipfile, entry, undefined, remainingBudget)
                .then((h) => {
                  totalUncompressedBytes += h.sizeBytes;
                  entryHashes.set(safeName, h);
                  zipfile.readEntry();
                })
                .catch((e) => {
                  errors.push(`Failed reading entry '${safeName}': ${e instanceof Error ? e.message : String(e)}`);
                  zipfile.close();
                  done();
                });
            }
          });

          zipfile.on('end', done);
          zipfile.on('error', (e) => {
            errors.push(e instanceof Error ? e.message : String(e));
            try {
              zipfile.close();
            } catch {
              // Ignore close errors
            }
            done();
          });
          zipfile.readEntry();
        });
      });

      const resolvedManifest = manifest as BackupManifest | null;
      const resolvedPayload = projectPayload as ProjectBackupPayload | null;

      if (!resolvedManifest) {
        errors.push('Missing manifest.json in backup archive.');
      }
      if (!hasDatabaseFile) {
        errors.push('Missing database/typebubblex.sqlite in backup archive.');
      }

      let checksumsVerified = 0;
      if (resolvedManifest?.files) {
        for (const [fileKey, expected] of Object.entries(resolvedManifest.files)) {
          const actual = entryHashes.get(fileKey);
          if (!actual) {
            checksumErrors.push(`Missing file in archive: ${fileKey}`);
          } else if (actual.sha256 !== expected.sha256 || actual.sizeBytes !== expected.sizeBytes) {
            checksumErrors.push(`Checksum mismatch for ${fileKey}`);
          } else {
            checksumsVerified += 1;
          }
        }
      }

      let dbIntegrity = 'missing';
      if (hasDatabaseFile && fs.existsSync(tempDbPath)) {
        try {
          const checkDb = new Database(tempDbPath, { readonly: true });
          dbIntegrity = String(checkDb.pragma('integrity_check', { simple: true }));
          checkDb.close();
          if (dbIntegrity.toLowerCase() !== 'ok') {
            errors.push(`SQLite integrity_check returned: ${dbIntegrity}`);
          }
        } catch (err) {
          dbIntegrity = 'corrupt';
          errors.push(`SQLite file could not be opened: ${err instanceof Error ? err.message : String(err)}`);
        }
      }

      const scope: BackupArchiveScope = resolvedManifest?.scope ?? 'project';
      if (scope === 'project') {
        if (!resolvedPayload || !resolvedPayload.project) {
          errors.push('Missing project-data.json for project backup.');
        } else {
          const assetIds = new Set(resolvedPayload.assets.map((a) => String(a.id)));
          const pageIds = new Set(resolvedPayload.pages.map((p) => String(p.id)));
          const chapterIds = new Set(resolvedPayload.chapters.map((c) => String(c.id)));

          for (const asset of resolvedPayload.assets) {
            const rel = String(asset.relative_path || '').replace(/\\/g, '/');
            const archiveKey = path.posix.join('assets', rel);
            if (!seenEntries.has(archiveKey)) {
              relationshipErrors.push(`Missing image asset file in archive: ${archiveKey}`);
            }
          }
          for (const page of resolvedPayload.pages) {
            if (!chapterIds.has(String(page.chapter_id))) {
              relationshipErrors.push(`Page ${page.id} references missing chapter ${page.chapter_id}`);
            }
            if (page.original_asset_id && !assetIds.has(String(page.original_asset_id))) {
              relationshipErrors.push(`Page ${page.id} references missing original asset ${page.original_asset_id}`);
            }
            if (page.edited_asset_id && !assetIds.has(String(page.edited_asset_id))) {
              relationshipErrors.push(`Page ${page.id} references missing edited asset ${page.edited_asset_id}`);
            }
          }
          for (const doc of resolvedPayload.editor_documents) {
            if (!pageIds.has(String(doc.page_id))) {
              relationshipErrors.push(`Editor document ${doc.id} references missing page ${doc.page_id}`);
            }
          }
          for (const split of resolvedPayload.long_page_splits) {
            if (!assetIds.has(String(split.source_asset_id))) {
              relationshipErrors.push(
                `Long page split ${split.id} references missing source asset ${split.source_asset_id}`
              );
            }
          }
          for (const mask of resolvedPayload.cleaning_masks ?? []) {
            if (!pageIds.has(String(mask.page_id))) {
              relationshipErrors.push(`Cleaning mask ${mask.id} references missing page ${mask.page_id}`);
            }
            if (!assetIds.has(String(mask.asset_id))) {
              relationshipErrors.push(`Cleaning mask ${mask.id} references missing asset ${mask.asset_id}`);
            }
          }
          for (const version of resolvedPayload.page_clean_versions ?? []) {
            if (!pageIds.has(String(version.page_id))) {
              relationshipErrors.push(`Clean version ${version.id} references missing page ${version.page_id}`);
            }
            if (!assetIds.has(String(version.asset_id))) {
              relationshipErrors.push(`Clean version ${version.id} references missing asset ${version.asset_id}`);
            }
          }
        }
      }

      // Check existing project conflicts in live DB
      let conflict = {
        exists: false,
        existingProjectId: null as string | null,
        existingProjectTitle: null as string | null,
        existingSlug: null as string | null,
      };
      if (scope === 'project' && resolvedPayload?.project) {
        const db = getDatabase();
        const existing = db
          .prepare('SELECT id, title, slug FROM projects WHERE id = ? OR slug = ? LIMIT 1')
          .get(resolvedPayload.project.id, resolvedPayload.project.slug) as
          | { id: string; title: string; slug: string }
          | undefined;
        if (existing) {
          conflict = {
            exists: true,
            existingProjectId: existing.id,
            existingProjectTitle: existing.title,
            existingSlug: existing.slug,
          };
        }
      }

      const valid =
        errors.length === 0 && checksumErrors.length === 0 && relationshipErrors.length === 0;

      return {
        valid,
        archiveFileName: displayFileName ?? path.basename(archivePath),
        scope,
        formatVersion: resolvedManifest?.formatVersion ?? 'unknown',
        createdAt: resolvedManifest?.createdAt ?? new Date().toISOString(),
        projectId: resolvedManifest?.projectId ?? resolvedPayload?.project?.id ?? null,
        projectTitle: resolvedManifest?.projectTitle ?? resolvedPayload?.project?.title ?? null,
        projectSlug: resolvedManifest?.projectSlug ?? resolvedPayload?.project?.slug ?? null,
        fileCount: entryHashes.size,
        checksumsVerified,
        checksumErrors,
        databaseIntegrity: dbIntegrity,
        relationshipErrors,
        counts: resolvedManifest?.counts ?? {
          projects: 0,
          chapters: 0,
          pages: 0,
          assets: 0,
          fonts: 0,
          editorDocuments: 0,
          textRegions: 0,
          translations: 0,
          longPageSplits: 0,
          pageMerges: 0,
        },
        conflict,
        errors,
      };
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  }

  public async restoreBackupArchive(params: {
    archivePath: string;
    conflictMode?: BackupRestoreConflictMode;
    displayFileName?: string;
  }): Promise<BackupArchiveRestoreResult> {
    const validation = await this.validateBackupArchive(params.archivePath, params.displayFileName);
    if (!validation.valid) {
      throw new AppError(422, 'BACKUP_VALIDATION_FAILED', 'Backup archive failed validation.', [
        ...validation.errors.map((m) => ({ field: 'archive', message: m })),
        ...validation.checksumErrors.map((m) => ({ field: 'checksum', message: m })),
        ...validation.relationshipErrors.map((m) => ({ field: 'relationships', message: m })),
      ]);
    }

    if (validation.scope === 'full_workspace') {
      if (params.conflictMode !== 'overwrite') {
        throw new AppError(
          409,
          'WORKSPACE_RESTORE_CONFIRMATION_REQUIRED',
          'Full workspace restoration replaces the active SQLite database and workspace files. Confirm overwrite to proceed.'
        );
      }
      return this.restoreFullWorkspaceArchive(params.archivePath);
    }

    // Project backup restoration — never silently overwrite an existing project
    const mode: BackupRestoreConflictMode | 'direct' = validation.conflict.exists
      ? params.conflictMode ?? (() => {
          throw new AppError(
            409,
            'PROJECT_RESTORE_CONFLICT',
            `Project "${validation.conflict.existingProjectTitle}" already exists. Choose "restore_as_copy" to restore alongside it or confirm "overwrite".`
          );
        })()
      : params.conflictMode ?? 'direct';

    return this.restoreProjectArchive(params.archivePath, mode);
  }

  private async extractZipToDirectory(archivePath: string, destDir: string): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      yauzl.open(archivePath, { lazyEntries: true }, (err, zipfile) => {
        if (err || !zipfile) {
          reject(err ?? new Error('Unable to open ZIP archive.'));
          return;
        }
        let settled = false;
        let entryCount = 0;
        let totalBytes = 0;
        const fail = (error: unknown) => {
          if (settled) return;
          settled = true;
          try {
            zipfile.close();
          } catch {
            // Ignore close errors
          }
          reject(error);
        };

        zipfile.on('entry', (entry) => {
          if (settled) return;
          entryCount += 1;
          if (entryCount > MAX_BACKUP_ZIP_ENTRIES) {
            fail(
              new AppError(
                400,
                'INVALID_BACKUP_ARCHIVE',
                `Backup archive exceeds maximum allowed entry count (${MAX_BACKUP_ZIP_ENTRIES}).`
              )
            );
            return;
          }
          if (isZipSymlinkEntry(entry)) {
            fail(
              new AppError(
                400,
                'INVALID_BACKUP_ARCHIVE',
                `Symbolic link entry '${entry.fileName}' is not permitted in backup archives.`
              )
            );
            return;
          }
          if (entry.fileName.endsWith('/')) {
            zipfile.readEntry();
            return;
          }
          let safeName: string;
          try {
            safeName = sanitizeZipEntryName(entry.fileName);
          } catch (e) {
            fail(e);
            return;
          }
          const targetPath = fileStorageService.resolveSafePath(destDir, safeName);
          const dir = path.dirname(targetPath);
          if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
          zipfile.openReadStream(entry, (sErr, stream) => {
            if (sErr || !stream) {
              fail(sErr ?? new Error('Failed opening zip stream.'));
              return;
            }
            const out = fs.createWriteStream(targetPath);
            stream.on('data', (chunk: Buffer) => {
              totalBytes += chunk.length;
              if (totalBytes > MAX_BACKUP_TOTAL_UNCOMPRESSED_BYTES) {
                stream.destroy();
                out.destroy();
                fail(
                  new AppError(
                    400,
                    'INVALID_BACKUP_ARCHIVE',
                    'Backup archive exceeds maximum allowed uncompressed size.'
                  )
                );
              }
            });
            out.on('error', fail);
            stream.on('error', fail);
            out.on('finish', () => {
              if (!settled) zipfile.readEntry();
            });
            stream.pipe(out);
          });
        });
        zipfile.on('end', () => {
          if (!settled) {
            settled = true;
            resolve();
          }
        });
        zipfile.on('error', fail);
        zipfile.readEntry();
      });
    });
  }

  private async restoreFullWorkspaceArchive(archivePath: string): Promise<BackupArchiveRestoreResult> {
    const safety = await this.createBackup('pre-workspace-restore');
    const stagingDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tbx-ws-restore-'));

    try {
      await this.extractZipToDirectory(archivePath, stagingDir);
      const stagedDb = path.join(stagingDir, 'database', 'typebubblex.sqlite');
      const stagedStorage = path.join(stagingDir, 'storage');

      closeDatabase();
      try {
        fs.copyFileSync(stagedDb, env.dbPath);
        const walPath = `${env.dbPath}-wal`;
        const shmPath = `${env.dbPath}-shm`;
        if (fs.existsSync(walPath)) fs.rmSync(walPath, { force: true });
        if (fs.existsSync(shmPath)) fs.rmSync(shmPath, { force: true });

        if (fs.existsSync(stagedStorage)) {
          for (const folder of ['projects', 'fonts', 'reference_images', 'exports']) {
            const dest = path.join(env.storageDir, folder);
            const src = path.join(stagedStorage, folder);
            if (fs.existsSync(dest)) {
              fs.rmSync(dest, { recursive: true, force: true });
            }
            if (fs.existsSync(src)) {
              fs.cpSync(src, dest, { recursive: true });
            } else {
              fs.mkdirSync(dest, { recursive: true });
            }
          }
        }

        reopenDatabase();
        runMigrations();
        const integrity = checkDatabaseIntegrity();
        if (integrity.toLowerCase() !== 'ok') {
          throw new AppError(500, 'BACKUP_CORRUPT', `Restored database failed integrity check: ${integrity}`);
        }

        const db = getDatabase();
        const assetsCount = (db.prepare('SELECT COUNT(*) AS c FROM project_assets').get() as { c: number }).c;
        const fontsCount = (db.prepare('SELECT COUNT(*) AS c FROM fonts').get() as { c: number }).c;

        return {
          restoredScope: 'full_workspace',
          restoredProjectId: null,
          restoredProjectTitle: 'Full TypeBubbleX Workspace',
          mode: 'overwrite',
          safetyBackupFileName: safety.fileName,
          assetsRestored: assetsCount,
          fontsRestored: fontsCount,
          databaseIntegrity: integrity,
        };
      } catch (err) {
        reopenDatabase();
        throw err;
      }
    } finally {
      fs.rmSync(stagingDir, { recursive: true, force: true });
    }
  }

  private async restoreProjectArchive(
    archivePath: string,
    mode: BackupRestoreConflictMode | 'direct'
  ): Promise<BackupArchiveRestoreResult> {
    const safetyBackup =
      mode === 'overwrite' ? await this.createBackup('pre-project-restore') : null;

    const stagingDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tbx-proj-restore-'));
    let createdNewProjectDirId: string | null = null;

    try {
      await this.extractZipToDirectory(archivePath, stagingDir);
      const payloadPath = path.join(stagingDir, 'project-data.json');
      const payload = JSON.parse(fs.readFileSync(payloadPath, 'utf-8')) as ProjectBackupPayload;

      const remapIds = mode === 'restore_as_copy';
      const origProjectId = String(payload.project.id);
      const targetProjectId = remapIds ? crypto.randomUUID() : origProjectId;
      createdNewProjectDirId = remapIds ? targetProjectId : null;

      const chapterMap = new Map<string, string>();
      const pageMap = new Map<string, string>();
      const assetMap = new Map<string, string>();
      const charMap = new Map<string, string>();
      const detMap = new Map<string, string>();
      const maskMap = new Map<string, string>();
      const cleaningJobMap = new Map<string, string>();
      const cleanVersionMap = new Map<string, string>();

      for (const ch of payload.chapters) {
        chapterMap.set(String(ch.id), remapIds ? crypto.randomUUID() : String(ch.id));
      }
      for (const p of payload.pages) {
        pageMap.set(String(p.id), remapIds ? crypto.randomUUID() : String(p.id));
      }
      for (const a of payload.assets) {
        assetMap.set(String(a.id), remapIds ? crypto.randomUUID() : String(a.id));
      }
      for (const c of payload.characters) {
        charMap.set(String(c.id), remapIds ? crypto.randomUUID() : String(c.id));
      }
      for (const d of payload.cleaning_detections ?? []) {
        detMap.set(String(d.id), remapIds ? crypto.randomUUID() : String(d.id));
      }
      for (const m of payload.cleaning_masks ?? []) {
        maskMap.set(String(m.id), remapIds ? crypto.randomUUID() : String(m.id));
      }
      for (const j of payload.cleaning_jobs ?? []) {
        cleaningJobMap.set(String(j.id), remapIds ? crypto.randomUUID() : String(j.id));
      }
      for (const v of payload.page_clean_versions ?? []) {
        cleanVersionMap.set(String(v.id), remapIds ? crypto.randomUUID() : String(v.id));
      }

      const mapId = (m: Map<string, string>, val: unknown): string | null => {
        if (!val) return null;
        const s = String(val);
        return m.get(s) ?? s;
      };

      const targetStoragePath = fileStorageService.getProjectRelativeStoragePath(targetProjectId);
      fileStorageService.provisionProjectDirectories(targetProjectId);

      // Copy asset files into target project storage with path remapping if copied
      const newAssetRelPaths = new Map<string, string>();
      let assetsRestored = 0;

      for (const asset of payload.assets) {
        const origRel = String(asset.relative_path).replace(/\\/g, '/');
        const stagedFile = fileStorageService.resolveSafePath(path.join(stagingDir, 'assets'), origRel);
        if (!fs.existsSync(stagedFile)) {
          throw new AppError(422, 'BACKUP_ASSET_MISSING', `Asset '${origRel}' missing in archive.`);
        }

        let targetRel = origRel;
        if (remapIds) {
          const prefix = `projects/${origProjectId}/`;
          const suffix = origRel.startsWith(prefix) ? origRel.slice(prefix.length) : path.basename(origRel);
          // Remap chapterId and pageId subfolder segments if present
          let remappedSuffix = suffix;
          for (const [oldChId, newChId] of chapterMap.entries()) {
            remappedSuffix = remappedSuffix.split(oldChId).join(newChId);
          }
          for (const [oldPageId, newPageId] of pageMap.entries()) {
            remappedSuffix = remappedSuffix.split(oldPageId).join(newPageId);
          }
          targetRel = path.posix.join('projects', targetProjectId, remappedSuffix);
        }

        const destAbs = fileStorageService.resolveSafePath(env.storageDir, targetRel);
        const destDir = path.dirname(destAbs);
        if (!fs.existsSync(destDir)) fs.mkdirSync(destDir, { recursive: true });
        fs.copyFileSync(stagedFile, destAbs);
        newAssetRelPaths.set(String(asset.id), targetRel);
        assetsRestored += 1;
      }

      // Copy OCR crops folder if present
      const stagedCropsDir = path.join(stagingDir, 'assets', 'projects', origProjectId, 'crops');
      if (fs.existsSync(stagedCropsDir)) {
        const destCropsDir = fileStorageService.resolveSafePath(
          env.storageDir,
          path.posix.join('projects', targetProjectId, 'crops')
        );
        if (remapIds) {
          for (const cropFile of walkStorageFiles(stagedCropsDir)) {
            let rel = cropFile.relPath;
            for (const [oldChId, newChId] of chapterMap.entries()) {
              rel = rel.split(oldChId).join(newChId);
            }
            for (const [oldPageId, newPageId] of pageMap.entries()) {
              rel = rel.split(oldPageId).join(newPageId);
            }
            const destCropAbs = fileStorageService.resolveSafePath(destCropsDir, rel);
            const dir = path.dirname(destCropAbs);
            if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
            fs.copyFileSync(cropFile.absPath, destCropAbs);
          }
        } else {
          fs.cpSync(stagedCropsDir, destCropsDir, { recursive: true });
        }
      }

      // Copy RF-DETR per-instance segmentation mask files referenced by cleaning_detections
      const newDetectionMaskRelPaths = new Map<string, string>();
      for (const det of payload.cleaning_detections ?? []) {
        const origMaskRel =
          typeof det.mask_relative_path === 'string' ? det.mask_relative_path.replace(/\\/g, '/') : '';
        if (!origMaskRel) continue;
        const stagedMaskAbs = fileStorageService.resolveSafePath(path.join(stagingDir, 'assets'), origMaskRel);
        if (!fs.existsSync(stagedMaskAbs)) continue;

        let targetMaskRel = origMaskRel;
        if (remapIds) {
          targetMaskRel = origMaskRel.split(origProjectId).join(targetProjectId);
          for (const [oldChId, newChId] of chapterMap.entries()) {
            targetMaskRel = targetMaskRel.split(oldChId).join(newChId);
          }
          for (const [oldPageId, newPageId] of pageMap.entries()) {
            targetMaskRel = targetMaskRel.split(oldPageId).join(newPageId);
          }
          const newDetId = detMap.get(String(det.id));
          if (newDetId) {
            targetMaskRel = targetMaskRel.split(String(det.id)).join(newDetId);
          }
        }

        const destMaskAbs = fileStorageService.resolveSafePath(env.storageDir, targetMaskRel);
        const destMaskDir = path.dirname(destMaskAbs);
        if (!fs.existsSync(destMaskDir)) fs.mkdirSync(destMaskDir, { recursive: true });
        fs.copyFileSync(stagedMaskAbs, destMaskAbs);
        newDetectionMaskRelPaths.set(String(det.id), targetMaskRel);
      }

      // Restore missing font files and font records non-destructively
      let fontsRestored = 0;
      const stagedFontsRoot = path.join(stagingDir, 'fonts');
      if (fs.existsSync(stagedFontsRoot)) {
        for (const font of payload.fonts) {
          const fontRel = String(font.relative_path || font.file_path || '').replace(/\\/g, '/');
          if (!fontRel) continue;
          const stagedFont = fileStorageService.resolveSafePath(stagedFontsRoot, fontRel);
          if (!fs.existsSync(stagedFont)) continue;
          const destFont = fileStorageService.resolveSafePath(env.storageDir, fontRel);
          if (!fs.existsSync(destFont)) {
            const dir = path.dirname(destFont);
            if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
            fs.copyFileSync(stagedFont, destFont);
            fontsRestored += 1;
          }
        }
      }

      const restoredTitle = remapIds
        ? `${String(payload.project.title)} (Restored)`
        : String(payload.project.title);
      const restoredSlug = remapIds
        ? `${String(payload.project.slug).replace(/-[a-f0-9]{6}$/, '')}-${targetProjectId.slice(0, 6)}`
        : String(payload.project.slug);

      withTransaction((db) => {
        if (mode === 'overwrite') {
          db.prepare('DELETE FROM projects WHERE id = ? OR slug = ?').run(origProjectId, payload.project.slug);
        }

        // Ensure font categories & fonts exist (non-destructive, backward compatible with pre-016 backups)
        for (const fc of payload.font_categories) {
          db.prepare(
            `INSERT OR IGNORE INTO font_categories (id, name, sort_order, created_at) VALUES (?, ?, ?, ?)`
          ).run(fc.id, fc.name, fc.sort_order ?? 0, fc.created_at ?? new Date().toISOString());
        }
        for (const f of payload.fonts) {
          const relPath = String(f.relative_path || f.file_path || '');
          if (!relPath) continue;
          const nowIso = new Date().toISOString();
          db.prepare(
            `INSERT OR IGNORE INTO fonts (
              id, family_name, display_name, alias,
              metadata_family_name, subfamily_name, full_name, postscript_name,
              weight_value, font_style, content_hash,
              file_name, relative_path, mime_type, format, size_bytes,
              category_id, is_favorite, notes, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).run(
            f.id,
            f.family_name,
            f.display_name ?? f.file_name ?? 'Restored Font',
            f.alias ?? '',
            f.metadata_family_name ?? f.display_name ?? f.family_name,
            f.subfamily_name ?? 'Regular',
            f.full_name ?? f.display_name ?? '',
            f.postscript_name ?? '',
            typeof f.weight_value === 'number' ? f.weight_value : 400,
            f.font_style ?? 'normal',
            f.content_hash ?? '',
            f.file_name ?? path.basename(relPath),
            relPath,
            f.mime_type ?? 'font/ttf',
            f.format ?? 'ttf',
            f.size_bytes ?? f.file_size_bytes ?? 0,
            f.category_id ?? null,
            f.is_favorite ?? 0,
            f.notes ?? '',
            f.created_at ?? nowIso,
            f.updated_at ?? f.created_at ?? nowIso
          );
        }

        // Insert project (initially with cover_asset_id = null so FK to project_assets isn't violated)
        db.prepare(
          `INSERT INTO projects (
            id, title, slug, description, author, genre, format,
            source_language, target_language, reading_direction, status,
            storage_path, cover_asset_id, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`
        ).run(
          targetProjectId,
          restoredTitle,
          restoredSlug,
          payload.project.description ?? '',
          payload.project.author ?? '',
          payload.project.genre ?? '',
          payload.project.format,
          payload.project.source_language,
          payload.project.target_language,
          payload.project.reading_direction,
          payload.project.status,
          targetStoragePath,
          payload.project.created_at,
          new Date().toISOString()
        );

        // Insert chapters (initially cover_asset_id = null)
        for (const ch of payload.chapters) {
          db.prepare(
            `INSERT INTO chapters (
              id, project_id, chapter_number, title, description, cover_asset_id,
              sort_order, status, notes, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?)`
          ).run(
            mapId(chapterMap, ch.id),
            targetProjectId,
            ch.chapter_number,
            ch.title,
            ch.description ?? '',
            ch.sort_order ?? 0,
            ch.status,
            ch.notes ?? '',
            ch.created_at,
            ch.updated_at
          );
        }

        // Insert project_assets
        for (const a of payload.assets) {
          const newAssetId = mapId(assetMap, a.id)!;
          const newChapId = a.chapter_id ? mapId(chapterMap, a.chapter_id) : null;
          const relPath = newAssetRelPaths.get(String(a.id)) ?? String(a.relative_path);
          db.prepare(
            `INSERT INTO project_assets (
              id, project_id, chapter_id, asset_type, file_name, relative_path,
              mime_type, size_bytes, checksum_sha256, metadata_json, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).run(
            newAssetId,
            targetProjectId,
            newChapId,
            a.asset_type,
            a.file_name,
            relPath,
            a.mime_type,
            a.size_bytes,
            a.checksum_sha256,
            a.metadata_json ?? '{}',
            a.created_at
          );
        }

        // Patch project & chapter cover_asset_id now that assets exist
        if (payload.project.cover_asset_id) {
          db.prepare('UPDATE projects SET cover_asset_id = ? WHERE id = ?').run(
            mapId(assetMap, payload.project.cover_asset_id),
            targetProjectId
          );
        }
        for (const ch of payload.chapters) {
          if (ch.cover_asset_id) {
            db.prepare('UPDATE chapters SET cover_asset_id = ? WHERE id = ?').run(
              mapId(assetMap, ch.cover_asset_id),
              mapId(chapterMap, ch.id)
            );
          }
        }

        // Insert characters & locations
        for (const char of payload.characters) {
          db.prepare(
            `INSERT INTO characters (
              id, project_id, name, original_name, aliases, gender, pronouns,
              role, description, speech_style, translation_preferences, notes,
              reference_asset_id, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).run(
            mapId(charMap, char.id),
            targetProjectId,
            char.name,
            char.original_name ?? '',
            char.aliases ?? '',
            char.gender ?? '',
            char.pronouns ?? '',
            char.role ?? '',
            char.description ?? '',
            char.speech_style ?? '',
            char.translation_preferences ?? '',
            char.notes ?? '',
            mapId(assetMap, char.reference_asset_id),
            char.created_at,
            char.updated_at
          );
        }

        for (const loc of payload.locations) {
          db.prepare(
            `INSERT INTO locations (
              id, project_id, name, original_name, alternative_names, description,
              translation_rules, notes, reference_asset_id, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).run(
            remapIds ? crypto.randomUUID() : loc.id,
            targetProjectId,
            loc.name,
            loc.original_name ?? '',
            loc.alternative_names ?? '',
            loc.description ?? '',
            loc.translation_rules ?? '',
            loc.notes ?? '',
            mapId(assetMap, loc.reference_asset_id),
            loc.created_at,
            loc.updated_at
          );
        }

        // Glossary categories & entries
        for (const gc of payload.glossary_categories) {
          db.prepare(
            `INSERT OR IGNORE INTO glossary_categories (id, project_id, name, created_at) VALUES (?, ?, ?, ?)`
          ).run(remapIds ? crypto.randomUUID() : gc.id, targetProjectId, gc.name, gc.created_at);
        }
        for (const ge of payload.glossary_entries) {
          db.prepare(
            `INSERT INTO glossary_entries (
              id, project_id, source_term, translated_term, alternative_translations,
              definition, context, category, notes, reference_chapter_id,
              case_sensitive, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).run(
            remapIds ? crypto.randomUUID() : ge.id,
            targetProjectId,
            ge.source_term,
            ge.translated_term,
            ge.alternative_translations ?? '',
            ge.definition ?? '',
            ge.context ?? '',
            ge.category,
            ge.notes ?? '',
            mapId(chapterMap, ge.reference_chapter_id),
            ge.case_sensitive ?? 0,
            ge.created_at,
            ge.updated_at
          );
        }

        // Pages
        for (const p of payload.pages) {
          db.prepare(
            `INSERT INTO pages (
              id, chapter_id, page_number, original_asset_id, edited_asset_id,
              width, height, status, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).run(
            mapId(pageMap, p.id),
            mapId(chapterMap, p.chapter_id),
            p.page_number,
            mapId(assetMap, p.original_asset_id),
            mapId(assetMap, p.edited_asset_id),
            p.width ?? null,
            p.height ?? null,
            p.status,
            p.created_at,
            p.updated_at
          );
        }

        // Legacy translations
        for (const tr of payload.translations) {
          db.prepare(
            `INSERT INTO translations (
              id, page_id, region_index, source_text, translated_text, speaker_character_id,
              font_family, font_size, position_json, notes, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).run(
            remapIds ? crypto.randomUUID() : tr.id,
            mapId(pageMap, tr.page_id),
            tr.region_index,
            tr.source_text ?? '',
            tr.translated_text ?? '',
            mapId(charMap, tr.speaker_character_id),
            tr.font_family ?? null,
            tr.font_size ?? null,
            tr.position_json ?? '{}',
            tr.notes ?? '',
            tr.created_at,
            tr.updated_at
          );
        }

        // Editor documents (remap layer assetIds when copied)
        for (const doc of payload.editor_documents) {
          let docJsonStr = String(doc.document_json);
          if (remapIds) {
            try {
              const parsed = JSON.parse(docJsonStr) as EditorDocumentData;
              if (parsed.pageBackground) {
                parsed.pageBackground = {
                  ...parsed.pageBackground,
                  originalAssetId: mapId(assetMap, parsed.pageBackground.originalAssetId),
                  cleanAssetId: mapId(assetMap, parsed.pageBackground.cleanAssetId),
                  cleanVersionId: mapId(cleanVersionMap, parsed.pageBackground.cleanVersionId),
                  cleanJobId: mapId(cleaningJobMap, parsed.pageBackground.cleanJobId),
                };
              }
              parsed.layers = parsed.layers.map((layer) => {
                if (layer.type === 'image') {
                  return {
                    ...layer,
                    assetId: mapId(assetMap, layer.assetId) ?? layer.assetId,
                  };
                }
                if (layer.type === 'text' && layer.pattern?.sourceType === 'asset' && layer.pattern.assetId) {
                  return {
                    ...layer,
                    pattern: {
                      ...layer.pattern,
                      assetId: mapId(assetMap, layer.pattern.assetId) ?? layer.pattern.assetId,
                    },
                  };
                }
                return layer;
              });
              docJsonStr = JSON.stringify(parsed);
            } catch {
              // Keep raw JSON if parsing failed
            }
          }
          db.prepare(
            `INSERT INTO editor_documents (
              id, project_id, chapter_id, page_id, width, height,
              document_json, version, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).run(
            remapIds ? crypto.randomUUID() : doc.id,
            targetProjectId,
            mapId(chapterMap, doc.chapter_id),
            mapId(pageMap, doc.page_id),
            doc.width,
            doc.height,
            docJsonStr,
            doc.version,
            doc.created_at,
            doc.updated_at
          );
        }

        // Phase 5 text regions
        for (const reg of payload.text_regions) {
          let cropPath = reg.crop_asset_path ?? null;
          if (remapIds && cropPath) {
            let remapped = String(cropPath).split(origProjectId).join(targetProjectId);
            for (const [oldCh, newCh] of chapterMap.entries()) {
              remapped = remapped.split(oldCh).join(newCh);
            }
            for (const [oldPg, newPg] of pageMap.entries()) {
              remapped = remapped.split(oldPg).join(newPg);
            }
            cropPath = remapped;
          }
          db.prepare(
            `INSERT INTO text_regions (
              id, project_id, chapter_id, page_id, origin, region_class, reading_order,
              x, y, width, height, outer_bbox_json, segmentation_json,
              detection_confidence, detection_provider, detection_model_version,
              crop_asset_path, crop_checksum, ocr_raw_text, ocr_confidence,
              ocr_provider, ocr_language, ocr_processed_at, corrected_source_text,
              writing_direction, source_reviewed, source_modified_after_translation,
              attribution_type, speaker_character_id, attribution_label,
              translated_text, translation_status, translation_notes, translation_updated_at,
              editor_layer_id, last_imported_at, imported_translation_snapshot,
              created_at, updated_at, rotation, orientation_mode,
              ocr_reconstructed_text, ocr_line_boxes_json,
              associated_detections_json, manually_edited, source_detection_id
            ) VALUES (
              ?, ?, ?, ?, ?, ?, ?,
              ?, ?, ?, ?, ?, ?,
              ?, ?, ?,
              ?, ?, ?, ?,
              ?, ?, ?, ?,
              ?, ?, ?,
              ?, ?, ?,
              ?, ?, ?, ?,
              ?, ?, ?,
              ?, ?, ?, ?,
              ?, ?,
              ?, ?, ?
            )`
          ).run(
            remapIds ? crypto.randomUUID() : reg.id,
            targetProjectId,
            mapId(chapterMap, reg.chapter_id),
            mapId(pageMap, reg.page_id),
            reg.origin,
            reg.region_class,
            reg.reading_order,
            reg.x,
            reg.y,
            reg.width,
            reg.height,
            reg.outer_bbox_json ?? null,
            reg.segmentation_json ?? null,
            reg.detection_confidence ?? null,
            reg.detection_provider ?? null,
            reg.detection_model_version ?? null,
            cropPath,
            reg.crop_checksum ?? null,
            reg.ocr_raw_text ?? '',
            reg.ocr_confidence ?? null,
            reg.ocr_provider ?? null,
            reg.ocr_language ?? '',
            reg.ocr_processed_at ?? null,
            reg.corrected_source_text ?? '',
            reg.writing_direction ?? 'auto',
            reg.source_reviewed ?? 0,
            reg.source_modified_after_translation ?? 0,
            reg.attribution_type ?? 'unknown_speaker',
            mapId(charMap, reg.speaker_character_id),
            reg.attribution_label ?? '',
            reg.translated_text ?? '',
            reg.translation_status ?? 'pending',
            reg.translation_notes ?? '',
            reg.translation_updated_at ?? null,
            reg.editor_layer_id ?? null,
            reg.last_imported_at ?? null,
            reg.imported_translation_snapshot ?? null,
            reg.created_at,
            reg.updated_at,
            reg.rotation ?? 0,
            reg.orientation_mode ?? 'horizontal',
            reg.ocr_reconstructed_text ?? '',
            reg.ocr_line_boxes_json ?? null,
            reg.associated_detections_json ?? null,
            reg.manually_edited ?? 0,
            mapId(detMap, reg.source_detection_id)
          );
        }

        // Phase 6 Long Page Splits
        for (const split of payload.long_page_splits) {
          let outputPagesJson = String(split.output_pages_json ?? '[]');
          let sourcePageIdsJson = String(split.source_page_ids_json ?? '[]');
          let stitchConfigJson: string | null =
            split.stitch_config_json !== undefined && split.stitch_config_json !== null
              ? String(split.stitch_config_json)
              : null;
          let metadataJson = String(split.metadata_json ?? '{}');

          if (remapIds) {
            try {
              const arr = JSON.parse(outputPagesJson) as Array<Record<string, any>>;
              outputPagesJson = JSON.stringify(
                arr.map((item) => ({
                  ...item,
                  page_id: mapId(pageMap, item.page_id) ?? item.page_id,
                  asset_id: mapId(assetMap, item.asset_id) ?? item.asset_id,
                }))
              );
            } catch {
              // Ignore
            }
            try {
              const pageArr = JSON.parse(sourcePageIdsJson) as string[];
              sourcePageIdsJson = JSON.stringify(
                pageArr.map((pid) => mapId(pageMap, pid) ?? pid)
              );
            } catch {
              // Ignore
            }
            if (stitchConfigJson) {
              try {
                const sc = JSON.parse(stitchConfigJson) as Record<string, any>;
                if (Array.isArray(sc.pageIds)) {
                  sc.pageIds = sc.pageIds.map((pid: string) => mapId(pageMap, pid) ?? pid);
                }
                stitchConfigJson = JSON.stringify(sc);
              } catch {
                // Ignore
              }
            }
            try {
              const meta = JSON.parse(metadataJson) as Record<string, any>;
              if (Array.isArray(meta.stitchSources)) {
                meta.stitchSources = meta.stitchSources.map((src: Record<string, any>) => ({
                  ...src,
                  page_id: mapId(pageMap, src.page_id) ?? src.page_id,
                  asset_id: mapId(assetMap, src.asset_id) ?? src.asset_id,
                }));
              }
              metadataJson = JSON.stringify(meta);
            } catch {
              // Ignore
            }
          }

          db.prepare(
            `INSERT INTO long_page_splits (
              id, project_id, chapter_id, operation_mode, source_asset_id,
              source_page_ids_json, stitch_config_json, placement_mode, name,
              image_width, image_height, target_page_height, final_page_height,
              adaptive_spacing, cuts_json, segment_order_json, output_pages_json,
              status, metadata_json, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).run(
            remapIds ? crypto.randomUUID() : split.id,
            targetProjectId,
            mapId(chapterMap, split.chapter_id),
            split.operation_mode ?? 'single_image',
            mapId(assetMap, split.source_asset_id),
            sourcePageIdsJson,
            stitchConfigJson,
            split.placement_mode ?? 'append_end',
            split.name,
            split.image_width,
            split.image_height,
            split.target_page_height,
            split.final_page_height ?? null,
            split.adaptive_spacing ?? 1,
            split.cuts_json ?? '[]',
            split.segment_order_json ?? '[]',
            outputPagesJson,
            split.status ?? 'draft',
            metadataJson,
            split.created_at,
            split.updated_at
          );
        }

        // Phase 6 Page Merges
        for (const merge of payload.page_merges) {
          let configJson = String(merge.config_json ?? '{}');
          if (remapIds) {
            try {
              const cfg = JSON.parse(configJson) as Record<string, any>;
              if (Array.isArray(cfg.pageIds)) {
                cfg.pageIds = cfg.pageIds.map((pid: string) => mapId(pageMap, pid) ?? pid);
              }
              configJson = JSON.stringify(cfg);
            } catch {
              // Ignore
            }
          }
          db.prepare(
            `INSERT INTO page_merges (
              id, project_id, chapter_id, direction, config_json,
              output_asset_id, output_page_id, width, height, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).run(
            remapIds ? crypto.randomUUID() : merge.id,
            targetProjectId,
            mapId(chapterMap, merge.chapter_id),
            merge.direction,
            configJson,
            mapId(assetMap, merge.output_asset_id),
            mapId(pageMap, merge.output_page_id),
            merge.width,
            merge.height,
            merge.created_at
          );
        }

        // Phase 7A Comic Text & Bubble Detections (including RF-DETR instance mask & review metadata)
        for (const det of payload.cleaning_detections ?? []) {
          const restoredMaskRelPath =
            newDetectionMaskRelPaths.get(String(det.id)) ??
            (typeof det.mask_relative_path === 'string' && !remapIds ? det.mask_relative_path : null);
          const hasMask = restoredMaskRelPath ? (det.has_mask ?? 1) : 0;
          db.prepare(
            `INSERT INTO cleaning_detections (
              id, project_id, chapter_id, page_id, model_id,
              class_id, class_name, confidence, x, y, width, height,
              tile_index, included_in_mask,
              has_mask, mask_relative_path, mask_bbox_x, mask_bbox_y,
              mask_bbox_width, mask_bbox_height, mask_pixel_count, review_status,
              created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).run(
            mapId(detMap, det.id),
            targetProjectId,
            mapId(chapterMap, det.chapter_id),
            mapId(pageMap, det.page_id),
            det.model_id,
            det.class_id,
            det.class_name,
            det.confidence,
            det.x,
            det.y,
            det.width,
            det.height,
            det.tile_index ?? 0,
            det.included_in_mask ?? 0,
            hasMask,
            restoredMaskRelPath,
            det.mask_bbox_x ?? null,
            det.mask_bbox_y ?? null,
            det.mask_bbox_width ?? null,
            det.mask_bbox_height ?? null,
            det.mask_pixel_count ?? null,
            det.review_status ?? 'active',
            det.created_at,
            det.updated_at
          );
        }

        // Phase 7A Cleaning Masks (including base & manual delta layers from Migration 017)
        for (const mask of payload.cleaning_masks ?? []) {
          db.prepare(
            `INSERT INTO cleaning_masks (
              id, project_id, chapter_id, page_id, asset_id,
              base_mask_asset_id, manual_delta_asset_id,
              source_type, provider_id, width, height, is_active, metadata_json,
              created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).run(
            mapId(maskMap, mask.id),
            targetProjectId,
            mapId(chapterMap, mask.chapter_id),
            mapId(pageMap, mask.page_id),
            mapId(assetMap, mask.asset_id),
            mapId(assetMap, mask.base_mask_asset_id),
            mapId(assetMap, mask.manual_delta_asset_id),
            mask.source_type ?? 'manual',
            mask.provider_id ?? null,
            mask.width ?? null,
            mask.height ?? null,
            mask.is_active ?? 0,
            mask.metadata_json ?? '{}',
            mask.created_at,
            mask.updated_at
          );
        }

        // Phase 7A Cleaning Jobs
        const remapRelPath = (val: unknown): string | null => {
          if (!val) return null;
          let s = String(val);
          if (!remapIds) return s;
          s = s.split(origProjectId).join(targetProjectId);
          for (const [oldChId, newChId] of chapterMap.entries()) {
            s = s.split(oldChId).join(newChId);
          }
          for (const [oldPageId, newPageId] of pageMap.entries()) {
            s = s.split(oldPageId).join(newPageId);
          }
          return s;
        };

        for (const job of payload.cleaning_jobs ?? []) {
          db.prepare(
            `INSERT INTO cleaning_jobs (
              id, project_id, chapter_id, page_id, provider_id, provider_version,
              job_type, input_image_path, mask_id, mask_path, output_asset_id,
              output_image_path, config_json, status, progress, stage,
              error_code, error_message, logs, created_at, started_at, completed_at, updated_at
            ) VALUES (
              ?, ?, ?, ?, ?, ?,
              ?, ?, ?, ?, ?,
              ?, ?, ?, ?, ?,
              ?, ?, ?, ?, ?, ?, ?
            )`
          ).run(
            mapId(cleaningJobMap, job.id),
            targetProjectId,
            mapId(chapterMap, job.chapter_id),
            mapId(pageMap, job.page_id),
            job.provider_id,
            job.provider_version ?? null,
            job.job_type,
            remapRelPath(job.input_image_path) ?? '',
            mapId(maskMap, job.mask_id),
            remapRelPath(job.mask_path),
            mapId(assetMap, job.output_asset_id),
            remapRelPath(job.output_image_path),
            job.config_json ?? '{}',
            job.status,
            job.progress ?? 0,
            job.stage ?? '',
            job.error_code ?? null,
            job.error_message ?? null,
            job.logs ?? '',
            job.created_at,
            job.started_at ?? null,
            job.completed_at ?? null,
            job.updated_at
          );
        }

        // Phase 7A Clean Page Versions
        for (const version of payload.page_clean_versions ?? []) {
          db.prepare(
            `INSERT INTO page_clean_versions (
              id, project_id, chapter_id, page_id, asset_id, mask_id, job_id,
              source_type, provider_id, provider_version, status, is_approved,
              width, height, dimension_mismatch, metadata_json, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).run(
            mapId(cleanVersionMap, version.id),
            targetProjectId,
            mapId(chapterMap, version.chapter_id),
            mapId(pageMap, version.page_id),
            mapId(assetMap, version.asset_id),
            mapId(maskMap, version.mask_id),
            mapId(cleaningJobMap, version.job_id),
            version.source_type ?? 'inpainting',
            version.provider_id ?? null,
            version.provider_version ?? null,
            version.status ?? 'candidate',
            version.is_approved ?? 0,
            version.width ?? null,
            version.height ?? null,
            version.dimension_mismatch ?? 0,
            version.metadata_json ?? '{}',
            version.created_at,
            version.updated_at
          );
        }
      });

      const integrity = checkDatabaseIntegrity();
      return {
        restoredScope: 'project',
        restoredProjectId: targetProjectId,
        restoredProjectTitle: restoredTitle,
        mode,
        safetyBackupFileName: safetyBackup?.fileName ?? null,
        assetsRestored,
        fontsRestored,
        databaseIntegrity: integrity,
      };
    } catch (error) {
      if (createdNewProjectDirId) {
        fileStorageService.removeProjectDirectories(createdNewProjectDirId);
      }
      throw error;
    } finally {
      fs.rmSync(stagingDir, { recursive: true, force: true });
    }
  }

  public getStorageOverview(): StorageOverview {
    fileStorageService.initializeStorage();
    const dbExists = fs.existsSync(env.dbPath);
    const dbSize = dbExists ? fs.statSync(env.dbPath).size : 0;

    return {
      dataRoot: path.relative(env.rootDir, env.dataDir).split(path.sep).join('/'),
      databasePath: path.relative(env.rootDir, env.dbPath).split(path.sep).join('/'),
      databaseSizeBytes: dbSize,
      directories: fileStorageService.getDirectoryOverview(),
      backups: this.listBackups(),
      archiveBackups: [],
    };
  }

  public async getStorageOverviewAsync(): Promise<StorageOverview> {
    const base = this.getStorageOverview();
    const archiveBackups = await this.listArchiveBackups();
    return {
      ...base,
      archiveBackups,
    };
  }
}

export const backupService = new BackupService();
