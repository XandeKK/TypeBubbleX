import fs from 'node:fs';
import type { NextFunction, Request, Response } from 'express';
import type { BackupRestoreConflictMode } from '../../shared/types/phase6.ts';
import { AppError } from '../middleware/errorHandler.ts';
import { backupService } from '../services/backupService.ts';
import { fileStorageService } from '../services/fileStorageService.ts';
import { sendSuccess } from '../utils/apiResponse.ts';

export async function getStorageOverview(
  _req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const overview = await backupService.getStorageOverviewAsync();
    sendSuccess(res, overview);
  } catch (error) {
    next(error);
  }
}

export async function createBackup(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const label = typeof req.body?.label === 'string' ? req.body.label : undefined;
    const backup = await backupService.createBackup(label);
    sendSuccess(res, backup, 201);
  } catch (error) {
    next(error);
  }
}

export async function restoreBackup(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const result = await backupService.restoreBackup(String(req.params.fileName));
    sendSuccess(res, result);
  } catch (error) {
    next(error);
  }
}

export function deleteBackup(req: Request, res: Response): void {
  const fileName = String(req.params.fileName);
  backupService.deleteBackup(fileName);
  sendSuccess(res, { deletedFileName: fileName });
}

export function clearTempStorage(_req: Request, res: Response): void {
  const removedCount = fileStorageService.clearTempDirectory();
  sendSuccess(res, { removedCount });
}

// =============================================================================
// COMPLETE ZIP BACKUP ARCHIVES (PROJECT & FULL WORKSPACE)
// =============================================================================

export async function createProjectArchiveBackup(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const label = typeof req.body?.label === 'string' ? req.body.label : undefined;
    const archive = await backupService.createProjectArchiveBackup(
      String(req.params.projectId),
      label
    );
    sendSuccess(res, archive, 201);
  } catch (error) {
    next(error);
  }
}

export async function createWorkspaceArchiveBackup(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const label = typeof req.body?.label === 'string' ? req.body.label : undefined;
    const archive = await backupService.createFullArchiveBackup(label);
    sendSuccess(res, archive, 201);
  } catch (error) {
    next(error);
  }
}

export function downloadArchiveBackup(req: Request, res: Response): void {
  const fileName = String(req.params.fileName);
  const absPath = backupService.resolveArchivePath(fileName);
  res.download(absPath, fileName);
}

export async function validateStoredArchive(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const fileName = String(req.params.fileName);
    const absPath = backupService.resolveArchivePath(fileName);
    const report = await backupService.validateBackupArchive(absPath, fileName);
    sendSuccess(res, report);
  } catch (error) {
    next(error);
  }
}

export async function validateUploadedArchive(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  const uploadedPath = req.file?.path;
  try {
    if (!req.file || !uploadedPath) {
      throw new AppError(400, 'MISSING_FILE', 'A .zip backup archive file is required.');
    }
    const report = await backupService.validateBackupArchive(uploadedPath, req.file.originalname);
    sendSuccess(res, report);
  } catch (error) {
    next(error);
  } finally {
    if (uploadedPath && fs.existsSync(uploadedPath)) {
      fs.rmSync(uploadedPath, { force: true });
    }
  }
}

export async function restoreStoredArchive(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const fileName = String(req.params.fileName);
    const absPath = backupService.resolveArchivePath(fileName);
    const conflictMode = req.body?.conflictMode as BackupRestoreConflictMode | undefined;
    const result = await backupService.restoreBackupArchive({
      archivePath: absPath,
      conflictMode,
      displayFileName: fileName,
    });
    sendSuccess(res, result);
  } catch (error) {
    next(error);
  }
}

export async function restoreUploadedArchive(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  const uploadedPath = req.file?.path;
  try {
    if (!req.file || !uploadedPath) {
      throw new AppError(400, 'MISSING_FILE', 'A .zip backup archive file is required.');
    }
    const conflictMode = req.body?.conflictMode as BackupRestoreConflictMode | undefined;
    const result = await backupService.restoreBackupArchive({
      archivePath: uploadedPath,
      conflictMode,
      displayFileName: req.file.originalname,
    });
    sendSuccess(res, result);
  } catch (error) {
    next(error);
  } finally {
    if (uploadedPath && fs.existsSync(uploadedPath)) {
      fs.rmSync(uploadedPath, { force: true });
    }
  }
}

export function deleteArchiveBackup(req: Request, res: Response): void {
  const fileName = String(req.params.fileName);
  backupService.resolveArchivePath(fileName);
  backupService.deleteBackup(fileName);
  sendSuccess(res, { deletedFileName: fileName });
}
