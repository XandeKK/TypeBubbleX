import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  Columns2,
  FolderOpen,
  FolderPlus,
  MinusSquare,
  Search,
  Square,
  Star,
  Trash2,
  Type,
  Upload,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type {
  FontCategoryEntity,
  FontConflictStrategy,
  FontEntity,
  FontImportReport,
  FontUsageReport,
} from '../../../../shared/types/font.ts';
import {
  type FontFamilyGroup,
  getVariantDisplayLabel,
} from '../../../../shared/utils/fontFamilies.ts';
import { fontRegistry } from '../../editor/FontRegistry.ts';
import { useAutoDismissNotice } from '../../hooks/useAutoDismissNotice.ts';
import { dataService } from '../../services/httpDataService.ts';
import { Button } from '../ui/Button.tsx';
import { ConfirmDialog } from '../ui/ConfirmDialog.tsx';
import { NoticeBanner } from '../ui/NoticeBanner.tsx';

export interface AppliedFontSelection {
  fontFamily: string;
  fontDisplayName: string;
  variant?: FontEntity;
}

interface FontManagerViewProps {
  compact?: boolean;
  onSelectFontFamily?: (familyName: string) => void;
  onSelectFont?: (selection: AppliedFontSelection) => void;
}

const VALID_UPLOAD_EXT_RE = /\.(ttf|otf|woff|woff2|zip)$/i;
const UPLOAD_BATCH_SIZE = 60;

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function createEmptyReport(): FontImportReport {
  return {
    imported: [],
    replaced: [],
    skippedDuplicates: [],
    failed: [],
    ignoredUnsupported: [],
    summary: {
      totalScanned: 0,
      importedCount: 0,
      replacedCount: 0,
      duplicateCount: 0,
      failedCount: 0,
      ignoredCount: 0,
    },
  };
}

function mergeReports(target: FontImportReport, next: FontImportReport): FontImportReport {
  const imported = [...target.imported, ...next.imported];
  const replaced = [...target.replaced, ...next.replaced];
  const skippedDuplicates = [...target.skippedDuplicates, ...next.skippedDuplicates];
  const failed = [...target.failed, ...next.failed];
  const ignoredUnsupported = [...target.ignoredUnsupported, ...next.ignoredUnsupported];
  return {
    imported,
    replaced,
    skippedDuplicates,
    failed,
    ignoredUnsupported,
    summary: {
      totalScanned: target.summary.totalScanned + next.summary.totalScanned,
      importedCount: imported.length,
      replacedCount: replaced.length,
      duplicateCount: skippedDuplicates.length,
      failedCount: failed.length,
      ignoredCount: ignoredUnsupported.length,
    },
  };
}

export function FontManagerView({
  compact = false,
  onSelectFontFamily,
  onSelectFont,
}: FontManagerViewProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const zipInputRef = useRef<HTMLInputElement | null>(null);
  const registrySnapshot = useSyncExternalStore(fontRegistry.subscribe, fontRegistry.getSnapshot);

  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<{
    percent: number;
    label: string;
  } | null>(null);
  const [conflictStrategy, setConflictStrategy] = useState<FontConflictStrategy>('skip');
  const [isDragging, setIsDragging] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice, clearNotice] = useAutoDismissNotice();
  const [importReport, setImportReport] = useState<FontImportReport | null>(null);
  const [showReportDetails, setShowReportDetails] = useState(false);

  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategoryId, setSelectedCategoryId] = useState<string>('all');
  const [previewText, setPreviewText] = useState('WHOOSH!! Wait right there—what is that power?!');
  const [previewSize, setPreviewSize] = useState(26);
  const [compareMode, setCompareMode] = useState(false);
  const [compareIds, setCompareIds] = useState<string[]>([]);

  // Bulk selection state (stores FontEntity.id values)
  const [selectedFontIds, setSelectedFontIds] = useState<Set<string>>(new Set());

  // Expanded family cards (stores family.key)
  const [expandedFamilies, setExpandedFamilies] = useState<Set<string>>(new Set());
  // Active preview variant per family (stores family.key -> FontEntity.id)
  const [activeVariantByFamily, setActiveVariantByFamily] = useState<Record<string, string>>({});

  const [newCategoryName, setNewCategoryName] = useState('');
  const [creatingCat, setCreatingCat] = useState(false);

  // Safe delete dialog state (unified for single font, whole family, or bulk selection)
  const [pendingDeleteIds, setPendingDeleteIds] = useState<string[] | null>(null);
  const [pendingDeleteLabel, setPendingDeleteLabel] = useState<string>('');
  const [deleteUsageReport, setDeleteUsageReport] = useState<FontUsageReport | null>(null);
  const [checkingUsage, setCheckingUsage] = useState(false);

  const [categoryToDelete, setCategoryToDelete] = useState<FontCategoryEntity | null>(null);
  const [busyAction, setBusyAction] = useState(false);

  // Set non-standard folder selection attributes safely on mount
  useEffect(() => {
    const el = folderInputRef.current;
    if (el) {
      el.setAttribute('webkitdirectory', '');
      el.setAttribute('directory', '');
    }
  }, []);

  const loadLibrary = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const payload = await dataService.fonts.list();
      fontRegistry.syncFromLibrary(payload, dataService.getFontUrl);
      // Clean up stale selection / compare IDs that no longer exist
      const validIds = new Set(payload.fonts.map((f) => f.id));
      setSelectedFontIds((prev) => {
        if (prev.size === 0) return prev;
        const next = new Set<string>();
        for (const id of prev) {
          if (validIds.has(id)) next.add(id);
        }
        return next.size === prev.size ? prev : next;
      });
      setCompareIds((prev) => prev.filter((id) => validIds.has(id)));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load font library.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadLibrary();
  }, [loadLibrary]);

  const handleImportFiles = async (rawFiles: File[], sourceKind: 'files' | 'folder' | 'zip') => {
    if (rawFiles.length === 0) return;

    const candidateFiles: File[] = [];
    const clientIgnored: FontImportReport['ignoredUnsupported'] = [];

    for (const file of rawFiles) {
      const relName =
        (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
      const base = file.name;
      if (
        base === '.DS_Store' ||
        base === 'Thumbs.db' ||
        base.startsWith('._') ||
        relName.includes('__MACOSX/')
      ) {
        clientIgnored.push({
          sourceName: relName,
          reason: 'System metadata file skipped.',
        });
        continue;
      }

      if (!VALID_UPLOAD_EXT_RE.test(file.name)) {
        clientIgnored.push({
          sourceName: relName,
          reason: 'Unsupported file type (expected .ttf, .otf, .woff, .woff2, or .zip).',
        });
        continue;
      }

      candidateFiles.push(file);
    }

    if (candidateFiles.length === 0) {
      setImportReport({
        imported: [],
        replaced: [],
        skippedDuplicates: [],
        failed: [],
        ignoredUnsupported: clientIgnored,
        summary: {
          totalScanned: clientIgnored.length,
          importedCount: 0,
          replacedCount: 0,
          duplicateCount: 0,
          failedCount: 0,
          ignoredCount: clientIgnored.length,
        },
      });
      setShowReportDetails(true);
      setError(
        sourceKind === 'zip'
          ? 'No .zip archives selected.'
          : 'No supported font files (.ttf, .otf, .woff, .woff2) or .zip archives found in selection.'
      );
      return;
    }

    setUploading(true);
    setError(null);
    setNotice(null);
    setImportReport(null);
    setShowReportDetails(false);

    const targetCategory =
      selectedCategoryId !== 'all' && selectedCategoryId !== 'favorites'
        ? selectedCategoryId
        : null;

    let combined = createEmptyReport();
    combined.ignoredUnsupported = [...clientIgnored];
    combined.summary.ignoredCount = clientIgnored.length;
    combined.summary.totalScanned = clientIgnored.length;

    const totalBatches = Math.ceil(candidateFiles.length / UPLOAD_BATCH_SIZE);

    try {
      for (let batchIdx = 0; batchIdx < totalBatches; batchIdx++) {
        const start = batchIdx * UPLOAD_BATCH_SIZE;
        const batch = candidateFiles.slice(start, start + UPLOAD_BATCH_SIZE);
        const batchPrefix = totalBatches > 1 ? `Batch ${batchIdx + 1}/${totalBatches} · ` : '';

        setUploadProgress({
          percent: Math.round((batchIdx / totalBatches) * 100),
          label: `${batchPrefix}Uploading ${batch.length} file${batch.length === 1 ? '' : 's'}...`,
        });

        const report = await dataService.fonts.importFiles(batch, {
          categoryId: targetCategory,
          conflictStrategy,
          onProgress: (batchPercent) => {
            const batchFraction = Math.max(0, Math.min(1, batchPercent / 100));
            const overallPercent = Math.min(
              99,
              Math.round(((batchIdx + batchFraction) / totalBatches) * 100)
            );
            setUploadProgress({
              percent: overallPercent,
              label:
                batchPercent >= 100
                  ? `${batchPrefix}Validating & extracting OpenType metadata...`
                  : `${batchPrefix}Uploading (${Math.round(batchPercent)}%)...`,
            });
          },
        });

        combined = mergeReports(combined, report);
      }

      setUploadProgress({ percent: 100, label: 'Syncing font library...' });
      await loadLibrary();
      setImportReport(combined);
      if (
        combined.failed.length > 0 ||
        combined.skippedDuplicates.length > 0 ||
        combined.ignoredUnsupported.length > 0
      ) {
        setShowReportDetails(combined.failed.length > 0);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to import font files.');
      if (
        combined.imported.length > 0 ||
        combined.replaced.length > 0 ||
        combined.skippedDuplicates.length > 0
      ) {
        setImportReport(combined);
        await loadLibrary();
      }
    } finally {
      setUploading(false);
      setUploadProgress(null);
    }
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    if (uploading) return;
    const dropped = Array.from(e.dataTransfer.files ?? []);
    if (dropped.length > 0) {
      void handleImportFiles(dropped, 'files');
    }
  };

  const handleCreateCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newCategoryName.trim();
    if (!trimmed) return;
    setCreatingCat(true);
    setError(null);
    try {
      const created = await dataService.fonts.createCategory(trimmed);
      setNewCategoryName('');
      setSelectedCategoryId(created.id);
      await loadLibrary();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create font category.');
    } finally {
      setCreatingCat(false);
    }
  };

  const handleUpdateFont = async (
    fontId: string,
    patch: Parameters<typeof dataService.fonts.update>[1]
  ) => {
    setError(null);
    try {
      await dataService.fonts.update(fontId, patch);
      const payload = await dataService.fonts.list();
      fontRegistry.syncFromLibrary(payload, dataService.getFontUrl);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update font metadata.');
    }
  };

  const handleUpdateFamilyFonts = async (
    family: FontFamilyGroup,
    patch: Parameters<typeof dataService.fonts.update>[1]
  ) => {
    setError(null);
    try {
      await Promise.all(family.variants.map((v) => dataService.fonts.update(v.id, patch)));
      const payload = await dataService.fonts.list();
      fontRegistry.syncFromLibrary(payload, dataService.getFontUrl);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update font family metadata.');
    }
  };

  const requestDeleteFonts = async (fontIds: string[], label: string) => {
    const uniqueIds = Array.from(new Set(fontIds));
    if (uniqueIds.length === 0) return;

    setPendingDeleteIds(uniqueIds);
    setPendingDeleteLabel(label);
    setDeleteUsageReport(null);
    setCheckingUsage(true);
    setError(null);

    try {
      const report = await dataService.fonts.getUsage(uniqueIds);
      setDeleteUsageReport(report);
    } catch (err) {
      setError(
        err instanceof Error
          ? `Could not verify font usage: ${err.message}`
          : 'Could not verify font usage before deletion.'
      );
    } finally {
      setCheckingUsage(false);
    }
  };

  const handleConfirmDeleteFonts = async () => {
    if (!pendingDeleteIds || pendingDeleteIds.length === 0) return;
    setBusyAction(true);
    setError(null);
    setNotice(null);

    try {
      const result = await dataService.fonts.bulkDelete(pendingDeleteIds);
      const deletedSet = new Set(result.deletedIds);

      setSelectedFontIds((prev) => {
        const next = new Set(prev);
        for (const id of deletedSet) next.delete(id);
        return next;
      });
      setCompareIds((prev) => prev.filter((id) => !deletedSet.has(id)));
      setPendingDeleteIds(null);
      setDeleteUsageReport(null);

      await loadLibrary();

      if (result.failed.length === 0) {
        setNotice(
          `Deleted ${result.deletedIds.length} font file${result.deletedIds.length === 1 ? '' : 's'} from local library.`
        );
      } else {
        setNotice(
          `Deleted ${result.deletedIds.length} font file${result.deletedIds.length === 1 ? '' : 's'}.`
        );
        setError(
          `${result.failed.length} font file${result.failed.length === 1 ? '' : 's'} could not be deleted: ${result.failed
            .map((f) => `${f.fontId} (${f.reason})`)
            .join(', ')}`
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete selected fonts.');
    } finally {
      setBusyAction(false);
    }
  };

  const handleConfirmDeleteCategory = async () => {
    if (!categoryToDelete) return;
    setBusyAction(true);
    try {
      await dataService.fonts.deleteCategory(categoryToDelete.id);
      if (selectedCategoryId === categoryToDelete.id) {
        setSelectedCategoryId('all');
      }
      setCategoryToDelete(null);
      await loadLibrary();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete category.');
    } finally {
      setBusyAction(false);
    }
  };

  const toggleCompareId = (fontId: string) => {
    setCompareIds((prev) =>
      prev.includes(fontId) ? prev.filter((id) => id !== fontId) : [...prev, fontId]
    );
  };

  const toggleFontSelected = (fontId: string) => {
    setSelectedFontIds((prev) => {
      const next = new Set(prev);
      if (next.has(fontId)) next.delete(fontId);
      else next.add(fontId);
      return next;
    });
  };

  const toggleFamilySelected = (family: FontFamilyGroup) => {
    setSelectedFontIds((prev) => {
      const next = new Set(prev);
      const allSelected = family.variants.every((v) => next.has(v.id));
      if (allSelected) {
        for (const v of family.variants) next.delete(v.id);
      } else {
        for (const v of family.variants) next.add(v.id);
      }
      return next;
    });
  };

  const toggleFamilyExpanded = (familyKey: string) => {
    setExpandedFamilies((prev) => {
      const next = new Set(prev);
      if (next.has(familyKey)) next.delete(familyKey);
      else next.add(familyKey);
      return next;
    });
  };

  const handleApplySelection = (family: FontFamilyGroup, variant: FontEntity) => {
    if (onSelectFont) {
      onSelectFont({
        fontFamily: family.familyName,
        fontDisplayName: family.displayLabel,
        variant,
      });
    } else if (onSelectFontFamily) {
      onSelectFontFamily(family.familyName);
    }
  };

  const filteredFamilies = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return registrySnapshot.families.filter((family) => {
      if (selectedCategoryId === 'favorites' && !family.isFavorite) {
        return false;
      }
      if (
        selectedCategoryId !== 'all' &&
        selectedCategoryId !== 'favorites' &&
        !family.variants.some((v) => v.category_id === selectedCategoryId)
      ) {
        return false;
      }
      if (!q) return true;
      if (
        family.familyName.toLowerCase().includes(q) ||
        family.displayLabel.toLowerCase().includes(q) ||
        family.aliases.some((a) => a.toLowerCase().includes(q))
      ) {
        return true;
      }
      return family.variants.some(
        (v) =>
          v.display_name.toLowerCase().includes(q) ||
          v.alias.toLowerCase().includes(q) ||
          v.subfamily_name.toLowerCase().includes(q) ||
          v.file_name.toLowerCase().includes(q) ||
          v.notes.toLowerCase().includes(q)
      );
    });
  }, [registrySnapshot.families, selectedCategoryId, searchQuery]);

  const visibleFontIds = useMemo(
    () => filteredFamilies.flatMap((fam) => fam.variants.map((v) => v.id)),
    [filteredFamilies]
  );

  const allVisibleSelected =
    visibleFontIds.length > 0 && visibleFontIds.every((id) => selectedFontIds.has(id));

  const comparedFonts = useMemo(
    () => registrySnapshot.fonts.filter((f) => compareIds.includes(f.id)),
    [registrySnapshot.fonts, compareIds]
  );

  const selectedCount = selectedFontIds.size;
  const favoriteFamilyCount = useMemo(
    () => registrySnapshot.families.filter((f) => f.isFavorite).length,
    [registrySnapshot.families]
  );

  return (
    <div
      className={compact ? 'space-y-4' : 'mx-auto max-w-6xl space-y-5'}
      onDragOver={(e) => {
        e.preventDefault();
        if (!isDragging) setIsDragging(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setIsDragging(false);
      }}
      onDrop={handleDrop}
    >
      {/* Hidden inputs for Individual Files, Folder Selection, and ZIP Archives */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept=".ttf,.otf,.woff,.woff2,.zip"
        className="hidden"
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            void handleImportFiles(Array.from(e.target.files), 'files');
          }
          e.target.value = '';
        }}
      />
      <input
        ref={folderInputRef}
        type="file"
        multiple
        className="hidden"
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            void handleImportFiles(Array.from(e.target.files), 'folder');
          }
          e.target.value = '';
        }}
      />
      <input
        ref={zipInputRef}
        type="file"
        multiple
        accept=".zip,application/zip"
        className="hidden"
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            void handleImportFiles(Array.from(e.target.files), 'zip');
          }
          e.target.value = '';
        }}
      />

      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1
            className={
              compact
                ? 'text-base font-semibold text-[#E6EDF3]'
                : 'font-display text-xl font-semibold text-[#E6EDF3]'
            }
          >
            Font Manager
          </h1>
          <p className="mt-0.5 text-xs text-[#9AA5B4]">
            {registrySnapshot.families.length}{' '}
            {registrySnapshot.families.length === 1 ? 'family' : 'families'} ·{' '}
            {registrySnapshot.fonts.length}{' '}
            {registrySnapshot.fonts.length === 1 ? 'variant file' : 'variant files'} installed
            locally. Import individual fonts, folders, or ZIP archives.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            variant={compareMode ? 'primary' : 'secondary'}
            size="sm"
            onClick={() => setCompareMode((v) => !v)}
          >
            <Columns2 className="h-3.5 w-3.5" />
            <span>Compare ({compareIds.length})</span>
          </Button>
          <Button
            variant="secondary"
            size="sm"
            disabled={uploading}
            onClick={() => folderInputRef.current?.click()}
            title="Import all font files from a folder and its subfolders"
          >
            <FolderOpen className="h-3.5 w-3.5" />
            <span>Import Folder</span>
          </Button>
          <Button
            variant="secondary"
            size="sm"
            disabled={uploading}
            onClick={() => zipInputRef.current?.click()}
            title="Extract and import fonts from one or more ZIP archives"
          >
            <Archive className="h-3.5 w-3.5" />
            <span>Import ZIP</span>
          </Button>
          <Button
            variant="primary"
            size="sm"
            disabled={uploading}
            onClick={() => fileInputRef.current?.click()}
          >
            <Upload className="h-3.5 w-3.5" />
            <span>{uploading ? 'Importing...' : 'Import Fonts'}</span>
          </Button>
        </div>
      </div>

      {/* Dropzone & Conflict Strategy Strip */}
      <div
        className={`flex flex-wrap items-center justify-between gap-3 rounded-lg border border-dashed px-3 py-2 text-xs transition-colors ${
          isDragging
            ? 'border-[#3B82F6] bg-[#3B82F6]/10 text-[#93C5FD]'
            : 'border-[#2B3544] bg-[#12161D]/70 text-[#9AA5B4]'
        }`}
      >
        <div className="flex items-center gap-2">
          <Upload className="h-3.5 w-3.5 text-[#6C7787]" />
          <span>
            {isDragging
              ? 'Drop font files or ZIP archives to import...'
              : 'Drag & drop .ttf, .otf, .woff, .woff2, or .zip archives anywhere here.'}
          </span>
        </div>

        <div className="flex items-center gap-2">
          <label htmlFor="font-conflict-strategy" className="text-[11px] text-[#6C7787]">
            Duplicates:
          </label>
          <select
            id="font-conflict-strategy"
            value={conflictStrategy}
            disabled={uploading}
            onChange={(e) => setConflictStrategy(e.target.value as FontConflictStrategy)}
            className="h-7 rounded border border-[#2B3544] bg-[#0B0D11] px-2 text-xs text-[#E6EDF3]"
          >
            <option value="skip">Skip duplicates (Safe)</option>
            <option value="keep_both">Keep both copies</option>
            <option value="replace">Replace existing file</option>
          </select>
        </div>
      </div>

      {/* Upload / Extraction Progress Bar */}
      {uploadProgress ? (
        <div className="rounded-lg border border-[#3B82F6]/40 bg-[#12161D] p-3 space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <span className="font-medium text-[#E6EDF3]">{uploadProgress.label}</span>
            <span className="font-mono-tabular text-[#93C5FD]">{uploadProgress.percent}%</span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#0B0D11]">
            <div
              className="h-full bg-[#3B82F6] transition-all duration-150"
              style={{ width: `${uploadProgress.percent}%` }}
            />
          </div>
        </div>
      ) : null}

      {/* Detailed Import Report */}
      {importReport ? (
        <div className="rounded-lg border border-[#2B3544] bg-[#12161D] p-3 space-y-2 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-3">
              <span className="inline-flex items-center gap-1.5 font-semibold text-[#E6EDF3]">
                <CheckCircle2 className="h-4 w-4 text-[#22C55E]" />
                Import Complete
              </span>
              <span className="font-mono-tabular text-[#86EFAC]">
                {importReport.imported.length} imported
              </span>
              {importReport.replaced.length > 0 ? (
                <span className="font-mono-tabular text-[#93C5FD]">
                  {importReport.replaced.length} replaced
                </span>
              ) : null}
              {importReport.skippedDuplicates.length > 0 ? (
                <span className="font-mono-tabular text-[#FDE68A]">
                  {importReport.skippedDuplicates.length} duplicate
                  {importReport.skippedDuplicates.length === 1 ? '' : 's'} skipped
                </span>
              ) : null}
              {importReport.ignoredUnsupported.length > 0 ? (
                <span className="font-mono-tabular text-[#9AA5B4]">
                  {importReport.ignoredUnsupported.length} ignored
                </span>
              ) : null}
              {importReport.failed.length > 0 ? (
                <span className="font-mono-tabular text-[#FCA5A5]">
                  {importReport.failed.length} failed
                </span>
              ) : null}
            </div>

            <div className="flex items-center gap-2">
              {importReport.skippedDuplicates.length > 0 ||
              importReport.ignoredUnsupported.length > 0 ||
              importReport.failed.length > 0 ? (
                <button
                  type="button"
                  onClick={() => setShowReportDetails((v) => !v)}
                  className="text-[11px] text-[#60A5FA] hover:text-[#93C5FD]"
                >
                  {showReportDetails ? 'Hide details' : 'View details'}
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => setImportReport(null)}
                aria-label="Dismiss import report"
                className="text-[#6C7787] hover:text-[#E6EDF3]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {showReportDetails ? (
            <div className="max-h-44 space-y-1.5 overflow-y-auto border-t border-[#222A36] pt-2 text-[11px]">
              {importReport.failed.map((item, idx) => (
                <div key={`fail-${idx}`} className="flex items-start gap-2 text-[#FCA5A5]">
                  <span className="shrink-0 font-semibold uppercase">Failed</span>
                  <span className="truncate font-mono-tabular text-[#E6EDF3]">{item.sourceName}</span>
                  <span className="text-[#FCA5A5]/90">— {item.reason}</span>
                </div>
              ))}
              {importReport.skippedDuplicates.map((item, idx) => (
                <div key={`skip-${idx}`} className="flex items-start gap-2 text-[#FDE68A]">
                  <span className="shrink-0 font-semibold uppercase">Skipped</span>
                  <span className="truncate font-mono-tabular text-[#E6EDF3]">{item.sourceName}</span>
                  <span className="text-[#9AA5B4]">— {item.reason}</span>
                </div>
              ))}
              {importReport.ignoredUnsupported.map((item, idx) => (
                <div key={`ign-${idx}`} className="flex items-start gap-2 text-[#9AA5B4]">
                  <span className="shrink-0 font-semibold uppercase">Ignored</span>
                  <span className="truncate font-mono-tabular text-[#CBD5E1]">{item.sourceName}</span>
                  <span>— {item.reason}</span>
                </div>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}

      <NoticeBanner variant="error" message={error} onDismiss={() => setError(null)} />
      <NoticeBanner message={notice} onDismiss={clearNotice} />

      {/* Search + Live Preview Controls */}
      <div className="grid gap-3 rounded-lg border border-[#222A36] bg-[#12161D] p-3 lg:grid-cols-12">
        <div className="lg:col-span-4">
          <label className="block text-[11px] font-medium text-[#9AA5B4]">Search Font Families</label>
          <div className="relative mt-1">
            <Search className="pointer-events-none absolute top-2 left-2.5 h-3.5 w-3.5 text-[#6C7787]" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search family, alias, style, file, notes..."
              className="h-8 w-full rounded border border-[#2B3544] bg-[#0B0D11] pr-2.5 pl-8 text-xs text-[#E6EDF3] placeholder:text-[#6C7787] focus:border-[#3B82F6] focus:outline-none"
            />
          </div>
        </div>

        <div className="lg:col-span-5">
          <label className="block text-[11px] font-medium text-[#9AA5B4]">Live Specimen Text</label>
          <input
            type="text"
            value={previewText}
            onChange={(e) => setPreviewText(e.target.value)}
            placeholder="Type dialogue or SFX to preview across font families..."
            className="mt-1 h-8 w-full rounded border border-[#2B3544] bg-[#0B0D11] px-2.5 text-xs text-[#E6EDF3] focus:border-[#3B82F6] focus:outline-none"
          />
        </div>

        <div className="lg:col-span-3">
          <div className="flex items-center justify-between text-[11px] font-medium text-[#9AA5B4]">
            <span>Preview Size</span>
            <span className="font-mono-tabular text-[#E6EDF3]">{previewSize}px</span>
          </div>
          <input
            type="range"
            min={14}
            max={60}
            value={previewSize}
            onChange={(e) => setPreviewSize(Number(e.target.value))}
            className="mt-2.5 w-full accent-[#3B82F6]"
          />
        </div>
      </div>

      {/* Category Filter + New Category Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setSelectedCategoryId('all')}
            className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
              selectedCategoryId === 'all'
                ? 'bg-[#3B82F6] text-white'
                : 'border border-[#222A36] bg-[#12161D] text-[#9AA5B4] hover:text-[#E6EDF3]'
            }`}
          >
            All ({registrySnapshot.families.length})
          </button>
          <button
            type="button"
            onClick={() => setSelectedCategoryId('favorites')}
            className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
              selectedCategoryId === 'favorites'
                ? 'bg-[#F59E0B] text-[#0B0D11]'
                : 'border border-[#222A36] bg-[#12161D] text-[#9AA5B4] hover:text-[#E6EDF3]'
            }`}
          >
            <Star className="h-3 w-3" />
            <span>Favorites ({favoriteFamilyCount})</span>
          </button>

          {registrySnapshot.categories.map((cat) => (
            <div key={cat.id} className="inline-flex items-center">
              <button
                type="button"
                onClick={() => setSelectedCategoryId(cat.id)}
                className={`rounded-l-md px-2.5 py-1 text-xs font-medium transition-colors ${
                  selectedCategoryId === cat.id
                    ? 'bg-[#3B82F6] text-white'
                    : 'border border-[#222A36] bg-[#12161D] text-[#9AA5B4] hover:text-[#E6EDF3]'
                }`}
              >
                {cat.name}
              </button>
              <button
                type="button"
                onClick={() => setCategoryToDelete(cat)}
                title={`Delete ${cat.name}`}
                aria-label={`Delete category ${cat.name}`}
                className="rounded-r-md border border-l-0 border-[#222A36] bg-[#12161D] px-1.5 py-1 text-xs text-[#6C7787] hover:bg-[#DC2626]/20 hover:text-[#FCA5A5]"
              >
                ×
              </button>
            </div>
          ))}
        </div>

        <form onSubmit={(e) => void handleCreateCategory(e)} className="flex items-center gap-1.5">
          <input
            type="text"
            value={newCategoryName}
            onChange={(e) => setNewCategoryName(e.target.value)}
            placeholder="New category..."
            className="h-7 w-36 rounded border border-[#2B3544] bg-[#0B0D11] px-2 text-xs text-[#E6EDF3] placeholder:text-[#6C7787] focus:border-[#3B82F6] focus:outline-none"
          />
          <Button type="submit" variant="secondary" size="sm" disabled={creatingCat}>
            <FolderPlus className="h-3.5 w-3.5" />
            <span>Add</span>
          </Button>
        </form>
      </div>

      {/* Bulk Selection Action Bar */}
      {filteredFamilies.length > 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#222A36] bg-[#12161D] px-3 py-2 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                if (allVisibleSelected) {
                  setSelectedFontIds((prev) => {
                    const next = new Set(prev);
                    for (const id of visibleFontIds) next.delete(id);
                    return next;
                  });
                } else {
                  setSelectedFontIds((prev) => {
                    const next = new Set(prev);
                    for (const id of visibleFontIds) next.add(id);
                    return next;
                  });
                }
              }}
              className="inline-flex items-center gap-1.5 rounded border border-[#2B3544] bg-[#0B0D11] px-2 py-1 text-[11px] font-medium text-[#E6EDF3] hover:border-[#3B82F6]"
            >
              {allVisibleSelected ? (
                <CheckSquare className="h-3.5 w-3.5 text-[#3B82F6]" />
              ) : (
                <Square className="h-3.5 w-3.5 text-[#6C7787]" />
              )}
              <span>{allVisibleSelected ? 'Deselect Visible' : 'Select All'}</span>
            </button>

            {selectedCount > 0 ? (
              <button
                type="button"
                onClick={() => setSelectedFontIds(new Set())}
                className="text-[11px] text-[#9AA5B4] hover:text-[#E6EDF3]"
              >
                Clear Selection
              </button>
            ) : null}

            <span className="font-mono-tabular text-[11px] text-[#9AA5B4]">
              {selectedCount > 0
                ? `${selectedCount} font file${selectedCount === 1 ? '' : 's'} selected`
                : `Showing ${filteredFamilies.length} ${
                    filteredFamilies.length === 1 ? 'family' : 'families'
                  } (${visibleFontIds.length} ${visibleFontIds.length === 1 ? 'file' : 'files'})`}
            </span>
          </div>

          {selectedCount > 0 ? (
            <Button
              variant="danger"
              size="sm"
              disabled={busyAction}
              onClick={() =>
                void requestDeleteFonts(
                  Array.from(selectedFontIds),
                  `${selectedCount} selected font file${selectedCount === 1 ? '' : 's'}`
                )
              }
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>Delete Selected ({selectedCount})</span>
            </Button>
          ) : null}
        </div>
      ) : null}

      {/* Compare Fonts Grid */}
      {compareMode ? (
        <div className="space-y-3 rounded-lg border border-[#3B82F6]/40 bg-[#12161D] p-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-[#E6EDF3]">
              Side-by-Side Comparison ({comparedFonts.length} selected)
            </span>
            {comparedFonts.length > 0 ? (
              <button
                type="button"
                onClick={() => setCompareIds([])}
                className="text-[11px] text-[#9AA5B4] hover:text-[#E6EDF3]"
              >
                Clear comparison
              </button>
            ) : null}
          </div>

          {comparedFonts.length === 0 ? (
            <p className="text-xs text-[#9AA5B4]">
              Click Compare on two or more font families or variants below to inspect them side by side.
            </p>
          ) : (
            <div className="grid gap-3 md:grid-cols-2">
              {comparedFonts.map((font) => {
                const familyGroup = registrySnapshot.families.find((g) =>
                  g.variants.some((v) => v.id === font.id)
                );
                return (
                  <div
                    key={font.id}
                    className="space-y-2 rounded-md border border-[#2B3544] bg-[#0B0D11] p-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="truncate text-xs font-semibold text-[#E6EDF3]">
                          {font.alias
                            ? `${font.alias} (${font.metadata_family_name || font.display_name})`
                            : font.metadata_family_name || font.display_name}
                        </div>
                        <div className="font-mono-tabular text-[10px] text-[#6C7787]">
                          {getVariantDisplayLabel(font)} · {font.weight_value} ·{' '}
                          {font.format.toUpperCase()}
                        </div>
                      </div>
                      {onSelectFont || onSelectFontFamily ? (
                        <Button
                          variant="primary"
                          size="sm"
                          onClick={() =>
                            familyGroup
                              ? handleApplySelection(familyGroup, font)
                              : onSelectFontFamily?.(font.family_name)
                          }
                        >
                          Apply Font
                        </Button>
                      ) : null}
                    </div>
                    <div
                      style={{
                        fontFamily: `"${font.family_name}", "DM Sans", sans-serif`,
                        fontWeight: 400,
                        fontStyle: 'normal',
                        fontSize: `${previewSize}px`,
                      }}
                      className="min-h-[60px] break-words rounded border border-[#222A36] bg-[#12161D] p-2.5 leading-snug text-[#E6EDF3]"
                    >
                      {previewText || font.display_name}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : null}

      {/* Family-Grouped Font List */}
      {loading ? (
        <div className="rounded-lg border border-[#222A36] bg-[#12161D] p-6 text-center text-xs text-[#9AA5B4]">
          Loading local font library...
        </div>
      ) : filteredFamilies.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-[#222A36] bg-[#12161D] px-6 py-10 text-center">
          <Type className="mb-3 h-8 w-8 text-[#6C7787]" />
          <div className="text-sm font-medium text-[#E6EDF3]">
            {registrySnapshot.fonts.length === 0
              ? 'No custom fonts imported yet'
              : 'No font families match your filter'}
          </div>
          <p className="mt-1 max-w-md text-xs text-[#9AA5B4]">
            Import .ttf, .otf, .woff, or .woff2 fonts individually, select an entire folder, or drop
            a ZIP archive. Variants in the same typeface are grouped automatically.
          </p>
          <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
            <Button variant="primary" size="sm" onClick={() => fileInputRef.current?.click()}>
              <Upload className="h-3.5 w-3.5" />
              <span>Import Fonts</span>
            </Button>
            <Button variant="secondary" size="sm" onClick={() => folderInputRef.current?.click()}>
              <FolderOpen className="h-3.5 w-3.5" />
              <span>Import Folder</span>
            </Button>
            <Button variant="secondary" size="sm" onClick={() => zipInputRef.current?.click()}>
              <Archive className="h-3.5 w-3.5" />
              <span>Import ZIP</span>
            </Button>
          </div>
        </div>
      ) : (
        <div className="space-y-2.5">
          {filteredFamilies.map((family) => {
            const activeVariant =
              family.variants.find((v) => v.id === activeVariantByFamily[family.familyKey]) ??
              family.defaultVariant;
            const isExpanded = expandedFamilies.has(family.familyKey);

            return (
              <FontFamilyCard
                key={family.familyKey}
                family={family}
                activeVariant={activeVariant}
                categories={registrySnapshot.categories}
                previewText={previewText}
                previewSize={previewSize}
                selectedFontIds={selectedFontIds}
                compareIds={compareIds}
                isExpanded={isExpanded}
                onSelectActiveVariant={(variantId) =>
                  setActiveVariantByFamily((prev) => ({ ...prev, [family.familyKey]: variantId }))
                }
                onToggleExpanded={() => toggleFamilyExpanded(family.familyKey)}
                onToggleFamilySelected={() => toggleFamilySelected(family)}
                onToggleVariantSelected={toggleFontSelected}
                onToggleCompare={toggleCompareId}
                onUpdateFamily={(patch) => void handleUpdateFamilyFonts(family, patch)}
                onUpdateVariant={(fontId, patch) => void handleUpdateFont(fontId, patch)}
                onDeleteFamily={() =>
                  void requestDeleteFonts(
                    family.variants.map((v) => v.id),
                    family.variants.length > 1
                      ? `font family "${family.familyName}" (${family.variants.length} variant files)`
                      : `font "${family.familyName}"`
                  )
                }
                onDeleteVariant={(variant) =>
                  void requestDeleteFonts(
                    [variant.id],
                    `"${family.familyName} — ${getVariantDisplayLabel(variant)}"`
                  )
                }
                onUseFont={
                  onSelectFont || onSelectFontFamily
                    ? (variant) => handleApplySelection(family, variant)
                    : undefined
                }
              />
            );
          })}
        </div>
      )}

      {/* Usage-Aware Single & Bulk Delete Confirmation Dialog */}
      {pendingDeleteIds ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="font-delete-dialog-title"
        >
          <div className="w-full max-w-lg rounded-lg border border-[#2B3544] bg-[#12161D] p-5 shadow-2xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2
                  id="font-delete-dialog-title"
                  className="text-sm font-semibold text-[#E6EDF3]"
                >
                  {pendingDeleteIds.length > 1
                    ? `Delete ${pendingDeleteIds.length} Font Files`
                    : 'Delete Font'}
                </h2>
                <p className="mt-1 text-xs text-[#9AA5B4]">
                  Remove {pendingDeleteLabel} from local disk storage and the font library?
                </p>
              </div>
              <button
                type="button"
                disabled={busyAction}
                onClick={() => {
                  setPendingDeleteIds(null);
                  setDeleteUsageReport(null);
                }}
                aria-label="Close delete confirmation"
                className="text-[#6C7787] hover:text-[#E6EDF3]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-3">
              {checkingUsage ? (
                <div className="rounded border border-[#222A36] bg-[#0B0D11] px-3 py-2 text-xs text-[#9AA5B4]">
                  Checking whether existing documents reference{' '}
                  {pendingDeleteIds.length > 1 ? 'these fonts' : 'this font'}...
                </div>
              ) : deleteUsageReport && deleteUsageReport.totalAffectedLayers > 0 ? (
                <div className="space-y-2 rounded-md border border-[#F59E0B]/40 bg-[#F59E0B]/10 p-3 text-xs">
                  <div className="flex items-start gap-2 text-[#FDE68A]">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#F59E0B]" />
                    <div className="space-y-1">
                      <div className="font-semibold">
                        In use by {deleteUsageReport.totalAffectedDocuments}{' '}
                        {deleteUsageReport.totalAffectedDocuments === 1 ? 'page' : 'pages'} (
                        {deleteUsageReport.totalAffectedLayers}{' '}
                        {deleteUsageReport.totalAffectedLayers === 1 ? 'text layer' : 'text layers'})
                      </div>
                      <p className="text-[11px] leading-relaxed text-[#FDE68A]/85">
                        Deleting will not overwrite existing text documents. Original font
                        references will be preserved and temporarily displayed using a fallback font
                        until reinstalled or replaced inside the editor.
                      </p>
                    </div>
                  </div>

                  <div className="max-h-32 space-y-1.5 overflow-y-auto border-t border-[#F59E0B]/25 pt-2 text-[11px]">
                    {Object.values(deleteUsageReport.usageByFontId).map((usage) => (
                      <div key={usage.fontId} className="space-y-0.5">
                        <div className="font-medium text-[#E6EDF3]">
                          {usage.familyName} — {usage.displayName} ({usage.layerCount}{' '}
                          {usage.layerCount === 1 ? 'layer' : 'layers'} in {usage.documentCount}{' '}
                          {usage.documentCount === 1 ? 'page' : 'pages'})
                        </div>
                        {usage.projectTitles.length > 0 ? (
                          <div className="pl-2 text-[#CBD5E1]">
                            Works: {usage.projectTitles.slice(0, 4).join(', ')}
                            {usage.projectTitles.length > 4
                              ? ` + ${usage.projectTitles.length - 4} more`
                              : ''}
                          </div>
                        ) : null}
                      </div>
                    ))}
                  </div>
                </div>
              ) : deleteUsageReport ? (
                <div className="rounded border border-[#222A36] bg-[#0B0D11] px-3 py-2 text-xs text-[#9AA5B4]">
                  No existing text documents currently reference{' '}
                  {pendingDeleteIds.length > 1 ? 'these font files' : 'this font file'}.
                </div>
              ) : null}
            </div>

            <div className="mt-4 flex items-center justify-end gap-2">
              <Button
                variant="secondary"
                size="sm"
                disabled={busyAction}
                onClick={() => {
                  setPendingDeleteIds(null);
                  setDeleteUsageReport(null);
                }}
              >
                Cancel
              </Button>
              <Button
                variant="danger"
                size="sm"
                disabled={busyAction || checkingUsage}
                onClick={() => void handleConfirmDeleteFonts()}
              >
                {busyAction
                  ? 'Deleting...'
                  : pendingDeleteIds.length > 1
                    ? `Delete ${pendingDeleteIds.length} Fonts`
                    : 'Delete Font'}
              </Button>
            </div>
          </div>
        </div>
      ) : null}

      <ConfirmDialog
        open={Boolean(categoryToDelete)}
        onClose={() => setCategoryToDelete(null)}
        onConfirm={() => void handleConfirmDeleteCategory()}
        title="Delete Font Category"
        message={
          categoryToDelete
            ? `Delete category "${categoryToDelete.name}"? Fonts inside it will remain uncategorized.`
            : ''
        }
        confirmLabel="Delete Category"
        destructive
        busy={busyAction}
      />
    </div>
  );
}

function FontFamilyCard({
  family,
  activeVariant,
  categories,
  previewText,
  previewSize,
  selectedFontIds,
  compareIds,
  isExpanded,
  onSelectActiveVariant,
  onToggleExpanded,
  onToggleFamilySelected,
  onToggleVariantSelected,
  onToggleCompare,
  onUpdateFamily,
  onUpdateVariant,
  onDeleteFamily,
  onDeleteVariant,
  onUseFont,
}: {
  family: FontFamilyGroup;
  activeVariant: FontEntity;
  categories: FontCategoryEntity[];
  previewText: string;
  previewSize: number;
  selectedFontIds: Set<string>;
  compareIds: string[];
  isExpanded: boolean;
  onSelectActiveVariant: (variantId: string) => void;
  onToggleExpanded: () => void;
  onToggleFamilySelected: () => void;
  onToggleVariantSelected: (fontId: string) => void;
  onToggleCompare: (fontId: string) => void;
  onUpdateFamily: (patch: {
    alias?: string;
    category_id?: string | null;
    is_favorite?: boolean;
  }) => void;
  onUpdateVariant: (
    fontId: string,
    patch: {
      alias?: string;
      category_id?: string | null;
      is_favorite?: boolean;
      notes?: string;
    }
  ) => void;
  onDeleteFamily: () => void;
  onDeleteVariant: (variant: FontEntity) => void;
  onUseFont?: (variant: FontEntity) => void;
}) {
  const primaryAlias = family.aliases[0] ?? '';
  const [aliasDraft, setAliasDraft] = useState(primaryAlias);
  const [notesDraft, setNotesDraft] = useState(activeVariant.notes);

  useEffect(() => {
    setAliasDraft(primaryAlias);
  }, [primaryAlias]);

  useEffect(() => {
    setNotesDraft(activeVariant.notes);
  }, [activeVariant.id, activeVariant.notes]);

  const selectedInFamily = family.variants.filter((v) => selectedFontIds.has(v.id)).length;
  const allSelected = selectedInFamily === family.variants.length && family.variants.length > 0;
  const partiallySelected = selectedInFamily > 0 && !allSelected;
  const isActiveCompared = compareIds.includes(activeVariant.id);

  return (
    <div
      className={`space-y-2.5 rounded-lg border p-3 transition-colors ${
        allSelected || partiallySelected
          ? 'border-[#3B82F6]/60 bg-[#141A24]'
          : 'border-[#222A36] bg-[#12161D]'
      }`}
    >
      {/* Top Row */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <button
            type="button"
            onClick={onToggleFamilySelected}
            title={
              allSelected
                ? 'Deselect font family'
                : 'Select all variants in this font family for bulk actions'
            }
            aria-label={`Select font family ${family.familyName}`}
            className="text-[#9AA5B4] hover:text-[#E6EDF3]"
          >
            {allSelected ? (
              <CheckSquare className="h-4 w-4 text-[#3B82F6]" />
            ) : partiallySelected ? (
              <MinusSquare className="h-4 w-4 text-[#60A5FA]" />
            ) : (
              <Square className="h-4 w-4" />
            )}
          </button>

          <button
            type="button"
            onClick={() => onUpdateFamily({ is_favorite: !family.isFavorite })}
            title={family.isFavorite ? 'Remove family from favorites' : 'Favorite font family'}
            className={`transition-colors ${
              family.isFavorite ? 'text-[#F59E0B]' : 'text-[#6C7787] hover:text-[#F59E0B]'
            }`}
          >
            <Star className="h-4 w-4" fill={family.isFavorite ? 'currentColor' : 'none'} />
          </button>

          <div className="min-w-0">
            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
              <span className="truncate text-sm font-semibold text-[#E6EDF3]">
                {family.familyName}
              </span>
              {primaryAlias ? (
                <span className="truncate text-xs text-[#60A5FA]">({primaryAlias})</span>
              ) : null}
              <span className="font-mono-tabular text-[11px] text-[#6C7787]">
                {family.variants.length} {family.variants.length === 1 ? 'variant' : 'variants'} ·{' '}
                {getVariantDisplayLabel(activeVariant)} · {activeVariant.weight_value} ·{' '}
                {activeVariant.format.toUpperCase()} · {formatBytes(activeVariant.size_bytes)}
              </span>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => onToggleCompare(activeVariant.id)}
            title="Compare active variant side by side"
            className={`inline-flex h-7 items-center gap-1 rounded border px-2 text-[11px] transition-colors ${
              isActiveCompared
                ? 'border-[#3B82F6] bg-[#3B82F6]/15 text-[#93C5FD]'
                : 'border-[#2B3544] bg-[#0B0D11] text-[#9AA5B4] hover:text-[#E6EDF3]'
            }`}
          >
            <Columns2 className="h-3 w-3" />
            <span>{isActiveCompared ? 'Comparing' : 'Compare'}</span>
          </button>

          {family.variants.length > 1 ? (
            <button
              type="button"
              onClick={onToggleExpanded}
              className="inline-flex h-7 items-center gap-1 rounded border border-[#2B3544] bg-[#0B0D11] px-2 text-[11px] text-[#9AA5B4] hover:text-[#E6EDF3]"
            >
              {isExpanded ? (
                <ChevronDown className="h-3 w-3" />
              ) : (
                <ChevronRight className="h-3 w-3" />
              )}
              <span>Files ({family.variants.length})</span>
            </button>
          ) : null}

          {onUseFont ? (
            <Button variant="primary" size="sm" onClick={() => onUseFont(activeVariant)}>
              Use Font
            </Button>
          ) : null}

          <button
            type="button"
            onClick={onDeleteFamily}
            title={
              family.variants.length > 1
                ? `Delete all ${family.variants.length} variants in ${family.familyName}`
                : `Delete ${family.familyName}`
            }
            className="inline-flex h-7 w-7 items-center justify-center rounded border border-[#2B3544] bg-[#0B0D11] text-[#9AA5B4] hover:border-[#DC2626]/50 hover:text-[#FCA5A5]"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Quick Variant Switcher */}
      {family.variants.length > 1 ? (
        <div className="flex flex-wrap items-center gap-1">
          {family.variants.map((variant) => {
            const isCurrent = variant.id === activeVariant.id;
            return (
              <button
                key={variant.id}
                type="button"
                onClick={() => onSelectActiveVariant(variant.id)}
                className={`rounded px-2 py-0.5 text-[11px] transition-colors ${
                  isCurrent
                    ? 'bg-[#3B82F6] font-medium text-white'
                    : 'border border-[#222A36] bg-[#0B0D11] text-[#9AA5B4] hover:border-[#3B82F6]/50 hover:text-[#E6EDF3]'
                }`}
              >
                {getVariantDisplayLabel(variant)}
              </button>
            );
          })}
        </div>
      ) : null}

      {/* Live Specimen rendered with the active real variant outline (no faux synthesis) */}
      <div
        style={{
          fontFamily: `"${activeVariant.family_name}", "DM Sans", sans-serif`,
          fontWeight: 400,
          fontStyle: 'normal',
          fontSize: `${previewSize}px`,
        }}
        className="break-words rounded border border-[#222A36] bg-[#0B0D11] px-3 py-2 leading-snug text-[#E6EDF3]"
      >
        {previewText || family.familyName}
      </div>

      {/* Alias (family-wide), Category (family-wide) & Notes (active variant) */}
      <div className="grid gap-2 md:grid-cols-3">
        <div>
          <label className="block text-[10px] text-[#6C7787]">
            Custom Alias (preserves real family metadata)
          </label>
          <input
            type="text"
            value={aliasDraft}
            placeholder="e.g. Main Speech"
            onChange={(e) => setAliasDraft(e.target.value)}
            onBlur={() => {
              if (aliasDraft !== primaryAlias) {
                onUpdateFamily({ alias: aliasDraft });
              }
            }}
            className="mt-0.5 h-7 w-full rounded border border-[#2B3544] bg-[#0B0D11] px-2 text-xs text-[#E6EDF3] focus:border-[#3B82F6] focus:outline-none"
          />
        </div>

        <div>
          <label className="block text-[10px] text-[#6C7787]">Category</label>
          <select
            value={activeVariant.category_id ?? ''}
            onChange={(e) => onUpdateFamily({ category_id: e.target.value || null })}
            className="mt-0.5 h-7 w-full rounded border border-[#2B3544] bg-[#0B0D11] px-2 text-xs text-[#E6EDF3]"
          >
            <option value="">Uncategorized</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-[10px] text-[#6C7787]">
            Notes ({getVariantDisplayLabel(activeVariant)})
          </label>
          <input
            type="text"
            value={notesDraft}
            placeholder="Usage notes..."
            onChange={(e) => setNotesDraft(e.target.value)}
            onBlur={() => {
              if (notesDraft !== activeVariant.notes) {
                onUpdateVariant(activeVariant.id, { notes: notesDraft });
              }
            }}
            className="mt-0.5 h-7 w-full rounded border border-[#2B3544] bg-[#0B0D11] px-2 text-xs text-[#E6EDF3] focus:border-[#3B82F6] focus:outline-none"
          />
        </div>
      </div>

      {/* Expandable Individual Variant Files List */}
      {isExpanded && family.variants.length > 1 ? (
        <div className="space-y-1 border-t border-[#222A36] pt-2">
          <div className="text-[10px] font-medium uppercase tracking-wide text-[#6C7787]">
            Installed Variant Files ({family.variants.length})
          </div>
          {family.variants.map((variant) => {
            const isSelected = selectedFontIds.has(variant.id);
            const isVarCompared = compareIds.includes(variant.id);
            return (
              <div
                key={variant.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded border border-[#222A36] bg-[#0B0D11] px-2.5 py-1.5 text-xs"
              >
                <div className="flex min-w-0 items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onToggleVariantSelected(variant.id)}
                    aria-label={`Select variant ${getVariantDisplayLabel(variant)}`}
                    className="text-[#9AA5B4] hover:text-[#E6EDF3]"
                  >
                    {isSelected ? (
                      <CheckSquare className="h-3.5 w-3.5 text-[#3B82F6]" />
                    ) : (
                      <Square className="h-3.5 w-3.5" />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => onSelectActiveVariant(variant.id)}
                    className="truncate text-left font-medium text-[#E6EDF3] hover:text-[#60A5FA]"
                  >
                    {getVariantDisplayLabel(variant)}
                  </button>
                  <span className="font-mono-tabular text-[11px] text-[#6C7787]">
                    w{variant.weight_value} · {variant.font_style} · {variant.format.toUpperCase()} ·{' '}
                    {formatBytes(variant.size_bytes)}
                  </span>
                  <span className="hidden truncate font-mono-tabular text-[10px] text-[#6C7787] sm:inline">
                    {variant.file_name}
                  </span>
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => onToggleCompare(variant.id)}
                    className={`rounded px-1.5 py-0.5 text-[10px] ${
                      isVarCompared
                        ? 'bg-[#3B82F6]/20 text-[#93C5FD]'
                        : 'text-[#9AA5B4] hover:text-[#E6EDF3]'
                    }`}
                  >
                    {isVarCompared ? 'Comparing' : 'Compare'}
                  </button>
                  {onUseFont ? (
                    <button
                      type="button"
                      onClick={() => onUseFont(variant)}
                      className="rounded border border-[#2B3544] bg-[#12161D] px-2 py-0.5 text-[10px] text-[#93C5FD] hover:border-[#3B82F6]"
                    >
                      Use
                    </button>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => onDeleteVariant(variant)}
                    title={`Delete ${getVariantDisplayLabel(variant)}`}
                    className="text-[#9AA5B4] hover:text-[#FCA5A5]"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
