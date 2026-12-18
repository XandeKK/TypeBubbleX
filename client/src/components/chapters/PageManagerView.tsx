import {
  AlertTriangle,
  ArchiveRestore,
  Check,
  ChevronLeft,
  ChevronRight,
  Eye,
  Grid2x2,
  Image as ImageIcon,
  Languages,
  Layers,
  PanelRight,
  Scissors,
  Sparkles,
  SquareCheck,
  SquareDashed,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  useEffect,
  useMemo,
  useState,
  type DragEvent as ReactDragEvent,
  type MouseEvent as ReactMouseEvent,
} from 'react';
import { PAGE_STATUS_LABELS } from '../../../../shared/constants/domain.ts';
import type { PageBackgroundVersion } from '../../../../shared/types/editor.ts';
import type { PageDetail } from '../../../../shared/types/project.ts';
import type { RecoverableAssetItem } from '../../../../shared/types/storage.ts';
import { dataService } from '../../services/httpDataService.ts';
import { Button } from '../ui/Button.tsx';
import { ConfirmDialog } from '../ui/ConfirmDialog.tsx';
import { Modal } from '../ui/Modal.tsx';
import {
  ToolbarDivider,
  ToolbarIconButton,
  ToolbarSegmentedControl,
  WorkspaceEmptyState,
  WorkspacePanelHeader,
  WorkspaceStatusBar,
  WorkspaceToolbar,
  type WorkspaceSaveStatus,
} from './workspace/ChapterWorkspacePrimitives.tsx';

interface PageManagerViewProps {
  projectId: string;
  chapterId: string;
  pages: PageDetail[];
  selectedPageIds: string[];
  onSelectedPageIdsChange: (ids: string[]) => void;
  onSaveStatusChange?: (status: WorkspaceSaveStatus | null) => void;
  onImportPages: () => void;
  onOpenStitchAndSplit: (pageIds: string[]) => void;
  onOpenMergeSelected: (pageIds: string[]) => void;
  onOpenPageInTranslation: (pageId: string) => void;
  onOpenPageInEditor: (pageId: string, preferredBackground?: PageBackgroundVersion) => void;
  onOpenPageInCleaning?: (pageId: string) => void;
  onOpenExternalCleanImport?: (pageId?: string | null) => void;
  onPagesUpdated: (pages: PageDetail[], message?: string) => Promise<void> | void;
}

type ThumbnailDensity = 'sm' | 'md' | 'lg';

const DENSITY_GRID_CLASS: Record<ThumbnailDensity, string> = {
  sm: 'grid-cols-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 xl:grid-cols-8 gap-2.5',
  md: 'grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-3',
  lg: 'grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4',
};

const DENSITY_HEIGHT_CLASS: Record<ThumbnailDensity, string> = {
  sm: 'h-32',
  md: 'h-48',
  lg: 'h-64',
};

export function PageManagerView({
  projectId,
  chapterId,
  pages,
  selectedPageIds,
  onSelectedPageIdsChange,
  onSaveStatusChange,
  onImportPages,
  onOpenStitchAndSplit,
  onOpenMergeSelected,
  onOpenPageInTranslation,
  onOpenPageInEditor,
  onOpenPageInCleaning,
  onOpenExternalCleanImport,
  onPagesUpdated,
}: PageManagerViewProps) {
  const [anchorPageId, setAnchorPageId] = useState<string | null>(null);
  const [density, setDensity] = useState<ThumbnailDensity>('md');
  const [thumbMode, setThumbMode] = useState<'edited' | 'clean' | 'original'>('edited');
  const [inspectorOpen, setInspectorOpen] = useState(true);

  // Optimistic drag-and-drop reorder state
  const [optimisticOrderIds, setOptimisticOrderIds] = useState<string[] | null>(null);
  const [draggingPageIds, setDraggingPageIds] = useState<string[]>([]);
  const [dropIndicator, setDropIndicator] = useState<{
    targetPageId: string;
    position: 'before' | 'after';
  } | null>(null);
  const [savingOrder, setSavingOrder] = useState(false);

  // Preview lightbox
  const [previewPageId, setPreviewPageId] = useState<string | null>(null);

  // Remove from chapter confirmation (preserves underlying asset files)
  const [confirmRemoveOpen, setConfirmRemoveOpen] = useState(false);
  const [removingPages, setRemovingPages] = useState(false);

  // Recoverable assets drawer/modal
  const [recoverableAssets, setRecoverableAssets] = useState<RecoverableAssetItem[]>([]);
  const [recoverModalOpen, setRecoverModalOpen] = useState(false);
  const [restoringAssetId, setRestoringAssetId] = useState<string | null>(null);
  const [selectedRecoverableIds, setSelectedRecoverableIds] = useState<string[]>([]);
  const [confirmDeleteAssets, setConfirmDeleteAssets] = useState<RecoverableAssetItem[] | null>(
    null
  );
  const [deletingAssets, setDeletingAssets] = useState(false);
  const [recoverFeedback, setRecoverFeedback] = useState<string | null>(null);

  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!onSaveStatusChange) return;
    if (savingOrder) {
      onSaveStatusChange({ tone: 'saving', label: 'Saving order...' });
    } else if (removingPages) {
      onSaveStatusChange({ tone: 'saving', label: 'Removing pages...' });
    } else {
      onSaveStatusChange(null);
    }
  }, [savingOrder, removingPages, onSaveStatusChange]);

  const displayPages = useMemo(() => {
    if (!optimisticOrderIds) return pages;
    const map = new Map(pages.map((p) => [p.id, p]));
    const ordered: PageDetail[] = [];
    for (const id of optimisticOrderIds) {
      const p = map.get(id);
      if (p) ordered.push(p);
    }
    for (const p of pages) {
      if (!optimisticOrderIds.includes(p.id)) ordered.push(p);
    }
    return ordered;
  }, [pages, optimisticOrderIds]);

  const selectedSet = useMemo(() => new Set(selectedPageIds), [selectedPageIds]);

  // Keep selectedPageIds valid when chapter pages change without wiping remaining selection
  useEffect(() => {
    const validIds = new Set(pages.map((p) => p.id));
    const filtered = selectedPageIds.filter((id) => validIds.has(id));
    if (filtered.length !== selectedPageIds.length) {
      onSelectedPageIdsChange(filtered);
    }
    if (anchorPageId && !validIds.has(anchorPageId)) {
      setAnchorPageId(pages[0]?.id ?? null);
    }
  }, [pages, selectedPageIds, anchorPageId, onSelectedPageIdsChange]);

  const loadRecoverableAssets = async () => {
    try {
      const list = await dataService.chapters.listRecoverableAssets(projectId, chapterId);
      setRecoverableAssets(list);
      const deletableIds = new Set(list.filter((a) => a.canDelete).map((a) => a.id));
      setSelectedRecoverableIds((prev) => prev.filter((id) => deletableIds.has(id)));
    } catch {
      // Ignore transient errors
    }
  };

  useEffect(() => {
    void loadRecoverableAssets();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, chapterId, pages.length]);

  const handleThumbnailClick = (page: PageDetail, event: ReactMouseEvent<HTMLDivElement>) => {
    const isMetaToggle = event.ctrlKey || event.metaKey;
    const isRange = event.shiftKey;

    if (isRange && anchorPageId) {
      const idxA = displayPages.findIndex((p) => p.id === anchorPageId);
      const idxB = displayPages.findIndex((p) => p.id === page.id);
      if (idxA !== -1 && idxB !== -1) {
        const start = Math.min(idxA, idxB);
        const end = Math.max(idxA, idxB);
        const rangeIds = displayPages.slice(start, end + 1).map((p) => p.id);
        if (isMetaToggle) {
          const merged = new Set([...selectedPageIds, ...rangeIds]);
          onSelectedPageIdsChange(
            displayPages.filter((p) => merged.has(p.id)).map((p) => p.id)
          );
        } else {
          onSelectedPageIdsChange(rangeIds);
        }
        return;
      }
    }

    if (isMetaToggle) {
      if (selectedSet.has(page.id)) {
        onSelectedPageIdsChange(selectedPageIds.filter((id) => id !== page.id));
      } else {
        onSelectedPageIdsChange([...selectedPageIds, page.id]);
      }
      setAnchorPageId(page.id);
      return;
    }

    onSelectedPageIdsChange([page.id]);
    setAnchorPageId(page.id);
  };

  const handleSelectAll = () => {
    onSelectedPageIdsChange(displayPages.map((p) => p.id));
    if (displayPages[0]) setAnchorPageId(displayPages[0].id);
  };

  const handleDeselectAll = () => {
    onSelectedPageIdsChange([]);
  };

  // Drag & Drop (supports single page OR multi-selected group)
  const handleDragStart = (page: PageDetail, event: ReactDragEvent<HTMLDivElement>) => {
    const movingIds = selectedSet.has(page.id)
      ? displayPages.filter((p) => selectedSet.has(p.id)).map((p) => p.id)
      : [page.id];

    if (!selectedSet.has(page.id)) {
      onSelectedPageIdsChange([page.id]);
      setAnchorPageId(page.id);
    }

    setDraggingPageIds(movingIds);
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', movingIds.join(','));
  };

  const handleDragOverThumbnail = (page: PageDetail, event: ReactDragEvent<HTMLDivElement>) => {
    if (draggingPageIds.length === 0) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';

    if (draggingPageIds.includes(page.id)) {
      setDropIndicator(null);
      return;
    }

    const rect = event.currentTarget.getBoundingClientRect();
    const isAfter = event.clientX - rect.left > rect.width / 2;
    setDropIndicator({
      targetPageId: page.id,
      position: isAfter ? 'after' : 'before',
    });
  };

  const handleDropOnThumbnail = async (
    targetPage: PageDetail,
    event: ReactDragEvent<HTMLDivElement>
  ) => {
    event.preventDefault();
    if (draggingPageIds.length === 0) return;

    const currentIds = displayPages.map((p) => p.id);
    const movingSet = new Set(draggingPageIds);
    if (movingSet.has(targetPage.id)) {
      setDraggingPageIds([]);
      setDropIndicator(null);
      return;
    }

    const position =
      dropIndicator?.targetPageId === targetPage.id
        ? dropIndicator.position
        : 'before';

    const movedOrdered = currentIds.filter((id) => movingSet.has(id));
    const remaining = currentIds.filter((id) => !movingSet.has(id));
    let insertIdx = remaining.indexOf(targetPage.id);
    if (insertIdx === -1) insertIdx = remaining.length;
    else if (position === 'after') insertIdx += 1;

    const nextOrder = [
      ...remaining.slice(0, insertIdx),
      ...movedOrdered,
      ...remaining.slice(insertIdx),
    ];

    setDraggingPageIds([]);
    setDropIndicator(null);

    const changed = nextOrder.some((id, idx) => id !== currentIds[idx]);
    if (!changed) return;

    setOptimisticOrderIds(nextOrder);
    setSavingOrder(true);
    setError(null);
    try {
      const updated = await dataService.chapters.reorderPages(projectId, chapterId, nextOrder);
      setOptimisticOrderIds(null);
      await onPagesUpdated(
        updated,
        movedOrdered.length > 1
          ? `Moved ${movedOrdered.length} pages.`
          : 'Chapter page order saved.'
      );
    } catch (err) {
      setOptimisticOrderIds(null);
      setError(err instanceof Error ? err.message : 'Failed to save page order.');
    } finally {
      setSavingOrder(false);
    }
  };

  const handleConfirmRemoveSelected = async () => {
    if (selectedPageIds.length === 0) return;
    setRemovingPages(true);
    setError(null);
    try {
      const updated = await dataService.chapters.removePages(
        projectId,
        chapterId,
        selectedPageIds
      );
      onSelectedPageIdsChange([]);
      setConfirmRemoveOpen(false);
      await onPagesUpdated(
        updated,
        `Removed ${selectedPageIds.length} page(s) from chapter sequence. Underlying image assets remain preserved.`
      );
      await loadRecoverableAssets();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to remove selected pages.');
    } finally {
      setRemovingPages(false);
    }
  };

  const handleRestoreAsset = async (assetId: string) => {
    setRestoringAssetId(assetId);
    setError(null);
    setRecoverFeedback(null);
    try {
      const updated = await dataService.chapters.restoreAssetAsPage(
        projectId,
        chapterId,
        assetId
      );
      await onPagesUpdated(updated, 'Restored asset as a chapter page.');
      await loadRecoverableAssets();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to restore asset.');
    } finally {
      setRestoringAssetId(null);
    }
  };

  const toggleRecoverableSelection = (assetId: string) => {
    setSelectedRecoverableIds((prev) =>
      prev.includes(assetId) ? prev.filter((id) => id !== assetId) : [...prev, assetId]
    );
  };

  const handleConfirmDeleteRecoverableAssets = async () => {
    if (!confirmDeleteAssets || confirmDeleteAssets.length === 0) return;
    setDeletingAssets(true);
    setError(null);
    setRecoverFeedback(null);
    try {
      const ids = confirmDeleteAssets.map((a) => a.id);
      const res =
        ids.length === 1
          ? await dataService.chapters.deleteRecoverableAsset(projectId, chapterId, ids[0])
          : await dataService.chapters.deleteRecoverableAssets(projectId, chapterId, ids);

      setRecoverableAssets(res.remainingAssets);
      const remainingDeletable = new Set(
        res.remainingAssets.filter((a) => a.canDelete).map((a) => a.id)
      );
      setSelectedRecoverableIds((prev) => prev.filter((id) => remainingDeletable.has(id)));
      setConfirmDeleteAssets(null);

      const freedLabel = formatAssetBytes(res.freedBytes);
      const blockedNote =
        res.blockedAssets.length > 0
          ? ` ${res.blockedAssets.length} asset(s) could not be deleted because they are still in use.`
          : '';
      setRecoverFeedback(
        `Permanently deleted ${res.deletedAssetIds.length} asset(s) (${freedLabel} freed).${blockedNote}`
      );
    } catch (err) {
      setConfirmDeleteAssets(null);
      setError(err instanceof Error ? err.message : 'Failed to permanently delete asset(s).');
      await loadRecoverableAssets();
    } finally {
      setDeletingAssets(false);
    }
  };

  const deletableRecoverableAssets = useMemo(
    () => recoverableAssets.filter((a) => a.canDelete),
    [recoverableAssets]
  );

  const selectedRecoverableAssets = useMemo(() => {
    const sel = new Set(selectedRecoverableIds);
    return recoverableAssets.filter((a) => sel.has(a.id) && a.canDelete);
  }, [recoverableAssets, selectedRecoverableIds]);

  const recoverableTotalBytes = useMemo(
    () =>
      recoverableAssets.reduce(
        (sum, item) => sum + (item.fileExists ? item.diskSizeBytes : 0),
        0
      ),
    [recoverableAssets]
  );

  const selectedRecoverableBytes = useMemo(
    () =>
      selectedRecoverableAssets.reduce(
        (sum, item) => sum + (item.fileExists ? item.diskSizeBytes : 0),
        0
      ),
    [selectedRecoverableAssets]
  );

  // Ordered selected IDs matching visual chapter sequence (for Stitch & Split / Merge)
  const orderedSelectedIds = useMemo(
    () => displayPages.filter((p) => selectedSet.has(p.id)).map((p) => p.id),
    [displayPages, selectedSet]
  );

  const primarySelectedPage = useMemo(() => {
    if (orderedSelectedIds.length !== 1) return null;
    return displayPages.find((p) => p.id === orderedSelectedIds[0]) ?? null;
  }, [displayPages, orderedSelectedIds]);

  const previewPage = useMemo(() => {
    if (!previewPageId) return null;
    return displayPages.find((p) => p.id === previewPageId) ?? null;
  }, [displayPages, previewPageId]);

  const previewIdx = useMemo(() => {
    if (!previewPage) return -1;
    return displayPages.findIndex((p) => p.id === previewPage.id);
  }, [displayPages, previewPage]);

  useEffect(() => {
    if (!previewPage) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight' && previewIdx < displayPages.length - 1) {
        setPreviewPageId(displayPages[previewIdx + 1].id);
      } else if (e.key === 'ArrowLeft' && previewIdx > 0) {
        setPreviewPageId(displayPages[previewIdx - 1].id);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [previewPage, previewIdx, displayPages]);

  const cleanedCount = useMemo(
    () =>
      displayPages.filter(
        (p) =>
          p.cleaning_summary?.status === 'clean_approved' ||
          p.cleaning_summary?.status === 'clean_available'
      ).length,
    [displayPages]
  );

  const editedCount = useMemo(
    () => displayPages.filter((p) => Boolean(p.edited_asset_id)).length,
    [displayPages]
  );

  const primarySelectedIndex = useMemo(() => {
    if (!primarySelectedPage) return -1;
    return displayPages.findIndex((p) => p.id === primarySelectedPage.id);
  }, [displayPages, primarySelectedPage]);

  const resolveThumbUrl = (page: PageDetail) => {
    const cleanAssetId =
      page.cleaning_summary?.approved_clean_asset_id ??
      page.cleaning_summary?.latest_clean_asset_id ??
      null;
    const thumbAssetId =
      thumbMode === 'original'
        ? page.original_asset_id
        : thumbMode === 'clean'
          ? (cleanAssetId ?? page.original_asset_id)
          : (page.edited_asset_id ?? cleanAssetId ?? page.original_asset_id);
    return dataService.getAssetUrl(thumbAssetId);
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-[#090B0F]">
      {/* Unified Contextual Toolbar */}
      <WorkspaceToolbar
        left={
          <>
            <Button variant="primary" size="xs" onClick={onImportPages}>
              <Upload className="h-3.5 w-3.5" />
              <span>Import Pages</span>
            </Button>

            <ToolbarDivider />

            <Button
              variant="secondary"
              size="xs"
              disabled={displayPages.length === 0}
              onClick={() =>
                onOpenStitchAndSplit(
                  orderedSelectedIds.length > 0
                    ? orderedSelectedIds
                    : displayPages.map((p) => p.id)
                )
              }
            >
              <Scissors className="h-3.5 w-3.5" />
              <span>
                Stitch &amp; Split
                {orderedSelectedIds.length > 0 ? ` (${orderedSelectedIds.length})` : ''}
              </span>
            </Button>

            <Button
              variant="secondary"
              size="xs"
              disabled={orderedSelectedIds.length < 2}
              onClick={() => onOpenMergeSelected(orderedSelectedIds)}
            >
              <Layers className="h-3.5 w-3.5" />
              <span>
                Merge{orderedSelectedIds.length >= 2 ? ` (${orderedSelectedIds.length})` : ''}
              </span>
            </Button>

            <Button
              variant="secondary"
              size="xs"
              disabled={orderedSelectedIds.length === 0}
              onClick={() => setPreviewPageId(orderedSelectedIds[0] ?? null)}
            >
              <Eye className="h-3.5 w-3.5" />
              <span>Preview</span>
            </Button>

            {onOpenPageInCleaning ? (
              <Button
                variant="secondary"
                size="xs"
                disabled={displayPages.length === 0}
                onClick={() =>
                  onOpenPageInCleaning(orderedSelectedIds[0] ?? displayPages[0]?.id ?? '')
                }
              >
                <Sparkles className="h-3.5 w-3.5" />
                <span>Clean</span>
              </Button>
            ) : null}

            {onOpenExternalCleanImport ? (
              <Button
                variant="secondary"
                size="xs"
                disabled={displayPages.length === 0}
                onClick={() => onOpenExternalCleanImport(orderedSelectedIds[0] ?? null)}
              >
                <Upload className="h-3.5 w-3.5" />
                <span>Import Cleaned</span>
              </Button>
            ) : null}

            {primarySelectedPage ? (
              primarySelectedPage.cleaning_summary?.approved_clean_asset_id ? (
                <div className="inline-flex h-7 items-center rounded border border-[#22C55E]/35 bg-[#0B0E14] p-0.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() => onOpenPageInEditor(primarySelectedPage.id, 'clean')}
                    title="Open in Image Editor using the Approved Clean background"
                    className="inline-flex h-full items-center gap-1 rounded-sm px-2 font-medium text-[#86EFAC] transition-colors hover:bg-[#166534]/35"
                  >
                    <ImageIcon className="h-3 w-3" />
                    <span>Typeset (Clean)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenPageInEditor(primarySelectedPage.id, 'original')}
                    title="Open in Image Editor using the Original background"
                    className="h-full rounded-sm px-2 text-[#8B97A8] transition-colors hover:bg-[#1A212D] hover:text-[#E6EDF3]"
                  >
                    Original
                  </button>
                </div>
              ) : (
                <Button
                  variant="secondary"
                  size="xs"
                  onClick={() => onOpenPageInEditor(primarySelectedPage.id)}
                >
                  <ImageIcon className="h-3.5 w-3.5" />
                  <span>Typeset</span>
                </Button>
              )
            ) : null}

            <Button
              variant="danger"
              size="xs"
              disabled={orderedSelectedIds.length === 0}
              onClick={() => setConfirmRemoveOpen(true)}
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>Remove</span>
            </Button>
          </>
        }
        right={
          <>
            <Button
              variant="ghost"
              size="xs"
              disabled={
                displayPages.length === 0 || selectedPageIds.length === displayPages.length
              }
              onClick={handleSelectAll}
            >
              <SquareCheck className="h-3.5 w-3.5" />
              <span className="hidden xl:inline">Select All</span>
            </Button>

            <Button
              variant="ghost"
              size="xs"
              disabled={selectedPageIds.length === 0}
              onClick={handleDeselectAll}
            >
              <SquareDashed className="h-3.5 w-3.5" />
              <span className="hidden xl:inline">Deselect</span>
            </Button>

            {recoverableAssets.length > 0 ? (
              <Button
                variant="secondary"
                size="xs"
                onClick={() => setRecoverModalOpen(true)}
              >
                <ArchiveRestore className="h-3.5 w-3.5 text-[#F59E0B]" />
                <span>Recover ({recoverableAssets.length})</span>
              </Button>
            ) : null}

            <ToolbarDivider />

            <ToolbarSegmentedControl<'original' | 'clean' | 'edited'>
              ariaLabel="Thumbnail preview version"
              value={thumbMode}
              onChange={setThumbMode}
              options={[
                { id: 'original', label: 'Original' },
                { id: 'clean', label: 'Clean' },
                { id: 'edited', label: 'Edited' },
              ]}
            />

            <ToolbarSegmentedControl<ThumbnailDensity>
              ariaLabel="Thumbnail size"
              value={density}
              onChange={setDensity}
              options={[
                { id: 'sm', label: 'S' },
                { id: 'md', label: 'M' },
                { id: 'lg', label: 'L' },
              ]}
            />

            <ToolbarIconButton
              active={inspectorOpen}
              onClick={() => setInspectorOpen((prev) => !prev)}
              title={inspectorOpen ? 'Hide page inspector' : 'Show page inspector'}
            >
              <PanelRight className="h-3.5 w-3.5" />
            </ToolbarIconButton>
          </>
        }
      />

      {error ? (
        <div className="shrink-0 border-b border-[#DC2626]/35 bg-[#DC2626]/10 px-3.5 py-1.5 text-xs text-[#FCA5A5]">
          {error}
        </div>
      ) : null}

      {/* Main Workspace + Contextual Right Inspector */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <div className="flex-1 min-w-0 overflow-y-auto bg-[#090B0F] p-4">
          {displayPages.length === 0 ? (
            <WorkspaceEmptyState
              icon={<Grid2x2 className="h-5 w-5" />}
              title="Chapter has no active pages"
              description="Import page images (PNG, JPG, JPEG, WebP) or recover previously removed page assets."
              actions={
                <>
                  <Button variant="primary" size="sm" onClick={onImportPages}>
                    <Upload className="h-3.5 w-3.5" />
                    <span>Import Pages</span>
                  </Button>
                  {recoverableAssets.length > 0 ? (
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => setRecoverModalOpen(true)}
                    >
                      <ArchiveRestore className="h-3.5 w-3.5" />
                      <span>Recover Assets ({recoverableAssets.length})</span>
                    </Button>
                  ) : null}
                </>
              }
            />
          ) : (
            <div className={`grid ${DENSITY_GRID_CLASS[density]}`}>
              {displayPages.map((page, index) => {
                const isSelected = selectedSet.has(page.id);
                const isDragging = draggingPageIds.includes(page.id);
                const showDropBefore =
                  dropIndicator?.targetPageId === page.id && dropIndicator.position === 'before';
                const showDropAfter =
                  dropIndicator?.targetPageId === page.id && dropIndicator.position === 'after';

                const thumbUrl = resolveThumbUrl(page);
                const cleaningStatus = page.cleaning_summary?.status ?? 'original_only';
                const cleaningLabel =
                  cleaningStatus === 'clean_approved'
                    ? 'Clean approved'
                    : cleaningStatus === 'clean_available'
                      ? 'Clean available'
                      : cleaningStatus === 'inpainting_in_progress'
                        ? 'Inpainting...'
                        : cleaningStatus === 'mask_available'
                          ? 'Mask ready'
                          : cleaningStatus === 'detection_available'
                            ? 'Detected'
                            : 'Original';
                const cleaningTextColor =
                  cleaningStatus === 'clean_approved'
                    ? 'text-[#86EFAC]'
                    : cleaningStatus === 'clean_available'
                      ? 'text-[#93C5FD]'
                      : cleaningStatus === 'inpainting_in_progress'
                        ? 'text-[#D8B4FE]'
                        : cleaningStatus === 'mask_available'
                          ? 'text-[#FDE68A]'
                          : cleaningStatus === 'detection_available'
                            ? 'text-[#67E8F9]'
                            : 'text-[#6C7787]';

                return (
                  <div
                    key={page.id}
                    draggable
                    onClick={(e) => handleThumbnailClick(page, e)}
                    onDoubleClick={() => setPreviewPageId(page.id)}
                    onDragStart={(e) => handleDragStart(page, e)}
                    onDragEnd={() => {
                      setDraggingPageIds([]);
                      setDropIndicator(null);
                    }}
                    onDragOver={(e) => handleDragOverThumbnail(page, e)}
                    onDrop={(e) => void handleDropOnThumbnail(page, e)}
                    className={`group relative flex flex-col overflow-hidden rounded border bg-[#12161D] transition-all cursor-grab active:cursor-grabbing select-none ${
                      isSelected
                        ? 'border-[#3B82F6] ring-1 ring-[#3B82F6]/45 bg-[#151D2B]'
                        : 'border-[#1E2532] hover:border-[#323E52]'
                    } ${isDragging ? 'opacity-45 scale-[0.98]' : ''}`}
                  >
                    {/* Drop insertion indicators */}
                    {showDropBefore ? (
                      <div className="pointer-events-none absolute inset-y-0 left-0 z-20 w-1 bg-[#3B82F6] shadow-[0_0_10px_#3B82F6]" />
                    ) : null}
                    {showDropAfter ? (
                      <div className="pointer-events-none absolute inset-y-0 right-0 z-20 w-1 bg-[#3B82F6] shadow-[0_0_10px_#3B82F6]" />
                    ) : null}

                    {/* Thumbnail Image */}
                    <div
                      className={`relative flex w-full items-center justify-center overflow-hidden bg-[#0B0E14] ${DENSITY_HEIGHT_CLASS[density]}`}
                    >
                      {thumbUrl ? (
                        <img
                          src={thumbUrl}
                          alt={`Page ${index + 1}`}
                          loading="lazy"
                          draggable={false}
                          className="h-full w-full object-contain pointer-events-none"
                        />
                      ) : (
                        <div className="flex flex-col items-center justify-center px-3 text-center">
                          <ImageIcon className="h-6 w-6 text-[#4B5563]" />
                          <span className="mt-1.5 text-[10px] font-medium text-[#8B97A8]">
                            Image removed
                          </span>
                        </div>
                      )}

                      {/* Top-left Page Number */}
                      <div className="absolute left-1.5 top-1.5 rounded bg-[#090B0F]/88 px-1.5 py-0.5 font-mono-tabular text-[10px] font-semibold text-[#E6EDF3]">
                        #{index + 1}
                      </div>

                      {/* Top-right Selection Checkbox */}
                      <div
                        className={`absolute right-1.5 top-1.5 flex h-4.5 w-4.5 items-center justify-center rounded border transition-colors ${
                          isSelected
                            ? 'border-[#3B82F6] bg-[#3B82F6] text-white'
                            : 'border-[#374357] bg-[#090B0F]/80 text-transparent group-hover:border-[#8B97A8]'
                        }`}
                      >
                        <Check className="h-3 w-3" />
                      </div>

                      {/* Hover Quick Actions */}
                      <div className="absolute bottom-1.5 right-1.5 hidden items-center gap-1 group-hover:flex">
                        <button
                          type="button"
                          title="Preview larger"
                          onClick={(e) => {
                            e.stopPropagation();
                            setPreviewPageId(page.id);
                          }}
                          className="rounded border border-[#2B3544] bg-[#0B0E14]/95 p-1 text-[#E6EDF3] hover:border-[#3B82F6]"
                        >
                          <Eye className="h-3 w-3" />
                        </button>
                        {onOpenPageInCleaning ? (
                          <button
                            type="button"
                            title="Open in Cleaning"
                            onClick={(e) => {
                              e.stopPropagation();
                              onOpenPageInCleaning(page.id);
                            }}
                            className="rounded border border-[#2B3544] bg-[#0B0E14]/95 p-1 text-[#E6EDF3] hover:border-[#3B82F6]"
                          >
                            <Sparkles className="h-3 w-3" />
                          </button>
                        ) : null}
                        <button
                          type="button"
                          title="Open in Translation"
                          onClick={(e) => {
                            e.stopPropagation();
                            onOpenPageInTranslation(page.id);
                          }}
                          className="rounded border border-[#2B3544] bg-[#0B0E14]/95 p-1 text-[#E6EDF3] hover:border-[#3B82F6]"
                        >
                          <Languages className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          title={
                            page.cleaning_summary?.approved_clean_asset_id
                              ? 'Open in Image Editor (Approved Clean)'
                              : 'Open in Image Editor'
                          }
                          onClick={(e) => {
                            e.stopPropagation();
                            onOpenPageInEditor(
                              page.id,
                              page.cleaning_summary?.approved_clean_asset_id ? 'clean' : undefined
                            );
                          }}
                          className={`rounded border bg-[#0B0E14]/95 p-1 hover:border-[#3B82F6] ${
                            page.cleaning_summary?.approved_clean_asset_id
                              ? 'border-[#22C55E]/50 text-[#86EFAC]'
                              : 'border-[#2B3544] text-[#E6EDF3]'
                          }`}
                        >
                          <ImageIcon className="h-3 w-3" />
                        </button>
                      </div>
                    </div>

                    {/* Metadata Footer */}
                    <div className="space-y-0.5 border-t border-[#1E2532] px-2 py-1.5 text-[11px]">
                      <div className="flex items-center justify-between gap-1">
                        <span className="truncate font-mono-tabular text-[#8B97A8]">
                          {page.width ?? '?'}×{page.height ?? '?'}
                        </span>
                        <span className="text-[10px] text-[#7B8797]">
                          {page.edited_asset_id ? 'Edited' : PAGE_STATUS_LABELS[page.status]}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-1">
                        <span className={`truncate text-[10px] font-medium ${cleaningTextColor}`}>
                          {cleaningLabel}
                        </span>
                        {page.cleaning_summary?.approved_clean_asset_id ? (
                          <span className="shrink-0 text-[10px] text-[#86EFAC]">Clean</span>
                        ) : null}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Collapsible Contextual Right Inspector */}
        {inspectorOpen ? (
          <aside className="flex w-[272px] shrink-0 flex-col border-l border-[#1E2532] bg-[#12161D]">
            <WorkspacePanelHeader
              title={
                primarySelectedPage
                  ? `Page #${primarySelectedIndex + 1}`
                  : orderedSelectedIds.length > 1
                    ? 'Selection'
                    : 'Chapter Summary'
              }
              meta={
                orderedSelectedIds.length > 0
                  ? `${orderedSelectedIds.length} sel`
                  : `${displayPages.length} pages`
              }
            />

            <div className="flex-1 overflow-y-auto divide-y divide-[#1E2532]">
              {primarySelectedPage ? (
                <>
                  <div className="p-3">
                    <div className="flex h-44 w-full items-center justify-center overflow-hidden rounded border border-[#1E2532] bg-[#090B0F]">
                      {resolveThumbUrl(primarySelectedPage) ? (
                        <img
                          src={resolveThumbUrl(primarySelectedPage) ?? undefined}
                          alt={`Page ${primarySelectedIndex + 1}`}
                          className="h-full w-full object-contain"
                        />
                      ) : (
                        <ImageIcon className="h-6 w-6 text-[#4B5563]" />
                      )}
                    </div>
                  </div>

                  <div className="space-y-1.5 p-3 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="text-[#7B8797]">Dimensions</span>
                      <span className="font-mono-tabular text-[#E6EDF3]">
                        {primarySelectedPage.width ?? '?'} × {primarySelectedPage.height ?? '?'}px
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-[#7B8797]">Workflow Status</span>
                      <span className="text-[#E6EDF3]">
                        {PAGE_STATUS_LABELS[primarySelectedPage.status]}
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-[#7B8797]">Cleaning</span>
                      <span className="text-[#E6EDF3]">
                        {primarySelectedPage.cleaning_summary?.approved_clean_asset_id
                          ? 'Approved Clean'
                          : primarySelectedPage.cleaning_summary?.latest_clean_asset_id
                            ? 'Clean Available'
                            : 'Original Only'}
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-[#7B8797]">Edited Output</span>
                      <span
                        className={
                          primarySelectedPage.edited_asset_id ? 'text-[#86EFAC]' : 'text-[#6C7787]'
                        }
                      >
                        {primarySelectedPage.edited_asset_id ? 'Saved' : 'Not yet'}
                      </span>
                    </div>
                    {primarySelectedPage.original_asset?.file_name ? (
                      <div className="pt-1">
                        <div className="text-[10px] text-[#7B8797]">Source File</div>
                        <div
                          className="truncate font-mono-tabular text-[11px] text-[#C9D3DF]"
                          title={primarySelectedPage.original_asset.file_name}
                        >
                          {primarySelectedPage.original_asset.file_name}
                        </div>
                      </div>
                    ) : null}
                  </div>

                  <div className="space-y-1.5 p-3">
                    <div className="text-[11px] font-medium text-[#8B97A8]">Open Page In</div>
                    <div className="grid grid-cols-1 gap-1.5">
                      {onOpenPageInCleaning ? (
                        <Button
                          variant="secondary"
                          size="xs"
                          className="justify-start"
                          onClick={() => onOpenPageInCleaning(primarySelectedPage.id)}
                        >
                          <Sparkles className="h-3.5 w-3.5" />
                          <span>Cleaning Workspace</span>
                        </Button>
                      ) : null}
                      <Button
                        variant="secondary"
                        size="xs"
                        className="justify-start"
                        onClick={() => onOpenPageInTranslation(primarySelectedPage.id)}
                      >
                        <Languages className="h-3.5 w-3.5" />
                        <span>Translation Workspace</span>
                      </Button>
                      {primarySelectedPage.cleaning_summary?.approved_clean_asset_id ? (
                        <>
                          <Button
                            variant="primary"
                            size="xs"
                            className="justify-start"
                            onClick={() => onOpenPageInEditor(primarySelectedPage.id, 'clean')}
                          >
                            <ImageIcon className="h-3.5 w-3.5" />
                            <span>Image Editor (Approved Clean)</span>
                          </Button>
                          <Button
                            variant="secondary"
                            size="xs"
                            className="justify-start"
                            onClick={() => onOpenPageInEditor(primarySelectedPage.id, 'original')}
                          >
                            <ImageIcon className="h-3.5 w-3.5" />
                            <span>Image Editor (Original)</span>
                          </Button>
                        </>
                      ) : (
                        <Button
                          variant="primary"
                          size="xs"
                          className="justify-start"
                          onClick={() => onOpenPageInEditor(primarySelectedPage.id)}
                        >
                          <ImageIcon className="h-3.5 w-3.5" />
                          <span>Image Editor</span>
                        </Button>
                      )}
                      <Button
                        variant="ghost"
                        size="xs"
                        className="justify-start"
                        onClick={() => setPreviewPageId(primarySelectedPage.id)}
                      >
                        <Eye className="h-3.5 w-3.5" />
                        <span>Inspect Full Size</span>
                      </Button>
                    </div>
                  </div>
                </>
              ) : orderedSelectedIds.length > 1 ? (
                <div className="space-y-3 p-3 text-xs">
                  <p className="text-[#8B97A8]">
                    <strong className="font-mono-tabular text-[#E6EDF3]">
                      {orderedSelectedIds.length}
                    </strong>{' '}
                    pages selected. Drag any selected thumbnail to move them together, or run a
                    batch operation:
                  </p>
                  <div className="grid grid-cols-1 gap-1.5">
                    <Button
                      variant="secondary"
                      size="xs"
                      className="justify-start"
                      onClick={() => onOpenStitchAndSplit(orderedSelectedIds)}
                    >
                      <Scissors className="h-3.5 w-3.5" />
                      <span>Send to Stitch &amp; Split</span>
                    </Button>
                    <Button
                      variant="secondary"
                      size="xs"
                      className="justify-start"
                      onClick={() => onOpenMergeSelected(orderedSelectedIds)}
                    >
                      <Layers className="h-3.5 w-3.5" />
                      <span>Merge Selected Pages</span>
                    </Button>
                    <Button
                      variant="danger"
                      size="xs"
                      className="justify-start"
                      onClick={() => setConfirmRemoveOpen(true)}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      <span>Remove from Chapter</span>
                    </Button>
                    <Button
                      variant="ghost"
                      size="xs"
                      className="justify-start"
                      onClick={handleDeselectAll}
                    >
                      <SquareDashed className="h-3.5 w-3.5" />
                      <span>Clear Selection</span>
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="space-y-3 p-3 text-xs">
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="text-[#7B8797]">Active Pages</span>
                      <span className="font-mono-tabular text-[#E6EDF3]">{displayPages.length}</span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-[#7B8797]">Cleaned</span>
                      <span className="font-mono-tabular text-[#E6EDF3]">
                        {cleanedCount} / {displayPages.length}
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-[#7B8797]">Typeset / Edited</span>
                      <span className="font-mono-tabular text-[#E6EDF3]">
                        {editedCount} / {displayPages.length}
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-[#7B8797]">Recoverable Assets</span>
                      <span className="font-mono-tabular text-[#E6EDF3]">
                        {recoverableAssets.length}
                      </span>
                    </div>
                  </div>
                  <p className="text-[11px] leading-relaxed text-[#7B8797]">
                    Select a page to inspect its versions and launch Cleaning, Translation, or
                    Image Editing. Drag thumbnails to reorder the chapter sequence.
                  </p>
                </div>
              )}
            </div>
          </aside>
        ) : null}
      </div>

      {/* Unified Bottom Status Bar */}
      <WorkspaceStatusBar
        left={
          <>
            <span className="font-mono-tabular text-[#C9D3DF]">
              {selectedPageIds.length} / {displayPages.length} selected
            </span>
            {savingOrder ? (
              <>
                <span className="text-[#2D3748]">·</span>
                <span className="text-[#93C5FD]">Saving page order...</span>
              </>
            ) : null}
            <span className="text-[#2D3748]">·</span>
            <span>Previewing {thumbMode}</span>
          </>
        }
        right={
          <span className="hidden md:inline text-[#6C7787]">
            Click select · Ctrl/Cmd+Click multi · Shift+Click range · Drag to reorder
          </span>
        }
      />

      {/* Large Page Preview Lightbox Modal */}
      <Modal
        open={Boolean(previewPage)}
        onClose={() => setPreviewPageId(null)}
        title={
          previewPage
            ? `Page #${previewIdx + 1} (${previewPage.width ?? '?'} × ${previewPage.height ?? '?'} px)`
            : ''
        }
        description={previewPage?.original_asset?.file_name ?? undefined}
        maxWidthClass="max-w-5xl"
      >
        {previewPage ? (
          <div className="space-y-3">
            <div className="flex items-center justify-between text-xs">
              <div className="flex items-center gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={previewIdx <= 0}
                  onClick={() => {
                    const prev = displayPages[previewIdx - 1];
                    if (prev) setPreviewPageId(prev.id);
                  }}
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                  <span>Previous</span>
                </Button>
                <span className="font-mono-tabular text-[#9AA5B4]">
                  {previewIdx + 1} / {displayPages.length}
                </span>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={previewIdx >= displayPages.length - 1}
                  onClick={() => {
                    const next = displayPages[previewIdx + 1];
                    if (next) setPreviewPageId(next.id);
                  }}
                >
                  <span>Next</span>
                  <ChevronRight className="h-3.5 w-3.5" />
                </Button>
              </div>
              <div className="flex items-center gap-2">
                {onOpenPageInCleaning ? (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      onOpenPageInCleaning(previewPage.id);
                      setPreviewPageId(null);
                    }}
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    <span>Cleaning</span>
                  </Button>
                ) : null}
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    onOpenPageInTranslation(previewPage.id);
                    setPreviewPageId(null);
                  }}
                >
                  <Languages className="h-3.5 w-3.5" />
                  <span>Translation</span>
                </Button>
                {previewPage.cleaning_summary?.approved_clean_asset_id ? (
                  <>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => {
                        onOpenPageInEditor(previewPage.id, 'original');
                        setPreviewPageId(null);
                      }}
                    >
                      <ImageIcon className="h-3.5 w-3.5" />
                      <span>Typeset (Original)</span>
                    </Button>
                    <Button
                      variant="primary"
                      size="sm"
                      onClick={() => {
                        onOpenPageInEditor(previewPage.id, 'clean');
                        setPreviewPageId(null);
                      }}
                    >
                      <ImageIcon className="h-3.5 w-3.5" />
                      <span>Typeset (Approved Clean)</span>
                    </Button>
                  </>
                ) : (
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={() => {
                      onOpenPageInEditor(previewPage.id);
                      setPreviewPageId(null);
                    }}
                  >
                    <ImageIcon className="h-3.5 w-3.5" />
                    <span>Typeset Editor</span>
                  </Button>
                )}
              </div>
            </div>

            <div className="flex max-h-[72vh] items-center justify-center overflow-auto rounded border border-[#222A36] bg-[#0B0D11] p-4">
              {(() => {
                const cleanAssetId =
                  previewPage.cleaning_summary?.approved_clean_asset_id ??
                  previewPage.cleaning_summary?.latest_clean_asset_id ??
                  null;
                const assetId =
                  thumbMode === 'original'
                    ? previewPage.original_asset_id
                    : thumbMode === 'clean'
                      ? (cleanAssetId ?? previewPage.original_asset_id)
                      : (previewPage.edited_asset_id ?? cleanAssetId ?? previewPage.original_asset_id);
                const url = dataService.getAssetUrl(assetId);
                return url ? (
                  <img
                    src={url}
                    alt={`Page ${previewIdx + 1}`}
                    className="max-h-[66vh] w-auto object-contain"
                  />
                ) : (
                  <div className="py-12 text-center space-y-1.5">
                    <ImageIcon className="mx-auto h-8 w-8 text-[#4B5563]" />
                    <div className="text-xs font-medium text-[#E6EDF3]">
                      Page image is no longer available
                    </div>
                    <p className="text-[11px] text-[#9AA5B4]">
                      This image file was removed (for example via Project Storage Cleanup). You can still open Translation or the Typeset Editor to view and edit preserved text.
                    </p>
                  </div>
                );
              })()}
            </div>
          </div>
        ) : null}
      </Modal>

      {/* Recoverable Assets Modal */}
      <Modal
        open={recoverModalOpen}
        onClose={() => {
          setRecoverModalOpen(false);
          setRecoverFeedback(null);
        }}
        title="Recoverable Chapter Page Assets"
        description="Restore unlinked original page images back into this chapter, or permanently delete unused assets to reclaim disk space."
        maxWidthClass="max-w-3xl"
      >
        <div className="space-y-3">
          {recoverFeedback ? (
            <div className="rounded-md border border-[#22C55E]/35 bg-[#22C55E]/10 px-3 py-2 text-xs text-[#86EFAC]">
              {recoverFeedback}
            </div>
          ) : null}

          {recoverableAssets.length === 0 ? (
            <p className="py-6 text-center text-xs text-[#9AA5B4]">
              All chapter page assets are currently active in the chapter sequence.
            </p>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-[#222A36] bg-[#0B0D11] px-3 py-2 text-xs">
                <div className="flex flex-wrap items-center gap-2 text-[#9AA5B4]">
                  <span>
                    <strong className="text-[#E6EDF3]">{recoverableAssets.length}</strong> recoverable asset(s)
                  </span>
                  <span className="text-[#4B5563]">·</span>
                  <span className="font-mono-tabular text-[#E6EDF3]">
                    {formatAssetBytes(recoverableTotalBytes)} on disk
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={
                      deletableRecoverableAssets.length === 0 ||
                      selectedRecoverableIds.length === deletableRecoverableAssets.length
                    }
                    onClick={() =>
                      setSelectedRecoverableIds(deletableRecoverableAssets.map((a) => a.id))
                    }
                  >
                    Select All Deletable ({deletableRecoverableAssets.length})
                  </Button>
                  {selectedRecoverableIds.length > 0 ? (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => setSelectedRecoverableIds([])}
                    >
                      Clear
                    </Button>
                  ) : null}
                  <Button
                    variant="danger"
                    size="sm"
                    disabled={selectedRecoverableAssets.length === 0 || deletingAssets}
                    onClick={() => setConfirmDeleteAssets(selectedRecoverableAssets)}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>
                      Delete Selected ({selectedRecoverableAssets.length}
                      {selectedRecoverableAssets.length > 0
                        ? ` · ${formatAssetBytes(selectedRecoverableBytes)}`
                        : ''}
                      )
                    </span>
                  </Button>
                </div>
              </div>

              <div className="max-h-[55vh] overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-3">
                {recoverableAssets.map((asset) => {
                  const url = asset.fileExists ? dataService.getAssetUrl(asset.id) : null;
                  const isChecked = selectedRecoverableIds.includes(asset.id);
                  return (
                    <div
                      key={asset.id}
                      className={`flex items-start gap-3 rounded border p-2.5 transition-colors ${
                        isChecked
                          ? 'border-[#DC2626]/60 bg-[#DC2626]/5'
                          : 'border-[#222A36] bg-[#0B0D11]'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={isChecked}
                        disabled={!asset.canDelete || deletingAssets}
                        aria-label={`Select ${asset.file_name} for deletion`}
                        onChange={() => toggleRecoverableSelection(asset.id)}
                        className="mt-1 h-3.5 w-3.5 shrink-0 accent-[#DC2626] disabled:opacity-40"
                      />

                      <div className="h-16 w-12 shrink-0 overflow-hidden rounded border border-[#222A36] bg-[#12161D] flex items-center justify-center">
                        {url ? (
                          <img
                            src={url}
                            alt={asset.file_name}
                            className="h-full w-full object-contain"
                          />
                        ) : (
                          <ImageIcon className="h-5 w-5 text-[#6C7787]" />
                        )}
                      </div>

                      <div className="min-w-0 flex-1">
                        <div className="truncate text-xs font-medium text-[#E6EDF3]" title={asset.file_name}>
                          {asset.file_name}
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-[#6C7787]">
                          <span className="font-mono-tabular">
                            {formatAssetBytes(asset.diskSizeBytes)}
                          </span>
                          {!asset.fileExists ? (
                            <span className="text-[#F59E0B]">· File missing on disk</span>
                          ) : null}
                        </div>

                        {!asset.canDelete && asset.inUseReasons.length > 0 ? (
                          <div
                            className="mt-1.5 flex items-start gap-1 rounded border border-[#F59E0B]/35 bg-[#F59E0B]/10 px-1.5 py-1 text-[10px] text-[#FDE68A]"
                            title={asset.inUseReasons.join('\n')}
                          >
                            <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
                            <span className="line-clamp-2">In use: {asset.inUseReasons[0]}</span>
                          </div>
                        ) : null}

                        <div className="mt-2 flex flex-wrap items-center gap-1.5">
                          <Button
                            variant="secondary"
                            size="sm"
                            className="h-7 px-2 text-[11px]"
                            disabled={restoringAssetId === asset.id || deletingAssets}
                            onClick={() => void handleRestoreAsset(asset.id)}
                          >
                            <ArchiveRestore className="h-3 w-3" />
                            <span>
                              {restoringAssetId === asset.id ? 'Restoring...' : 'Restore as Page'}
                            </span>
                          </Button>
                          <Button
                            variant="danger"
                            size="sm"
                            className="h-7 px-2 text-[11px]"
                            disabled={!asset.canDelete || deletingAssets}
                            title={
                              asset.canDelete
                                ? 'Permanently delete this asset'
                                : `Cannot delete: ${asset.inUseReasons.join('; ')}`
                            }
                            onClick={() => setConfirmDeleteAssets([asset])}
                          >
                            <Trash2 className="h-3 w-3" />
                            <span>Delete</span>
                          </Button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </div>
      </Modal>

      <ConfirmDialog
        open={Boolean(confirmDeleteAssets && confirmDeleteAssets.length > 0)}
        onClose={() => {
          if (!deletingAssets) setConfirmDeleteAssets(null);
        }}
        onConfirm={() => void handleConfirmDeleteRecoverableAssets()}
        title={
          confirmDeleteAssets && confirmDeleteAssets.length > 1
            ? `Permanently Delete ${confirmDeleteAssets.length} Recoverable Assets`
            : 'Permanently Delete Recoverable Asset'
        }
        message={
          confirmDeleteAssets && confirmDeleteAssets.length > 0
            ? confirmDeleteAssets.length === 1
              ? `Permanently delete "${confirmDeleteAssets[0].file_name}" (${formatAssetBytes(confirmDeleteAssets[0].diskSizeBytes)}) from disk and remove its record? This action cannot be undone and the file cannot be recovered.`
              : `Permanently delete ${confirmDeleteAssets.length} selected recoverable asset(s) (${formatAssetBytes(
                  confirmDeleteAssets.reduce(
                    (sum, item) => sum + (item.fileExists ? item.diskSizeBytes : 0),
                    0
                  )
                )}) from disk? This action cannot be undone and the deleted files cannot be recovered.`
            : ''
        }
        confirmLabel="Permanently Delete"
        destructive
        busy={deletingAssets}
      />

      <ConfirmDialog
        open={confirmRemoveOpen}
        onClose={() => setConfirmRemoveOpen(false)}
        onConfirm={() => void handleConfirmRemoveSelected()}
        title="Remove Selected Pages from Chapter"
        message={`Remove ${selectedPageIds.length} selected page(s) from the active chapter sequence? Underlying original image assets will NOT be deleted and can be recovered later.`}
        confirmLabel="Remove from Chapter"
        destructive
        busy={removingPages}
      />
    </div>
  );
}

function formatAssetBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}
