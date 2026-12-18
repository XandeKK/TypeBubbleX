import {
  ChevronLeft,
  ChevronRight,
  Columns2,
  Image as ImageIcon,
  Languages,
  Maximize2,
  PanelRight,
  Rows3,
  Sparkles,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  PAGE_STATUS_LABELS,
  READING_DIRECTION_LABELS,
  type ReadingDirection,
} from '../../../../shared/constants/domain.ts';
import type { PageDetail } from '../../../../shared/types/project.ts';
import { dataService } from '../../services/httpDataService.ts';
import { Button } from '../ui/Button.tsx';
import { PageNavigator } from '../ui/PageNavigator.tsx';
import {
  ToolbarDivider,
  ToolbarIconButton,
  ToolbarSegmentedControl,
  ToolbarToggleButton,
  WorkspaceEmptyState,
  WorkspacePanelHeader,
  WorkspaceStatusBar,
  WorkspaceToolbar,
} from './workspace/ChapterWorkspacePrimitives.tsx';

type ReaderLayoutMode = 'single' | 'vertical';
type ReaderFitMode = 'fit-page' | 'fit-width' | 'custom';

interface ChapterReadingPreviewViewProps {
  pages: PageDetail[];
  selectedPage: PageDetail | null;
  readingDirection: ReadingDirection;
  showEditedInReader: boolean;
  onChangeShowEditedInReader: (value: boolean) => void;
  onSelectPage: (pageId: string) => void;
  onOpenTranslation: (pageId: string) => void;
  onOpenEditor: (pageId: string) => void;
}

export function ChapterReadingPreviewView({
  pages,
  selectedPage,
  readingDirection,
  showEditedInReader,
  onChangeShowEditedInReader,
  onSelectPage,
  onOpenTranslation,
  onOpenEditor,
}: ChapterReadingPreviewViewProps) {
  const [layoutMode, setLayoutMode] = useState<ReaderLayoutMode>(() =>
    readingDirection === 'vertical' ? 'vertical' : 'single'
  );
  const [fitMode, setFitMode] = useState<ReaderFitMode>('fit-page');
  const [zoomPercent, setZoomPercent] = useState(100);
  const [inspectorOpen, setInspectorOpen] = useState(true);
  const pageRefs = useRef<Record<string, HTMLDivElement | null>>({});

  const selectedIndex = useMemo(() => {
    if (!selectedPage) return -1;
    return pages.findIndex((p) => p.id === selectedPage.id);
  }, [pages, selectedPage]);

  // Keyboard navigation in Single Page mode and zoom shortcuts
  useEffect(() => {
    if (pages.length === 0) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }

      if (layoutMode === 'single') {
        const isRtl = readingDirection === 'rtl';
        if (event.key === 'ArrowRight') {
          const nextIdx = isRtl ? selectedIndex - 1 : selectedIndex + 1;
          if (nextIdx >= 0 && nextIdx < pages.length) {
            event.preventDefault();
            onSelectPage(pages[nextIdx].id);
          }
        } else if (event.key === 'ArrowLeft') {
          const nextIdx = isRtl ? selectedIndex + 1 : selectedIndex - 1;
          if (nextIdx >= 0 && nextIdx < pages.length) {
            event.preventDefault();
            onSelectPage(pages[nextIdx].id);
          }
        }
      }

      if (event.key === '+' || event.key === '=') {
        event.preventDefault();
        setFitMode('custom');
        setZoomPercent((prev) => Math.min(250, prev + 15));
      } else if (event.key === '-') {
        event.preventDefault();
        setFitMode('custom');
        setZoomPercent((prev) => Math.max(30, prev - 15));
      } else if (event.key === '0') {
        event.preventDefault();
        setFitMode('fit-page');
        setZoomPercent(100);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [layoutMode, pages, selectedIndex, readingDirection, onSelectPage]);

  const handleSelectPageFromList = (pageId: string) => {
    onSelectPage(pageId);
    if (layoutMode === 'vertical') {
      pageRefs.current[pageId]?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const resolvePageAsset = (page: PageDetail) => {
    if (showEditedInReader && page.edited_asset_id) {
      return {
        url: dataService.getAssetUrl(page.edited_asset_id),
        versionLabel: 'Edited',
      };
    }
    return {
      url: dataService.getAssetUrl(page.original_asset_id),
      versionLabel: 'Original',
    };
  };

  const activeAssetInfo = selectedPage ? resolvePageAsset(selectedPage) : null;

  const singleImageStyle = useMemo(() => {
    if (fitMode === 'fit-page') {
      return undefined;
    }
    if (fitMode === 'fit-width') {
      return { width: 'min(960px, 100%)', height: 'auto' };
    }
    return { width: `${Math.round((820 * zoomPercent) / 100)}px`, maxWidth: 'none', height: 'auto' };
  }, [fitMode, zoomPercent]);

  const verticalContainerStyle = useMemo(() => {
    if (fitMode === 'fit-width' || fitMode === 'fit-page') {
      return { width: 'min(820px, 100%)' };
    }
    return { width: `${Math.round((820 * zoomPercent) / 100)}px`, maxWidth: '100%' };
  }, [fitMode, zoomPercent]);

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-[#090B0F]">
      <WorkspaceToolbar
        left={
          <>
            <PageNavigator
              pages={pages}
              selectedPageId={selectedPage?.id ?? null}
              onSelectPage={handleSelectPageFromList}
              compact
            />

            <ToolbarDivider />

            <ToolbarSegmentedControl<ReaderLayoutMode>
              ariaLabel="Reading layout mode"
              value={layoutMode}
              onChange={setLayoutMode}
              options={[
                {
                  id: 'single',
                  label: 'Single Page',
                  icon: <Columns2 className="h-3.5 w-3.5" />,
                },
                {
                  id: 'vertical',
                  label: 'Vertical Scroll',
                  icon: <Rows3 className="h-3.5 w-3.5" />,
                },
              ]}
            />
          </>
        }
        center={
          <div className="flex items-center gap-1">
            <ToolbarIconButton
              title="Zoom out (-)"
              onClick={() => {
                setFitMode('custom');
                setZoomPercent((prev) => Math.max(30, prev - 15));
              }}
            >
              <ZoomOut className="h-3.5 w-3.5" />
            </ToolbarIconButton>
            <span className="min-w-[44px] text-center font-mono-tabular text-[11px] text-[#C9D3DF]">
              {fitMode === 'fit-page'
                ? 'Fit'
                : fitMode === 'fit-width'
                  ? 'Width'
                  : `${zoomPercent}%`}
            </span>
            <ToolbarIconButton
              title="Zoom in (+)"
              onClick={() => {
                setFitMode('custom');
                setZoomPercent((prev) => Math.min(250, prev + 15));
              }}
            >
              <ZoomIn className="h-3.5 w-3.5" />
            </ToolbarIconButton>
            <ToolbarDivider />
            <ToolbarToggleButton
              active={fitMode === 'fit-page'}
              accent="neutral"
              onClick={() => {
                setFitMode('fit-page');
                setZoomPercent(100);
              }}
              title="Fit full page in viewport (0)"
            >
              <Maximize2 className="h-3 w-3" />
              <span>Fit Page</span>
            </ToolbarToggleButton>
            <ToolbarToggleButton
              active={fitMode === 'fit-width'}
              accent="neutral"
              onClick={() => {
                setFitMode('fit-width');
                setZoomPercent(100);
              }}
            >
              <span>Fit Width</span>
            </ToolbarToggleButton>
            <ToolbarToggleButton
              active={fitMode === 'custom' && zoomPercent === 100}
              accent="neutral"
              onClick={() => {
                setFitMode('custom');
                setZoomPercent(100);
              }}
            >
              <span className="font-mono-tabular">100%</span>
            </ToolbarToggleButton>
          </div>
        }
        right={
          <>
            <ToolbarToggleButton
              active={showEditedInReader}
              accent="emerald"
              onClick={() => onChangeShowEditedInReader(!showEditedInReader)}
              title="Display edited/typeset pages whenever available"
            >
              <Sparkles className="h-3.5 w-3.5" />
              <span>Prefer Edited</span>
            </ToolbarToggleButton>

            {selectedPage ? (
              <Button
                variant="secondary"
                size="xs"
                onClick={() => onOpenEditor(selectedPage.id)}
              >
                <ImageIcon className="h-3.5 w-3.5" />
                <span>Edit Page</span>
              </Button>
            ) : null}

            <ToolbarDivider />

            <ToolbarIconButton
              active={inspectorOpen}
              onClick={() => setInspectorOpen((prev) => !prev)}
              title={inspectorOpen ? 'Hide pages panel' : 'Show pages panel'}
            >
              <PanelRight className="h-3.5 w-3.5" />
            </ToolbarIconButton>
          </>
        }
      />

      {/* Main reader viewport + collapsible page list / info panel */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <div className="relative flex min-w-0 flex-1 flex-col overflow-hidden bg-[#090B0F]">
          <div className="flex-1 overflow-auto p-5">
            {layoutMode === 'vertical' ? (
              <div className="mx-auto space-y-2" style={verticalContainerStyle}>
                {pages.map((page) => {
                  const asset = resolvePageAsset(page);
                  const isCurrent = selectedPage?.id === page.id;
                  return (
                    <div
                      key={page.id}
                      ref={(el) => {
                        pageRefs.current[page.id] = el;
                      }}
                      onClick={() => onSelectPage(page.id)}
                      className={`transition-colors ${
                        isCurrent ? 'ring-1 ring-[#3B82F6]/60' : ''
                      }`}
                    >
                      {asset.url ? (
                        <img
                          src={asset.url}
                          alt={`Page ${page.page_number}`}
                          className="block w-full select-none"
                        />
                      ) : (
                        <div className="flex flex-col items-center justify-center gap-2 border border-dashed border-[#2A3342] bg-[#12161D] px-6 py-12 text-center">
                          <div className="text-sm font-medium text-[#E6EDF3]">
                            Page {page.page_number} — Image no longer available
                          </div>
                          <p className="max-w-md text-xs text-[#8B97A8]">
                            This page&apos;s image file was removed (for example, via Storage
                            Cleanup). All saved translations, text layers, fonts, and styling
                            remain preserved.
                          </p>
                          <div className="mt-1 flex flex-wrap items-center justify-center gap-2">
                            <Button
                              variant="secondary"
                              size="xs"
                              onClick={() => onOpenTranslation(page.id)}
                            >
                              <Languages className="h-3.5 w-3.5" />
                              <span>Open Translation</span>
                            </Button>
                            <Button
                              variant="secondary"
                              size="xs"
                              onClick={() => onOpenEditor(page.id)}
                            >
                              <ImageIcon className="h-3.5 w-3.5" />
                              <span>Open Image Editor</span>
                            </Button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            ) : selectedPage ? (
              <div
                className={
                  fitMode === 'fit-page'
                    ? 'flex h-full w-full items-center justify-center overflow-hidden'
                    : 'flex min-h-full flex-col items-center justify-center'
                }
              >
                {activeAssetInfo?.url ? (
                  <img
                    src={activeAssetInfo.url}
                    alt={`Page ${selectedPage.page_number}`}
                    style={singleImageStyle}
                    className={
                      fitMode === 'fit-page'
                        ? 'block max-h-full max-w-full select-none rounded-sm border border-[#1E2532] object-contain shadow-[0_12px_36px_rgba(0,0,0,0.45)]'
                        : 'block select-none rounded-sm border border-[#1E2532] shadow-[0_12px_36px_rgba(0,0,0,0.45)]'
                    }
                  />
                ) : (
                  <WorkspaceEmptyState
                    icon={<ImageIcon className="h-5 w-5" />}
                    title={`Page ${selectedPage.page_number} — Image no longer available`}
                    description="This page's image file was removed (for example, via Storage Cleanup). All saved translations, text layers, fonts, and styling remain preserved."
                    actions={
                      <>
                        <Button
                          variant="secondary"
                          size="xs"
                          onClick={() => onOpenTranslation(selectedPage.id)}
                        >
                          <Languages className="h-3.5 w-3.5" />
                          <span>Open Translation</span>
                        </Button>
                        <Button
                          variant="secondary"
                          size="xs"
                          onClick={() => onOpenEditor(selectedPage.id)}
                        >
                          <ImageIcon className="h-3.5 w-3.5" />
                          <span>Open Image Editor</span>
                        </Button>
                      </>
                    }
                  />
                )}
              </div>
            ) : null}
          </div>

          {/* Subtle corner page turn controls in Single Page mode */}
          {layoutMode === 'single' && pages.length > 1 && selectedPage ? (
            <div className="pointer-events-none absolute inset-x-4 bottom-4 flex items-center justify-between">
              <Button
                variant="secondary"
                size="xs"
                className="pointer-events-auto bg-[#12161D]/90 backdrop-blur-sm"
                disabled={selectedIndex <= 0}
                onClick={() => {
                  const prev = pages[selectedIndex - 1];
                  if (prev) onSelectPage(prev.id);
                }}
              >
                <ChevronLeft className="h-3.5 w-3.5" />
                <span>Prev</span>
              </Button>
              <Button
                variant="secondary"
                size="xs"
                className="pointer-events-auto bg-[#12161D]/90 backdrop-blur-sm"
                disabled={selectedIndex >= pages.length - 1}
                onClick={() => {
                  const next = pages[selectedIndex + 1];
                  if (next) onSelectPage(next.id);
                }}
              >
                <span>Next</span>
                <ChevronRight className="h-3.5 w-3.5" />
              </Button>
            </div>
          ) : null}
        </div>

        {/* Collapsible right side panel: Page info + thumbnail navigator */}
        {inspectorOpen ? (
          <aside className="flex w-[248px] shrink-0 flex-col border-l border-[#1E2532] bg-[#12161D]">
            <WorkspacePanelHeader title="Pages" meta={`${pages.length}`} />

            {selectedPage ? (
              <div className="shrink-0 space-y-2 border-b border-[#1E2532] px-3 py-2.5 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-mono-tabular font-semibold text-[#E6EDF3]">
                    Page {selectedPage.page_number}
                  </span>
                  <span className="text-[11px] text-[#8B97A8]">
                    {PAGE_STATUS_LABELS[selectedPage.status]}
                  </span>
                </div>
                <div className="flex items-center justify-between text-[11px] text-[#7B8797]">
                  <span className="font-mono-tabular">
                    {selectedPage.width && selectedPage.height
                      ? `${selectedPage.width} × ${selectedPage.height}px`
                      : 'Dimensions pending'}
                  </span>
                  <span>{activeAssetInfo?.versionLabel ?? '—'}</span>
                </div>
                <div className="flex items-center gap-1.5 pt-0.5">
                  <Button
                    variant="secondary"
                    size="xs"
                    className="flex-1"
                    onClick={() => onOpenTranslation(selectedPage.id)}
                  >
                    <Languages className="h-3 w-3" />
                    <span>Translate</span>
                  </Button>
                  <Button
                    variant="secondary"
                    size="xs"
                    className="flex-1"
                    onClick={() => onOpenEditor(selectedPage.id)}
                  >
                    <ImageIcon className="h-3 w-3" />
                    <span>Typeset</span>
                  </Button>
                </div>
              </div>
            ) : null}

            <div className="flex-1 space-y-1.5 overflow-y-auto p-2.5">
              {pages.map((page) => {
                const asset = resolvePageAsset(page);
                const isSelected = selectedPage?.id === page.id;
                return (
                  <button
                    key={page.id}
                    type="button"
                    onClick={() => handleSelectPageFromList(page.id)}
                    className={`flex w-full items-center gap-2.5 rounded border p-1.5 text-left transition-colors ${
                      isSelected
                        ? 'border-[#3B82F6] bg-[#172133]'
                        : 'border-transparent bg-[#0E1218] hover:border-[#242D3C] hover:bg-[#141A24]'
                    }`}
                  >
                    <div className="h-12 w-9 shrink-0 overflow-hidden rounded-sm bg-[#090B0F] flex items-center justify-center">
                      {asset.url ? (
                        <img
                          src={asset.url}
                          alt={`Page ${page.page_number}`}
                          loading="lazy"
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <ImageIcon className="h-3.5 w-3.5 text-[#4B5563]" />
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-1">
                        <span className="font-mono-tabular text-xs font-medium text-[#E6EDF3]">
                          Page {page.page_number}
                        </span>
                        {page.edited_asset_id ? (
                          <span className="text-[10px] font-medium text-[#86EFAC]">Edited</span>
                        ) : null}
                      </div>
                      <div className="mt-0.5 truncate text-[11px] text-[#7B8797]">
                        {page.width && page.height
                          ? `${page.width}×${page.height}`
                          : PAGE_STATUS_LABELS[page.status]}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </aside>
        ) : null}
      </div>

      <WorkspaceStatusBar
        left={
          <>
            <span>{READING_DIRECTION_LABELS[readingDirection]}</span>
            <span className="text-[#2D3748]">·</span>
            <span className="font-mono-tabular text-[#C9D3DF]">
              {selectedIndex >= 0 ? `Page ${selectedIndex + 1} / ${pages.length}` : `${pages.length} pages`}
            </span>
            {selectedPage?.width && selectedPage?.height ? (
              <>
                <span className="text-[#2D3748]">·</span>
                <span className="font-mono-tabular">
                  {selectedPage.width} × {selectedPage.height}px
                </span>
              </>
            ) : null}
            {activeAssetInfo ? (
              <>
                <span className="text-[#2D3748]">·</span>
                <span>Showing {activeAssetInfo.versionLabel}</span>
              </>
            ) : null}
          </>
        }
        right={
          <>
            <span className="font-mono-tabular">
              {fitMode === 'fit-page'
                ? 'Fit Page'
                : fitMode === 'fit-width'
                  ? 'Fit Width'
                  : `${zoomPercent}%`}
            </span>
            <span className="hidden sm:inline text-[#2D3748]">·</span>
            <span className="hidden sm:inline text-[#6C7787]">← / → Navigate · + / − Zoom</span>
          </>
        }
      />
    </div>
  );
}
