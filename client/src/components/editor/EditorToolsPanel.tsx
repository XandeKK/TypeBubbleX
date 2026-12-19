import {
  Brush,
  CopyPlus,
  FolderPlus,
  Hand,
  ImagePlus,
  MousePointer2,
  Pentagon,
  Search,
  SeparatorVertical,
  SlidersHorizontal,
  Spline,
  Trash2,
  Type,
} from 'lucide-react';
import { memo } from 'react';
import type { EditorToolId } from '../../../../shared/types/editor.ts';

interface EditorToolsPanelProps {
  activeTool: EditorToolId;
  effectiveTool: EditorToolId;
  hasSelection: boolean;
  onSelectTool: (tool: EditorToolId) => void;
  onAddImage: () => void;
  onAddText: () => void;
  onAddEffect: () => void;
  onAddMask: () => void;
  onAddGroup: () => void;
  onDuplicateSelection: () => void;
  onDeleteSelection: () => void;
}

const TOOL_BUTTONS: Array<{
  id: EditorToolId;
  label: string;
  shortcut: string;
  icon: typeof MousePointer2;
}> = [
  { id: 'select', label: 'Select & Transform', shortcut: 'V', icon: MousePointer2 },
  { id: 'pan', label: 'Pan (or Space+Drag)', shortcut: 'H', icon: Hand },
  { id: 'text', label: 'Text Box Tool (Drag to define size)', shortcut: 'T', icon: Type },
  { id: 'perspective', label: 'Perspective Transform Tool', shortcut: 'P', icon: Pentagon },
  { id: 'curve', label: 'Curved Text Path Tool', shortcut: 'C', icon: Spline },
  { id: 'brush', label: 'Mask Brush', shortcut: 'B', icon: Brush },
  { id: 'guide', label: 'Add Guide Line', shortcut: 'G', icon: SeparatorVertical },
  { id: 'zoom', label: 'Zoom Tool', shortcut: 'Z', icon: Search },
];

export const EditorToolsPanel = memo(function EditorToolsPanel({
  activeTool,
  effectiveTool,
  hasSelection,
  onSelectTool,
  onAddImage,
  onAddText,
  onAddEffect,
  onAddMask,
  onAddGroup,
  onDuplicateSelection,
  onDeleteSelection,
}: EditorToolsPanelProps) {
  return (
    <div className="flex h-full w-12 shrink-0 flex-col items-center justify-between border-r border-[#222A36] bg-[#12161D] py-2">
      <div className="flex flex-col items-center gap-1">
        {TOOL_BUTTONS.map((tool) => {
          const Icon = tool.icon;
          const isActive = effectiveTool === tool.id || activeTool === tool.id;
          return (
            <button
              key={tool.id}
              type="button"
              onClick={() => onSelectTool(tool.id)}
              title={`${tool.label} (${tool.shortcut})`}
              aria-label={tool.label}
              className={`inline-flex h-8 w-8 items-center justify-center rounded transition-colors ${
                isActive
                  ? 'bg-[#3B82F6] text-white'
                  : 'text-[#9AA5B4] hover:bg-[#1D2430] hover:text-[#E6EDF3]'
              }`}
            >
              <Icon className="h-4 w-4" />
            </button>
          );
        })}

        <div className="my-1.5 h-px w-6 bg-[#222A36]" />

        <button
          type="button"
          onClick={onAddImage}
          title="Import Image Layer"
          aria-label="Import Image Layer"
          className="inline-flex h-8 w-8 items-center justify-center rounded text-[#9AA5B4] hover:bg-[#1D2430] hover:text-[#E6EDF3]"
        >
          <ImagePlus className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={onAddText}
          title="New Text Layer"
          aria-label="New Text Layer"
          className="inline-flex h-8 w-8 items-center justify-center rounded text-[#9AA5B4] hover:bg-[#1D2430] hover:text-[#E6EDF3]"
        >
          <Type className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={onAddEffect}
          title="New Effect Layer"
          aria-label="New Effect Layer"
          className="inline-flex h-8 w-8 items-center justify-center rounded text-[#9AA5B4] hover:bg-[#1D2430] hover:text-[#E6EDF3]"
        >
          <SlidersHorizontal className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={onAddMask}
          title="Paint Layer Mask (Brush)"
          aria-label="Paint Layer Mask"
          className="inline-flex h-8 w-8 items-center justify-center rounded text-[#9AA5B4] hover:bg-[#1D2430] hover:text-[#E6EDF3]"
        >
          <Brush className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={onAddGroup}
          title="Group Selected Layers"
          aria-label="Group Selected Layers"
          className="inline-flex h-8 w-8 items-center justify-center rounded text-[#9AA5B4] hover:bg-[#1D2430] hover:text-[#E6EDF3]"
        >
          <FolderPlus className="h-4 w-4" />
        </button>
      </div>

      <div className="flex flex-col items-center gap-1 border-t border-[#222A36] pt-2">
        <button
          type="button"
          onClick={onDuplicateSelection}
          disabled={!hasSelection}
          title="Duplicate Selected (Ctrl+D)"
          aria-label="Duplicate Selected"
          className="inline-flex h-8 w-8 items-center justify-center rounded text-[#9AA5B4] hover:bg-[#1D2430] hover:text-[#E6EDF3] disabled:opacity-30 disabled:pointer-events-none"
        >
          <CopyPlus className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={onDeleteSelection}
          disabled={!hasSelection}
          title="Delete Selected (Del)"
          aria-label="Delete Selected"
          className="inline-flex h-8 w-8 items-center justify-center rounded text-[#9AA5B4] hover:bg-[#DC2626]/20 hover:text-[#FCA5A5] disabled:opacity-30 disabled:pointer-events-none"
        >
          <Trash2 className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
});
