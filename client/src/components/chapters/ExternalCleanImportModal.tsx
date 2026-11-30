import {
  AlertTriangle,
  CheckCircle2,
  FileImage,
  Trash2,
  Upload,
  XCircle,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import type {
  ExternalCleanImportMappingInput,
  ExternalCleanImportResult,
} from '../../../../shared/types/phase7a.ts';
import type { PageDetail } from '../../../../shared/types/project.ts';
import { suggestExternalCleanPageMatch } from '../../../../shared/utils/maskCoordinates.ts';
import { dataService } from '../../services/httpDataService.ts';
import { Button } from '../ui/Button.tsx';
import { Modal } from '../ui/Modal.tsx';

interface ExternalCleanImportModalProps {
  open: boolean;
  projectId: string;
  chapterId: string;
  pages: PageDetail[];
  initialPageId?: string | null;
  onClose: () => void;
  onImported: (result: ExternalCleanImportResult) => Promise<void> | void;
}

interface StagedCleanItem {
  id: string;
  file: File;
  previewUrl: string;
  width: number | null;
  height: number | null;
  pageId: string;
  suggestionReason: string;
  approveImmediately: boolean;
}

const SUPPORTED_EXT = /\.(png|jpe?g|webp)$/i;

function readImageNaturalSize(objectUrl: string): Promise<{ width: number; height: number } | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve({ width: img.naturalWidth, height: img.naturalHeight });
    img.onerror = () => resolve(null);
    img.src = objectUrl;
  });
}

export function ExternalCleanImportModal({
  open,
  projectId,
  chapterId,
  pages,
  initialPageId,
  onClose,
  onImported,
}: ExternalCleanImportModalProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [items, setItems] = useState<StagedCleanItem[]>([]);
  const [dragOver, setDragOver] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ExternalCleanImportResult | null>(null);

  const pageMap = useMemo(() => new Map(pages.map((p) => [p.id, p])), [pages]);

  // Revoke object URLs when modal closes or unmounts
  useEffect(() => {
    if (!open) {
      setItems((prev) => {
        for (const item of prev) URL.revokeObjectURL(item.previewUrl);
        return [];
      });
      setError(null);
      setResult(null);
      setDragOver(false);
    }
  }, [open]);

  const addFiles = async (incomingFiles: File[]) => {
    setError(null);
    setResult(null);

    const valid = incomingFiles.filter(
      (f) =>
        ['image/png', 'image/jpeg', 'image/jpg', 'image/webp'].includes(f.type.toLowerCase()) ||
        SUPPORTED_EXT.test(f.name)
    );
    const rejectedCount = incomingFiles.length - valid.length;
    if (rejectedCount > 0) {
      setError(
        `Skipped ${rejectedCount} unsupported file(s). Supported formats: PNG, JPG, JPEG, WebP.`
      );
    }
    if (valid.length === 0) return;

    const existingCount = items.length;
    const candidates = pages.map((p) => ({
      id: p.id,
      page_number: p.page_number,
      original_file_name: p.original_asset?.file_name ?? null,
    }));

    const newStaged: StagedCleanItem[] = [];
    for (let i = 0; i < valid.length; i++) {
      const file = valid[i];
      const previewUrl = URL.createObjectURL(file);
      const dims = await readImageNaturalSize(previewUrl);

      let suggestedPageId = '';
      let suggestionReason = 'Manual selection required';

      if (valid.length === 1 && existingCount === 0 && initialPageId && pageMap.has(initialPageId)) {
        suggestedPageId = initialPageId;
        suggestionReason = 'Currently selected page';
      } else {
        const match = suggestExternalCleanPageMatch(file.name, existingCount + i, candidates);
        if (match.pageId) {
          suggestedPageId = match.pageId;
        }
        suggestionReason = match.reason;
      }

      newStaged.push({
        id: `${file.name}-${Date.now()}-${i}`,
        file,
        previewUrl,
        width: dims?.width ?? null,
        height: dims?.height ?? null,
        pageId: suggestedPageId,
        suggestionReason,
        approveImmediately: false,
      });
    }

    setItems((prev) => [...prev, ...newStaged]);
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragOver(false);
    if (e.dataTransfer.files?.length > 0) {
      void addFiles(Array.from(e.dataTransfer.files));
    }
  };

  const handleRemoveItem = (id: string) => {
    setItems((prev) => {
      const target = prev.find((it) => it.id === id);
      if (target) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((it) => it.id !== id);
    });
  };

  const handleSetAllApprove = (approve: boolean) => {
    setItems((prev) => prev.map((it) => ({ ...it, approveImmediately: approve })));
  };

  const unassignedCount = items.filter((it) => !it.pageId).length;
  const mismatchCount = items.filter((it) => {
    const page = pageMap.get(it.pageId);
    if (!page || !it.width || !it.height || !page.width || !page.height) return false;
    return it.width !== page.width || it.height !== page.height;
  }).length;

  const handleConfirmImport = async () => {
    if (items.length === 0) return;
    if (unassignedCount > 0) {
      setError('Associate every uploaded image with a target original page before importing.');
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      const files = items.map((it) => it.file);
      const mappings: ExternalCleanImportMappingInput[] = items.map((it, idx) => ({
        fileIndex: idx,
        pageId: it.pageId,
        approveImmediately: it.approveImmediately,
      }));
      const importResult = await dataService.phase7a.importExternalCleanPages(
        projectId,
        chapterId,
        files,
        mappings
      );
      setResult(importResult);
      await onImported(importResult);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to import externally cleaned page images.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={() => {
        if (!submitting) onClose();
      }}
      title="Import Externally Cleaned Pages"
      description="Attach cleaned page images from Photoshop, Clip Studio Paint, Krita, GIMP, or other external image editors as non-destructive clean versions of existing chapter pages. Original images are never modified."
      maxWidthClass="max-w-5xl"
    >
      <div className="space-y-4">
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept=".png,.jpg,.jpeg,.webp,image/png,image/jpeg,image/webp"
          className="hidden"
          onChange={(e) => {
            if (e.target.files && e.target.files.length > 0) {
              void addFiles(Array.from(e.target.files));
            }
            e.target.value = '';
          }}
        />

        {error ? (
          <div className="rounded border border-[#DC2626]/40 bg-[#DC2626]/10 px-3 py-2 text-xs text-[#FCA5A5]">
            {error}
          </div>
        ) : null}

        {result ? (
          <div className="space-y-3">
            <div className="flex items-center justify-between rounded border border-[#222A36] bg-[#0B0D11] px-3.5 py-2.5 text-xs">
              <div className="flex items-center gap-3">
                <span className="inline-flex items-center gap-1.5 font-medium text-[#86EFAC]">
                  <CheckCircle2 className="h-4 w-4" />
                  <span className="font-mono-tabular">{result.succeeded} imported</span>
                </span>
                {result.failed > 0 ? (
                  <span className="inline-flex items-center gap-1.5 font-medium text-[#FCA5A5]">
                    <XCircle className="h-4 w-4" />
                    <span className="font-mono-tabular">{result.failed} failed</span>
                  </span>
                ) : null}
              </div>
              <span className="text-[#9AA5B4]">Original chapter pages remain preserved</span>
            </div>

            <div className="max-h-72 overflow-y-auto divide-y divide-[#222A36] rounded border border-[#222A36] bg-[#0B0D11]">
              {result.items.map((item) => (
                <div
                  key={`${item.fileIndex}-${item.fileName}`}
                  className="flex items-start justify-between gap-3 px-3 py-2 text-xs"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      {item.success ? (
                        <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#22C55E]" />
                      ) : (
                        <XCircle className="h-3.5 w-3.5 shrink-0 text-[#DC2626]" />
                      )}
                      <span className="truncate font-medium text-[#E6EDF3]">{item.fileName}</span>
                      {item.pageNumber !== null ? (
                        <span className="font-mono-tabular text-[#9AA5B4]">
                          → Page {item.pageNumber}
                        </span>
                      ) : null}
                    </div>
                    {item.error ? (
                      <div className="mt-1 pl-5 text-[#FCA5A5]">{item.error}</div>
                    ) : null}
                    {item.warnings.map((w, idx) => (
                      <div key={idx} className="mt-1 flex items-center gap-1.5 pl-5 text-[#FDE68A]">
                        <AlertTriangle className="h-3 w-3 shrink-0" />
                        <span>{w}</span>
                      </div>
                    ))}
                  </div>
                  <div className="shrink-0 font-mono-tabular text-[11px] text-[#9AA5B4]">
                    {item.version?.is_approved
                      ? 'Approved'
                      : item.success
                        ? 'Candidate'
                        : 'Failed'}
                  </div>
                </div>
              ))}
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <Button variant="primary" size="sm" onClick={onClose}>
                Done
              </Button>
            </div>
          </div>
        ) : (
          <>
            {/* Drop Zone */}
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragOver(true);
              }}
              onDragLeave={() => setDragOver(false)}
              onDrop={handleDrop}
              className={`flex flex-col items-center justify-center rounded-lg border border-dashed px-4 py-6 text-center transition-colors ${
                dragOver
                  ? 'border-[#3B82F6] bg-[#3B82F6]/10'
                  : 'border-[#2B3544] bg-[#0B0D11] hover:border-[#374357]'
              }`}
            >
              <FileImage className="h-7 w-7 text-[#6C7787]" />
              <p className="mt-2 text-xs text-[#E6EDF3]">
                Drop cleaned PNG, JPG, JPEG, or WebP files here
              </p>
              <p className="mt-0.5 text-[11px] text-[#9AA5B4]">
                Suggestions match filenames or order, and you can adjust every page association before confirming.
              </p>
              <Button
                variant="secondary"
                size="sm"
                className="mt-3"
                onClick={() => fileInputRef.current?.click()}
              >
                <Upload className="h-3.5 w-3.5" />
                <span>Select Cleaned Images</span>
              </Button>
            </div>

            {items.length > 0 ? (
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-3 text-[#9AA5B4]">
                    <span className="font-mono-tabular text-[#E6EDF3]">
                      {items.length} file(s) staged
                    </span>
                    {mismatchCount > 0 ? (
                      <span className="inline-flex items-center gap-1 text-[#FDE68A]">
                        <AlertTriangle className="h-3.5 w-3.5" />
                        <span>{mismatchCount} dimension mismatch warning(s)</span>
                      </span>
                    ) : null}
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleSetAllApprove(true)}
                      className="text-[11px] text-[#60A5FA] hover:underline whitespace-nowrap"
                    >
                      Approve all immediately
                    </button>
                    <span className="text-[#2B3544]">|</span>
                    <button
                      type="button"
                      onClick={() => handleSetAllApprove(false)}
                      className="text-[11px] text-[#9AA5B4] hover:text-[#E6EDF3] whitespace-nowrap"
                    >
                      Keep all as candidates
                    </button>
                  </div>
                </div>

                <div className="max-h-[42vh] overflow-y-auto divide-y divide-[#222A36] rounded border border-[#222A36] bg-[#0B0D11]">
                  {items.map((item) => {
                    const targetPage = pageMap.get(item.pageId) ?? null;
                    const origUrl = targetPage
                      ? dataService.getAssetUrl(targetPage.original_asset_id)
                      : null;
                    const hasMismatch =
                      Boolean(targetPage?.width && targetPage?.height && item.width && item.height) &&
                      (item.width !== targetPage!.width || item.height !== targetPage!.height);

                    return (
                      <div
                        key={item.id}
                        className="grid grid-cols-1 gap-3 p-3 sm:grid-cols-12 sm:items-center"
                      >
                        {/* Uploaded Cleaned Preview */}
                        <div className="flex items-center gap-2.5 sm:col-span-5 min-w-0">
                          <div className="h-14 w-11 shrink-0 overflow-hidden rounded border border-[#222A36] bg-[#12161D] flex items-center justify-center">
                            <img
                              src={item.previewUrl}
                              alt={item.file.name}
                              className="h-full w-full object-contain"
                            />
                          </div>
                          <div className="min-w-0">
                            <div className="truncate text-xs font-medium text-[#E6EDF3]">
                              {item.file.name}
                            </div>
                            <div className="mt-0.5 font-mono-tabular text-[11px] text-[#9AA5B4]">
                              {item.width && item.height ? `${item.width}×${item.height} px` : 'Reading size...'} ·{' '}
                              {(item.file.size / 1024).toFixed(0)} KB
                            </div>
                            <div className="mt-0.5 text-[10px] text-[#6C7787]">
                              {item.suggestionReason}
                            </div>
                          </div>
                        </div>

                        {/* Associated Original Page Selector + Thumbnail */}
                        <div className="flex items-center gap-2.5 sm:col-span-4 min-w-0">
                          <div className="h-14 w-11 shrink-0 overflow-hidden rounded border border-[#222A36] bg-[#12161D] flex items-center justify-center">
                            {origUrl ? (
                              <img
                                src={origUrl}
                                alt={targetPage ? `Page ${targetPage.page_number}` : 'Unassigned'}
                                className="h-full w-full object-contain"
                              />
                            ) : (
                              <span className="text-[10px] text-[#6C7787]">—</span>
                            )}
                          </div>
                          <div className="min-w-0 flex-1">
                            <select
                              value={item.pageId}
                              aria-label={`Target page for ${item.file.name}`}
                              onChange={(e) =>
                                setItems((prev) =>
                                  prev.map((it) =>
                                    it.id === item.id
                                      ? {
                                          ...it,
                                          pageId: e.target.value,
                                          suggestionReason: 'Manually assigned',
                                        }
                                      : it
                                  )
                                )
                              }
                              className="h-8 w-full rounded border border-[#2B3544] bg-[#12161D] px-2 text-xs text-[#E6EDF3] focus:border-[#3B82F6] focus:outline-none"
                            >
                              <option value="">Select chapter page...</option>
                              {pages.map((p) => (
                                <option key={p.id} value={p.id}>
                                  Page {p.page_number} ({p.width ?? '?'}×{p.height ?? '?'})
                                </option>
                              ))}
                            </select>
                            {hasMismatch ? (
                              <div className="mt-1 flex items-center gap-1 text-[10px] text-[#FDE68A]">
                                <AlertTriangle className="h-3 w-3 shrink-0" />
                                <span>
                                  Size mismatch (orig {targetPage?.width}×{targetPage?.height})
                                </span>
                              </div>
                            ) : null}
                          </div>
                        </div>

                        {/* Approve Toggle + Remove */}
                        <div className="flex items-center justify-between gap-2 sm:col-span-3 sm:justify-end">
                          <label className="inline-flex items-center gap-1.5 text-[11px] text-[#E6EDF3] whitespace-nowrap">
                            <input
                              type="checkbox"
                              checked={item.approveImmediately}
                              onChange={(e) =>
                                setItems((prev) =>
                                  prev.map((it) =>
                                    it.id === item.id
                                      ? { ...it, approveImmediately: e.target.checked }
                                      : it
                                  )
                                )
                              }
                              className="h-3.5 w-3.5 accent-[#22C55E]"
                            />
                            <span>Approve now</span>
                          </label>
                          <button
                            type="button"
                            title="Remove from batch"
                            onClick={() => handleRemoveItem(item.id)}
                            className="inline-flex h-7 w-7 items-center justify-center rounded border border-[#222A36] text-[#9AA5B4] hover:border-[#DC2626]/50 hover:text-[#FCA5A5]"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : null}

            <div className="flex items-center justify-between border-t border-[#222A36] pt-3">
              <span className="text-[11px] text-[#9AA5B4]">
                Cancelling leaves chapter pages and original assets completely untouched.
              </span>
              <div className="flex items-center gap-2">
                <Button variant="secondary" size="sm" disabled={submitting} onClick={onClose}>
                  Cancel
                </Button>
                <Button
                  variant="primary"
                  size="sm"
                  disabled={submitting || items.length === 0 || unassignedCount > 0}
                  onClick={() => void handleConfirmImport()}
                >
                  <Upload className="h-3.5 w-3.5" />
                  <span>
                    {submitting
                      ? 'Importing...'
                      : `Confirm Import (${items.length})`}
                  </span>
                </Button>
              </div>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}
