import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  HardDrive,
  RefreshCw,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  ChapterStorageCleanupResult,
  ChapterStorageSummary,
  ProjectStorageCleanupCategory,
} from '../../../../shared/types/storage.ts';
import { dataService } from '../../services/httpDataService.ts';
import { Button } from '../ui/Button.tsx';
import { Modal } from '../ui/Modal.tsx';

export interface ChapterCleanupTarget {
  id: string;
  chapter_number: number;
  title: string;
}

interface ChapterStorageCleanupModalProps {
  open: boolean;
  projectId: string;
  chapter: ChapterCleanupTarget | null;
  onClose: () => void;
  onCleanupComplete: () => Promise<void> | void;
}

function formatStorageBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function ChapterStorageCleanupModal({
  open,
  projectId,
  chapter,
  onClose,
  onCleanupComplete,
}: ChapterStorageCleanupModalProps) {
  const [summary, setSummary] = useState<ChapterStorageSummary | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedCategories, setSelectedCategories] = useState<ProjectStorageCleanupCategory[]>([]);
  const [step, setStep] = useState<'select' | 'confirm'>('select');
  const [acknowledgedIrreversible, setAcknowledgedIrreversible] = useState(false);
  const [cleaning, setCleaning] = useState(false);
  const [lastResult, setLastResult] = useState<ChapterStorageCleanupResult | null>(null);

  const chapterId = chapter?.id ?? null;

  const loadSummary = useCallback(async () => {
    if (!chapterId) return;
    setLoading(true);
    setError(null);
    try {
      const data = await dataService.chapters.getStorageSummary(projectId, chapterId);
      setSummary(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load chapter storage usage.');
    } finally {
      setLoading(false);
    }
  }, [projectId, chapterId]);

  useEffect(() => {
    if (!open || !chapterId) return;
    setSummary(null);
    setSelectedCategories([]);
    setStep('select');
    setAcknowledgedIrreversible(false);
    setLastResult(null);
    setError(null);
    void loadSummary();
  }, [open, chapterId, loadSummary]);

  const toggleCategory = (category: ProjectStorageCleanupCategory) => {
    setSelectedCategories((prev) =>
      prev.includes(category) ? prev.filter((c) => c !== category) : [...prev, category]
    );
  };

  const selectedStats = useMemo(() => {
    if (!summary) {
      return {
        items: [],
        fileCount: 0,
        totalBytes: 0,
        estimatedFreedBytes: 0,
        sharedSkippedCount: 0,
      };
    }
    const selSet = new Set(selectedCategories);
    const items = summary.categories.filter((c) => selSet.has(c.category));
    return {
      items,
      fileCount: items.reduce((sum, item) => sum + item.fileCount, 0),
      totalBytes: items.reduce((sum, item) => sum + item.totalBytes, 0),
      estimatedFreedBytes: items.reduce((sum, item) => sum + item.estimatedFreedBytes, 0),
      sharedSkippedCount: items.reduce((sum, item) => sum + item.sharedSkippedCount, 0),
    };
  }, [summary, selectedCategories]);

  const handleClose = () => {
    if (cleaning) return;
    setStep('select');
    setAcknowledgedIrreversible(false);
    onClose();
  };

  const handleProceedToConfirm = () => {
    if (selectedCategories.length === 0 || selectedStats.fileCount === 0) return;
    setAcknowledgedIrreversible(false);
    setStep('confirm');
  };

  const handleExecuteCleanup = async () => {
    if (!chapterId || selectedCategories.length === 0 || !acknowledgedIrreversible) return;
    setCleaning(true);
    setError(null);
    try {
      const res = await dataService.chapters.cleanupStorage(
        projectId,
        chapterId,
        selectedCategories,
        true
      );
      setSummary(res.updatedSummary);
      setLastResult(res);
      setSelectedCategories([]);
      setStep('select');
      setAcknowledgedIrreversible(false);
      await onCleanupComplete();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Chapter storage cleanup failed.');
      setStep('select');
      setAcknowledgedIrreversible(false);
      await loadSummary();
    } finally {
      setCleaning(false);
    }
  };

  if (!chapter) {
    return null;
  }

  const chapterLabel = `Chapter ${chapter.chapter_number}: ${chapter.title}`;

  return (
    <Modal
      open={open}
      onClose={handleClose}
      title={
        step === 'confirm'
          ? 'Confirm Permanent Chapter Storage Cleanup'
          : 'Chapter Storage Cleanup'
      }
      description={chapterLabel}
      maxWidthClass={step === 'confirm' ? 'max-w-lg' : 'max-w-3xl'}
    >
      {step === 'select' ? (
        <div className="max-h-[78vh] space-y-4 overflow-y-auto pr-1">
          <div className="flex flex-wrap items-start justify-between gap-3 rounded-md border border-[#222A36] bg-[#0B0D11] px-3.5 py-2.5">
            <div className="flex items-start gap-2.5 min-w-0 flex-1">
              <HardDrive className="mt-0.5 h-4 w-4 shrink-0 text-[#3B82F6]" />
              <p className="text-xs leading-relaxed text-[#9AA5B4]">
                Cleanup is scoped strictly to{' '}
                <strong className="text-[#E6EDF3]">{chapterLabel}</strong>. All other chapters in
                this project and all translated text, text box layouts, fonts, styling, and padding
                remain completely untouched.
              </p>
            </div>
            <Button
              variant="secondary"
              size="sm"
              disabled={loading || cleaning}
              onClick={() => void loadSummary()}
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Refresh Usage</span>
            </Button>
          </div>

          {error ? (
            <div className="rounded-md border border-[#DC2626]/40 bg-[#DC2626]/10 px-3 py-2 text-xs text-[#FCA5A5]">
              {error}
            </div>
          ) : null}

          {lastResult ? (
            <div className="rounded-md border border-[#22C55E]/35 bg-[#22C55E]/10 px-3.5 py-2.5 text-xs text-[#86EFAC] space-y-1">
              <div className="flex items-center gap-2 font-medium">
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                <span>
                  Chapter cleanup completed: permanently deleted {lastResult.deletedFilesCount}{' '}
                  file(s) and freed{' '}
                  <strong className="font-mono-tabular">
                    {formatStorageBytes(lastResult.freedBytes)}
                  </strong>
                  . Translated text, layout data, and other chapters were preserved.
                </span>
              </div>
              {lastResult.skippedSharedFilesCount > 0 ? (
                <div className="pl-6 text-[11px] text-[#BBF7D0]">
                  {lastResult.skippedSharedFilesCount} shared or protected file(s) were safely kept
                  on disk because they are still referenced elsewhere.
                </div>
              ) : null}
              {lastResult.errors.length > 0 ? (
                <div className="pl-6 text-[11px] text-[#FDE68A]">
                  Warnings: {lastResult.errors.join(' · ')}
                </div>
              ) : null}
            </div>
          ) : null}

          {summary ? (
            <>
              {/* Chapter Storage Summary Cards */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="rounded-md border border-[#222A36] bg-[#0B0D11] p-3.5">
                  <div className="text-[11px] text-[#9AA5B4]">Chapter Heavy Storage</div>
                  <div className="mt-1 font-mono-tabular text-lg font-semibold text-[#E6EDF3]">
                    {formatStorageBytes(summary.totalOccupiedBytes)}
                  </div>
                  <div className="mt-0.5 text-[11px] text-[#6C7787]">
                    {summary.totalTrackedFiles} tracked file(s) in this chapter
                  </div>
                </div>

                <div className="rounded-md border border-[#222A36] bg-[#0B0D11] p-3.5">
                  <div className="text-[11px] text-[#9AA5B4]">Reclaimable Disk Space</div>
                  <div className="mt-1 font-mono-tabular text-lg font-semibold text-[#60A5FA]">
                    {formatStorageBytes(summary.totalReclaimableBytes)}
                  </div>
                  <div className="mt-0.5 text-[11px] text-[#6C7787]">
                    Excludes covers &amp; shared files
                  </div>
                </div>

                <div className="rounded-md border border-[#22C55E]/25 bg-[#0B0D11] p-3.5">
                  <div className="flex items-center gap-1.5 text-[11px] text-[#86EFAC]">
                    <ShieldCheck className="h-3.5 w-3.5" />
                    <span>Preserved in Chapter</span>
                  </div>
                  <div className="mt-1 font-mono-tabular text-sm font-semibold text-[#E6EDF3]">
                    {summary.preservedTranslationCount} translations ·{' '}
                    {summary.preservedRegionCount} regions
                  </div>
                  <div className="mt-0.5 text-[11px] text-[#6C7787]">
                    {summary.preservedEditorDocCount} editor document(s) (fonts &amp; padding)
                  </div>
                </div>
              </div>

              {/* Independent File Categories */}
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-[#9AA5B4]">
                    Select Chapter File Categories to Permanently Remove
                  </h3>
                  <div className="flex items-center gap-2 text-xs">
                    <button
                      type="button"
                      onClick={() =>
                        setSelectedCategories(
                          summary.categories
                            .filter((c) => c.fileCount > 0 || c.estimatedFreedBytes > 0)
                            .map((c) => c.category)
                        )
                      }
                      disabled={cleaning}
                      className="text-[#60A5FA] hover:underline disabled:opacity-40"
                    >
                      Select All Non-Empty
                    </button>
                    <span className="text-[#4B5563]">·</span>
                    <button
                      type="button"
                      onClick={() => setSelectedCategories([])}
                      disabled={cleaning || selectedCategories.length === 0}
                      className="text-[#9AA5B4] hover:text-[#E6EDF3] disabled:opacity-40"
                    >
                      Clear Selection
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
                  {summary.categories.map((cat) => {
                    const isSelected = selectedCategories.includes(cat.category);
                    const isEmpty = cat.fileCount === 0;
                    return (
                      <label
                        key={cat.category}
                        className={`flex items-start gap-3 rounded-md border p-3.5 transition-colors ${
                          isSelected
                            ? 'border-[#DC2626]/65 bg-[#DC2626]/10 cursor-pointer'
                            : isEmpty
                              ? 'border-[#222A36] bg-[#0B0D11]/60 opacity-65 cursor-not-allowed'
                              : 'border-[#222A36] bg-[#0B0D11] hover:border-[#374357] cursor-pointer'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={isSelected}
                          disabled={isEmpty || cleaning}
                          onChange={() => toggleCategory(cat.category)}
                          className="mt-0.5 h-4 w-4 shrink-0 accent-[#DC2626]"
                        />
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-xs font-semibold text-[#E6EDF3]">
                              {cat.label}
                            </span>
                            <span className="font-mono-tabular text-xs font-semibold text-[#E6EDF3]">
                              {formatStorageBytes(cat.estimatedFreedBytes)}
                            </span>
                          </div>
                          <p className="text-[11px] leading-relaxed text-[#9AA5B4]">
                            {cat.description}
                          </p>
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 pt-0.5 font-mono-tabular text-[11px] text-[#6C7787]">
                            <span>{cat.fileCount} file(s)</span>
                            <span>·</span>
                            <span>Occupied: {formatStorageBytes(cat.totalBytes)}</span>
                            {cat.sharedSkippedCount > 0 ? (
                              <>
                                <span>·</span>
                                <span className="text-[#F59E0B]">
                                  {cat.sharedSkippedCount} shared file(s) protected
                                </span>
                              </>
                            ) : null}
                          </div>
                        </div>
                      </label>
                    );
                  })}
                </div>
              </div>

              {/* Irreversible Warning & Selection Totals */}
              <div className="space-y-3 rounded-md border border-[#F59E0B]/35 bg-[#F59E0B]/5 p-4">
                <div className="flex items-start gap-2.5">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#F59E0B]" />
                  <div className="space-y-1 text-xs">
                    <div className="font-semibold text-[#FDE68A]">
                      Permanent Deletion — Cannot Be Undone
                    </div>
                    <p className="leading-relaxed text-[#D1D5DB]">
                      Selected files from Chapter {chapter.chapter_number} will be permanently
                      deleted from disk and{' '}
                      <strong className="text-[#E6EDF3]">
                        cannot be recovered through TypeBubbleX
                      </strong>
                      . Translated text, text box positions, fonts, styling, padding, chapter
                      records, and all other chapters will remain intact.
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#222A36] pt-3">
                  <div className="space-y-0.5 text-xs">
                    <div className="text-[#9AA5B4]">
                      Selected files:{' '}
                      <strong className="font-mono-tabular text-[#E6EDF3]">
                        {selectedStats.fileCount} file(s)
                      </strong>{' '}
                      across{' '}
                      <strong className="text-[#E6EDF3]">{selectedCategories.length}</strong>{' '}
                      categor{selectedCategories.length === 1 ? 'y' : 'ies'}
                    </div>
                    <div className="text-[#9AA5B4]">
                      Total storage occupied:{' '}
                      <strong className="font-mono-tabular text-[#E6EDF3]">
                        {formatStorageBytes(selectedStats.totalBytes)}
                      </strong>
                      <span className="mx-1.5 text-[#4B5563]">·</span>
                      Estimated space to be freed:{' '}
                      <strong className="font-mono-tabular text-[#FCA5A5]">
                        {formatStorageBytes(selectedStats.estimatedFreedBytes)}
                      </strong>
                      {selectedStats.sharedSkippedCount > 0 ? (
                        <span className="ml-1.5 text-[11px] text-[#F59E0B]">
                          ({selectedStats.sharedSkippedCount} shared/protected kept)
                        </span>
                      ) : null}
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <Button variant="secondary" size="sm" disabled={cleaning} onClick={handleClose}>
                      Close
                    </Button>
                    <Button
                      variant="danger"
                      size="sm"
                      disabled={
                        selectedCategories.length === 0 || selectedStats.fileCount === 0 || cleaning
                      }
                      onClick={handleProceedToConfirm}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      <span>
                        Clean Up Selected ({formatStorageBytes(selectedStats.estimatedFreedBytes)})
                      </span>
                    </Button>
                  </div>
                </div>
              </div>
            </>
          ) : loading ? (
            <div className="py-10 text-center text-xs text-[#9AA5B4]">
              Calculating chapter storage usage...
            </div>
          ) : (
            <div className="flex justify-end pt-2">
              <Button variant="secondary" size="sm" onClick={handleClose}>
                Close
              </Button>
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          <div className="rounded-md border border-[#DC2626]/45 bg-[#DC2626]/10 p-3.5 text-xs text-[#FCA5A5] space-y-2">
            <div className="flex items-center gap-2 font-semibold text-[#FECACA]">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>This action permanently deletes files and cannot be undone.</span>
            </div>
            <p className="leading-relaxed text-[#FCA5A5]">
              Selected image files from{' '}
              <strong className="text-[#FECACA]">{chapterLabel}</strong> will be permanently removed
              from disk and cannot be restored through Recover Assets or anywhere else in
              TypeBubbleX.
            </p>
          </div>

          <div className="rounded-md border border-[#222A36] bg-[#0B0D11] p-3 space-y-2 text-xs">
            <div className="font-medium text-[#E6EDF3]">
              Categories to be permanently removed from Chapter {chapter.chapter_number}:
            </div>
            <ul className="space-y-1.5 divide-y divide-[#222A36]">
              {selectedStats.items.map((item) => (
                <li
                  key={item.category}
                  className="flex items-center justify-between gap-3 pt-1.5 first:pt-0"
                >
                  <span className="text-[#D1D5DB]">{item.label}</span>
                  <span className="font-mono-tabular text-[#FCA5A5]">
                    {item.fileCount} file(s) · {formatStorageBytes(item.estimatedFreedBytes)}
                  </span>
                </li>
              ))}
            </ul>
            <div className="space-y-1 border-t border-[#222A36] pt-2">
              <div className="flex items-center justify-between text-[#9AA5B4]">
                <span>Selected files ({selectedStats.fileCount}) — total occupied</span>
                <span className="font-mono-tabular text-[#E6EDF3]">
                  {formatStorageBytes(selectedStats.totalBytes)}
                </span>
              </div>
              <div className="flex items-center justify-between font-semibold">
                <span className="text-[#E6EDF3]">Estimated space to be freed</span>
                <span className="font-mono-tabular text-[#FCA5A5]">
                  {formatStorageBytes(selectedStats.estimatedFreedBytes)}
                </span>
              </div>
            </div>
          </div>

          <div className="rounded-md border border-[#22C55E]/30 bg-[#22C55E]/5 px-3 py-2 text-[11px] text-[#BBF7D0]">
            Preserved safely: all translated text, text box positions, fonts, styling, 4-side
            padding settings, chapter/page records, covers, characters, locations, glossary, and all
            other chapters in this project.
          </div>

          <label className="flex items-start gap-2.5 rounded-md border border-[#2B3544] bg-[#0B0D11] p-3 text-xs text-[#E6EDF3] cursor-pointer">
            <input
              type="checkbox"
              checked={acknowledgedIrreversible}
              disabled={cleaning}
              onChange={(e) => setAcknowledgedIrreversible(e.target.checked)}
              className="mt-0.5 h-4 w-4 shrink-0 accent-[#DC2626]"
            />
            <span className="leading-snug">
              I understand that these selected files from{' '}
              <strong>Chapter {chapter.chapter_number}</strong> will be{' '}
              <strong>permanently deleted</strong> and cannot be recovered.
            </span>
          </label>

          <div className="flex items-center justify-between gap-3 border-t border-[#222A36] pt-3">
            <div className="flex items-center gap-2">
              <Button
                variant="secondary"
                size="sm"
                disabled={cleaning}
                onClick={() => {
                  setStep('select');
                  setAcknowledgedIrreversible(false);
                }}
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                <span>Back</span>
              </Button>
              <Button variant="ghost" size="sm" disabled={cleaning} onClick={handleClose}>
                Cancel
              </Button>
            </div>
            <Button
              variant="danger"
              size="sm"
              disabled={!acknowledgedIrreversible || cleaning}
              onClick={() => void handleExecuteCleanup()}
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>
                {cleaning ? 'Deleting Files...' : 'Permanently Delete Selected Files'}
              </span>
            </Button>
          </div>
        </div>
      )}
    </Modal>
  );
}
