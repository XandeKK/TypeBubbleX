import { AlertTriangle, ArrowDown, ArrowUp, Check, Columns2, Eye, Layers, Rows2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import type {
  DeletedOriginalAssetsSummary,
  PageMergeAlignment,
  PageMergeConfig,
  PageMergeDirection,
  PageMergeOutputFormat,
  PageMergePreviewResult,
  PageMergeScalingMode,
  SequencePlacementMode,
} from '../../../../shared/types/phase6.ts';
import type { PageDetail } from '../../../../shared/types/project.ts';
import { dataService } from '../../services/httpDataService.ts';
import { Button } from '../ui/Button.tsx';
import { ConfirmDialog } from '../ui/ConfirmDialog.tsx';
import { Modal } from '../ui/Modal.tsx';

interface PageMergeModalProps {
  open: boolean;
  projectId: string;
  chapterId: string;
  pages: PageDetail[];
  initialSelectedPageIds?: string[];
  onClose: () => void;
  onMerged: (
    pages: PageDetail[],
    deletedOriginalAssets?: DeletedOriginalAssetsSummary
  ) => Promise<void> | void;
}

export function PageMergeModal({
  open,
  projectId,
  chapterId,
  pages,
  initialSelectedPageIds,
  onClose,
  onMerged,
}: PageMergeModalProps) {
  const [selectedOrderIds, setSelectedOrderIds] = useState<string[]>([]);
  const [direction, setDirection] = useState<PageMergeDirection>('vertical');
  const [spacing, setSpacing] = useState(0);
  const [alignment, setAlignment] = useState<PageMergeAlignment>('center');
  const [scaling, setScaling] = useState<PageMergeScalingMode>('fit_max');
  const [customTargetSize, setCustomTargetSize] = useState(1200);
  const [transparentBackground, setTransparentBackground] = useState(false);
  const [backgroundColor, setBackgroundColor] = useState('#000000');
  const [enableCrop, setEnableCrop] = useState(false);
  const [cropX, setCropX] = useState(0);
  const [cropY, setCropY] = useState(0);
  const [cropW, setCropW] = useState(800);
  const [cropH, setCropH] = useState(1200);
  const [outputFormat, setOutputFormat] = useState<PageMergeOutputFormat>('png');
  const [quality, setQuality] = useState(98);
  const [addAsChapterPage, setAddAsChapterPage] = useState(true);
  const [placementMode, setPlacementMode] = useState<SequencePlacementMode>('append_end');
  const [deleteOriginalAssets, setDeleteOriginalAssets] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [fileName, setFileName] = useState('merged-spread');

  const [preview, setPreview] = useState<PageMergePreviewResult | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [merging, setMerging] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setPreview(null);
    setDeleteOriginalAssets(false);
    setConfirmDeleteOpen(false);
    const validPageIds = new Set(pages.map((p) => p.id));
    const preselected = (initialSelectedPageIds ?? []).filter((id) => validPageIds.has(id));
    if (preselected.length >= 2) {
      setSelectedOrderIds(preselected);
    } else if (pages.length >= 2) {
      setSelectedOrderIds([pages[0].id, pages[1].id]);
    } else {
      setSelectedOrderIds([]);
    }
  }, [open, pages, initialSelectedPageIds]);

  const togglePageSelection = (pageId: string) => {
    setSelectedOrderIds((prev) =>
      prev.includes(pageId) ? prev.filter((id) => id !== pageId) : [...prev, pageId]
    );
  };

  const moveSelected = (idx: number, delta: -1 | 1) => {
    const target = idx + delta;
    if (target < 0 || target >= selectedOrderIds.length) return;
    setSelectedOrderIds((prev) => {
      const next = [...prev];
      const [moved] = next.splice(idx, 1);
      next.splice(target, 0, moved);
      return next;
    });
  };

  const willDeleteOriginals =
    addAsChapterPage && placementMode === 'replace_selected' && deleteOriginalAssets;

  const buildConfig = (): PageMergeConfig => ({
    pageIds: selectedOrderIds,
    direction,
    spacing,
    alignment,
    scaling,
    customTargetSize: scaling === 'custom' ? customTargetSize : null,
    backgroundColor,
    transparentBackground: outputFormat !== 'jpeg' && transparentBackground,
    crop: enableCrop
      ? { x: cropX, y: cropY, width: Math.max(1, cropW), height: Math.max(1, cropH) }
      : null,
    outputFormat,
    quality,
    addAsChapterPage,
    placementMode: addAsChapterPage ? placementMode : undefined,
    deleteOriginalAssets: willDeleteOriginals,
    fileName,
  });

  const handleGeneratePreview = async () => {
    if (selectedOrderIds.length < 2) {
      setError('Select at least 2 pages to preview merge.');
      return;
    }
    setPreviewing(true);
    setError(null);
    try {
      const res = await dataService.phase6.previewMerge(projectId, chapterId, buildConfig());
      setPreview(res);
      if (!enableCrop) {
        setCropW(res.uncroppedWidth);
        setCropH(res.uncroppedHeight);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to generate merge preview.');
    } finally {
      setPreviewing(false);
    }
  };

  const handleExecuteMerge = async () => {
    if (selectedOrderIds.length < 2) {
      setError('Select at least 2 pages to merge.');
      return;
    }
    setMerging(true);
    setError(null);
    try {
      const res = await dataService.phase6.executeMerge(projectId, chapterId, buildConfig());
      setConfirmDeleteOpen(false);
      await onMerged(res.pages, res.deletedOriginalAssets);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to execute page merge.');
    } finally {
      setMerging(false);
    }
  };

  const pageMap = new Map(pages.map((p) => [p.id, p]));

  return (
    <Modal
      open={open}
      onClose={() => {
        if (!merging) onClose();
      }}
      title="Merge Chapter Pages"
      description={
        deleteOriginalAssets
          ? 'Combine two or more pages into a merged replacement image. Original source files will be deleted only after the merged image is saved.'
          : 'Combine two or more pages horizontally or vertically into a new asset. Original source pages remain untouched unless Replace & Delete Originals is enabled.'
      }
      maxWidthClass="max-w-5xl"
    >
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Left: Page Selection, Ordering & Layout Controls */}
        <div className="space-y-4 lg:col-span-6 max-h-[72vh] overflow-y-auto pr-1">
          <div>
            <div className="mb-1.5 flex items-center justify-between text-xs font-medium text-[#E6EDF3]">
              <span>1. Select Pages ({selectedOrderIds.length} selected)</span>
              <span className="text-[11px] text-[#9AA5B4]">Click to toggle</span>
            </div>
            <div className="max-h-36 overflow-y-auto rounded border border-[#222A36] bg-[#0B0D11] p-2 grid grid-cols-2 sm:grid-cols-3 gap-1.5">
              {pages.map((page) => {
                const selectedIdx = selectedOrderIds.indexOf(page.id);
                const isSelected = selectedIdx !== -1;
                return (
                  <button
                    key={page.id}
                    type="button"
                    onClick={() => togglePageSelection(page.id)}
                    className={`flex items-center justify-between rounded border px-2 py-1.5 text-left text-xs transition-colors ${
                      isSelected
                        ? 'border-[#3B82F6] bg-[#3B82F6]/15 text-[#E6EDF3]'
                        : 'border-[#222A36] bg-[#12161D] text-[#9AA5B4] hover:text-[#E6EDF3]'
                    }`}
                  >
                    <span className="truncate font-mono-tabular">Page {page.page_number}</span>
                    {isSelected ? (
                      <span className="ml-1 rounded bg-[#3B82F6] px-1 text-[10px] font-semibold text-white">
                        #{selectedIdx + 1}
                      </span>
                    ) : null}
                  </button>
                );
              })}
            </div>
          </div>

          {selectedOrderIds.length > 0 ? (
            <div>
              <div className="mb-1.5 text-xs font-medium text-[#E6EDF3]">2. Merge Order</div>
              <div className="max-h-32 overflow-y-auto rounded border border-[#222A36] bg-[#0B0D11] divide-y divide-[#222A36]">
                {selectedOrderIds.map((pid, idx) => {
                  const p = pageMap.get(pid);
                  if (!p) return null;
                  return (
                    <div
                      key={pid}
                      className="flex items-center justify-between px-2.5 py-1.5 text-xs"
                    >
                      <span className="font-mono-tabular text-[#E6EDF3]">
                        {idx + 1}. Page {p.page_number}{' '}
                        <span className="text-[#6C7787]">
                          ({p.width ?? '?'}×{p.height ?? '?'}px)
                        </span>
                      </span>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => moveSelected(idx, -1)}
                          className="rounded p-1 text-[#9AA5B4] hover:bg-[#1D2430] hover:text-[#E6EDF3] disabled:opacity-30"
                        >
                          <ArrowUp className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === selectedOrderIds.length - 1}
                          onClick={() => moveSelected(idx, 1)}
                          className="rounded p-1 text-[#9AA5B4] hover:bg-[#1D2430] hover:text-[#E6EDF3] disabled:opacity-30"
                        >
                          <ArrowDown className="h-3 w-3" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : null}

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs text-[#9AA5B4]">Direction</label>
              <div className="grid grid-cols-2 gap-1 rounded border border-[#222A36] bg-[#0B0D11] p-1">
                <button
                  type="button"
                  onClick={() => setDirection('vertical')}
                  className={`flex items-center justify-center gap-1 rounded py-1 text-xs ${
                    direction === 'vertical'
                      ? 'bg-[#1D2430] text-[#E6EDF3]'
                      : 'text-[#9AA5B4] hover:text-[#E6EDF3]'
                  }`}
                >
                  <Rows2 className="h-3.5 w-3.5" />
                  <span>Vertical</span>
                </button>
                <button
                  type="button"
                  onClick={() => setDirection('horizontal')}
                  className={`flex items-center justify-center gap-1 rounded py-1 text-xs ${
                    direction === 'horizontal'
                      ? 'bg-[#1D2430] text-[#E6EDF3]'
                      : 'text-[#9AA5B4] hover:text-[#E6EDF3]'
                  }`}
                >
                  <Columns2 className="h-3.5 w-3.5" />
                  <span>Horizontal</span>
                </button>
              </div>
            </div>

            <div>
              <label className="mb-1 block text-xs text-[#9AA5B4]">Spacing (px)</label>
              <input
                type="number"
                min={0}
                max={2000}
                value={spacing}
                onChange={(e) => setSpacing(Math.max(0, Number(e.target.value) || 0))}
                className="h-8 w-full rounded border border-[#2B3544] bg-[#0B0D11] px-2.5 font-mono-tabular text-xs text-[#E6EDF3] focus:border-[#3B82F6] focus:outline-none"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs text-[#9AA5B4]">Alignment</label>
              <select
                value={alignment}
                onChange={(e) => setAlignment(e.target.value as PageMergeAlignment)}
                className="h-8 w-full rounded border border-[#2B3544] bg-[#0B0D11] px-2 text-xs text-[#E6EDF3] focus:border-[#3B82F6] focus:outline-none"
              >
                <option value="start">Start (Left / Top)</option>
                <option value="center">Center</option>
                <option value="end">End (Right / Bottom)</option>
              </select>
            </div>

            <div>
              <label className="mb-1 block text-xs text-[#9AA5B4]">Cross-Axis Scaling</label>
              <select
                value={scaling}
                onChange={(e) => setScaling(e.target.value as PageMergeScalingMode)}
                className="h-8 w-full rounded border border-[#2B3544] bg-[#0B0D11] px-2 text-xs text-[#E6EDF3] focus:border-[#3B82F6] focus:outline-none"
              >
                <option value="none">None (Native Resolution)</option>
                <option value="fit_min">Fit to Smallest Page</option>
                <option value="fit_max">Fit to Largest Page</option>
                <option value="custom">Custom Width / Height</option>
              </select>
            </div>
          </div>

          {scaling === 'custom' ? (
            <div>
              <label className="mb-1 block text-xs text-[#9AA5B4]">
                Custom Target {direction === 'vertical' ? 'Width' : 'Height'} (px)
              </label>
              <input
                type="number"
                min={32}
                max={20000}
                value={customTargetSize}
                onChange={(e) => setCustomTargetSize(Math.max(32, Number(e.target.value) || 800))}
                className="h-8 w-full rounded border border-[#2B3544] bg-[#0B0D11] px-2.5 font-mono-tabular text-xs text-[#E6EDF3]"
              />
            </div>
          ) : null}

          <div className="rounded border border-[#222A36] bg-[#0B0D11] p-3 space-y-2">
            <label className="inline-flex items-center gap-2 text-xs font-medium text-[#E6EDF3]">
              <input
                type="checkbox"
                checked={enableCrop}
                onChange={(e) => setEnableCrop(e.target.checked)}
                className="h-3.5 w-3.5 accent-[#3B82F6]"
              />
              <span>Crop Merged Output</span>
            </label>
            {enableCrop ? (
              <div className="grid grid-cols-4 gap-2">
                <div>
                  <label className="text-[10px] text-[#9AA5B4]">X</label>
                  <input
                    type="number"
                    min={0}
                    value={cropX}
                    onChange={(e) => setCropX(Math.max(0, Number(e.target.value) || 0))}
                    className="h-7 w-full rounded border border-[#2B3544] bg-[#12161D] px-2 font-mono-tabular text-xs text-[#E6EDF3]"
                  />
                </div>
                <div>
                  <label className="text-[10px] text-[#9AA5B4]">Y</label>
                  <input
                    type="number"
                    min={0}
                    value={cropY}
                    onChange={(e) => setCropY(Math.max(0, Number(e.target.value) || 0))}
                    className="h-7 w-full rounded border border-[#2B3544] bg-[#12161D] px-2 font-mono-tabular text-xs text-[#E6EDF3]"
                  />
                </div>
                <div>
                  <label className="text-[10px] text-[#9AA5B4]">Width</label>
                  <input
                    type="number"
                    min={1}
                    value={cropW}
                    onChange={(e) => setCropW(Math.max(1, Number(e.target.value) || 1))}
                    className="h-7 w-full rounded border border-[#2B3544] bg-[#12161D] px-2 font-mono-tabular text-xs text-[#E6EDF3]"
                  />
                </div>
                <div>
                  <label className="text-[10px] text-[#9AA5B4]">Height</label>
                  <input
                    type="number"
                    min={1}
                    value={cropH}
                    onChange={(e) => setCropH(Math.max(1, Number(e.target.value) || 1))}
                    className="h-7 w-full rounded border border-[#2B3544] bg-[#12161D] px-2 font-mono-tabular text-xs text-[#E6EDF3]"
                  />
                </div>
              </div>
            ) : null}
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs text-[#9AA5B4]">Output Format</label>
              <select
                value={outputFormat}
                onChange={(e) => setOutputFormat(e.target.value as PageMergeOutputFormat)}
                className="h-8 w-full rounded border border-[#2B3544] bg-[#0B0D11] px-2 text-xs text-[#E6EDF3]"
              >
                <option value="png">PNG (Lossless)</option>
                <option value="webp">WebP (Lossless @ 100%)</option>
                <option value="jpeg">JPEG</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs text-[#9AA5B4]">
                Quality {outputFormat === 'png' ? '(Lossless)' : `(${quality}%)`}
              </label>
              <input
                type="range"
                min={50}
                max={100}
                disabled={outputFormat === 'png'}
                value={quality}
                onChange={(e) => setQuality(Number(e.target.value))}
                className="mt-2 w-full accent-[#3B82F6] disabled:opacity-40"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-[#9AA5B4]">Asset Name</label>
              <input
                type="text"
                value={fileName}
                onChange={(e) => setFileName(e.target.value)}
                className="h-8 w-full rounded border border-[#2B3544] bg-[#0B0D11] px-2.5 text-xs text-[#E6EDF3]"
              />
            </div>
            <div className="flex items-end gap-2">
              <div className="flex-1">
                <label className="mb-1 block text-xs text-[#9AA5B4]">Canvas Fill</label>
                <input
                  type="color"
                  disabled={outputFormat !== 'jpeg' && transparentBackground}
                  value={backgroundColor}
                  onChange={(e) => setBackgroundColor(e.target.value)}
                  className="h-8 w-full rounded border border-[#2B3544] bg-[#0B0D11] p-0.5 disabled:opacity-40"
                />
              </div>
              {outputFormat !== 'jpeg' ? (
                <label className="mb-1.5 inline-flex items-center gap-1.5 text-xs text-[#E6EDF3]">
                  <input
                    type="checkbox"
                    checked={transparentBackground}
                    onChange={(e) => setTransparentBackground(e.target.checked)}
                    className="h-3.5 w-3.5 accent-[#3B82F6]"
                  />
                  <span>Transparent</span>
                </label>
              ) : null}
            </div>
          </div>

          <div className="space-y-2 rounded border border-[#222A36] bg-[#0B0D11] p-2.5">
            <label className="inline-flex items-center gap-2 text-xs text-[#E6EDF3]">
              <input
                type="checkbox"
                checked={addAsChapterPage}
                onChange={(e) => {
                  const checked = e.target.checked;
                  setAddAsChapterPage(checked);
                  if (!checked) setDeleteOriginalAssets(false);
                }}
                className="h-3.5 w-3.5 accent-[#3B82F6]"
              />
              <span>Add merged image to chapter sequence</span>
            </label>
            {addAsChapterPage ? (
              <div className="space-y-2">
                <div>
                  <label className="mb-1 block text-[11px] text-[#9AA5B4]">
                    Chapter Sequence Placement
                  </label>
                  <select
                    value={placementMode}
                    onChange={(e) => {
                      const next = e.target.value as SequencePlacementMode;
                      setPlacementMode(next);
                      if (next !== 'replace_selected') {
                        setDeleteOriginalAssets(false);
                      }
                    }}
                    className="h-8 w-full rounded border border-[#2B3544] bg-[#12161D] px-2 text-xs text-[#E6EDF3]"
                  >
                    <option value="replace_selected">
                      Replace selected pages in sequence
                    </option>
                    <option value="insert_before">Insert before selected pages</option>
                    <option value="insert_after">Insert after selected pages</option>
                    <option value="append_end">Add at end of chapter</option>
                  </select>
                </div>

                <div
                  className={`rounded border p-2 text-xs ${
                    willDeleteOriginals
                      ? 'border-[#F59E0B]/50 bg-[#F59E0B]/10'
                      : 'border-[#222A36] bg-[#12161D]'
                  }`}
                >
                  <label className="flex items-start gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={willDeleteOriginals}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        if (checked && placementMode !== 'replace_selected') {
                          setPlacementMode('replace_selected');
                        }
                        setDeleteOriginalAssets(checked);
                      }}
                      className="mt-0.5 h-3.5 w-3.5 shrink-0 accent-[#F59E0B]"
                    />
                    <span className="leading-snug text-[#E6EDF3]">
                      <span className="font-medium">
                        Replace &amp; permanently delete original source images
                      </span>
                      <span className="mt-0.5 block text-[11px] text-[#9AA5B4]">
                        Original files are deleted only after the merged image is saved successfully.
                      </span>
                    </span>
                  </label>
                  {willDeleteOriginals ? (
                    <div className="mt-1.5 flex items-start gap-1.5 text-[11px] text-[#FCA5A5]">
                      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      <span>
                        Permanent deletion cannot be undone. Originals stay untouched if merge fails.
                      </span>
                    </div>
                  ) : null}
                </div>
              </div>
            ) : null}
          </div>
        </div>

        {/* Right: Live Composite Preview */}
        <div className="flex flex-col rounded-lg border border-[#222A36] bg-[#0B0D11] p-3 lg:col-span-6">
          <div className="mb-2 flex items-center justify-between gap-2">
            <div className="text-xs font-medium text-[#E6EDF3]">
              Merge Preview{' '}
              {preview ? (
                <span className="ml-1 font-mono-tabular text-[#60A5FA]">
                  ({preview.width} × {preview.height} px)
                </span>
              ) : null}
            </div>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void handleGeneratePreview()}
              disabled={previewing || selectedOrderIds.length < 2}
            >
              <Eye className="h-3.5 w-3.5" />
              <span>{previewing ? 'Rendering...' : 'Render Preview'}</span>
            </Button>
          </div>

          <div className="flex flex-1 min-h-[340px] max-h-[56vh] items-center justify-center overflow-auto rounded border border-[#222A36] bg-[#12161D] p-3">
            {preview ? (
              <img
                src={preview.previewDataUrl}
                alt="Merged page preview"
                className="max-h-full max-w-full object-contain border border-[#2B3544]"
              />
            ) : (
              <div className="text-center text-xs text-[#6C7787]">
                <Layers className="mx-auto mb-2 h-7 w-7 opacity-50" />
                <p>Select at least 2 pages and click Render Preview before confirming.</p>
              </div>
            )}
          </div>

          {error ? (
            <div className="mt-3 rounded border border-[#DC2626]/40 bg-[#DC2626]/10 px-3 py-2 text-xs text-[#FCA5A5]">
              {error}
            </div>
          ) : null}

          <div className="mt-4 flex items-center justify-end gap-2 border-t border-[#222A36] pt-3">
            <Button variant="secondary" size="sm" onClick={onClose} disabled={merging}>
              Cancel
            </Button>
            <Button
              variant={willDeleteOriginals ? 'danger' : 'primary'}
              size="sm"
              onClick={() => {
                if (willDeleteOriginals) {
                  setConfirmDeleteOpen(true);
                } else {
                  void handleExecuteMerge();
                }
              }}
              disabled={merging || selectedOrderIds.length < 2}
            >
              <Check className="h-3.5 w-3.5" />
              <span>
                {merging
                  ? 'Merging...'
                  : willDeleteOriginals
                    ? 'Merge & Delete Originals'
                    : 'Confirm & Save Merged Asset'}
              </span>
            </Button>
          </div>
        </div>
      </div>

      <ConfirmDialog
        open={confirmDeleteOpen}
        onClose={() => setConfirmDeleteOpen(false)}
        onConfirm={() => void handleExecuteMerge()}
        title="Merge Pages & Permanently Delete Original Images"
        message={`Merge ${selectedOrderIds.length} selected pages and PERMANENTLY DELETE their original source image files from disk after the merged image is successfully saved? This cannot be undone.`}
        confirmLabel="Merge & Delete Originals"
        destructive
        busy={merging}
      />
    </Modal>
  );
}
