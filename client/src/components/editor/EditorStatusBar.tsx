import { memo, useCallback, useSyncExternalStore } from 'react';
import type { EditorToolId } from '../../../../shared/types/editor.ts';
import type { EditorEngine, ViewportSnapshot } from '../../editor/EditorEngine.ts';

const FALLBACK_VIEWPORT_SNAPSHOT: ViewportSnapshot = {
  viewport: { x: 48, y: 36, scale: 0.45 },
  zoomPercent: 45,
};

function StatusZoomReadout({ engine }: { engine: EditorEngine | null }) {
  const subscribe = useCallback(
    (listener: () => void) => (engine ? engine.subscribeViewport(listener) : () => {}),
    [engine]
  );
  const getSnapshot = useCallback(
    () => (engine ? engine.getViewportSnapshot() : FALLBACK_VIEWPORT_SNAPSHOT),
    [engine]
  );
  const { zoomPercent } = useSyncExternalStore(subscribe, getSnapshot);

  return <span className="inline-block w-[74px] shrink-0 font-mono-tabular">Zoom: {zoomPercent}%</span>;
}

function StatusCursorReadout({ engine }: { engine: EditorEngine | null }) {
  const subscribe = useCallback(
    (listener: () => void) => (engine ? engine.subscribeCursor(listener) : () => {}),
    [engine]
  );
  const getSnapshot = useCallback(
    () => (engine ? engine.getCursorDocPoint() : null),
    [engine]
  );
  const cursorDocPoint = useSyncExternalStore(subscribe, getSnapshot);

  return (
    <span className="inline-block w-[128px] shrink-0 font-mono-tabular">
      Cursor:{' '}
      {cursorDocPoint
        ? `${Math.round(cursorDocPoint.x)}, ${Math.round(cursorDocPoint.y)}`
        : '—'}
    </span>
  );
}

interface EditorStatusBarProps {
  engine: EditorEngine | null;
  docWidth: number;
  docHeight: number;
  effectiveTool: EditorToolId;
  maskEditLayerId?: string | null;
  selectedCount: number;
  layerCount: number;
  dirty: boolean;
  saving: boolean;
  lastSavedAt: string | null;
}

const TOOL_LABELS: Record<EditorToolId, string> = {
  select: 'Select',
  pan: 'Pan',
  text: 'Text',
  perspective: 'Perspective',
  curve: 'Curved Text',
  brush: 'Mask Brush',
  guide: 'Guide',
  zoom: 'Zoom',
};

export const EditorStatusBar = memo(function EditorStatusBar({
  engine,
  docWidth,
  docHeight,
  effectiveTool,
  maskEditLayerId = null,
  selectedCount,
  layerCount,
  dirty,
  saving,
  lastSavedAt,
}: EditorStatusBarProps) {
  return (
    <div
      data-testid="editor-status-bar"
      className="flex h-[28px] shrink-0 flex-nowrap items-center justify-between gap-3 overflow-hidden whitespace-nowrap border-t border-[#1E2532] bg-[#11151C] px-3 text-[11px] text-[#8B97A8]"
    >
      <div className="flex min-w-0 flex-nowrap items-center gap-2.5 overflow-hidden">
        <span className="shrink-0 font-mono-tabular text-[#C9D3DF]">
          {docWidth} × {docHeight}px
        </span>
        <span aria-hidden="true" className="shrink-0">
          ·
        </span>
        <StatusZoomReadout engine={engine} />
        <span aria-hidden="true" className="shrink-0">
          ·
        </span>
        <span className="shrink-0">Tool: {TOOL_LABELS[effectiveTool]}</span>
        {maskEditLayerId ? (
          <>
            <span aria-hidden="true" className="shrink-0">
              ·
            </span>
            <span className="shrink-0 font-medium text-[#F59E0B]">Mask Edit Mode</span>
          </>
        ) : null}
        <span aria-hidden="true" className="shrink-0">
          ·
        </span>
        <StatusCursorReadout engine={engine} />
      </div>

      <div className="flex shrink-0 flex-nowrap items-center gap-3">
        <span className="shrink-0 font-mono-tabular">
          Selected: {selectedCount} / {layerCount} layer(s)
        </span>
        <span aria-hidden="true" className="shrink-0">
          ·
        </span>
        <span
          data-testid="editor-status-save-label"
          className="inline-block w-[148px] shrink-0 truncate text-right font-mono-tabular"
        >
          {saving
            ? 'Saving document...'
            : dirty
              ? 'Pending autosave'
              : lastSavedAt
                ? `Saved at ${new Date(lastSavedAt).toLocaleTimeString()}`
                : 'Synced'}
        </span>
      </div>
    </div>
  );
});
