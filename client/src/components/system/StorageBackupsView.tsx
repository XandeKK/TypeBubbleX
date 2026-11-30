import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  Database,
  Download,
  FileArchive,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Trash2,
  Upload,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { HealthStatus } from '../../../../shared/types/api.ts';
import type {
  BackupArchiveRecord,
  BackupRestoreConflictMode,
  BackupValidationReport,
} from '../../../../shared/types/phase6.ts';
import type { BackupRecord, StorageOverview } from '../../../../shared/types/storage.ts';
import { useAutoDismissNotice } from '../../hooks/useAutoDismissNotice.ts';
import { dataService } from '../../services/httpDataService.ts';
import { formatBytes, formatDateTime } from '../../utils/formatters.ts';
import { Button } from '../ui/Button.tsx';
import { ConfirmDialog } from '../ui/ConfirmDialog.tsx';
import { Modal } from '../ui/Modal.tsx';
import { NoticeBanner } from '../ui/NoticeBanner.tsx';

interface StorageBackupsViewProps {
  onDatabaseRestored: () => Promise<void>;
}

export function StorageBackupsView({ onDatabaseRestored }: StorageBackupsViewProps) {
  const [overview, setOverview] = useState<StorageOverview | null>(null);
  const [health, setHealth] = useState<HealthStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice, clearNotice] = useAutoDismissNotice();
  const [creatingBackup, setCreatingBackup] = useState(false);
  const [creatingArchive, setCreatingArchive] = useState(false);
  const [clearingTemp, setClearingTemp] = useState(false);
  const [backupLabel, setBackupLabel] = useState('');
  const [archiveLabel, setArchiveLabel] = useState('');

  // SQLite snapshot confirm dialogs
  const [backupToRestore, setBackupToRestore] = useState<BackupRecord | null>(null);
  const [backupToDelete, setBackupToDelete] = useState<BackupRecord | null>(null);

  // ZIP archive validation & conflict-safe restore modal
  const [archiveTarget, setArchiveTarget] = useState<
    { kind: 'stored'; fileName: string } | { kind: 'uploaded'; file: File } | null
  >(null);
  const [validationReport, setValidationReport] = useState<BackupValidationReport | null>(null);
  const [validatingArchive, setValidatingArchive] = useState(false);
  const [archiveToDelete, setArchiveToDelete] = useState<BackupArchiveRecord | null>(null);
  const [actionBusy, setActionBusy] = useState(false);

  const uploadArchiveRef = useRef<HTMLInputElement | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [overviewData, healthData] = await Promise.all([
        dataService.storage.getOverview(),
        dataService.system.getHealth(),
      ]);
      setOverview(overviewData);
      setHealth(healthData);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load storage overview.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleCreateBackup = async () => {
    setCreatingBackup(true);
    setError(null);
    setNotice(null);
    try {
      const record = await dataService.storage.createBackup(backupLabel.trim() || undefined);
      setBackupLabel('');
      setNotice(`SQLite snapshot created: ${record.fileName}`);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create backup.');
    } finally {
      setCreatingBackup(false);
    }
  };

  const handleCreateWorkspaceArchive = async () => {
    setCreatingArchive(true);
    setError(null);
    setNotice(null);
    try {
      const archive = await dataService.storage.createWorkspaceArchiveBackup(
        archiveLabel.trim() || undefined
      );
      setArchiveLabel('');
      setNotice(
        `Complete workspace archive created: ${archive.fileName} (${formatBytes(archive.sizeBytes)})`
      );
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create workspace backup archive.');
    } finally {
      setCreatingArchive(false);
    }
  };

  const handleInspectStoredArchive = async (archive: BackupArchiveRecord) => {
    setValidatingArchive(true);
    setError(null);
    setNotice(null);
    setArchiveTarget({ kind: 'stored', fileName: archive.fileName });
    setValidationReport(null);
    try {
      const report = await dataService.storage.validateStoredArchive(archive.fileName);
      setValidationReport(report);
    } catch (err) {
      setArchiveTarget(null);
      setError(err instanceof Error ? err.message : 'Failed to validate backup archive.');
    } finally {
      setValidatingArchive(false);
    }
  };

  const handleUploadAndValidateArchive = async (file: File) => {
    setValidatingArchive(true);
    setError(null);
    setNotice(null);
    setArchiveTarget({ kind: 'uploaded', file });
    setValidationReport(null);
    try {
      const report = await dataService.storage.validateUploadedArchive(file);
      setValidationReport(report);
    } catch (err) {
      setArchiveTarget(null);
      setError(err instanceof Error ? err.message : 'Failed to validate uploaded backup archive.');
    } finally {
      setValidatingArchive(false);
    }
  };

  const handleConfirmArchiveRestore = async (conflictMode?: BackupRestoreConflictMode) => {
    if (!archiveTarget) return;
    setActionBusy(true);
    setError(null);
    setNotice(null);
    try {
      const result =
        archiveTarget.kind === 'stored'
          ? await dataService.storage.restoreStoredArchive(archiveTarget.fileName, conflictMode)
          : await dataService.storage.restoreUploadedArchive(archiveTarget.file, conflictMode);
      setArchiveTarget(null);
      setValidationReport(null);
      setNotice(
        `Restored ${result.restoredScope === 'full_workspace' ? 'full workspace' : `"${result.restoredProjectTitle}"`} (${result.mode}, ${result.assetsRestored} assets, ${result.fontsRestored} fonts, SQLite: ${result.databaseIntegrity}).`
      );
      await loadData();
      await onDatabaseRestored();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to restore backup archive.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleConfirmDeleteArchive = async () => {
    if (!archiveToDelete) return;
    setActionBusy(true);
    setError(null);
    try {
      await dataService.storage.deleteArchiveBackup(archiveToDelete.fileName);
      setArchiveToDelete(null);
      setNotice('Backup archive deleted.');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete backup archive.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleClearTemp = async () => {
    setClearingTemp(true);
    setError(null);
    setNotice(null);
    try {
      const result = await dataService.storage.clearTemp();
      setNotice(`Cleared ${result.removedCount} temporary item(s).`);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to clear temporary storage.');
    } finally {
      setClearingTemp(false);
    }
  };

  const handleConfirmRestore = async () => {
    if (!backupToRestore) return;
    setActionBusy(true);
    setError(null);
    setNotice(null);
    try {
      const result = await dataService.storage.restoreBackup(backupToRestore.fileName);
      setBackupToRestore(null);
      setNotice(
        `Database restored from ${result.restoredFrom} (integrity: ${result.integrity}). Safety snapshot saved as ${result.safetyBackup.fileName}.`
      );
      await loadData();
      await onDatabaseRestored();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to restore database backup.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!backupToDelete) return;
    setActionBusy(true);
    setError(null);
    setNotice(null);
    try {
      await dataService.storage.deleteBackup(backupToDelete.fileName);
      setBackupToDelete(null);
      setNotice('Backup file deleted.');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete backup.');
    } finally {
      setActionBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-6xl space-y-8">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight text-[#E6EDF3]">
            Storage & Backups
          </h1>
          <p className="mt-1 text-sm text-[#9AA5B4]">
            Inspect local filesystem directories, create complete project/workspace .zip backup archives with checksum validation, and manage SQLite snapshots.
          </p>
        </div>

        <Button variant="secondary" size="sm" onClick={() => void loadData()} disabled={loading}>
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Refresh</span>
        </Button>
      </div>

      <NoticeBanner variant="error" message={error} onDismiss={() => setError(null)} />
      <NoticeBanner message={notice} onDismiss={clearNotice} size="sm" />

      {health && overview ? (
        <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-lg border border-[#222A36] bg-[#12161D] p-4">
            <div className="text-xs text-[#9AA5B4]">SQLite Engine</div>
            <div className="mt-1.5 font-mono-tabular text-lg font-semibold text-[#E6EDF3]">
              v{health.database.sqliteVersion}
            </div>
            <div className="mt-1 text-xs text-[#6C7787]">{health.database.driver}</div>
          </div>

          <div className="rounded-lg border border-[#222A36] bg-[#12161D] p-4">
            <div className="text-xs text-[#9AA5B4]">Integrity Check</div>
            <div className="mt-1.5 font-mono-tabular text-lg font-semibold uppercase text-[#E6EDF3]">
              {health.database.integrity}
            </div>
            <div className="mt-1 text-xs text-[#6C7787]">
              {health.database.migrationsApplied} migration(s) applied
            </div>
          </div>

          <div className="rounded-lg border border-[#222A36] bg-[#12161D] p-4">
            <div className="text-xs text-[#9AA5B4]">Database Size</div>
            <div className="mt-1.5 font-mono-tabular text-lg font-semibold text-[#E6EDF3]">
              {formatBytes(overview.databaseSizeBytes)}
            </div>
            <div className="mt-1 truncate font-mono-tabular text-xs text-[#6C7787]">
              {overview.databasePath}
            </div>
          </div>

          <div className="rounded-lg border border-[#222A36] bg-[#12161D] p-4">
            <div className="text-xs text-[#9AA5B4]">Saved Backups</div>
            <div className="mt-1.5 font-mono-tabular text-lg font-semibold text-[#E6EDF3]">
              {overview.archiveBackups.length} archive(s) · {overview.backups.length} snapshot(s)
            </div>
            <div className="mt-1 truncate font-mono-tabular text-xs text-[#6C7787]">
              {overview.dataRoot}/backups
            </div>
          </div>
        </section>
      ) : null}

      {overview ? (
        <>
          {/* Complete Backup Archives (.zip) */}
          <section className="space-y-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
              <div>
                <h2 className="font-display text-base font-semibold text-[#E6EDF3]">
                  Complete Project & Workspace Backup Archives (.zip)
                </h2>
                <p className="text-xs text-[#9AA5B4]">
                  Includes SQLite database, project metadata, all images, custom fonts, editor documents, translations, OCR regions, and Long Page Splitter data with SHA-256 verification.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <input
                  ref={uploadArchiveRef}
                  type="file"
                  accept=".zip,application/zip"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void handleUploadAndValidateArchive(f);
                    e.target.value = '';
                  }}
                />
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => uploadArchiveRef.current?.click()}
                  disabled={validatingArchive}
                >
                  <Upload className="h-3.5 w-3.5" />
                  <span>Import & Validate .zip</span>
                </Button>
                <input
                  type="text"
                  value={archiveLabel}
                  onChange={(e) => setArchiveLabel(e.target.value)}
                  placeholder="Optional label"
                  aria-label="Workspace archive label"
                  className="h-9 w-36 rounded-md border border-[#2B3544] bg-[#0B0D11] px-2.5 text-xs text-[#E6EDF3] placeholder-[#6C7787]"
                />
                <Button
                  variant="primary"
                  size="sm"
                  onClick={() => void handleCreateWorkspaceArchive()}
                  disabled={creatingArchive}
                >
                  <FileArchive className="h-3.5 w-3.5" />
                  <span>{creatingArchive ? 'Packing...' : 'Backup Full Workspace'}</span>
                </Button>
              </div>
            </div>

            {overview.archiveBackups.length === 0 ? (
              <div className="rounded-lg border border-[#222A36] bg-[#12161D] px-6 py-8 text-center text-xs text-[#9AA5B4]">
                No complete .zip backup archives created yet. You can create a Full Workspace archive above or a single-project backup from any Project workspace.
              </div>
            ) : (
              <div className="overflow-x-auto rounded-lg border border-[#222A36] bg-[#12161D]">
                <table className="w-full border-collapse text-left text-sm">
                  <thead>
                    <tr className="border-b border-[#222A36] text-xs font-medium text-[#9AA5B4]">
                      <th className="px-4 py-2.5">Archive File</th>
                      <th className="px-4 py-2.5">Scope</th>
                      <th className="px-4 py-2.5 text-right">Size</th>
                      <th className="px-4 py-2.5">Created</th>
                      <th className="px-4 py-2.5 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#222A36]">
                    {overview.archiveBackups.map((arch) => (
                      <tr key={arch.fileName} className="hover:bg-[#171C25]">
                        <td className="px-4 py-2.5 font-mono-tabular text-xs text-[#E6EDF3]">
                          <div className="flex items-center gap-2">
                            <FileArchive className="h-3.5 w-3.5 shrink-0 text-[#60A5FA]" />
                            <span>{arch.fileName}</span>
                          </div>
                        </td>
                        <td className="px-4 py-2.5 text-xs text-[#9AA5B4]">
                          {arch.scope === 'project'
                            ? `Project: ${arch.projectTitle ?? arch.projectId}`
                            : 'Full Workspace'}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono-tabular text-xs text-[#E6EDF3]">
                          {formatBytes(arch.sizeBytes)}
                        </td>
                        <td className="px-4 py-2.5 font-mono-tabular text-xs text-[#9AA5B4] whitespace-nowrap">
                          {formatDateTime(arch.createdAt)}
                        </td>
                        <td className="px-4 py-2.5 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            <a
                              href={dataService.storage.getArchiveDownloadUrl(arch.fileName)}
                              download={arch.fileName}
                              className="inline-flex h-8 items-center gap-1 rounded px-2 text-xs text-[#9AA5B4] hover:bg-[#1D2430] hover:text-[#E6EDF3]"
                            >
                              <Download className="h-3.5 w-3.5" />
                              <span>Download</span>
                            </a>
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => void handleInspectStoredArchive(arch)}
                            >
                              <ShieldCheck className="h-3.5 w-3.5" />
                              <span>Validate & Restore</span>
                            </Button>
                            <button
                              type="button"
                              onClick={() => setArchiveToDelete(arch)}
                              aria-label={`Delete archive ${arch.fileName}`}
                              className="inline-flex h-8 w-8 items-center justify-center rounded-md text-[#9AA5B4] transition-colors hover:bg-[#DC2626]/15 hover:text-[#FCA5A5]"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="space-y-3">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h2 className="font-display text-base font-semibold text-[#E6EDF3]">
                  Organized Storage Directories
                </h2>
                <p className="text-xs text-[#9AA5B4]">
                  Local filesystem allocation managed by the centralized file storage service.
                </p>
              </div>
              <Button variant="secondary" size="sm" onClick={handleClearTemp} disabled={clearingTemp}>
                <Trash2 className="h-3.5 w-3.5" />
                <span>{clearingTemp ? 'Clearing...' : 'Clear Temp Cache'}</span>
              </Button>
            </div>

            <div className="overflow-x-auto rounded-lg border border-[#222A36] bg-[#12161D]">
              <table className="w-full border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-[#222A36] text-xs font-medium text-[#9AA5B4]">
                    <th className="px-4 py-2.5">Directory Role</th>
                    <th className="px-4 py-2.5">Relative Path</th>
                    <th className="px-4 py-2.5 text-right">Files</th>
                    <th className="px-4 py-2.5 text-right">Disk Usage</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#222A36]">
                  {overview.directories.map((dir) => (
                    <tr key={dir.key} className="hover:bg-[#171C25]">
                      <td className="px-4 py-2.5 text-sm text-[#E6EDF3]">{dir.label}</td>
                      <td className="px-4 py-2.5 font-mono-tabular text-xs text-[#9AA5B4]">
                        {dir.relativePath}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono-tabular text-xs text-[#E6EDF3]">
                        {dir.fileCount}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono-tabular text-xs text-[#E6EDF3]">
                        {formatBytes(dir.totalBytes)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className="space-y-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
              <div>
                <h2 className="font-display text-base font-semibold text-[#E6EDF3]">
                  SQLite Database Snapshots
                </h2>
                <p className="text-xs text-[#9AA5B4]">
                  Creates transactionally consistent online SQLite snapshots via better-sqlite3 backup API.
                </p>
              </div>

              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={backupLabel}
                  onChange={(e) => setBackupLabel(e.target.value)}
                  placeholder="Optional label (e.g. pre-import)"
                  aria-label="Backup label"
                  className="h-9 w-52 rounded-md border border-[#2B3544] bg-[#0B0D11] px-3 text-xs text-[#E6EDF3] placeholder-[#6C7787] focus:border-[#3B82F6] focus:outline-none"
                />
                <Button variant="secondary" size="md" onClick={handleCreateBackup} disabled={creatingBackup}>
                  <Archive className="h-4 w-4" />
                  <span>{creatingBackup ? 'Backing up...' : 'Create SQLite Snapshot'}</span>
                </Button>
              </div>
            </div>

            {overview.backups.length === 0 ? (
              <div className="rounded-lg border border-[#222A36] bg-[#12161D] px-6 py-10 text-center text-sm text-[#9AA5B4]">
                No SQLite database snapshots exist yet.
              </div>
            ) : (
              <div className="overflow-x-auto rounded-lg border border-[#222A36] bg-[#12161D]">
                <table className="w-full border-collapse text-left text-sm">
                  <thead>
                    <tr className="border-b border-[#222A36] text-xs font-medium text-[#9AA5B4]">
                      <th className="px-4 py-2.5">Snapshot File</th>
                      <th className="px-4 py-2.5 text-right">Size</th>
                      <th className="px-4 py-2.5">Created</th>
                      <th className="px-4 py-2.5 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#222A36]">
                    {overview.backups.map((backup) => (
                      <tr key={backup.fileName} className="hover:bg-[#171C25]">
                        <td className="px-4 py-2.5 font-mono-tabular text-xs text-[#E6EDF3]">
                          <div className="flex items-center gap-2">
                            <Database className="h-3.5 w-3.5 shrink-0 text-[#6C7787]" />
                            <span>{backup.fileName}</span>
                          </div>
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono-tabular text-xs text-[#E6EDF3]">
                          {formatBytes(backup.sizeBytes)}
                        </td>
                        <td className="px-4 py-2.5 font-mono-tabular text-xs text-[#9AA5B4] whitespace-nowrap">
                          {formatDateTime(backup.createdAt)}
                        </td>
                        <td className="px-4 py-2.5 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => setBackupToRestore(backup)}
                            >
                              <RotateCcw className="h-3.5 w-3.5" />
                              <span>Restore</span>
                            </Button>
                            <button
                              type="button"
                              onClick={() => setBackupToDelete(backup)}
                              aria-label={`Delete backup ${backup.fileName}`}
                              className="inline-flex h-8 w-8 items-center justify-center rounded-md text-[#9AA5B4] transition-colors hover:bg-[#DC2626]/15 hover:text-[#FCA5A5]"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      ) : null}

      {/* Archive Validation & Conflict-Safe Restoration Modal */}
      <Modal
        open={Boolean(archiveTarget)}
        onClose={() => {
          if (!actionBusy && !validatingArchive) {
            setArchiveTarget(null);
            setValidationReport(null);
          }
        }}
        title="Backup Archive Validation & Restore"
        description={
          archiveTarget
            ? archiveTarget.kind === 'stored'
              ? archiveTarget.fileName
              : archiveTarget.file.name
            : ''
        }
        maxWidthClass="max-w-2xl"
      >
        {validatingArchive ? (
          <div className="py-10 text-center text-xs text-[#9AA5B4]">
            Verifying archive structure, SHA-256 file checksums, SQLite integrity, and relational references...
          </div>
        ) : validationReport ? (
          <div className="space-y-4">
            <div
              className={`flex items-center gap-2 rounded border px-3 py-2 text-xs ${
                validationReport.valid
                  ? 'border-[#22C55E]/40 bg-[#22C55E]/10 text-[#86EFAC]'
                  : 'border-[#DC2626]/40 bg-[#DC2626]/10 text-[#FCA5A5]'
              }`}
            >
              {validationReport.valid ? (
                <CheckCircle2 className="h-4 w-4 shrink-0" />
              ) : (
                <AlertTriangle className="h-4 w-4 shrink-0" />
              )}
              <span>
                {validationReport.valid
                  ? `Backup verified: ${validationReport.checksumsVerified} file checksum(s) OK, SQLite integrity "${validationReport.databaseIntegrity}".`
                  : 'Backup validation failed. Restoration is blocked to prevent data corruption.'}
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 rounded border border-[#222A36] bg-[#0B0D11] p-3 text-xs">
              <div>
                <span className="text-[#9AA5B4]">Scope:</span>{' '}
                <strong className="text-[#E6EDF3]">{validationReport.scope}</strong>
              </div>
              <div>
                <span className="text-[#9AA5B4]">Chapters:</span>{' '}
                <strong className="font-mono-tabular text-[#E6EDF3]">
                  {validationReport.counts.chapters}
                </strong>
              </div>
              <div>
                <span className="text-[#9AA5B4]">Pages:</span>{' '}
                <strong className="font-mono-tabular text-[#E6EDF3]">
                  {validationReport.counts.pages}
                </strong>
              </div>
              <div>
                <span className="text-[#9AA5B4]">Assets:</span>{' '}
                <strong className="font-mono-tabular text-[#E6EDF3]">
                  {validationReport.counts.assets}
                </strong>
              </div>
              <div>
                <span className="text-[#9AA5B4]">Fonts:</span>{' '}
                <strong className="font-mono-tabular text-[#E6EDF3]">
                  {validationReport.counts.fonts}
                </strong>
              </div>
              <div>
                <span className="text-[#9AA5B4]">Long Splits:</span>{' '}
                <strong className="font-mono-tabular text-[#E6EDF3]">
                  {validationReport.counts.longPageSplits}
                </strong>
              </div>
            </div>

            {!validationReport.valid ? (
              <div className="max-h-36 overflow-y-auto rounded border border-[#DC2626]/40 bg-[#DC2626]/10 p-3 text-xs text-[#FCA5A5] space-y-1">
                {[
                  ...validationReport.errors,
                  ...validationReport.checksumErrors,
                  ...validationReport.relationshipErrors,
                ].map((msg, i) => (
                  <div key={i}>• {msg}</div>
                ))}
              </div>
            ) : null}

            {validationReport.valid &&
            validationReport.scope === 'project' &&
            validationReport.conflict.exists ? (
              <div className="rounded border border-[#F59E0B]/40 bg-[#F59E0B]/10 p-3 text-xs text-[#FCD34D]">
                <strong>Conflict Detected:</strong> Project "
                {validationReport.conflict.existingProjectTitle}" already exists in the active database. TypeBubbleX will never overwrite it silently — choose how to proceed:
              </div>
            ) : null}

            {validationReport.valid && validationReport.scope === 'full_workspace' ? (
              <div className="rounded border border-[#F59E0B]/40 bg-[#F59E0B]/10 p-3 text-xs text-[#FCD34D]">
                Full workspace restoration replaces the active SQLite database and storage folders. A pre-restore safety snapshot will be created automatically first.
              </div>
            ) : null}

            <div className="flex flex-wrap justify-end gap-2 border-t border-[#222A36] pt-3">
              <Button
                variant="secondary"
                size="sm"
                disabled={actionBusy}
                onClick={() => {
                  setArchiveTarget(null);
                  setValidationReport(null);
                }}
              >
                Cancel
              </Button>
              {validationReport.valid && validationReport.scope === 'project' ? (
                validationReport.conflict.exists ? (
                  <>
                    <Button
                      variant="primary"
                      size="sm"
                      disabled={actionBusy}
                      onClick={() => void handleConfirmArchiveRestore('restore_as_copy')}
                    >
                      Restore as Copy (Keep Existing)
                    </Button>
                    <Button
                      variant="danger"
                      size="sm"
                      disabled={actionBusy}
                      onClick={() => void handleConfirmArchiveRestore('overwrite')}
                    >
                      Overwrite Existing Project
                    </Button>
                  </>
                ) : (
                  <Button
                    variant="primary"
                    size="sm"
                    disabled={actionBusy}
                    onClick={() => void handleConfirmArchiveRestore(undefined)}
                  >
                    Restore Project
                  </Button>
                )
              ) : null}

              {validationReport.valid && validationReport.scope === 'full_workspace' ? (
                <Button
                  variant="danger"
                  size="sm"
                  disabled={actionBusy}
                  onClick={() => void handleConfirmArchiveRestore('overwrite')}
                >
                  Confirm Full Workspace Restore
                </Button>
              ) : null}
            </div>
          </div>
        ) : null}
      </Modal>

      <ConfirmDialog
        open={Boolean(backupToRestore)}
        onClose={() => setBackupToRestore(null)}
        onConfirm={handleConfirmRestore}
        title="Restore Database Snapshot"
        message={
          backupToRestore
            ? `Restore SQLite database from "${backupToRestore.fileName}"? A pre-restore safety snapshot of the current database will be created automatically before switching.`
            : ''
        }
        confirmLabel="Restore Database"
        busy={actionBusy}
      />

      <ConfirmDialog
        open={Boolean(backupToDelete)}
        onClose={() => setBackupToDelete(null)}
        onConfirm={handleConfirmDelete}
        title="Delete Backup File"
        message={
          backupToDelete
            ? `Permanently delete backup file "${backupToDelete.fileName}" from disk?`
            : ''
        }
        confirmLabel="Delete Backup"
        destructive
        busy={actionBusy}
      />

      <ConfirmDialog
        open={Boolean(archiveToDelete)}
        onClose={() => setArchiveToDelete(null)}
        onConfirm={handleConfirmDeleteArchive}
        title="Delete Backup Archive"
        message={
          archiveToDelete
            ? `Permanently delete backup archive "${archiveToDelete.fileName}" from disk?`
            : ''
        }
        confirmLabel="Delete Archive"
        destructive
        busy={actionBusy}
      />
    </div>
  );
}
