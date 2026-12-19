import {
  Crosshair,
  Eye,
  Grid,
  Image as ImageIcon,
  ImagePlus,
  Lock,
  Maximize2,
  Minimize2,
  PanelLeft,
  PanelRight,
  Redo2,
  Ruler,
  Save,
  Trash2,
  Undo2,
  Upload,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { memo, useCallback, useSyncExternalStore } from 'react';
import { PAGE_STATUSES, PAGE_STATUS_LABELS, type PageStatus } from '../../../../shared/constants/domain.ts';
import type { PageDetail } from '../../../../shared/types/project.ts';
import type { EditorEngine, ViewportSnapshot } from '../../editor/EditorEngine.ts';
import { Button } from '../ui/Button.tsx';
import { PageNavigator } from '../ui/PageNavigator.tsx';

const FALLBACK_VIEWPORT_SNAPSHOT: ViewportSnapshot = {
  viewport: { x: 48, y: 36, scale: 0.45 },
  zoomPercent: 45,
};

function ToolbarZoomReadout({ engine }: { engine: EditorEngine | null }) {
  const subscribe = useCallback(
    (listener: () => void) => (engine ? engine.subscribeViewport(listener) : () => {}),
    [engine]
  );
  const getSnapshot = useCallback(
    () => (engine ? engine.getViewportSnapshot() : FALLBACK_VIEWPORT_SNAPSHOT),
    [engine]
  );
  const { zoomPercent } = useSyncExternalStore(subscribe, getSnapshot);

  return (
    <span className="w-11 shrink-0 text-center font-mono-tabular text-xs text-[#E6EDF3]">
      {zoomPercent}%
    </span>
  );
}

interface EditorToolbarProps {
  engine: EditorEngine | null;
  pages: PageDetail[];
  selectedPage: PageDetail | null;
  onSelectPage: (pageId: string) => void;
  onImportChapterPages: () => void;
  onImportLayerImage: () => void;
  onPageStatusChange: (status: PageStatus) => void;
  onDeletePage?: () => void;
  canUndo: boolean;
  canRedo: boolean;
  undoLabel: string | null;
  redoLabel: string | null;
  onUndo: () => void;
  onRedo: () => void;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onFitToScreen: () => void;
  onActualSize: () => void;
  onCenterCanvas: () => void;
  gridEnabled: boolean;
  onToggleGrid: () => void;
  rulersEnabled: boolean;
  onToggleRulers: () => void;
  guidesEnabled: boolean;
  onToggleGuides: () => void;
  toolsOpen: boolean;
  onToggleTools: () => void;
  rightPanelOpen: boolean;
  onToggleRightPanel: () => void;
  fullscreen: boolean;
  onToggleFullscreen: () => void;
  dirty: boolean;
  savingDoc: boolean;
  exportingEdited: boolean;
  onSaveDocument: () => void;
  onExportEditedPage: () => void;
  hasCleanBaseOption?: boolean;
  activeBaseVersion?: 'original' | 'clean';
  switchingBaseVersion?: boolean;
  onSwitchBaseVersion?: (version: 'original' | 'clean') => void;
  hasOriginalPreview?: boolean;
  originalImagePreview?: boolean;
  onToggleOriginalPreview?: () => void;
}

export const EditorToolbar = memo(function EditorToolbar({
  engine,
  pages,
  selectedPage,
  onSelectPage,
  onImportChapterPages,
  onImportLayerImage,
  onPageStatusChange,
  onDeletePage,
  canUndo,
  canRedo,
  undoLabel,
  redoLabel,
  onUndo,
  onRedo,
  onZoomIn,
  onZoomOut,
  onFitToScreen,
  onActualSize,
  onCenterCanvas,
  gridEnabled,
  onToggleGrid,
  rulersEnabled,
  onToggleRulers,
  guidesEnabled,
  onToggleGuides,
  toolsOpen,
  onToggleTools,
  rightPanelOpen,
  onToggleRightPanel,
  fullscreen,
  onToggleFullscreen,
  dirty,
  savingDoc,
  exportingEdited,
  onSaveDocument,
  onExportEditedPage,
  hasCleanBaseOption,
  activeBaseVersion,
  switchingBaseVersion,
  onSwitchBaseVersion,
  hasOriginalPreview,
  originalImagePreview,
  onToggleOriginalPreview,
}: EditorToolbarProps) {
  return (
    <div
      data-testid="editor-toolbar"
      className="flex h-[42px] shrink-0 flex-nowrap items-center justify-between gap-2 overflow-x-auto overflow-y-hidden border-b border-[#1E2532] bg-[#131821] px-3"
    >
      {/* Left: Page switcher & Import */}
      <div className="flex shrink-0 flex-nowrap items-center gap-1.5">
        <button
          type="button"
          onClick={onToggleTools}
          title={toolsOpen ? 'Collapse tools panel' : 'Show tools panel'}
          className={`inline-flex h-7 w-7 shrink-0 items-center justify-center rounded border text-xs transition-colors ${
            toolsOpen
              ? 'border-[#323E52] bg-[#1F2735] text-[#E6EDF3]'
              : 'border-transparent text-[#8B97A8] hover:bg-[#1A212D] hover:text-[#E6EDF3]'
          }`}
        >
          <PanelLeft className="h-3.5 w-3.5" />
        </button>

        <PageNavigator
          pages={pages}
          selectedPageId={selectedPage?.id ?? null}
          onSelectPage={onSelectPage}
          compact
        />

        <Button
          variant="secondary"
          size="xs"
          onClick={onImportChapterPages}
          title="Import new chapter pages"
          className="shrink-0 whitespace-nowrap"
        >
          <Upload className="h-3.5 w-3.5" />
          <span>Add Pages</span>
        </Button>

        <Button
          variant="secondary"
          size="xs"
          onClick={onImportLayerImage}
          title="Import PNG, JPG, JPEG, or WebP image as a layer"
          className="shrink-0 whitespace-nowrap"
        >
          <ImagePlus className="h-3.5 w-3.5" />
          <span>Import Image</span>
        </Button>

        {hasCleanBaseOption && onSwitchBaseVersion ? (
          <div
            className="flex shrink-0 items-center gap-0.5 rounded border border-[#222A36] bg-[#0B0D11] p-0.5 text-[11px]"
            title="Locked Page Background — switch between Original and Approved Clean without altering editable layers"
          >
            <span
              className="inline-flex items-center px-1.5 text-[#9AA5B4]"
              title="Page background is structurally locked against editing"
            >
              <Lock className="h-3 w-3 text-[#FBBF24]" />
            </span>
            <button
              type="button"
              disabled={switchingBaseVersion}
              onClick={() => onSwitchBaseVersion('original')}
              className={`rounded px-2 py-0.5 font-medium whitespace-nowrap transition-colors ${
                activeBaseVersion === 'original'
                  ? 'bg-[#1D2430] text-[#E6EDF3]'
                  : 'text-[#6C7787] hover:text-[#E6EDF3]'
              }`}
            >
              Original
            </button>
            <button
              type="button"
              disabled={switchingBaseVersion}
              onClick={() => onSwitchBaseVersion('clean')}
              className={`rounded px-2 py-0.5 font-medium whitespace-nowrap transition-colors ${
                activeBaseVersion === 'clean'
                  ? 'bg-[#22C55E]/20 text-[#86EFAC]'
                  : 'text-[#6C7787] hover:text-[#E6EDF3]'
              }`}
            >
              Clean
            </button>
          </div>
        ) : null}

        <div className="mx-1 h-4 w-px shrink-0 bg-[#222A36]" />

        {/* Undo / Redo */}
        <button
          type="button"
          onClick={onUndo}
          disabled={!canUndo}
          title={undoLabel ? `Undo ${undoLabel} (Ctrl+Z)` : 'Undo (Ctrl+Z)'}
          className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded text-[#9AA5B4] hover:bg-[#1D2430] hover:text-[#E6EDF3] disabled:opacity-35 disabled:pointer-events-none"
        >
          <Undo2 className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={onRedo}
          disabled={!canRedo}
          title={redoLabel ? `Redo ${redoLabel} (Ctrl+Shift+Z)` : 'Redo (Ctrl+Shift+Z)'}
          className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded text-[#9AA5B4] hover:bg-[#1D2430] hover:text-[#E6EDF3] disabled:opacity-35 disabled:pointer-events-none"
        >
          <Redo2 className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Center: Navigation, Grid, Rulers, Guides */}
      <div className="flex shrink-0 flex-nowrap items-center gap-1">
        <button
          type="button"
          onClick={onZoomOut}
          title="Zoom out"
          className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded text-[#9AA5B4] hover:bg-[#1D2430] hover:text-[#E6EDF3]"
        >
          <ZoomOut className="h-3.5 w-3.5" />
        </button>
        <ToolbarZoomReadout engine={engine} />
        <button
          type="button"
          onClick={onZoomIn}
          title="Zoom in"
          className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded text-[#9AA5B4] hover:bg-[#1D2430] hover:text-[#E6EDF3]"
        >
          <ZoomIn className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={onFitToScreen}
          title="Fit canvas to viewport (Ctrl+0)"
          className="rounded px-2 py-1 text-[11px] font-medium text-[#9AA5B4] whitespace-nowrap shrink-0 hover:bg-[#1D2430] hover:text-[#E6EDF3]"
        >
          Fit
        </button>
        <button
          type="button"
          onClick={onActualSize}
          title="Actual size 100% (Ctrl+1)"
          className="rounded px-2 py-1 font-mono-tabular text-[11px] font-medium text-[#9AA5B4] whitespace-nowrap shrink-0 hover:bg-[#1D2430] hover:text-[#E6EDF3]"
        >
          100%
        </button>
        <button
          type="button"
          onClick={onCenterCanvas}
          title="Center canvas"
          className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded text-[#9AA5B4] hover:bg-[#1D2430] hover:text-[#E6EDF3]"
        >
          <Crosshair className="h-3.5 w-3.5" />
        </button>

        <div className="mx-1 h-4 w-px shrink-0 bg-[#222A36]" />

        <button
          type="button"
          onClick={onToggleGrid}
          title="Toggle pixel grid"
          className={`inline-flex h-7 items-center gap-1 rounded px-2 text-[11px] font-medium whitespace-nowrap shrink-0 transition-colors ${
            gridEnabled
              ? 'bg-[#3B82F6]/20 text-[#93C5FD]'
              : 'text-[#9AA5B4] hover:bg-[#1D2430] hover:text-[#E6EDF3]'
          }`}
        >
          <Grid className="h-3.5 w-3.5" />
          <span>Grid</span>
        </button>
        <button
          type="button"
          onClick={onToggleRulers}
          title="Toggle pixel rulers"
          className={`inline-flex h-7 items-center gap-1 rounded px-2 text-[11px] font-medium whitespace-nowrap shrink-0 transition-colors ${
            rulersEnabled
              ? 'bg-[#3B82F6]/20 text-[#93C5FD]'
              : 'text-[#9AA5B4] hover:bg-[#1D2430] hover:text-[#E6EDF3]'
          }`}
        >
          <Ruler className="h-3.5 w-3.5" />
          <span>Rulers</span>
        </button>
        <button
          type="button"
          onClick={onToggleGuides}
          title="Toggle guide lines"
          className={`inline-flex h-7 items-center gap-1 rounded px-2 text-[11px] font-medium whitespace-nowrap shrink-0 transition-colors ${
            guidesEnabled
              ? 'bg-[#3B82F6]/20 text-[#93C5FD]'
              : 'text-[#9AA5B4] hover:bg-[#1D2430] hover:text-[#E6EDF3]'
          }`}
        >
          <Eye className="h-3.5 w-3.5" />
          <span>Guides</span>
        </button>

        {hasOriginalPreview && onToggleOriginalPreview ? (
          <>
            <div className="mx-1 h-4 w-px shrink-0 bg-[#222A36]" />
            <button
              type="button"
              onClick={onToggleOriginalPreview}
              aria-pressed={Boolean(originalImagePreview)}
              title="Overlay original artwork above all text, boxes, and editor overlays (O)"
              className={`inline-flex h-7 items-center gap-1 rounded border px-2 text-[11px] font-medium whitespace-nowrap shrink-0 transition-colors ${
                originalImagePreview
                  ? 'border-[#F59E0B]/55 bg-[#F59E0B]/20 text-[#FCD34D]'
                  : 'border-transparent text-[#9AA5B4] hover:bg-[#1D2430] hover:text-[#E6EDF3]'
              }`}
            >
              <ImageIcon className="h-3.5 w-3.5" />
              <span>Original Preview</span>
            </button>
          </>
        ) : null}
      </div>

      {/* Right: Status, Save & Render Edited Output */}
      <div className="flex shrink-0 flex-nowrap items-center gap-1.5">
        {selectedPage ? (
          <>
            <select
              value={selectedPage.status}
              aria-label="Page status"
              onChange={(e) => onPageStatusChange(e.target.value as PageStatus)}
              className="h-7 shrink-0 rounded border border-[#2B3544] bg-[#0B0D11] px-2 text-[11px] text-[#E6EDF3] focus:border-[#3B82F6] focus:outline-none"
            >
              {PAGE_STATUSES.map((st) => (
                <option key={st} value={st}>
                  {PAGE_STATUS_LABELS[st]}
                </option>
              ))}
            </select>
            {onDeletePage ? (
              <button
                type="button"
                onClick={onDeletePage}
                title={`Delete Page ${selectedPage.page_number}`}
                aria-label={`Delete Page ${selectedPage.page_number}`}
                className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded border border-[#2B3544] text-[#9AA5B4] hover:border-[#DC2626]/50 hover:bg-[#DC2626]/15 hover:text-[#FCA5A5]"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            ) : null}
          </>
        ) : null}

        <Button
          variant="secondary"
          size="xs"
          onClick={onSaveDocument}
          disabled={savingDoc}
          title="Save editor layers and properties to SQLite (Ctrl+S)"
          className="min-w-[82px] shrink-0 justify-center whitespace-nowrap"
        >
          <Save className="h-3.5 w-3.5 shrink-0" />
          <span>{savingDoc ? 'Saving...' : dirty ? 'Save*' : 'Saved'}</span>
        </Button>

        <Button
          variant="primary"
          size="xs"
          onClick={onExportEditedPage}
          disabled={exportingEdited || !selectedPage}
          title="Render flattened PixiJS canvas as the chapter page's edited output"
          className="min-w-[132px] shrink-0 justify-center whitespace-nowrap"
        >
          <span>{exportingEdited ? 'Rendering...' : 'Render Edited Page'}</span>
        </Button>

        <button
          type="button"
          onClick={onToggleFullscreen}
          title={fullscreen ? 'Exit expanded editor' : 'Expand editor'}
          className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded border border-[#222A36] text-[#8B97A8] hover:bg-[#1A212D] hover:text-[#E6EDF3]"
        >
          {fullscreen ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
        </button>

        <button
          type="button"
          onClick={onToggleRightPanel}
          title={rightPanelOpen ? 'Collapse inspector & layers' : 'Show inspector & layers'}
          className={`inline-flex h-7 w-7 shrink-0 items-center justify-center rounded border text-xs transition-colors ${
            rightPanelOpen
              ? 'border-[#323E52] bg-[#1F2735] text-[#E6EDF3]'
              : 'border-transparent text-[#8B97A8] hover:bg-[#1A212D] hover:text-[#E6EDF3]'
          }`}
        >
          <PanelRight className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
});
