import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { AssetType } from '../../shared/constants/domain.ts';
import type { ProjectDirectoryInfo } from '../../shared/types/project.ts';
import type { StorageDirectoryMetrics } from '../../shared/types/storage.ts';
import { env } from '../config/env.ts';
import { AppError } from '../middleware/errorHandler.ts';

export class FileStorageService {
  private initialized = false;

  public getRootDirectories(): Record<string, string> {
    return {
      db: path.dirname(env.dbPath),
      projects: path.join(env.storageDir, 'projects'),
      fonts: path.join(env.storageDir, 'fonts'),
      referenceImages: path.join(env.storageDir, 'reference_images'),
      exports: path.join(env.storageDir, 'exports'),
      temp: path.join(env.storageDir, 'temp'),
      models: env.modelsDir,
      backups: env.backupsDir,
    };
  }

  public initializeStorage(): void {
    const dirs = Object.values(this.getRootDirectories());
    for (const dir of dirs) {
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
    }
    this.initialized = true;
  }

  public isInitialized(): boolean {
    return this.initialized && fs.existsSync(env.storageDir);
  }

  public resolveSafePath(baseDir: string, targetRelativePath: string): string {
    const resolvedBase = path.resolve(baseDir);
    const resolvedTarget = path.resolve(resolvedBase, targetRelativePath);
    if (resolvedTarget !== resolvedBase && !resolvedTarget.startsWith(resolvedBase + path.sep)) {
      throw new AppError(400, 'INVALID_STORAGE_PATH', 'Path traversal outside storage root is prohibited.');
    }
    return resolvedTarget;
  }

  public getProjectRelativeStoragePath(projectId: string): string {
    return path.posix.join('projects', projectId);
  }

  public getProjectDirectories(projectId: string): ProjectDirectoryInfo {
    const baseRelative = this.getProjectRelativeStoragePath(projectId);
    return {
      root: baseRelative,
      originalPages: path.posix.join(baseRelative, 'original_pages'),
      editedPages: path.posix.join(baseRelative, 'edited_pages'),
      referenceImages: path.posix.join(baseRelative, 'reference_images'),
      exports: path.posix.join(baseRelative, 'exports'),
      fonts: path.posix.join(baseRelative, 'fonts'),
    };
  }

  public provisionProjectDirectories(projectId: string): ProjectDirectoryInfo {
    this.initializeStorage();
    const dirs = this.getProjectDirectories(projectId);
    const pathsToCreate = [
      dirs.root,
      dirs.originalPages,
      dirs.editedPages,
      dirs.referenceImages,
      dirs.exports,
      dirs.fonts,
    ];

    for (const rel of pathsToCreate) {
      const abs = this.resolveSafePath(env.storageDir, rel);
      if (!fs.existsSync(abs)) {
        fs.mkdirSync(abs, { recursive: true });
      }
    }

    return dirs;
  }

  public saveProjectFile(
    projectId: string,
    assetType: AssetType,
    originalFileName: string,
    buffer: Buffer,
    subFolder?: string
  ): {
    relativePath: string;
    absolutePath: string;
    storedFileName: string;
    sizeBytes: number;
    checksumSha256: string;
  } {
    const dirs = this.provisionProjectDirectories(projectId);
    let targetBaseRel = dirs.referenceImages;
    if (assetType === 'original_page') targetBaseRel = dirs.originalPages;
    else if (assetType === 'edited_page') targetBaseRel = dirs.editedPages;
    else if (assetType === 'font') targetBaseRel = dirs.fonts;
    else if (assetType === 'export') targetBaseRel = dirs.exports;

    const ext = path.extname(originalFileName).toLowerCase() || '.bin';
    const base = path
      .basename(originalFileName, ext)
      .toLowerCase()
      .replace(/[^a-z0-9-_]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48);
    const storedFileName = `${base || 'asset'}-${crypto.randomUUID().slice(0, 8)}${ext}`;

    const relFolder = subFolder ? path.posix.join(targetBaseRel, subFolder) : targetBaseRel;
    const absFolder = this.resolveSafePath(env.storageDir, relFolder);
    if (!fs.existsSync(absFolder)) {
      fs.mkdirSync(absFolder, { recursive: true });
    }

    const relativePath = path.posix.join(relFolder, storedFileName);
    const absolutePath = this.resolveSafePath(env.storageDir, relativePath);
    this.writeFileAtomicSync(absolutePath, buffer);

    const checksumSha256 = crypto.createHash('sha256').update(buffer).digest('hex');
    return {
      relativePath,
      absolutePath,
      storedFileName,
      sizeBytes: buffer.length,
      checksumSha256,
    };
  }

  public copyAssetFile(
    sourceRelativePath: string,
    destProjectId: string,
    assetType: AssetType,
    originalFileName: string
  ): {
    relativePath: string;
    sizeBytes: number;
    checksumSha256: string;
  } | null {
    const sourceAbs = this.resolveSafePath(env.storageDir, sourceRelativePath);
    if (!fs.existsSync(sourceAbs)) {
      return null;
    }
    const buffer = fs.readFileSync(sourceAbs);
    const saved = this.saveProjectFile(destProjectId, assetType, originalFileName, buffer);
    return {
      relativePath: saved.relativePath,
      sizeBytes: saved.sizeBytes,
      checksumSha256: saved.checksumSha256,
    };
  }

  public saveGlobalFontFile(
    originalFileName: string,
    buffer: Buffer
  ): {
    relativePath: string;
    absolutePath: string;
    storedFileName: string;
    sizeBytes: number;
  } {
    this.initializeStorage();
    const ext = path.extname(originalFileName).toLowerCase() || '.ttf';
    const base = path
      .basename(originalFileName, ext)
      .toLowerCase()
      .replace(/[^a-z0-9-_]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48);
    const storedFileName = `${base || 'font'}-${crypto.randomUUID().slice(0, 8)}${ext}`;
    const relativePath = path.posix.join('fonts', storedFileName);
    const absolutePath = this.resolveSafePath(env.storageDir, relativePath);
    this.writeFileAtomicSync(absolutePath, buffer);
    return {
      relativePath,
      absolutePath,
      storedFileName,
      sizeBytes: buffer.length,
    };
  }

  public saveRegionCropFile(
    projectId: string,
    chapterId: string,
    pageId: string,
    regionId: string,
    pngBuffer: Buffer
  ): {
    relativePath: string;
    absolutePath: string;
    sizeBytes: number;
    checksumSha256: string;
  } {
    this.provisionProjectDirectories(projectId);
    const relFolder = path.posix.join('projects', projectId, 'crops', chapterId, pageId);
    const absFolder = this.resolveSafePath(env.storageDir, relFolder);
    if (!fs.existsSync(absFolder)) {
      fs.mkdirSync(absFolder, { recursive: true });
    }
    const relativePath = path.posix.join(relFolder, `${regionId}.png`);
    const absolutePath = this.resolveSafePath(env.storageDir, relativePath);
    this.writeFileAtomicSync(absolutePath, pngBuffer);
    const checksumSha256 = crypto.createHash('sha256').update(pngBuffer).digest('hex');
    return {
      relativePath,
      absolutePath,
      sizeBytes: pngBuffer.length,
      checksumSha256,
    };
  }

  private writeFileAtomicSync(absolutePath: string, buffer: Buffer): void {
    const tmpPath = `${absolutePath}.${crypto.randomUUID().slice(0, 8)}.tmp`;
    try {
      fs.writeFileSync(tmpPath, buffer);
      fs.renameSync(tmpPath, absolutePath);
    } catch (err) {
      try {
        if (fs.existsSync(tmpPath)) {
          fs.rmSync(tmpPath, { force: true });
        }
      } catch {
        // Ignore temp file cleanup failure
      }
      throw err;
    }
  }

  public readStorageFileBuffer(relativePath: string): Buffer {
    const abs = this.resolveSafePath(env.storageDir, relativePath);
    if (!fs.existsSync(abs)) {
      throw new AppError(404, 'FILE_NOT_FOUND', `Storage file '${relativePath}' does not exist.`);
    }
    return fs.readFileSync(abs);
  }

  public resolveModelFilePath(configuredPath: string): string {
    const trimmed = configuredPath.trim();
    if (!trimmed) return '';
    if (path.isAbsolute(trimmed)) {
      return path.resolve(trimmed);
    }
    const fromDataModels = this.resolveSafePath(env.modelsDir, trimmed);
    if (fs.existsSync(fromDataModels)) {
      return fromDataModels;
    }
    return this.resolveSafePath(env.rootDir, trimmed);
  }

  public resolveStorageFilePath(relativePath: string): string {
    return this.resolveSafePath(env.storageDir, relativePath);
  }

  public deleteRelativeFile(relativePath: string): void {
    const abs = this.resolveSafePath(env.storageDir, relativePath);
    if (fs.existsSync(abs)) {
      fs.rmSync(abs, { force: true });
    }
  }

  public removeProjectDirectories(projectId: string): void {
    const rel = this.getProjectRelativeStoragePath(projectId);
    const abs = this.resolveSafePath(env.storageDir, rel);
    if (fs.existsSync(abs)) {
      fs.rmSync(abs, { recursive: true, force: true });
    }
  }

  public clearTempDirectory(): number {
    const tempDir = this.getRootDirectories().temp;
    if (!fs.existsSync(tempDir)) {
      return 0;
    }
    const entries = fs.readdirSync(tempDir);
    let removed = 0;
    for (const entry of entries) {
      const target = path.join(tempDir, entry);
      fs.rmSync(target, { recursive: true, force: true });
      removed += 1;
    }
    return removed;
  }

  public inspectDirectory(key: string, label: string, absolutePath: string): StorageDirectoryMetrics {
    const exists = fs.existsSync(absolutePath);
    const relativePath = path.relative(env.rootDir, absolutePath).split(path.sep).join('/');

    if (!exists) {
      return {
        key,
        label,
        relativePath,
        exists: false,
        fileCount: 0,
        totalBytes: 0,
      };
    }

    const stats = this.measureDirectory(absolutePath);
    return {
      key,
      label,
      relativePath,
      exists: true,
      fileCount: stats.fileCount,
      totalBytes: stats.totalBytes,
    };
  }

  public getDirectoryOverview(): StorageDirectoryMetrics[] {
    const roots = this.getRootDirectories();
    return [
      this.inspectDirectory('projects', 'Project Workspaces (Pages, Assets & Exports)', roots.projects),
      this.inspectDirectory('fonts', 'Shared Font Library', roots.fonts),
      this.inspectDirectory('reference_images', 'Shared Reference Images', roots.referenceImages),
      this.inspectDirectory('exports', 'Global Exports', roots.exports),
      this.inspectDirectory('temp', 'Temporary Processing Cache', roots.temp),
      this.inspectDirectory('models', 'AI Detection & OCR ONNX Models', roots.models),
      this.inspectDirectory('backups', 'SQLite Database Backups', roots.backups),
    ];
  }

  private measureDirectory(dirPath: string): { fileCount: number; totalBytes: number } {
    let fileCount = 0;
    let totalBytes = 0;

    const entries = fs.readdirSync(dirPath, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.join(dirPath, entry.name);
      if (entry.isDirectory()) {
        const sub = this.measureDirectory(fullPath);
        fileCount += sub.fileCount;
        totalBytes += sub.totalBytes;
      } else if (entry.isFile()) {
        fileCount += 1;
        totalBytes += fs.statSync(fullPath).size;
      }
    }

    return { fileCount, totalBytes };
  }
}

export const fileStorageService = new FileStorageService();
