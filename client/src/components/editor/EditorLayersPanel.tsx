import {
  ArrowDown,
  ArrowUp,
  Brush,
  ChevronDown,
  ChevronRight,
  CopyPlus,
  Eye,
  EyeOff,
  Folder,
  FolderOpen,
  FolderPlus,
  Image as ImageIcon,
  Lock,
  SlidersHorizontal,
  Trash2,
  Type,
  Unlock,
  X,
} from 'lucide-react';
import { memo, useState } from 'react';
import type {
  EditorLayer,
  EditorPageBackground,
  PageBackgroundVersion,
} from '../../../../shared/types/editor.ts';
import type { EditorEngine } from '../../editor/EditorEngine.ts';
import { isMaskCapableLayer } from '../../editor/LayerManager.ts';

interface EditorLayersPanelProps {
  engine: EditorEngine;
  layers: EditorLayer[];
  selectedIds: string[];
  maskEditLayerId?: string | null;
  pageBackground?: EditorPageBackground;
  switchingBackground?: boolean;
  onSwitchPageBackground?: (version: PageBackgroundVersion) => void;
  originalImagePreview?: boolean;
  onToggleOriginalPreview?: () => void;
  collapsed: boolean;
  onToggleCollapse: () => void;
  onAddImage: () => void;
}

function LayerTypeIcon({ layer }: { layer: EditorLayer }) {
  if (layer.type === 'image') return <ImageIcon className="h-3.5 w-3.5 shrink-0 text-[#60A5FA]" />;
  if (layer.type === 'text') return <Type className="h-3.5 w-3.5 shrink-0 text-[#34D399]" />;
  if (layer.type === 'effect') return <SlidersHorizontal className="h-3.5 w-3.5 shrink-0 text-[#A78BFA]" />;
  if (layer.type === 'mask') return <Brush className="h-3.5 w-3.5 shrink-0 text-[#FBBF24]" />;
  return layer.expanded ? (
    <FolderOpen className="h-3.5 w-3.5 shrink-0 text-[#9AA5B4]" />
  ) : (
    <Folder className="h-3.5 w-3.5 shrink-0 text-[#9AA5B4]" />
  );
}

export const EditorLayersPanel = memo(function EditorLayersPanel({
  engine,
  layers,
  selectedIds,
  maskEditLayerId = null,
  pageBackground,
  switchingBackground = false,
  onSwitchPageBackground,
  originalImagePreview = false,
  onToggleOriginalPreview,
  collapsed,
  onToggleCollapse,
  onAddImage,
}: EditorLayersPanelProps) {
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [draggedId, setDraggedId] = useState<string | null>(null);

  const flatLayers = engine.document.getFlatPanelOrder();
  const maskEditingLayer = maskEditLayerId ? engine.document.getLayer(maskEditLayerId) : null;

  const beginRename = (layer: EditorLayer) => {
    setRenamingId(layer.id);
    setRenameDraft(layer.name);
  };

  const commitRename = (layerId: string) => {
    if (renameDraft.trim()) {
      engine.renameLayer(layerId, renameDraft.trim());
    }
    setRenamingId(null);
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-[#12161D]">
      <div className="flex h-9 shrink-0 items-center justify-between border-b border-[#222A36] px-3">
        <button
          type="button"
          onClick={onToggleCollapse}
          className="flex items-center gap-1.5 text-xs font-semibold text-[#E6EDF3]"
        >
          {collapsed ? (
            <ChevronRight className="h-3.5 w-3.5 text-[#9AA5B4]" />
          ) : (
            <ChevronDown className="h-3.5 w-3.5 text-[#9AA5B4]" />
          )}
          <span>Layers ({layers.length})</span>
        </button>

        {!collapsed ? (
          <div className="flex items-center gap-0.5">
            <button
              type="button"
              onClick={onAddImage}
              title="Add image layer"
              className="inline-flex h-6 w-6 items-center justify-center rounded text-[#9AA5B4] hover:bg-[#1D2430] hover:text-[#E6EDF3]"
            >
              <ImageIcon className="h-3 w-3" />
            </button>
            <button
              type="button"
              onClick={() => engine.addTextLayer()}
              title="Add text layer"
              className="inline-flex h-6 w-6 items-center justify-center rounded text-[#9AA5B4] hover:bg-[#1D2430] hover:text-[#E6EDF3]"
            >
              <Type className="h-3 w-3" />
            </button>
            <button
              type="button"
              onClick={() => engine.addEffectLayer('brightness')}
              title="Add effect layer"
              className="inline-flex h-6 w-6 items-center justify-center rounded text-[#9AA5B4] hover:bg-[#1D2430] hover:text-[#E6EDF3]"
            >
              <SlidersHorizontal className="h-3 w-3" />
            </button>
            <button
              type="button"
              onClick={() => engine.addMaskLayer()}
              title="Paint mask on selected layer"
              className="inline-flex h-6 w-6 items-center justify-center rounded text-[#9AA5B4] hover:bg-[#1D2430] hover:text-[#E6EDF3]"
            >
              <Brush className="h-3 w-3" />
            </button>
            <button
              type="button"
              onClick={() => engine.createGroupFromSelection()}
              title="Add group"
              className="inline-flex h-6 w-6 items-center justify-center rounded text-[#9AA5B4] hover:bg-[#1D2430] hover:text-[#E6EDF3]"
            >
              <FolderPlus className="h-3 w-3" />
            </button>
          </div>
        ) : null}
      </div>

      {!collapsed && maskEditingLayer ? (
        <div className="flex items-center justify-between gap-2 border-b border-[#F59E0B]/30 bg-[#F59E0B]/10 px-3 py-1.5 text-[11px]">
          <div className="flex min-w-0 items-center gap-1.5 text-[#FCD34D]">
            <Brush className="h-3 w-3 shrink-0" />
            <span className="truncate font-medium">Mask Edit: {maskEditingLayer.name}</span>
          </div>
          <button
            type="button"
            onClick={() => engine.exitMaskEditMode()}
            className="shrink-0 rounded border border-[#F59E0B]/50 bg-[#0B0D11] px-2 py-0.5 text-[10px] font-medium text-[#FCD34D] hover:bg-[#F59E0B]/20"
          >
            Done
          </button>
        </div>
      ) : null}

      {collapsed ? null : (
        <div className="flex-1 overflow-y-auto divide-y divide-[#222A36]/60">
          {flatLayers.length === 0 ? (
            <div className="px-4 py-8 text-center text-xs text-[#6C7787]">
              No editable layers yet. Add text, effects, or overlay images above the locked page
              background.
            </div>
          ) : (
            flatLayers.map(({ layer, depth }) => {
              const selected = selectedIds.includes(layer.id);
              const isRenaming = renamingId === layer.id;
              const maskCapable = isMaskCapableLayer(layer);
              const hasMask = Boolean(maskCapable && layer.mask);
              const isEditingThisMask = maskEditLayerId === layer.id;

              return (
                <div
                  key={layer.id}
                  draggable={!isRenaming}
                  onDragStart={() => setDraggedId(layer.id)}
                  onDragOver={(e) => {
                    if (draggedId && draggedId !== layer.id) e.preventDefault();
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    if (!draggedId || draggedId === layer.id) return;
                    if (layer.type === 'group') {
                      engine.moveLayerToPlacement(draggedId, layer.id);
                    } else {
                      const siblings = engine.document.getChildren(layer.parentId);
                      const idx = siblings.findIndex((s) => s.id === layer.id);
                      engine.moveLayerToPlacement(draggedId, layer.parentId, idx >= 0 ? idx : undefined);
                    }
                    setDraggedId(null);
                  }}
                  onClick={(e) => {
                    if (e.shiftKey) {
                      engine.toggleSelection(layer.id);
                    } else {
                      engine.selectSingle(layer.id);
                    }
                  }}
                  style={{ paddingLeft: `${10 + depth * 14}px` }}
                  className={`group flex items-center justify-between gap-1.5 pr-2 py-1.5 text-xs transition-colors ${
                    isEditingThisMask
                      ? 'bg-[#F59E0B]/12 text-[#E6EDF3]'
                      : selected
                        ? 'bg-[#1D2430] text-[#E6EDF3]'
                        : 'text-[#9AA5B4] hover:bg-[#171C25] hover:text-[#E6EDF3]'
                  }`}
                >
                  <div className="flex min-w-0 flex-1 items-center gap-1.5">
                    {layer.type === 'group' ? (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          engine.toggleGroupExpanded(layer.id);
                        }}
                        className="text-[#9AA5B4] hover:text-[#E6EDF3]"
                      >
                        {layer.expanded ? (
                          <ChevronDown className="h-3 w-3" />
                        ) : (
                          <ChevronRight className="h-3 w-3" />
                        )}
                      </button>
                    ) : null}

                    <LayerTypeIcon layer={layer} />

                    {isRenaming ? (
                      <input
                        type="text"
                        autoFocus
                        value={renameDraft}
                        onClick={(e) => e.stopPropagation()}
                        onChange={(e) => setRenameDraft(e.target.value)}
                        onBlur={() => commitRename(layer.id)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') commitRename(layer.id);
                          if (e.key === 'Escape') setRenamingId(null);
                        }}
                        className="h-5 min-w-0 flex-1 rounded border border-[#3B82F6] bg-[#0B0D11] px-1 text-xs text-[#E6EDF3] focus:outline-none"
                      />
                    ) : (
                      <span
                        onDoubleClick={(e) => {
                          e.stopPropagation();
                          beginRename(layer);
                        }}
                        title="Double-click to rename"
                        className={`truncate ${layer.visible ? '' : 'opacity-45 line-through'}`}
                      >
                        {layer.name}
                      </span>
                    )}

                    {hasMask && layer.mask ? (
                      <div
                        onClick={(e) => e.stopPropagation()}
                        className={`ml-1 inline-flex shrink-0 items-center gap-0.5 rounded border px-1 py-0.5 text-[9px] font-medium ${
                          isEditingThisMask
                            ? 'border-[#F59E0B] bg-[#F59E0B]/20 text-[#FCD34D]'
                            : layer.mask.enabled
                              ? 'border-[#2B3544] bg-[#0B0D11] text-[#22D3EE]'
                              : 'border-[#222A36] bg-[#0B0D11] text-[#6C7787] line-through'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() =>
                            isEditingThisMask
                              ? engine.exitMaskEditMode()
                              : engine.enterMaskEditMode(layer.id)
                          }
                          title={isEditingThisMask ? 'Exit Mask Edit Mode' : 'Edit Layer Mask'}
                          className="inline-flex items-center gap-0.5 hover:text-white"
                        >
                          <Brush className="h-2.5 w-2.5" />
                          <span>MASK</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => engine.toggleElementMaskEnabled(layer.id)}
                          title={layer.mask.enabled ? 'Disable mask' : 'Enable mask'}
                          className="ml-0.5 text-[#9AA5B4] hover:text-white"
                        >
                          {layer.mask.enabled ? (
                            <Eye className="h-2.5 w-2.5" />
                          ) : (
                            <EyeOff className="h-2.5 w-2.5" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => engine.removeElementMask(layer.id)}
                          title="Remove mask"
                          className="text-[#9AA5B4] hover:text-[#FCA5A5]"
                        >
                          <X className="h-2.5 w-2.5" />
                        </button>
                      </div>
                    ) : null}
                  </div>

                  <div
                    className="flex shrink-0 items-center gap-0.5"
                    onClick={(e) => e.stopPropagation()}
                  >
                    {maskCapable && !hasMask ? (
                      <button
                        type="button"
                        onClick={() => engine.enterMaskEditMode(layer.id)}
                        title="Paint layer mask"
                        className="hidden h-5 w-5 items-center justify-center rounded text-[#9AA5B4] hover:bg-[#0B0D11] hover:text-[#22D3EE] group-hover:inline-flex"
                      >
                        <Brush className="h-3 w-3" />
                      </button>
                    ) : null}
                    <button
                      type="button"
                      onClick={() => engine.moveLayerStep(layer.id, 'up')}
                      title="Move layer up"
                      className="hidden h-5 w-5 items-center justify-center rounded text-[#9AA5B4] hover:bg-[#0B0D11] hover:text-[#E6EDF3] group-hover:inline-flex"
                    >
                      <ArrowUp className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => engine.moveLayerStep(layer.id, 'down')}
                      title="Move layer down"
                      className="hidden h-5 w-5 items-center justify-center rounded text-[#9AA5B4] hover:bg-[#0B0D11] hover:text-[#E6EDF3] group-hover:inline-flex"
                    >
                      <ArrowDown className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => engine.duplicateLayer(layer.id)}
                      title="Duplicate layer"
                      className="hidden h-5 w-5 items-center justify-center rounded text-[#9AA5B4] hover:bg-[#0B0D11] hover:text-[#E6EDF3] group-hover:inline-flex"
                    >
                      <CopyPlus className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => engine.toggleLayerVisibility(layer.id)}
                      title={layer.visible ? 'Hide layer' : 'Show layer'}
                      className="inline-flex h-5 w-5 items-center justify-center rounded text-[#9AA5B4] hover:bg-[#0B0D11] hover:text-[#E6EDF3]"
                    >
                      {layer.visible ? (
                        <Eye className="h-3 w-3" />
                      ) : (
                        <EyeOff className="h-3 w-3 text-[#6C7787]" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => engine.toggleLayerLock(layer.id)}
                      title={layer.locked ? 'Unlock layer' : 'Lock layer'}
                      className="inline-flex h-5 w-5 items-center justify-center rounded text-[#9AA5B4] hover:bg-[#0B0D11] hover:text-[#E6EDF3]"
                    >
                      {layer.locked ? (
                        <Lock className="h-3 w-3 text-[#FBBF24]" />
                      ) : (
                        <Unlock className="h-3 w-3 opacity-60" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => engine.deleteLayer(layer.id)}
                      disabled={layer.locked}
                      title="Delete layer"
                      className="inline-flex h-5 w-5 items-center justify-center rounded text-[#9AA5B4] hover:bg-[#DC2626]/20 hover:text-[#FCA5A5] disabled:opacity-25 disabled:pointer-events-none"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}

      {!collapsed && pageBackground ? (
        <div
          data-testid="locked-page-background-row"
          className="shrink-0 border-t border-[#222A36] bg-[#0B0D11] px-3 py-2 select-none"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-1.5">
              <Lock
                className="h-3.5 w-3.5 shrink-0 text-[#FBBF24]"
                aria-label="Locked page background"
              />
              <div className="min-w-0">
                <div className="truncate text-[11px] font-medium text-[#E6EDF3]">
                  Page Background
                </div>
                <div className="truncate text-[10px] text-[#9AA5B4]">
                  {pageBackground.activeVersion === 'clean' && pageBackground.cleanAssetId ? (
                    <span className="text-[#86EFAC]">Approved Clean (Locked)</span>
                  ) : (
                    <span>Original Page (Locked)</span>
                  )}
                </div>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-1">
              {onToggleOriginalPreview ? (
                <button
                  type="button"
                  onClick={onToggleOriginalPreview}
                  aria-pressed={originalImagePreview}
                  title="Overlay original image above all layers and overlays (O)"
                  className={`inline-flex h-6 items-center gap-1 rounded border px-1.5 text-[10px] font-medium transition-colors ${
                    originalImagePreview
                      ? 'border-[#F59E0B]/55 bg-[#F59E0B]/20 text-[#FCD34D]'
                      : 'border-[#222A36] bg-[#12161D] text-[#9AA5B4] hover:text-[#E6EDF3]'
                  }`}
                >
                  <Eye className="h-3 w-3" />
                  <span>Preview</span>
                </button>
              ) : null}

              {pageBackground.cleanAssetId && onSwitchPageBackground ? (
                <div className="flex shrink-0 items-center rounded border border-[#222A36] bg-[#12161D] p-0.5 text-[10px]">
                  <button
                    type="button"
                    disabled={switchingBackground}
                    onClick={() => onSwitchPageBackground('original')}
                    className={`rounded px-1.5 py-0.5 font-medium transition-colors ${
                      pageBackground.activeVersion === 'original'
                        ? 'bg-[#222A36] text-[#E6EDF3]'
                        : 'text-[#6C7787] hover:text-[#E6EDF3]'
                    }`}
                  >
                    Original
                  </button>
                  <button
                    type="button"
                    disabled={switchingBackground}
                    onClick={() => onSwitchPageBackground('clean')}
                    className={`rounded px-1.5 py-0.5 font-medium transition-colors ${
                      pageBackground.activeVersion === 'clean'
                        ? 'bg-[#22C55E]/20 text-[#86EFAC]'
                        : 'text-[#6C7787] hover:text-[#E6EDF3]'
                    }`}
                  >
                    Clean
                  </button>
                </div>
              ) : (
                <span className="shrink-0 font-mono-tabular text-[10px] text-[#6C7787]">Locked</span>
              )}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
});
