import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  FolderOpen,
  Trash2,
  Upload,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { PageDetail } from '../../../../shared/types/project.ts';
import { dataService } from '../../services/httpDataService.ts';
import { formatBytes } from '../../utils/formatters.ts';
import { Button } from '../ui/Button.tsx';
import { Modal } from '../ui/Modal.tsx';

interface StagedImportFile {
  clientId: string;
  file: File;
  relativePath: string;
  checksumSha256: string;
  isIntraQueueDuplicate: boolean;
  isDuplicateInChapter: boolean;
  matchedPageNumber: number | null;
  includeDuplicate: boolean;
  uploadStatus: 'pending' | 'uploading' | 'done' | 'skipped' | 'error';
  errorMessage?: string;
}

interface PageImportModalProps {
  open: boolean;
  projectId: string;
  chapterId: string;
  initialFiles?: File[];
  onClose: () => void;
  onImported: (pages: PageDetail[]) => Promise<void> | void;
}

const SUPPORTED_EXT_RE = /\.(png|jpe?g|webp)$/i;
const SUPPORTED_MIMES = new Set(['image/png', 'image/jpeg', 'image/jpg', 'image/webp']);

function isSupportedImageFile(file: File): boolean {
  if (SUPPORTED_MIMES.has(file.type.toLowerCase())) return true;
  return SUPPORTED_EXT_RE.test(file.name);
}

function naturalCompare(a: string, b: string): number {
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
}

async function computeFileSha256(file: File): Promise<string> {
  const buf = await file.arrayBuffer();
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const digest = await crypto.subtle.digest('SHA-256', buf);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  // Fallback fingerprint if subtle crypto unavailable
  return `${file.name}:${file.size}:${file.lastModified}`;
}

async function collectFilesFromDataTransfer(dataTransfer: DataTransfer): Promise<File[]> {
  const collected: File[] = [];
  const items = Array.from(dataTransfer.items || []);

  const readEntry = async (entry: FileSystemEntry): Promise<void> => {
    if (entry.isFile) {
      const file = await new Promise<File>((resolve, reject) => {
        (entry as FileSystemFileEntry).file(resolve, reject);
      });
      if (isSupportedImageFile(file)) {
        collected.push(file);
      }
      return;
    }
    if (entry.isDirectory) {
      const reader = (entry as FileSystemDirectoryEntry).createReader();
      const readAllBatch = async (): Promise<FileSystemEntry[]> => {
        const all: FileSystemEntry[] = [];
        while (true) {
          const batch = await new Promise<FileSystemEntry[]>((resolve, reject) => {
            reader.readEntries(resolve, reject);
          });
          if (batch.length === 0) break;
          all.push(...batch);
        }
        return all;
      };
      const children = await readAllBatch();
      for (const child of children) {
        await readEntry(child);
      }
    }
  };

  let usedEntries = false;
  for (const item of items) {
    const webkitEntry = (item as DataTransferItem & { webkitGetAsEntry?: () => FileSystemEntry | null })
      .webkitGetAsEntry?.();
    if (webkitEntry) {
      usedEntries = true;
      await readEntry(webkitEntry);
    }
  }

  if (!usedEntries) {
    for (const file of Array.from(dataTransfer.files || [])) {
      if (isSupportedImageFile(file)) {
        collected.push(file);
      }
    }
  }

  return collected;
}

export function PageImportModal({
  open,
  projectId,
  chapterId,
  initialFiles,
  onClose,
  onImported,
}: PageImportModalProps) {
  const [items, setItems] = useState<StagedImportFile[]>([]);
  const [preserveManualOrder, setPreserveManualOrder] = useState(false);
  const [skipDuplicatesByDefault, setSkipDuplicatesByDefault] = useState(true);
  const [scanning, setScanning] = useState(false);
  const [importing, setImporting] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [progressInfo, setProgressInfo] = useState<{
    currentIndex: number;
    total: number;
    currentFile: string;
  } | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);

  const addFilesToQueue = useCallback(
    async (rawFiles: File[]) => {
      const supported = rawFiles.filter(isSupportedImageFile);
      const rejectedCount = rawFiles.length - supported.length;
      if (rejectedCount > 0) {
        setError(
          `${rejectedCount} unsupported file(s) skipped. Supported formats: PNG, JPG, JPEG, WebP.`
        );
      } else {
        setError(null);
      }
      if (supported.length === 0) return;

      setScanning(true);
      try {
        const sortedIncoming = [...supported].sort((a, b) => {
          const pathA = a.webkitRelativePath || a.name;
          const pathB = b.webkitRelativePath || b.name;
          return naturalCompare(pathA, pathB);
        });

        const hashed = await Promise.all(
          sortedIncoming.map(async (file) => {
            const checksumSha256 = await computeFileSha256(file);
            return {
              clientId: crypto.randomUUID(),
              file,
              relativePath: file.webkitRelativePath || file.name,
              checksumSha256,
            };
          })
        );

        const dupResults = await dataService.chapters.checkImportDuplicates(
          projectId,
          chapterId,
          hashed.map((h) => ({
            clientId: h.clientId,
            fileName: h.file.name,
            sizeBytes: h.file.size,
            checksumSha256: h.checksumSha256,
          }))
        );
        const dupMap = new Map(dupResults.map((d) => [d.clientId, d]));

        setItems((prev) => {
          const seenChecksums = new Set(prev.map((p) => p.checksumSha256));
          const nextAdditions: StagedImportFile[] = hashed.map((h) => {
            const chapterDup = dupMap.get(h.clientId);
            const intraDup = seenChecksums.has(h.checksumSha256);
            seenChecksums.add(h.checksumSha256);
            const isDup = Boolean(chapterDup?.isDuplicateInChapter) || intraDup;
            return {
              clientId: h.clientId,
              file: h.file,
              relativePath: h.relativePath,
              checksumSha256: h.checksumSha256,
              isIntraQueueDuplicate: intraDup,
              isDuplicateInChapter: Boolean(chapterDup?.isDuplicateInChapter),
              matchedPageNumber: chapterDup?.matchedPageNumber ?? null,
              includeDuplicate: !isDup,
              uploadStatus: 'pending',
            };
          });

          const combined = [...prev, ...nextAdditions];
          if (!preserveManualOrder) {
            combined.sort((a, b) => naturalCompare(a.relativePath, b.relativePath));
          }
          return combined;
        });
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to inspect files for import.');
      } finally {
        setScanning(false);
      }
    },
    [projectId, chapterId, preserveManualOrder]
  );

  useEffect(() => {
    if (!open) {
      setItems([]);
      setError(null);
      setProgressInfo(null);
      setImporting(false);
      setPreserveManualOrder(false);
      return;
    }
    if (initialFiles && initialFiles.length > 0) {
      void addFilesToQueue(initialFiles);
    }
  }, [open, initialFiles, addFilesToQueue]);

  const moveItem = (idx: number, delta: -1 | 1) => {
    const target = idx + delta;
    if (target < 0 || target >= items.length) return;
    setPreserveManualOrder(true);
    setItems((prev) => {
      const next = [...prev];
      const [moved] = next.splice(idx, 1);
      next.splice(target, 0, moved);
      return next;
    });
  };

  const applyNaturalSort = () => {
    setPreserveManualOrder(false);
    setItems((prev) => [...prev].sort((a, b) => naturalCompare(a.relativePath, b.relativePath)));
  };

  const duplicateCount = useMemo(
    () => items.filter((i) => i.isDuplicateInChapter || i.isIntraQueueDuplicate).length,
    [items]
  );

  const filesToUpload = useMemo(
    () =>
      items.filter((i) => {
        const isDup = i.isDuplicateInChapter || i.isIntraQueueDuplicate;
        if (!isDup) return true;
        return !skipDuplicatesByDefault || i.includeDuplicate;
      }),
    [items, skipDuplicatesByDefault]
  );

  const handleConfirmImport = async () => {
    if (filesToUpload.length === 0) return;
    setImporting(true);
    setError(null);
    let latestPages: PageDetail[] | null = null;
    let uploadedCount = 0;

    try {
      for (let i = 0; i < filesToUpload.length; i++) {
        const targetItem = filesToUpload[i];
        setProgressInfo({
          currentIndex: i + 1,
          total: filesToUpload.length,
          currentFile: targetItem.file.name,
        });
        setItems((prev) =>
          prev.map((it) =>
            it.clientId === targetItem.clientId ? { ...it, uploadStatus: 'uploading' } : it
          )
        );

        try {
          latestPages = await dataService.chapters.importPages(
            projectId,
            chapterId,
            [targetItem.file],
            { preserveOrder: true }
          );
          uploadedCount += 1;
          setItems((prev) =>
            prev.map((it) =>
              it.clientId === targetItem.clientId ? { ...it, uploadStatus: 'done' } : it
            )
          );
        } catch (fileErr) {
          setItems((prev) =>
            prev.map((it) =>
              it.clientId === targetItem.clientId
                ? {
                    ...it,
                    uploadStatus: 'error',
                    errorMessage: fileErr instanceof Error ? fileErr.message : 'Upload failed',
                  }
                : it
            )
          );
        }
      }

      if (latestPages) {
        await onImported(latestPages);
      }
      if (uploadedCount > 0 && uploadedCount === filesToUpload.length) {
        onClose();
      } else if (uploadedCount < filesToUpload.length) {
        setError(`Imported ${uploadedCount} of ${filesToUpload.length} file(s). Some files failed.`);
      }
    } finally {
      setImporting(false);
      setProgressInfo(null);
    }
  };

  return (
    <Modal
      open={open}
      onClose={() => {
        if (!importing) onClose();
      }}
      title="Import Chapter Pages"
      description="Import PNG, JPG, JPEG, or WebP images via file picker, folder selection, or drag & drop without unnecessary recompression."
      maxWidthClass="max-w-3xl"
    >
      <div className="space-y-4">
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragActive(true);
          }}
          onDragLeave={() => setDragActive(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragActive(false);
            void (async () => {
              const dropped = await collectFilesFromDataTransfer(e.dataTransfer);
              await addFilesToQueue(dropped);
            })();
          }}
          className={`flex flex-col items-center justify-center rounded-lg border-2 border-dashed px-4 py-6 text-center transition-colors ${
            dragActive
              ? 'border-[#3B82F6] bg-[#3B82F6]/10'
              : 'border-[#2B3544] bg-[#0B0D11] hover:border-[#3B82F6]/60'
          }`}
        >
          <Upload className="h-6 w-6 text-[#9AA5B4]" />
          <p className="mt-2 text-xs text-[#E6EDF3]">
            Drag and drop page images or an entire chapter folder here
          </p>
          <p className="mt-0.5 text-[11px] text-[#6C7787]">
            Original bytes are preserved (PNG / JPG / JPEG / WebP) with SHA-256 duplicate checks
          </p>

          <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept=".png,.jpg,.jpeg,.webp,image/png,image/jpeg,image/webp"
              className="hidden"
              onChange={(e) => {
                if (e.target.files) {
                  void addFilesToQueue(Array.from(e.target.files));
                }
                e.target.value = '';
              }}
            />
            <input
              ref={folderInputRef}
              type="file"
              // @ts-expect-error webkitdirectory is supported in Chromium/Firefox/Safari
              webkitdirectory=""
              multiple
              className="hidden"
              onChange={(e) => {
                if (e.target.files) {
                  void addFilesToQueue(Array.from(e.target.files));
                }
                e.target.value = '';
              }}
            />
            <Button
              variant="secondary"
              size="sm"
              onClick={() => fileInputRef.current?.click()}
              disabled={importing || scanning}
            >
              <Upload className="h-3.5 w-3.5" />
              <span>Select Image Files</span>
            </Button>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => folderInputRef.current?.click()}
              disabled={importing || scanning}
            >
              <FolderOpen className="h-3.5 w-3.5" />
              <span>Import Folder</span>
            </Button>
          </div>
        </div>

        {error ? (
          <div className="rounded border border-[#DC2626]/40 bg-[#DC2626]/10 px-3 py-2 text-xs text-[#FCA5A5]">
            {error}
          </div>
        ) : null}

        {duplicateCount > 0 ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-[#F59E0B]/40 bg-[#F59E0B]/10 px-3 py-2 text-xs text-[#FCD34D]">
            <div className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>{duplicateCount} duplicate image(s) detected by SHA-256 checksum / file metadata.</span>
            </div>
            <label className="inline-flex items-center gap-1.5 text-[#E6EDF3]">
              <input
                type="checkbox"
                checked={skipDuplicatesByDefault}
                onChange={(e) => setSkipDuplicatesByDefault(e.target.checked)}
                className="h-3.5 w-3.5 accent-[#3B82F6]"
              />
              <span>Skip duplicates automatically</span>
            </label>
          </div>
        ) : null}

        {items.length > 0 ? (
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-3 text-[#9AA5B4]">
                <span className="font-mono-tabular text-[#E6EDF3]">
                  {filesToUpload.length} to import / {items.length} queued
                </span>
                <button
                  type="button"
                  onClick={applyNaturalSort}
                  disabled={importing}
                  className="text-[#60A5FA] hover:underline disabled:opacity-40"
                >
                  Reset to Natural Order (1, 2, 10...)
                </button>
              </div>
              <button
                type="button"
                onClick={() => setItems([])}
                disabled={importing}
                className="text-[#9AA5B4] hover:text-[#FCA5A5] disabled:opacity-40"
              >
                Clear Queue
              </button>
            </div>

            <div className="max-h-64 overflow-y-auto rounded border border-[#222A36] bg-[#0B0D11] divide-y divide-[#222A36]">
              {items.map((item, idx) => {
                const isDup = item.isDuplicateInChapter || item.isIntraQueueDuplicate;
                const willImport = !isDup || !skipDuplicatesByDefault || item.includeDuplicate;
                return (
                  <div
                    key={item.clientId}
                    className={`flex items-center justify-between gap-3 px-3 py-2 text-xs ${
                      !willImport ? 'opacity-50' : ''
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="font-mono-tabular w-6 text-[#6C7787]">#{idx + 1}</span>
                        <span className="truncate font-medium text-[#E6EDF3]">
                          {item.relativePath}
                        </span>
                        <span className="font-mono-tabular text-[11px] text-[#6C7787]">
                          {formatBytes(item.file.size)}
                        </span>
                      </div>
                      {isDup ? (
                        <div className="mt-0.5 pl-8 flex items-center gap-2 text-[11px] text-[#FCD34D]">
                          <span>
                            {item.isDuplicateInChapter
                              ? `Matches existing Page ${item.matchedPageNumber ?? '?'}`
                              : 'Duplicate inside queue'}
                          </span>
                          {skipDuplicatesByDefault ? (
                            <label className="inline-flex items-center gap-1 text-[#9AA5B4]">
                              <input
                                type="checkbox"
                                checked={item.includeDuplicate}
                                onChange={(e) =>
                                  setItems((prev) =>
                                    prev.map((it) =>
                                      it.clientId === item.clientId
                                        ? { ...it, includeDuplicate: e.target.checked }
                                        : it
                                    )
                                  )
                                }
                                className="h-3 w-3 accent-[#3B82F6]"
                              />
                              <span>Import anyway</span>
                            </label>
                          ) : null}
                        </div>
                      ) : null}
                      {item.errorMessage ? (
                        <div className="mt-0.5 pl-8 text-[11px] text-[#FCA5A5]">
                          {item.errorMessage}
                        </div>
                      ) : null}
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      {item.uploadStatus === 'done' ? (
                        <CheckCircle2 className="h-4 w-4 text-[#22C55E]" />
                      ) : item.uploadStatus === 'uploading' ? (
                        <span className="font-mono-tabular text-[11px] text-[#60A5FA]">
                          Uploading...
                        </span>
                      ) : (
                        <>
                          <button
                            type="button"
                            disabled={importing || idx === 0}
                            onClick={() => moveItem(idx, -1)}
                            title="Move up"
                            className="inline-flex h-7 w-7 items-center justify-center rounded text-[#9AA5B4] hover:bg-[#1D2430] hover:text-[#E6EDF3] disabled:opacity-30"
                          >
                            <ArrowUp className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={importing || idx === items.length - 1}
                            onClick={() => moveItem(idx, 1)}
                            title="Move down"
                            className="inline-flex h-7 w-7 items-center justify-center rounded text-[#9AA5B4] hover:bg-[#1D2430] hover:text-[#E6EDF3] disabled:opacity-30"
                          >
                            <ArrowDown className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={importing}
                            onClick={() =>
                              setItems((prev) => prev.filter((it) => it.clientId !== item.clientId))
                            }
                            title="Remove"
                            className="inline-flex h-7 w-7 items-center justify-center rounded text-[#9AA5B4] hover:bg-[#DC2626]/15 hover:text-[#FCA5A5] disabled:opacity-30"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ) : null}

        {progressInfo ? (
          <div className="space-y-1.5 rounded border border-[#222A36] bg-[#0B0D11] p-3">
            <div className="flex items-center justify-between text-xs">
              <span className="truncate text-[#E6EDF3]">
                Importing {progressInfo.currentFile}...
              </span>
              <span className="font-mono-tabular text-[#9AA5B4]">
                {progressInfo.currentIndex} / {progressInfo.total}
              </span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded bg-[#1D2430]">
              <div
                className="h-full bg-[#3B82F6] transition-all"
                style={{
                  width: `${Math.round((progressInfo.currentIndex / progressInfo.total) * 100)}%`,
                }}
              />
            </div>
          </div>
        ) : null}

        <div className="flex items-center justify-end gap-2 border-t border-[#222A36] pt-4">
          <Button variant="secondary" size="sm" onClick={onClose} disabled={importing}>
            Cancel
          </Button>
          <Button
            variant="primary"
            size="sm"
            onClick={() => void handleConfirmImport()}
            disabled={importing || scanning || filesToUpload.length === 0}
          >
            <Upload className="h-3.5 w-3.5" />
            <span>
              {importing
                ? 'Importing...'
                : scanning
                  ? 'Scanning Checksums...'
                  : `Import ${filesToUpload.length} Page(s)`}
            </span>
          </Button>
        </div>
      </div>
    </Modal>
  );
}
