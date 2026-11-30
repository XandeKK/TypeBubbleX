import type {
  BackupArchiveRecord,
  BackupArchiveRestoreResult,
  BackupRestoreConflictMode,
  BackupValidationReport,
} from '../../../shared/types/phase6.ts';
import type { BackupRecord, StorageOverview } from '../../../shared/types/storage.ts';
import { httpClient } from './httpClient.ts';

const API_BASE = (import.meta.env.VITE_API_BASE_URL as string | undefined)?.replace(/\/+$/, '') ?? '';

export const storageApi = {
  getOverview: (): Promise<StorageOverview> => httpClient.get<StorageOverview>('/storage/overview'),
  createBackup: (label?: string): Promise<BackupRecord> =>
    httpClient.post<BackupRecord>('/storage/backups', { label }),
  restoreBackup: (
    fileName: string
  ): Promise<{ restoredFrom: string; safetyBackup: BackupRecord; integrity: string }> =>
    httpClient.post<{ restoredFrom: string; safetyBackup: BackupRecord; integrity: string }>(
      `/storage/backups/${encodeURIComponent(fileName)}/restore`
    ),
  deleteBackup: (fileName: string): Promise<{ deletedFileName: string }> =>
    httpClient.delete<{ deletedFileName: string }>(`/storage/backups/${encodeURIComponent(fileName)}`),
  clearTemp: (): Promise<{ removedCount: number }> =>
    httpClient.post<{ removedCount: number }>('/storage/temp/clear'),

  // Complete ZIP Archive Backups
  createProjectArchiveBackup: (projectId: string, label?: string): Promise<BackupArchiveRecord> =>
    httpClient.post<BackupArchiveRecord>(
      `/storage/backups/archives/project/${encodeURIComponent(projectId)}`,
      { label }
    ),
  createWorkspaceArchiveBackup: (label?: string): Promise<BackupArchiveRecord> =>
    httpClient.post<BackupArchiveRecord>('/storage/backups/archives/workspace', { label }),
  getArchiveDownloadUrl: (fileName: string): string =>
    `${API_BASE}/api/storage/backups/archives/${encodeURIComponent(fileName)}/download`,
  validateStoredArchive: (fileName: string): Promise<BackupValidationReport> =>
    httpClient.post<BackupValidationReport>(
      `/storage/backups/archives/${encodeURIComponent(fileName)}/validate`
    ),
  validateUploadedArchive: (file: File): Promise<BackupValidationReport> => {
    const formData = new FormData();
    formData.append('file', file);
    return httpClient.postForm<BackupValidationReport>(
      '/storage/backups/archives/validate-upload',
      formData
    );
  },
  restoreStoredArchive: (
    fileName: string,
    conflictMode?: BackupRestoreConflictMode
  ): Promise<BackupArchiveRestoreResult> =>
    httpClient.post<BackupArchiveRestoreResult>(
      `/storage/backups/archives/${encodeURIComponent(fileName)}/restore`,
      conflictMode ? { conflictMode } : {}
    ),
  restoreUploadedArchive: (
    file: File,
    conflictMode?: BackupRestoreConflictMode
  ): Promise<BackupArchiveRestoreResult> => {
    const formData = new FormData();
    formData.append('file', file);
    if (conflictMode) formData.append('conflictMode', conflictMode);
    return httpClient.postForm<BackupArchiveRestoreResult>(
      '/storage/backups/archives/restore-upload',
      formData
    );
  },
  deleteArchiveBackup: (fileName: string): Promise<{ deletedFileName: string }> =>
    httpClient.delete<{ deletedFileName: string }>(
      `/storage/backups/archives/${encodeURIComponent(fileName)}`
    ),
};
