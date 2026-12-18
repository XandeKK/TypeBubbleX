import type { EditorToolId } from '../../../../shared/types/editor.ts';
import type { DocumentPoint } from '../../editor/EditorDocument.ts';

interface EditorStatusBarProps {
  docWidth: number;
  docHeight: number;
  zoomPercent: number;
  effectiveTool: EditorToolId;
  maskEditLayerId?: string | null;
  cursorDocPoint: DocumentPoint | null;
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

export function EditorStatusBar({
  docWidth,
  docHeight,
  zoomPercent,
  effectiveTool,
  maskEditLayerId = null,
  cursorDocPoint,
  selectedCount,
  layerCount,
  dirty,
  saving,
  lastSavedAt,
}: EditorStatusBarProps) {
  return (
    <div className="flex min-h-[28px] shrink-0 flex-wrap items-center justify-between gap-3 border-t border-[#1E2532] bg-[#11151C] px-3 py-1 text-[11px] text-[#8B97A8]">
      <div className="flex flex-wrap items-center gap-2.5">
        <span className="font-mono-tabular text-[#C9D3DF]">
          {docWidth} × {docHeight}px
        </span>
        <span aria-hidden="true">·</span>
        <span className="font-mono-tabular">Zoom: {zoomPercent}%</span>
        <span aria-hidden="true">·</span>
        <span>Tool: {TOOL_LABELS[effectiveTool]}</span>
        {maskEditLayerId ? (
          <>
            <span aria-hidden="true">·</span>
            <span className="font-medium text-[#F59E0B]">Mask Edit Mode</span>
          </>
        ) : null}
        <span aria-hidden="true">·</span>
        <span className="font-mono-tabular">
          Cursor:{' '}
          {cursorDocPoint
            ? `${Math.round(cursorDocPoint.x)}, ${Math.round(cursorDocPoint.y)}`
            : '—'}
        </span>
      </div>

      <div className="flex items-center gap-3">
        <span className="font-mono-tabular">
          Selected: {selectedCount} / {layerCount} layer(s)
        </span>
        <span aria-hidden="true">·</span>
        <span>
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
}
