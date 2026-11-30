import {
  AlertCircle,
  CheckCircle2,
  Download,
  FolderCheck,
  HardDrive,
  RefreshCw,
} from 'lucide-react';
import JSZip from 'jszip';
import { useEffect, useMemo, useState } from 'react';
import type { ChapterExportSettings, ExportImageFormat } from '../../../../shared/types/phase6.ts';
import type { PageDetail } from '../../../../shared/types/project.ts';
import { BatchPixiExporter } from '../../editor/BatchPixiExporter.ts';
import { useAutoDismissNotice } from '../../hooks/useAutoDismissNotice.ts';
import { dataService } from '../../services/httpDataService.ts';
import { Button } from '../ui/Button.tsx';
import { Modal } from '../ui/Modal.tsx';
import { NoticeBanner } from '../ui/NoticeBanner.tsx';

interface ChapterExportModalProps {
  open: boolean;
  projectId: string;
  chapterId: string;
  chapterNumber: number;
  chapterTitle: string;
  pages: PageDetail[];
  onClose: () => void;
}

type DestinationMode = 'workspace_exports' | 'local_folder' | 'download_zip';

interface ExportPageOutcome {
  pageId: string;
  pageNumber: number;
  status: 'pending' | 'running' | 'completed' | 'failed';
  fileName?: string;
  details?: string;
}

interface DirectoryHandleLike {
  name: string;
  getFileHandle: (
    name: string,
    opts?: { create?: boolean }
  ) => Promise<{
    createWritable: () => Promise<{
      write: (data: Blob) => Promise<void>;
      close: () => Promise<void>;
    }>;
  }>;
}

export function ChapterExportModal({
  open,
  projectId,
  chapterId,
  chapterNumber,
  chapterTitle,
  pages,
  onClose,
}: ChapterExportModalProps) {
  const [selectedPageIds, setSelectedPageIds] = useState<string[]>([]);
  const [format, setFormat] = useState<ExportImageFormat>('png');
  const [resolutionMode, setResolutionMode] = useState<'original' | 'custom'>('original');
  const [customWidth, setCustomWidth] = useState<number>(1200);
  const [customHeight, setCustomHeight] = useState<number>(0);
  const [maintainAspectRatio, setMaintainAspectRatio] = useState(true);
  const [quality, setQuality] = useState(95);
  const [transparentBackground, setTransparentBackground] = useState(false);
  const [backgroundColor, setBackgroundColor] = useState('#FFFFFF');
  const [renderPipeline, setRenderPipeline] = useState<'pixi_editor' | 'raw_asset'>('pixi_editor');
  const [destination, setDestination] = useState<DestinationMode>('download_zip');
  const [outputSubfolder, setOutputSubfolder] = useState('');

  const [dirHandle, setDirHandle] = useState<DirectoryHandleLike | null>(null);
  const [exporting, setExporting] = useState(false);
  const [outcomes, setOutcomes] = useState<ExportPageOutcome[]>([]);
  const [currentPageNum, setCurrentPageNum] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice, clearNotice] = useAutoDismissNotice();

  const supportsDirectoryPicker =
    typeof window !== 'undefined' &&
    typeof (window as Window & { showDirectoryPicker?: unknown }).showDirectoryPicker === 'function';

  useEffect(() => {
    if (!open) return;
    setSelectedPageIds(pages.map((p) => p.id));
    setOutcomes([]);
    setCurrentPageNum(null);
    setError(null);
    setNotice(null);
    if (pages[0]?.width) {
      setCustomWidth(pages[0].width);
    }
  }, [open, pages]);

  const togglePage = (id: string) => {
    setSelectedPageIds((prev) =>
      prev.includes(id) ? prev.filter((p) => p !== id) : [...prev, id]
    );
  };

  const handlePickDirectory = async () => {
    try {
      const picker = (
        window as Window & {
          showDirectoryPicker?: (opts?: { mode?: string }) => Promise<DirectoryHandleLike>;
        }
      ).showDirectoryPicker;
      if (!picker) return;
      const handle = await picker({ mode: 'readwrite' });
      setDirHandle(handle);
      setDestination('local_folder');
    } catch {
      // User cancelled picker
    }
  };

  const runBatchExport = async (targetIds: string[]) => {
    const pagesToExport = pages.filter((p) => targetIds.includes(p.id));
    if (pagesToExport.length === 0) return;

    if (destination === 'local_folder' && !dirHandle) {
      setError('Pick an output folder on your computer first, or switch destination.');
      return;
    }

    setExporting(true);
    setError(null);
    setNotice(null);

    const initialMap = new Map<string, ExportPageOutcome>(
      outcomes.map((o) => [o.pageId, o])
    );
    for (const p of pagesToExport) {
      initialMap.set(p.id, {
        pageId: p.id,
        pageNumber: p.page_number,
        status: 'pending',
      });
    }
    setOutcomes(
      pages
        .filter((p) => initialMap.has(p.id))
        .map((p) => initialMap.get(p.id)!)
    );

    const settings: ChapterExportSettings = {
      format,
      resolutionMode,
      customWidth: resolutionMode === 'custom' && customWidth > 0 ? customWidth : undefined,
      customHeight: resolutionMode === 'custom' && customHeight > 0 ? customHeight : undefined,
      maintainAspectRatio,
      quality,
      transparentBackground: format !== 'jpeg' && transparentBackground,
      backgroundColor,
      renderPipeline,
      outputSubfolder: outputSubfolder.trim(),
    };

    const pixiExporter =
      renderPipeline === 'pixi_editor'
        ? new BatchPixiExporter((assetId) => dataService.getAssetUrl(assetId))
        : null;
    const zip = destination === 'download_zip' ? new JSZip() : null;

    let completedCount = 0;
    let failedCount = 0;

    try {
      for (const page of pagesToExport) {
        setCurrentPageNum(page.page_number);
        setOutcomes((prev) =>
          prev.map((o) => (o.pageId === page.id ? { ...o, status: 'running', details: undefined } : o))
        );

        try {
          let renderedBlob: Blob;
          let outFileName: string;

          if (pixiExporter) {
            const docRecord = await dataService.chapters.getEditorDocument(
              projectId,
              chapterId,
              page.id
            );
            const rendered = await pixiExporter.renderDocument(
              docRecord.document,
              page,
              chapterNumber,
              settings
            );
            renderedBlob = rendered.blob;
            outFileName = rendered.fileName;
          } else {
            const rendered = await dataService.phase6.exportRawPageBlob(
              projectId,
              chapterId,
              page.id,
              {
                format: settings.format,
                quality: settings.quality,
                targetWidth: settings.customWidth,
                targetHeight: settings.customHeight,
                transparentBackground: settings.transparentBackground,
                backgroundColor: settings.backgroundColor,
                useEditedIfAvailable: true,
              }
            );
            renderedBlob = rendered.blob;
            outFileName = rendered.fileName;
          }

          if (destination === 'workspace_exports') {
            const file = new File([renderedBlob], outFileName, { type: renderedBlob.type });
            const saved = await dataService.phase6.saveRenderedPageExport(
              projectId,
              chapterId,
              page.id,
              file,
              { format: settings.format, outputSubfolder: settings.outputSubfolder }
            );
            outFileName = saved.fileName;
          } else if (destination === 'local_folder' && dirHandle) {
            const fh = await dirHandle.getFileHandle(outFileName, { create: true });
            const writable = await fh.createWritable();
            await writable.write(renderedBlob);
            await writable.close();
          } else if (zip) {
            zip.file(outFileName, renderedBlob);
          }

          completedCount += 1;
          setOutcomes((prev) =>
            prev.map((o) =>
              o.pageId === page.id
                ? { ...o, status: 'completed', fileName: outFileName }
                : o
            )
          );
        } catch (pageErr) {
          failedCount += 1;
          setOutcomes((prev) =>
            prev.map((o) =>
              o.pageId === page.id
                ? {
                    ...o,
                    status: 'failed',
                    details:
                      pageErr instanceof Error ? pageErr.message : 'Unexpected export error.',
                  }
                : o
            )
          );
        }
      }

      if (zip && completedCount > 0) {
        const zipBlob = await zip.generateAsync({ type: 'blob' });
        const url = URL.createObjectURL(zipBlob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `ch${chapterNumber}-${chapterTitle.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'export'}.zip`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 10000);
      }

      if (failedCount === 0 && completedCount > 0) {
        setNotice(`Batch export finished: ${completedCount} page(s) exported cleanly.`);
      } else if (failedCount > 0) {
        setError(
          `Batch export finished with ${completedCount} completed and ${failedCount} failed page(s). You can retry failed pages below.`
        );
      }
    } finally {
      pixiExporter?.destroy();
      setExporting(false);
      setCurrentPageNum(null);
    }
  };

  const completedTotal = outcomes.filter((o) => o.status === 'completed').length;
  const failedOutcomes = outcomes.filter((o) => o.status === 'failed');
  const progressPct =
    outcomes.length > 0
      ? Math.round(((completedTotal + failedOutcomes.length) / outcomes.length) * 100)
      : 0;

  const isSelectedSet = useMemo(() => new Set(selectedPageIds), [selectedPageIds]);

  return (
    <Modal
      open={open}
      onClose={() => {
        if (!exporting) onClose();
      }}
      title="Export & Batch Render Chapter Pages"
      description="Render through the PixiJS pipeline (excluding all guides, selection outlines, and editing overlays) or export raw assets."
      maxWidthClass="max-w-4xl"
    >
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Page Selection */}
        <div className="space-y-3 lg:col-span-5">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-[#E6EDF3]">
              Select Pages ({selectedPageIds.length} / {pages.length})
            </span>
            <div className="flex items-center gap-2 text-[11px]">
              <button
                type="button"
                onClick={() => setSelectedPageIds(pages.map((p) => p.id))}
                className="text-[#60A5FA] hover:underline"
              >
                All
              </button>
              <button
                type="button"
                onClick={() => setSelectedPageIds([])}
                className="text-[#9AA5B4] hover:underline"
              >
                None
              </button>
            </div>
          </div>

          <div className="max-h-72 overflow-y-auto rounded border border-[#222A36] bg-[#0B0D11] divide-y divide-[#222A36]">
            {pages.map((p) => (
              <label
                key={p.id}
                className="flex cursor-pointer items-center justify-between px-3 py-2 text-xs hover:bg-[#171C25]"
              >
                <div className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={isSelectedSet.has(p.id)}
                    onChange={() => togglePage(p.id)}
                    disabled={exporting}
                    className="h-3.5 w-3.5 accent-[#3B82F6]"
                  />
                  <span className="font-mono-tabular text-[#E6EDF3]">Page {p.page_number}</span>
                </div>
                <span className="font-mono-tabular text-[11px] text-[#6C7787]">
                  {p.width ?? '?'}×{p.height ?? '?'}px
                </span>
              </label>
            ))}
          </div>
        </div>

        {/* Export Settings */}
        <div className="space-y-3.5 lg:col-span-7">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs text-[#9AA5B4]">Format</label>
              <select
                value={format}
                disabled={exporting}
                onChange={(e) => setFormat(e.target.value as ExportImageFormat)}
                className="h-8 w-full rounded border border-[#2B3544] bg-[#0B0D11] px-2 text-xs text-[#E6EDF3]"
              >
                <option value="png">PNG (Lossless + Alpha)</option>
                <option value="webp">WebP (Quality / Alpha)</option>
                <option value="jpeg">JPG / JPEG</option>
              </select>
            </div>

            <div>
              <label className="mb-1 block text-xs text-[#9AA5B4]">Rendering Pipeline</label>
              <select
                value={renderPipeline}
                disabled={exporting}
                onChange={(e) =>
                  setRenderPipeline(e.target.value as 'pixi_editor' | 'raw_asset')
                }
                className="h-8 w-full rounded border border-[#2B3544] bg-[#0B0D11] px-2 text-xs text-[#E6EDF3]"
              >
                <option value="pixi_editor">PixiJS Editor Composite</option>
                <option value="raw_asset">Raw / Edited Page Asset</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs text-[#9AA5B4]">Resolution</label>
              <select
                value={resolutionMode}
                disabled={exporting}
                onChange={(e) => setResolutionMode(e.target.value as 'original' | 'custom')}
                className="h-8 w-full rounded border border-[#2B3544] bg-[#0B0D11] px-2 text-xs text-[#E6EDF3]"
              >
                <option value="original">Original Resolution</option>
                <option value="custom">Custom Resolution</option>
              </select>
            </div>

            <div>
              <label className="mb-1 block text-xs text-[#9AA5B4]">
                Quality {format === 'png' ? '(PNG Lossless)' : `(${quality}%)`}
              </label>
              <input
                type="range"
                min={10}
                max={100}
                disabled={exporting || format === 'png'}
                value={quality}
                onChange={(e) => setQuality(Number(e.target.value))}
                className="mt-2 w-full accent-[#3B82F6] disabled:opacity-40"
              />
            </div>
          </div>

          {resolutionMode === 'custom' ? (
            <div className="grid grid-cols-3 gap-2 rounded border border-[#222A36] bg-[#0B0D11] p-2.5">
              <div>
                <label className="text-[10px] text-[#9AA5B4]">Width (px)</label>
                <input
                  type="number"
                  min={0}
                  value={customWidth || ''}
                  placeholder="Auto"
                  onChange={(e) => setCustomWidth(Math.max(0, Number(e.target.value) || 0))}
                  className="h-7 w-full rounded border border-[#2B3544] bg-[#12161D] px-2 font-mono-tabular text-xs text-[#E6EDF3]"
                />
              </div>
              <div>
                <label className="text-[10px] text-[#9AA5B4]">Height (px)</label>
                <input
                  type="number"
                  min={0}
                  value={customHeight || ''}
                  placeholder="Auto"
                  onChange={(e) => setCustomHeight(Math.max(0, Number(e.target.value) || 0))}
                  className="h-7 w-full rounded border border-[#2B3544] bg-[#12161D] px-2 font-mono-tabular text-xs text-[#E6EDF3]"
                />
              </div>
              <label className="flex items-end pb-1 gap-1.5 text-xs text-[#E6EDF3]">
                <input
                  type="checkbox"
                  checked={maintainAspectRatio}
                  onChange={(e) => setMaintainAspectRatio(e.target.checked)}
                  className="h-3.5 w-3.5 accent-[#3B82F6]"
                />
                <span>Keep Aspect</span>
              </label>
            </div>
          ) : null}

          <div className="flex flex-wrap items-center justify-between gap-3 rounded border border-[#222A36] bg-[#0B0D11] px-3 py-2 text-xs">
            <label
              className={`inline-flex items-center gap-2 ${
                format === 'jpeg' ? 'opacity-40' : 'text-[#E6EDF3]'
              }`}
            >
              <input
                type="checkbox"
                disabled={format === 'jpeg' || exporting}
                checked={format !== 'jpeg' && transparentBackground}
                onChange={(e) => setTransparentBackground(e.target.checked)}
                className="h-3.5 w-3.5 accent-[#3B82F6]"
              />
              <span>Transparent Background (PNG/WebP)</span>
            </label>

            <div className="flex items-center gap-2">
              <span className="text-[#9AA5B4]">Fill Color</span>
              <input
                type="color"
                disabled={(format !== 'jpeg' && transparentBackground) || exporting}
                value={backgroundColor}
                onChange={(e) => setBackgroundColor(e.target.value)}
                className="h-6 w-10 rounded border border-[#2B3544] bg-[#12161D] p-0.5 disabled:opacity-40"
              />
            </div>
          </div>

          {/* Output Destination Selection */}
          <div className="space-y-2 rounded border border-[#222A36] bg-[#0B0D11] p-3">
            <div className="text-xs font-medium text-[#E6EDF3]">Output Directory / Destination</div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5 text-xs">
              <button
                type="button"
                onClick={() => setDestination('download_zip')}
                className={`flex items-center justify-center gap-1.5 rounded border px-2 py-1.5 ${
                  destination === 'download_zip'
                    ? 'border-[#3B82F6] bg-[#3B82F6]/15 text-[#E6EDF3]'
                    : 'border-[#222A36] text-[#9AA5B4] hover:text-[#E6EDF3]'
                }`}
              >
                <Download className="h-3.5 w-3.5" />
                <span>Download ZIP</span>
              </button>
              <button
                type="button"
                onClick={() => setDestination('workspace_exports')}
                className={`flex items-center justify-center gap-1.5 rounded border px-2 py-1.5 ${
                  destination === 'workspace_exports'
                    ? 'border-[#3B82F6] bg-[#3B82F6]/15 text-[#E6EDF3]'
                    : 'border-[#222A36] text-[#9AA5B4] hover:text-[#E6EDF3]'
                }`}
              >
                <HardDrive className="h-3.5 w-3.5" />
                <span>Workspace Exports</span>
              </button>
              <button
                type="button"
                disabled={!supportsDirectoryPicker}
                onClick={() => void handlePickDirectory()}
                className={`flex items-center justify-center gap-1.5 rounded border px-2 py-1.5 disabled:opacity-40 ${
                  destination === 'local_folder'
                    ? 'border-[#3B82F6] bg-[#3B82F6]/15 text-[#E6EDF3]'
                    : 'border-[#222A36] text-[#9AA5B4] hover:text-[#E6EDF3]'
                }`}
              >
                <FolderCheck className="h-3.5 w-3.5" />
                <span>{dirHandle ? dirHandle.name : 'Pick Local Folder'}</span>
              </button>
            </div>

            {destination === 'workspace_exports' ? (
              <div>
                <label className="mb-0.5 block text-[11px] text-[#9AA5B4]">
                  Optional Exports Subfolder (inside project exports/{chapterId})
                </label>
                <input
                  type="text"
                  value={outputSubfolder}
                  onChange={(e) => setOutputSubfolder(e.target.value)}
                  placeholder="e.g. final-web-release"
                  className="h-7 w-full rounded border border-[#2B3544] bg-[#12161D] px-2 text-xs text-[#E6EDF3]"
                />
              </div>
            ) : null}
          </div>
        </div>
      </div>

      {/* Batch Progress & Per-Page Outcome Summary */}
      {outcomes.length > 0 ? (
        <div className="mt-4 space-y-2 rounded border border-[#222A36] bg-[#0B0D11] p-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="text-[#E6EDF3]">
              {exporting && currentPageNum !== null
                ? `Rendering Page ${currentPageNum}...`
                : 'Batch Export Summary'}
            </span>
            <div className="flex items-center gap-3 font-mono-tabular">
              <span className="text-[#86EFAC]">Completed: {completedTotal}</span>
              <span className="text-[#FCA5A5]">Failed: {failedOutcomes.length}</span>
              <span className="text-[#9AA5B4]">{progressPct}%</span>
            </div>
          </div>
          <div className="h-2 w-full overflow-hidden rounded bg-[#1D2430]">
            <div
              className="h-full bg-[#3B82F6] transition-all"
              style={{ width: `${progressPct}%` }}
            />
          </div>

          <div className="max-h-32 overflow-y-auto divide-y divide-[#222A36] text-xs">
            {outcomes.map((o) => (
              <div key={o.pageId} className="flex items-center justify-between gap-2 py-1">
                <span className="font-mono-tabular text-[#E6EDF3]">Page {o.pageNumber}</span>
                {o.status === 'completed' ? (
                  <span className="inline-flex items-center gap-1 text-[#86EFAC]">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    <span>{o.fileName}</span>
                  </span>
                ) : o.status === 'failed' ? (
                  <span className="inline-flex items-center gap-1 text-[#FCA5A5]">
                    <AlertCircle className="h-3.5 w-3.5" />
                    <span>{o.details}</span>
                  </span>
                ) : o.status === 'running' ? (
                  <span className="text-[#60A5FA]">Rendering...</span>
                ) : (
                  <span className="text-[#6C7787]">Pending</span>
                )}
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {error ? (
        <div className="mt-3 rounded border border-[#DC2626]/40 bg-[#DC2626]/10 px-3 py-2 text-xs text-[#FCA5A5]">
          {error}
        </div>
      ) : null}
      <NoticeBanner message={notice} onDismiss={clearNotice} className="mt-3" />

      <div className="mt-4 flex flex-wrap items-center justify-end gap-2 border-t border-[#222A36] pt-4">
        {failedOutcomes.length > 0 && !exporting ? (
          <Button
            variant="secondary"
            size="sm"
            onClick={() => void runBatchExport(failedOutcomes.map((o) => o.pageId))}
          >
            <RefreshCw className="h-3.5 w-3.5" />
            <span>Retry Failed ({failedOutcomes.length})</span>
          </Button>
        ) : null}
        <Button variant="secondary" size="sm" onClick={onClose} disabled={exporting}>
          Close
        </Button>
        <Button
          variant="primary"
          size="sm"
          disabled={exporting || selectedPageIds.length === 0}
          onClick={() => void runBatchExport(selectedPageIds)}
        >
          <Download className="h-3.5 w-3.5" />
          <span>
            {exporting
              ? 'Exporting...'
              : `Export ${selectedPageIds.length} Page(s)`}
          </span>
        </Button>
      </div>
    </Modal>
  );
}
