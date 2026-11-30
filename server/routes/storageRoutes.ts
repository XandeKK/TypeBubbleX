import { Router } from 'express';
import { z } from 'zod';
import {
  clearTempStorage,
  createBackup,
  createProjectArchiveBackup,
  createWorkspaceArchiveBackup,
  deleteArchiveBackup,
  deleteBackup,
  downloadArchiveBackup,
  getStorageOverview,
  restoreBackup,
  restoreStoredArchive,
  restoreUploadedArchive,
  validateStoredArchive,
  validateUploadedArchive,
} from '../controllers/storageController.ts';
import { uploadBackupArchiveMiddleware } from '../middleware/upload.ts';
import { validateBody } from '../middleware/validateRequest.ts';

const createBackupSchema = z.object({
  label: z.string().trim().max(40).optional(),
});

const restoreArchiveSchema = z.object({
  conflictMode: z.enum(['restore_as_copy', 'overwrite']).optional(),
});

export const storageRouter = Router();

storageRouter.get('/overview', getStorageOverview);
storageRouter.post('/backups', validateBody(createBackupSchema), createBackup);
storageRouter.post('/backups/:fileName/restore', restoreBackup);
storageRouter.delete('/backups/:fileName', deleteBackup);
storageRouter.post('/temp/clear', clearTempStorage);

// Complete .zip Backup Archives (Project & Full Workspace)
storageRouter.post(
  '/backups/archives/project/:projectId',
  validateBody(createBackupSchema),
  createProjectArchiveBackup
);
storageRouter.post(
  '/backups/archives/workspace',
  validateBody(createBackupSchema),
  createWorkspaceArchiveBackup
);
storageRouter.get('/backups/archives/:fileName/download', downloadArchiveBackup);
storageRouter.post('/backups/archives/:fileName/validate', validateStoredArchive);
storageRouter.post(
  '/backups/archives/validate-upload',
  uploadBackupArchiveMiddleware.single('file'),
  validateUploadedArchive
);
storageRouter.post(
  '/backups/archives/:fileName/restore',
  validateBody(restoreArchiveSchema),
  restoreStoredArchive
);
storageRouter.post(
  '/backups/archives/restore-upload',
  uploadBackupArchiveMiddleware.single('file'),
  restoreUploadedArchive
);
storageRouter.delete('/backups/archives/:fileName', deleteArchiveBackup);
