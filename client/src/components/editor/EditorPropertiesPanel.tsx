import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Bold,
  ChevronDown,
  ChevronRight,
  Italic,
  Lock,
  Trash2,
  Type,
  Underline,
  Unlock,
} from 'lucide-react';
import { memo, useEffect, useState, useSyncExternalStore } from 'react';
import {
  OCR_ORIENTATION_MODE_LABELS,
  TEXT_REGION_CLASS_LABELS,
} from '../../../../shared/constants/domain.ts';
import type {
  BlendModeType,
  EditorDocumentData,
  EditorLayer,
  EditorToolId,
  EffectType,
  GroupLayer,
  ImageLayer,
  MotionBlurConfig,
  TextFillMode,
  TextLayer,
} from '../../../../shared/types/editor.ts';
import {
  type FontFamilyGroup,
  getVariantDisplayLabel,
  isItalicStyle,
  normalizeWeightValue,
  toTextFontWeight,
} from '../../../../shared/utils/fontFamilies.ts';
import {
  extractTextBoxPadding,
  MAX_TEXT_PADDING,
  resolveTextBoxPadding,
} from '../../../../shared/utils/textBoxPadding.ts';
import type { BrushSettings, EditorEngine } from '../../editor/EditorEngine.ts';
import { fontRegistry } from '../../editor/FontRegistry.ts';
import { isMaskCapableLayer } from '../../editor/LayerManager.ts';
import {
  createDefaultGradient,
  createDefaultMotionBlur,
  createDefaultPattern,
  createDefaultPerspective,
  normalizeTextLayer,
} from '../../editor/RichTextRenderer.ts';
import { Button } from '../ui/Button.tsx';
import { ColorPicker } from '../ui/ColorPicker.tsx';
import { FontCombobox } from './FontCombobox.tsx';
import { MaskBrushControls } from './MaskBrushControls.tsx';
import { GradientEditorSection } from './text/GradientEditorSection.tsx';
import { OutlineManagerSection } from './text/OutlineManagerSection.tsx';
import { PatternFillSection } from './text/PatternFillSection.tsx';
import {
  CurvedTextControls,
  MotionBlurControls,
  PerspectiveControls,
} from './text/TextEffectsSection.tsx';

type TextPropertyTab =
  | 'font'
  | 'layout'
  | 'padding'
  | 'text_fill'
  | 'outline'
  | 'curve'
  | 'motion_blur'
  | 'perspective'
  | 'element_mask';

type ImagePropertyTab = 'transform' | 'motion_blur' | 'perspective' | 'element_mask';
type GroupPropertyTab = 'transform' | 'motion_blur' | 'element_mask';

const TEXT_PROPERTY_TABS: Array<{ id: TextPropertyTab; label: string }> = [
  { id: 'font', label: 'Font' },
  { id: 'layout', label: 'Layout' },
  { id: 'padding', label: 'Padding' },
  { id: 'text_fill', label: 'Text Fill' },
  { id: 'outline', label: 'Outline' },
  { id: 'curve', label: 'Curved Text Path' },
  { id: 'motion_blur', label: 'Motion Blur' },
  { id: 'perspective', label: 'Perspective' },
  { id: 'element_mask', label: 'Element Mask' },
];

const IMAGE_PROPERTY_TABS: Array<{ id: ImagePropertyTab; label: string }> = [
  { id: 'transform', label: 'Transform' },
  { id: 'motion_blur', label: 'Motion Blur' },
  { id: 'perspective', label: 'Perspective' },
  { id: 'element_mask', label: 'Element Mask' },
];

const GROUP_PROPERTY_TABS: Array<{ id: GroupPropertyTab; label: string }> = [
  { id: 'transform', label: 'Transform' },
  { id: 'motion_blur', label: 'Motion Blur' },
  { id: 'element_mask', label: 'Element Mask' },
];

interface EditorPropertiesPanelProps {
  engine: EditorEngine;
  document: EditorDocumentData;
  selectedIds: string[];
  activeTool: EditorToolId;
  effectiveTool: EditorToolId;
  maskEditLayerId?: string | null;
  selectedCurveNodeId?: string | null;
  brushSettings: BrushSettings;
  collapsed: boolean;
  onToggleCollapse: () => void;
  onOpenFontManager: () => void;
  onUploadPatternImage: (file: File) => Promise<string | null>;
}

const BLEND_MODES: BlendModeType[] = ['normal', 'multiply', 'screen', 'overlay'];
const EFFECT_TYPES: EffectType[] = [
  'brightness',
  'contrast',
  'saturation',
  'blur',
  'motion_blur',
  'grayscale',
  'invert',
];

export const EditorPropertiesPanel = memo(function EditorPropertiesPanel({
  engine,
  document,
  selectedIds,
  activeTool,
  effectiveTool,
  maskEditLayerId = null,
  selectedCurveNodeId = null,
  brushSettings,
  collapsed,
  onToggleCollapse,
  onOpenFontManager,
  onUploadPatternImage,
}: EditorPropertiesPanelProps) {
  const [canvasW, setCanvasW] = useState<string>(String(document.width));
  const [canvasH, setCanvasH] = useState<string>(String(document.height));
  const [activeTextTab, setActiveTextTab] = useState<TextPropertyTab>('font');
  const [activeImageTab, setActiveImageTab] = useState<ImagePropertyTab>('transform');
  const [activeGroupTab, setActiveGroupTab] = useState<GroupPropertyTab>('transform');
  const fontSnapshot = useSyncExternalStore(fontRegistry.subscribe, fontRegistry.getSnapshot);

  useEffect(() => {
    setCanvasW(String(document.width));
    setCanvasH(String(document.height));
  }, [document.width, document.height]);

  const selectedLayers = selectedIds
    .map((id) => document.layers.find((l) => l.id === id))
    .filter((l): l is EditorLayer => Boolean(l));

  const single = selectedLayers.length === 1 ? selectedLayers[0] : null;
  const maskEditingLayer = maskEditLayerId
    ? document.layers.find((l) => l.id === maskEditLayerId) ?? null
    : null;

  const fontFamilies = fontSnapshot.families;
  const isPaintTool = effectiveTool === 'brush';

  const normalizedTextSingle = single?.type === 'text' ? normalizeTextLayer(single) : null;
  const enabledOutlinesCount = normalizedTextSingle
    ? (normalizedTextSingle.outlines ?? []).filter((o) => o.enabled).length
    : 0;
  const isPaddingTabActive = Boolean(single?.type === 'text' && activeTextTab === 'padding');

  useEffect(() => {
    engine.setPaddingPreviewActive(isPaddingTabActive);
    return () => {
      engine.setPaddingPreviewActive(false);
    };
  }, [engine, isPaddingTabActive]);

  const textTabActiveState: Record<TextPropertyTab, boolean> = normalizedTextSingle
    ? {
        font: false,
        layout: false,
        padding:
          (normalizedTextSingle.paddingTop ?? 0) > 0 ||
          (normalizedTextSingle.paddingBottom ?? 0) > 0 ||
          (normalizedTextSingle.paddingLeft ?? 0) > 0 ||
          (normalizedTextSingle.paddingRight ?? 0) > 0,
        text_fill: Boolean(
          normalizedTextSingle.fillMode && normalizedTextSingle.fillMode !== 'solid'
        ),
        outline: enabledOutlinesCount > 0,
        curve: Boolean(normalizedTextSingle.curvedText?.enabled),
        motion_blur: Boolean(normalizedTextSingle.motionBlur?.enabled),
        perspective: Boolean(normalizedTextSingle.perspective?.enabled),
        element_mask: Boolean(normalizedTextSingle.mask?.enabled),
      }
    : {
        font: false,
        layout: false,
        padding: false,
        text_fill: false,
        outline: false,
        curve: false,
        motion_blur: false,
        perspective: false,
        element_mask: false,
      };

  const imageTabActiveState: Record<ImagePropertyTab, boolean> =
    single?.type === 'image'
      ? {
          transform: false,
          motion_blur: Boolean(single.motionBlur?.enabled),
          perspective: Boolean(single.perspective?.enabled),
          element_mask: Boolean(single.mask?.enabled),
        }
      : { transform: false, motion_blur: false, perspective: false, element_mask: false };

  const groupTabActiveState: Record<GroupPropertyTab, boolean> =
    single?.type === 'group'
      ? {
          transform: false,
          motion_blur: Boolean(single.motionBlur?.enabled),
          element_mask: Boolean(single.mask?.enabled),
        }
      : { transform: false, motion_blur: false, element_mask: false };

  return (
    <div
      className={
        collapsed
          ? 'flex flex-col border-b border-[#222A36] bg-[#12161D]'
          : 'flex h-full min-h-0 flex-1 flex-col border-b border-[#222A36] bg-[#12161D]'
      }
    >
      <button
        type="button"
        onClick={onToggleCollapse}
        className="flex h-9 w-full shrink-0 items-center justify-between border-b border-[#222A36] px-3 text-left text-xs font-semibold text-[#E6EDF3] hover:bg-[#171C25]"
      >
        <span>Properties</span>
        {collapsed ? (
          <ChevronRight className="h-3.5 w-3.5 text-[#9AA5B4]" />
        ) : (
          <ChevronDown className="h-3.5 w-3.5 text-[#9AA5B4]" />
        )}
      </button>

      {collapsed ? null : (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          {/* Sticky Layer Identity + Dedicated Feature Tab Strip for Single Selection */}
          {single ? (
            <div className="shrink-0 border-b border-[#222A36] bg-[#0E1218]">
              <div className="flex items-center gap-2 px-3 py-2">
                <input
                  type="text"
                  value={single.name}
                  onChange={(e) =>
                    engine.updateLayerProperties(
                      [single.id],
                      { name: e.target.value },
                      'Rename Layer',
                      `rename:${single.id}`
                    )
                  }
                  className="h-7 flex-1 rounded border border-[#2B3544] bg-[#0B0D11] px-2 text-xs font-medium text-[#E6EDF3] focus:border-[#3B82F6] focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => engine.toggleLayerLock(single.id)}
                  title={single.locked ? 'Unlock layer' : 'Lock layer'}
                  className={`inline-flex h-7 w-7 shrink-0 items-center justify-center rounded border ${
                    single.locked
                      ? 'border-[#F59E0B]/50 bg-[#F59E0B]/15 text-[#FCD34D]'
                      : 'border-[#2B3544] bg-[#0B0D11] text-[#9AA5B4] hover:text-[#E6EDF3]'
                  }`}
                >
                  {single.locked ? (
                    <Lock className="h-3.5 w-3.5" />
                  ) : (
                    <Unlock className="h-3.5 w-3.5" />
                  )}
                </button>
              </div>

              {single.type === 'text' ? (
                <div
                  role="tablist"
                  aria-label="Text layer property tabs"
                  className="flex flex-wrap gap-1 border-t border-[#222A36] px-2 py-1.5"
                >
                  {TEXT_PROPERTY_TABS.map((tab) => {
                    const isActive = activeTextTab === tab.id;
                    const isFeatureEnabled = textTabActiveState[tab.id];
                    const labelSuffix =
                      tab.id === 'outline' && enabledOutlinesCount > 0
                        ? ` (${enabledOutlinesCount})`
                        : '';
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        role="tab"
                        aria-selected={isActive}
                        onClick={() => setActiveTextTab(tab.id)}
                        className={`inline-flex h-6.5 items-center rounded border px-2 text-[11px] font-medium whitespace-nowrap transition-colors ${
                          isActive
                            ? 'border-[#3B82F6] bg-[#3B82F6]/20 text-[#E6EDF3]'
                            : isFeatureEnabled
                              ? 'border-[#2B3544] bg-[#141A24] text-[#93C5FD] hover:border-[#3B82F6]/60 hover:text-[#E6EDF3]'
                              : 'border-[#222A36] bg-[#12161D] text-[#9AA5B4] hover:border-[#2B3544] hover:text-[#E6EDF3]'
                        }`}
                      >
                        <span>
                          {tab.label}
                          {labelSuffix}
                        </span>
                      </button>
                    );
                  })}
                </div>
              ) : single.type === 'image' ? (
                <div
                  role="tablist"
                  aria-label="Image layer property tabs"
                  className="flex flex-wrap gap-1 border-t border-[#222A36] px-2 py-1.5"
                >
                  {IMAGE_PROPERTY_TABS.map((tab) => {
                    const isActive = activeImageTab === tab.id;
                    const isFeatureEnabled = imageTabActiveState[tab.id];
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        role="tab"
                        aria-selected={isActive}
                        onClick={() => setActiveImageTab(tab.id)}
                        className={`inline-flex h-6.5 items-center rounded border px-2 text-[11px] font-medium whitespace-nowrap transition-colors ${
                          isActive
                            ? 'border-[#3B82F6] bg-[#3B82F6]/20 text-[#E6EDF3]'
                            : isFeatureEnabled
                              ? 'border-[#2B3544] bg-[#141A24] text-[#93C5FD] hover:border-[#3B82F6]/60 hover:text-[#E6EDF3]'
                              : 'border-[#222A36] bg-[#12161D] text-[#9AA5B4] hover:border-[#2B3544] hover:text-[#E6EDF3]'
                        }`}
                      >
                        <span>{tab.label}</span>
                      </button>
                    );
                  })}
                </div>
              ) : single.type === 'group' ? (
                <div
                  role="tablist"
                  aria-label="Group layer property tabs"
                  className="flex flex-wrap gap-1 border-t border-[#222A36] px-2 py-1.5"
                >
                  {GROUP_PROPERTY_TABS.map((tab) => {
                    const isActive = activeGroupTab === tab.id;
                    const isFeatureEnabled = groupTabActiveState[tab.id];
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        role="tab"
                        aria-selected={isActive}
                        onClick={() => setActiveGroupTab(tab.id)}
                        className={`inline-flex h-6.5 items-center rounded border px-2 text-[11px] font-medium whitespace-nowrap transition-colors ${
                          isActive
                            ? 'border-[#3B82F6] bg-[#3B82F6]/20 text-[#E6EDF3]'
                            : isFeatureEnabled
                              ? 'border-[#2B3544] bg-[#141A24] text-[#93C5FD] hover:border-[#3B82F6]/60 hover:text-[#E6EDF3]'
                              : 'border-[#222A36] bg-[#12161D] text-[#9AA5B4] hover:border-[#2B3544] hover:text-[#E6EDF3]'
                        }`}
                      >
                        <span>{tab.label}</span>
                      </button>
                    );
                  })}
                </div>
              ) : null}
            </div>
          ) : null}

          {/* Independently Scrollable Tab / Inspector Body */}
          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3 text-xs">
            {/* Mask Brush Settings */}
            {isPaintTool || maskEditLayerId ? (
              <div className="space-y-2.5 rounded border border-[#3B82F6]/40 bg-[#0B0D11] p-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-[11px] font-semibold text-[#E6EDF3]">Mask Brush</div>
                    <div className="truncate text-[10px] text-[#9AA5B4]">
                      {maskEditingLayer
                        ? `Editing: ${maskEditingLayer.name}`
                        : 'Click a layer on canvas or Paint Mask to paint'}
                    </div>
                  </div>
                  {maskEditLayerId ? (
                    <button
                      type="button"
                      onClick={() => engine.exitMaskEditMode()}
                      className="shrink-0 rounded border border-[#F59E0B]/50 bg-[#F59E0B]/15 px-2 py-0.5 text-[10px] font-semibold text-[#FCD34D] hover:bg-[#F59E0B]/25"
                    >
                      Done
                    </button>
                  ) : null}
                </div>

                <MaskBrushControls
                  engine={engine}
                  brushSettings={brushSettings}
                  layout="vertical"
                />
              </div>
            ) : null}

            {selectedLayers.length === 0 ? (
              <div className="space-y-3">
                <div className="text-[11px] font-medium text-[#9AA5B4]">Canvas Document</div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[11px] text-[#6C7787]">Width (px)</label>
                    <input
                      type="number"
                      min={1}
                      max={20000}
                      value={canvasW}
                      onChange={(e) => setCanvasW(e.target.value)}
                      onBlur={() => {
                        const v = Number(canvasW);
                        if (Number.isFinite(v) && v >= 1) {
                          engine.resizeCanvas(v, document.height);
                        } else {
                          setCanvasW(String(document.width));
                        }
                      }}
                      className="mt-1 h-7 w-full rounded border border-[#2B3544] bg-[#0B0D11] px-2 font-mono-tabular text-xs text-[#E6EDF3] focus:border-[#3B82F6] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-[#6C7787]">Height (px)</label>
                    <input
                      type="number"
                      min={1}
                      max={40000}
                      value={canvasH}
                      onChange={(e) => setCanvasH(e.target.value)}
                      onBlur={() => {
                        const v = Number(canvasH);
                        if (Number.isFinite(v) && v >= 1) {
                          engine.resizeCanvas(document.width, v);
                        } else {
                          setCanvasH(String(document.height));
                        }
                      }}
                      className="mt-1 h-7 w-full rounded border border-[#2B3544] bg-[#0B0D11] px-2 font-mono-tabular text-xs text-[#E6EDF3] focus:border-[#3B82F6] focus:outline-none"
                    />
                  </div>
                </div>

                <div className="space-y-2 border-t border-[#222A36] pt-2.5">
                  <div className="text-[11px] font-medium text-[#9AA5B4]">Grid &amp; Snapping</div>
                  <div className="flex items-center justify-between gap-2">
                    <label className="inline-flex items-center gap-1.5 text-[#E6EDF3]">
                      <input
                        type="checkbox"
                        checked={document.grid.snap}
                        onChange={(e) => engine.updateGrid({ snap: e.target.checked })}
                        className="h-3.5 w-3.5 accent-[#3B82F6]"
                      />
                      <span>Snap to grid</span>
                    </label>
                    <input
                      type="number"
                      min={8}
                      max={512}
                      value={document.grid.size}
                      onChange={(e) => {
                        const size = Math.max(8, Math.min(512, Number(e.target.value) || 32));
                        engine.updateGrid({ size });
                      }}
                      aria-label="Grid spacing"
                      className="h-7 w-20 rounded border border-[#2B3544] bg-[#0B0D11] px-2 font-mono-tabular text-xs text-[#E6EDF3]"
                    />
                  </div>

                  <label className="inline-flex items-center gap-1.5 text-[#E6EDF3]">
                    <input
                      type="checkbox"
                      checked={document.viewport.snapToGuides}
                      onChange={(e) =>
                        engine.updateViewportSettings({ snapToGuides: e.target.checked })
                      }
                      className="h-3.5 w-3.5 accent-[#3B82F6]"
                    />
                    <span>Snap to guides</span>
                  </label>
                </div>

                <div className="space-y-2 border-t border-[#222A36] pt-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-medium text-[#9AA5B4]">
                      Guides ({document.guides.length})
                    </span>
                    {document.guides.length > 0 ? (
                      <button
                        type="button"
                        onClick={() => engine.clearGuides()}
                        className="text-[11px] text-[#9AA5B4] hover:text-[#FCA5A5]"
                      >
                        Clear all
                      </button>
                    ) : null}
                  </div>
                  {document.guides.length === 0 ? (
                    <p className="text-[11px] text-[#6C7787]">
                      Click rulers or select the Guide tool (G) to place alignment guides.
                    </p>
                  ) : (
                    <div className="max-h-28 space-y-1 overflow-y-auto">
                      {document.guides.map((g) => (
                        <div
                          key={g.id}
                          className="flex items-center justify-between rounded border border-[#222A36] bg-[#0B0D11] px-2 py-1"
                        >
                          <span className="font-mono-tabular text-[11px] text-[#E6EDF3]">
                            {g.orientation === 'horizontal' ? 'H' : 'V'} · {g.position}px
                          </span>
                          <button
                            type="button"
                            onClick={() => engine.removeGuide(g.id)}
                            aria-label="Remove guide"
                            className="text-[#9AA5B4] hover:text-[#FCA5A5]"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            ) : selectedLayers.length > 1 ? (
              <div className="space-y-3">
                <div className="font-medium text-[#E6EDF3]">
                  {selectedLayers.length} layers selected
                </div>
                <div>
                  <div className="flex items-center justify-between text-[11px] text-[#9AA5B4]">
                    <span>Batch Opacity</span>
                    <span className="font-mono-tabular">
                      {Math.round(selectedLayers[0].opacity * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={Math.round(selectedLayers[0].opacity * 100)}
                    onChange={(e) =>
                      engine.updateLayerProperties(
                        selectedIds,
                        { opacity: Number(e.target.value) / 100 },
                        'Batch Opacity',
                        'batch-opacity'
                      )
                    }
                    className="mt-1 w-full accent-[#3B82F6]"
                  />
                </div>

                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => engine.createGroupFromSelection()}
                  >
                    Group
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => engine.duplicateSelection()}
                  >
                    Duplicate
                  </Button>
                  <Button
                    variant="danger"
                    size="sm"
                    onClick={() => engine.deleteSelection()}
                  >
                    Delete
                  </Button>
                </div>
              </div>
            ) : single ? (
              single.type === 'text' ? (
                <TextPropertiesInspector
                  layer={single}
                  activeTab={activeTextTab}
                  fontFamilies={fontFamilies}
                  activeTool={activeTool}
                  maskEditLayerId={maskEditLayerId}
                  selectedCurveNodeId={selectedCurveNodeId}
                  engine={engine}
                  onOpenFontManager={onOpenFontManager}
                  onUploadPatternImage={onUploadPatternImage}
                />
              ) : single.type === 'image' ? (
                <ImagePropertiesInspector
                  layer={single}
                  activeTab={activeImageTab}
                  activeTool={activeTool}
                  maskEditLayerId={maskEditLayerId}
                  engine={engine}
                />
              ) : single.type === 'group' ? (
                <GroupPropertiesInspector
                  layer={single}
                  activeTab={activeGroupTab}
                  maskEditLayerId={maskEditLayerId}
                  engine={engine}
                />
              ) : (
                <div className="space-y-3">
                  <OpacityBlendSection layer={single} engine={engine} />

                  {single.type === 'effect' ? (
                    <div className="space-y-2 border-t border-[#222A36] pt-2.5">
                      <div className="text-[11px] font-medium text-[#9AA5B4]">Effect Adjustment</div>
                      <select
                        value={single.effectType}
                        onChange={(e) =>
                          engine.updateLayerProperties(
                            [single.id],
                            { effectType: e.target.value as EffectType },
                            'Effect Type'
                          )
                        }
                        className="h-7 w-full rounded border border-[#2B3544] bg-[#0B0D11] px-2 text-xs text-[#E6EDF3]"
                      >
                        {EFFECT_TYPES.map((ef) => (
                          <option key={ef} value={ef}>
                            {ef.replace('_', ' ').replace(/\b\w/g, (c) => c.toUpperCase())}
                          </option>
                        ))}
                      </select>
                      <div>
                        <div className="flex items-center justify-between text-[11px] text-[#9AA5B4]">
                          <span>Intensity</span>
                          <span className="font-mono-tabular">{single.intensity}</span>
                        </div>
                        <input
                          type="range"
                          min={
                            single.effectType === 'blur' ||
                            single.effectType === 'motion_blur' ||
                            single.effectType === 'grayscale' ||
                            single.effectType === 'invert'
                              ? 0
                              : -100
                          }
                          max={single.effectType === 'blur' ? 30 : 100}
                          value={single.intensity}
                          onChange={(e) =>
                            engine.updateLayerProperties(
                              [single.id],
                              { intensity: Number(e.target.value) },
                              'Effect Intensity',
                              `effect:${single.id}`
                            )
                          }
                          className="mt-1 w-full accent-[#3B82F6]"
                        />
                      </div>
                      {single.effectType === 'motion_blur' ? (
                        <div className="space-y-2">
                          <div>
                            <label className="block text-[10px] text-[#6C7787]">Direction</label>
                            <select
                              value={single.direction ?? 'bidirectional'}
                              onChange={(e) =>
                                engine.updateLayerProperties(
                                  [single.id],
                                  { direction: e.target.value as MotionBlurConfig['direction'] },
                                  'Motion Direction'
                                )
                              }
                              className="mt-0.5 h-7 w-full rounded border border-[#2B3544] bg-[#0B0D11] px-2 text-xs text-[#E6EDF3]"
                            >
                              <option value="bidirectional">Bidirectional</option>
                              <option value="forward">Forward</option>
                              <option value="backward">Backward</option>
                            </select>
                          </div>
                          <div className="grid grid-cols-2 gap-2">
                            <div>
                              <label className="block text-[10px] text-[#6C7787]">Angle (°)</label>
                              <input
                                type="number"
                                value={single.angle ?? 0}
                                onChange={(e) =>
                                  engine.updateLayerProperties(
                                    [single.id],
                                    { angle: Number(e.target.value) || 0 },
                                    'Motion Angle',
                                    `ef-ang:${single.id}`
                                  )
                                }
                                className="mt-0.5 h-7 w-full rounded border border-[#2B3544] bg-[#0B0D11] px-2 font-mono-tabular text-xs text-[#E6EDF3]"
                              />
                            </div>
                            <div>
                              <label className="block text-[10px] text-[#6C7787]">Distance (px)</label>
                              <input
                                type="number"
                                min={0}
                                max={160}
                                value={single.distance ?? 24}
                                onChange={(e) =>
                                  engine.updateLayerProperties(
                                    [single.id],
                                    { distance: Math.max(0, Number(e.target.value) || 0) },
                                    'Motion Distance',
                                    `ef-dist:${single.id}`
                                  )
                                }
                                className="mt-0.5 h-7 w-full rounded border border-[#2B3544] bg-[#0B0D11] px-2 font-mono-tabular text-xs text-[#E6EDF3]"
                              />
                            </div>
                            <div>
                              <label className="block text-[10px] text-[#6C7787]">
                                Horizontal Blur (px)
                              </label>
                              <input
                                type="number"
                                min={0}
                                max={120}
                                value={single.horizontalBlur ?? 0}
                                onChange={(e) =>
                                  engine.updateLayerProperties(
                                    [single.id],
                                    { horizontalBlur: Math.max(0, Number(e.target.value) || 0) },
                                    'Horizontal Blur',
                                    `ef-hb:${single.id}`
                                  )
                                }
                                className="mt-0.5 h-7 w-full rounded border border-[#2B3544] bg-[#0B0D11] px-2 font-mono-tabular text-xs text-[#E6EDF3]"
                              />
                            </div>
                            <div>
                              <label className="block text-[10px] text-[#6C7787]">
                                Vertical Blur (px)
                              </label>
                              <input
                                type="number"
                                min={0}
                                max={120}
                                value={single.verticalBlur ?? 0}
                                onChange={(e) =>
                                  engine.updateLayerProperties(
                                    [single.id],
                                    { verticalBlur: Math.max(0, Number(e.target.value) || 0) },
                                    'Vertical Blur',
                                    `ef-vb:${single.id}`
                                  )
                                }
                                className="mt-0.5 h-7 w-full rounded border border-[#2B3544] bg-[#0B0D11] px-2 font-mono-tabular text-xs text-[#E6EDF3]"
                              />
                            </div>
                          </div>
                        </div>
                      ) : null}
                    </div>
                  ) : null}

                  <ElementMaskSection
                    layer={single}
                    maskEditLayerId={maskEditLayerId}
                    engine={engine}
                  />
                </div>
              )
            ) : null}
          </div>
        </div>
      )}
    </div>
  );
});

function OpacityBlendSection({
  layer,
  engine,
}: {
  layer: EditorLayer;
  engine: EditorEngine;
}) {
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between text-[11px] text-[#9AA5B4]">
        <span>Opacity</span>
        <span className="font-mono-tabular">{Math.round(layer.opacity * 100)}%</span>
      </div>
      <input
        type="range"
        min={0}
        max={100}
        value={Math.round(layer.opacity * 100)}
        onChange={(e) =>
          engine.updateLayerProperties(
            [layer.id],
            { opacity: Number(e.target.value) / 100 },
            'Change Opacity',
            `opacity:${layer.id}`
          )
        }
        className="w-full accent-[#3B82F6]"
      />

      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] text-[#9AA5B4]">Blend Mode</span>
        <select
          value={layer.blendMode}
          onChange={(e) =>
            engine.updateLayerProperties(
              [layer.id],
              { blendMode: e.target.value as BlendModeType },
              'Blend Mode'
            )
          }
          className="h-7 rounded border border-[#2B3544] bg-[#0B0D11] px-2 text-xs text-[#E6EDF3]"
        >
          {BLEND_MODES.map((bm) => (
            <option key={bm} value={bm}>
              {bm[0].toUpperCase() + bm.slice(1)}
            </option>
          ))}
        </select>
      </div>
    </div>
  );
}

function TransformCoordinatesSection({
  layer,
  engine,
}: {
  layer: EditorLayer;
  engine: EditorEngine;
}) {
  return (
    <div className="space-y-2">
      <div className="text-[11px] font-medium text-[#9AA5B4]">Transform</div>
      <div className="grid grid-cols-2 gap-2">
        <div>
          <label className="block text-[11px] text-[#6C7787]">X</label>
          <input
            type="number"
            disabled={layer.locked}
            value={Math.round(layer.x * 10) / 10}
            onChange={(e) =>
              engine.setLayerNumericTransform(layer.id, {
                x: Number(e.target.value) || 0,
              })
            }
            className="mt-0.5 h-7 w-full rounded border border-[#2B3544] bg-[#0B0D11] px-2 font-mono-tabular text-xs text-[#E6EDF3] disabled:opacity-50"
          />
        </div>
        <div>
          <label className="block text-[11px] text-[#6C7787]">Y</label>
          <input
            type="number"
            disabled={layer.locked}
            value={Math.round(layer.y * 10) / 10}
            onChange={(e) =>
              engine.setLayerNumericTransform(layer.id, {
                y: Number(e.target.value) || 0,
              })
            }
            className="mt-0.5 h-7 w-full rounded border border-[#2B3544] bg-[#0B0D11] px-2 font-mono-tabular text-xs text-[#E6EDF3] disabled:opacity-50"
          />
        </div>
        <div>
          <label className="block text-[11px] text-[#6C7787]">Width</label>
          <input
            type="number"
            min={1}
            disabled={layer.locked}
            value={Math.round(layer.width * 10) / 10}
            onChange={(e) =>
              engine.setLayerNumericTransform(layer.id, {
                width: Math.max(1, Number(e.target.value) || 1),
              })
            }
            className="mt-0.5 h-7 w-full rounded border border-[#2B3544] bg-[#0B0D11] px-2 font-mono-tabular text-xs text-[#E6EDF3] disabled:opacity-50"
          />
        </div>
        <div>
          <label className="block text-[11px] text-[#6C7787]">Height</label>
          <input
            type="number"
            min={1}
            disabled={layer.locked}
            value={Math.round(layer.height * 10) / 10}
            onChange={(e) =>
              engine.setLayerNumericTransform(layer.id, {
                height: Math.max(1, Number(e.target.value) || 1),
              })
            }
            className="mt-0.5 h-7 w-full rounded border border-[#2B3544] bg-[#0B0D11] px-2 font-mono-tabular text-xs text-[#E6EDF3] disabled:opacity-50"
          />
        </div>
        <div>
          <label className="block text-[11px] text-[#6C7787]">Scale X (%)</label>
          <input
            type="number"
            min={10}
            max={400}
            disabled={layer.locked}
            value={Math.round(layer.scaleX * 100)}
            onChange={(e) =>
              engine.setLayerNumericTransform(layer.id, {
                scaleX: Math.max(0.1, Math.min(4, (Number(e.target.value) || 100) / 100)),
              })
            }
            className="mt-0.5 h-7 w-full rounded border border-[#2B3544] bg-[#0B0D11] px-2 font-mono-tabular text-xs text-[#E6EDF3] disabled:opacity-50"
          />
        </div>
        <div>
          <label className="block text-[11px] text-[#6C7787]">Scale Y (%)</label>
          <input
            type="number"
            min={10}
            max={400}
            disabled={layer.locked}
            value={Math.round(layer.scaleY * 100)}
            onChange={(e) =>
              engine.setLayerNumericTransform(layer.id, {
                scaleY: Math.max(0.1, Math.min(4, (Number(e.target.value) || 100) / 100)),
              })
            }
            className="mt-0.5 h-7 w-full rounded border border-[#2B3544] bg-[#0B0D11] px-2 font-mono-tabular text-xs text-[#E6EDF3] disabled:opacity-50"
          />
        </div>
      </div>
      <div>
        <label className="block text-[11px] text-[#6C7787]">Rotation (°)</label>
        <input
          type="number"
          step={1}
          disabled={layer.locked}
          value={Math.round(layer.rotation * 10) / 10}
          onChange={(e) =>
            engine.setLayerNumericTransform(layer.id, {
              rotation: Number(e.target.value) || 0,
            })
          }
          className="mt-0.5 h-7 w-full rounded border border-[#2B3544] bg-[#0B0D11] px-2 font-mono-tabular text-xs text-[#E6EDF3] disabled:opacity-50"
        />
      </div>
    </div>
  );
}

function ElementMaskSection({
  layer,
  maskEditLayerId,
  engine,
  standalone = false,
}: {
  layer: EditorLayer;
  maskEditLayerId: string | null;
  engine: EditorEngine;
  standalone?: boolean;
}) {
  if (!isMaskCapableLayer(layer)) return null;

  return (
    <div className={standalone ? 'space-y-2' : 'space-y-2 border-t border-[#222A36] pt-2.5'}>
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-medium text-[#9AA5B4]">Element Mask</span>
        {layer.mask ? (
          <div className="flex items-center gap-1">
            <Button
              variant={maskEditLayerId === layer.id ? 'primary' : 'secondary'}
              size="sm"
              onClick={() =>
                maskEditLayerId === layer.id
                  ? engine.exitMaskEditMode()
                  : engine.enterMaskEditMode(layer.id)
              }
            >
              {maskEditLayerId === layer.id ? 'Done' : 'Edit Mask'}
            </Button>
            <Button
              variant="danger"
              size="sm"
              onClick={() => engine.removeElementMask(layer.id)}
            >
              Remove
            </Button>
          </div>
        ) : null}
      </div>

      {!layer.mask ? (
        <Button
          variant="secondary"
          size="sm"
          onClick={() => engine.enterMaskEditMode(layer.id)}
          className="w-full"
        >
          Paint Mask
        </Button>
      ) : (
        <div className="space-y-2 rounded border border-[#222A36] bg-[#0B0D11] p-2">
          <label className="flex items-center justify-between text-[11px] text-[#E6EDF3]">
            <span>Mask Enabled</span>
            <input
              type="checkbox"
              checked={layer.mask.enabled}
              onChange={(e) =>
                engine.updateElementMask(
                  layer.id,
                  { enabled: e.target.checked },
                  'Toggle Mask Enabled'
                )
              }
              className="h-3.5 w-3.5 accent-[#3B82F6]"
            />
          </label>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="inline-flex items-center gap-1.5 text-[11px] text-[#E6EDF3]">
              <input
                type="checkbox"
                checked={layer.mask.inverted}
                onChange={(e) =>
                  engine.updateElementMask(layer.id, { inverted: e.target.checked }, 'Invert Mask')
                }
                className="h-3.5 w-3.5 accent-[#3B82F6]"
              />
              <span>Invert Mask</span>
            </label>
            <label className="inline-flex items-center gap-1.5 text-[11px] text-[#E6EDF3]">
              <input
                type="checkbox"
                checked={Boolean(layer.mask.previewOverlay)}
                onChange={(e) =>
                  engine.updateElementMask(
                    layer.id,
                    { previewOverlay: e.target.checked },
                    'Toggle Mask Preview'
                  )
                }
                className="h-3.5 w-3.5 accent-[#EF4444]"
              />
              <span>Ruby Preview</span>
            </label>
          </div>

          {layer.mask.strokes.length > 0 ? (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => engine.clearElementMaskStrokes(layer.id)}
              className="w-full"
            >
              Clear {layer.mask.strokes.length} Paint Stroke(s)
            </Button>
          ) : null}
        </div>
      )}
    </div>
  );
}

function GroupPropertiesInspector({
  layer,
  activeTab,
  maskEditLayerId,
  engine,
}: {
  layer: GroupLayer;
  activeTab: GroupPropertyTab;
  maskEditLayerId: string | null;
  engine: EditorEngine;
}) {
  if (activeTab === 'transform') {
    return (
      <div className="space-y-3">
        <OpacityBlendSection layer={layer} engine={engine} />

        <div className="border-t border-[#222A36] pt-2.5">
          <TransformCoordinatesSection layer={layer} engine={engine} />
        </div>

        <div className="space-y-2 border-t border-[#222A36] pt-2.5">
          <div className="text-[11px] font-medium text-[#9AA5B4]">Group Container</div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] text-[#9AA5B4]">Bounds Padding (px)</span>
            <input
              type="number"
              min={0}
              max={200}
              value={layer.padding ?? 0}
              onChange={(e) =>
                engine.updateLayerProperties(
                  [layer.id],
                  { padding: Math.max(0, Number(e.target.value) || 0) },
                  'Group Padding',
                  `gpad:${layer.id}`
                )
              }
              className="h-7 w-20 rounded border border-[#2B3544] bg-[#0B0D11] px-2 font-mono-tabular text-xs text-[#E6EDF3]"
            />
          </div>
        </div>
      </div>
    );
  }

  if (activeTab === 'motion_blur') {
    return (
      <MotionBlurControls
        layerId={layer.id}
        motionBlur={layer.motionBlur ?? createDefaultMotionBlur()}
        onChange={(nextMb, label, mk) =>
          engine.updateLayerProperties([layer.id], { motionBlur: nextMb }, label, mk)
        }
      />
    );
  }

  return (
    <ElementMaskSection
      layer={layer}
      maskEditLayerId={maskEditLayerId}
      engine={engine}
      standalone
    />
  );
}

function ImagePropertiesInspector({
  layer,
  activeTab,
  activeTool,
  maskEditLayerId,
  engine,
}: {
  layer: ImageLayer;
  activeTab: ImagePropertyTab;
  activeTool: EditorToolId;
  maskEditLayerId: string | null;
  engine: EditorEngine;
}) {
  if (activeTab === 'transform') {
    return (
      <div className="space-y-3">
        <div className="space-y-2">
          <div className="text-[11px] font-medium text-[#9AA5B4]">Image Layer</div>
          <div className="truncate font-mono-tabular text-[11px] text-[#6C7787]">
            {layer.fileName} · {layer.naturalWidth}×{layer.naturalHeight}px
          </div>
          <div className="flex items-center gap-2">
            <Button
              variant={layer.flipX ? 'primary' : 'secondary'}
              size="sm"
              onClick={() =>
                engine.updateLayerProperties([layer.id], { flipX: !layer.flipX }, 'Flip Horizontal')
              }
            >
              Flip H
            </Button>
            <Button
              variant={layer.flipY ? 'primary' : 'secondary'}
              size="sm"
              onClick={() =>
                engine.updateLayerProperties([layer.id], { flipY: !layer.flipY }, 'Flip Vertical')
              }
            >
              Flip V
            </Button>
            <div className="ml-auto flex items-center gap-1.5">
              <span className="text-[11px] text-[#9AA5B4]">Tint</span>
              <ColorPicker
                value={layer.tint}
                ariaLabel="Image tint"
                onChange={(nextHex) =>
                  engine.updateLayerProperties(
                    [layer.id],
                    { tint: nextHex },
                    'Image Tint',
                    `tint:${layer.id}`
                  )
                }
                className="h-7 w-9"
              />
            </div>
          </div>
        </div>

        <div className="border-t border-[#222A36] pt-2.5">
          <OpacityBlendSection layer={layer} engine={engine} />
        </div>

        <div className="border-t border-[#222A36] pt-2.5">
          <TransformCoordinatesSection layer={layer} engine={engine} />
        </div>
      </div>
    );
  }

  if (activeTab === 'motion_blur') {
    return (
      <MotionBlurControls
        layerId={layer.id}
        motionBlur={layer.motionBlur ?? createDefaultMotionBlur()}
        onChange={(nextMb, label, mk) =>
          engine.updateLayerProperties([layer.id], { motionBlur: nextMb }, label, mk)
        }
      />
    );
  }

  if (activeTab === 'perspective') {
    return (
      <PerspectiveControls
        layerId={layer.id}
        perspective={layer.perspective ?? createDefaultPerspective()}
        activeTool={activeTool}
        onSelectTool={(t) => engine.setActiveTool(t)}
        onConfirmPerspective={() => engine.confirmPerspectiveEdit()}
        onCancelPerspective={() => engine.cancelPerspectiveEdit()}
        onChange={(nextPersp, label, mk) =>
          engine.updateLayerProperties([layer.id], { perspective: nextPersp }, label, mk)
        }
      />
    );
  }

  return (
    <ElementMaskSection
      layer={layer}
      maskEditLayerId={maskEditLayerId}
      engine={engine}
      standalone
    />
  );
}

function TextPropertiesInspector({
  layer: rawLayer,
  activeTab,
  fontFamilies,
  activeTool,
  maskEditLayerId,
  selectedCurveNodeId,
  engine,
  onOpenFontManager,
  onUploadPatternImage,
}: {
  layer: TextLayer;
  activeTab: TextPropertyTab;
  fontFamilies: FontFamilyGroup[];
  activeTool: EditorToolId;
  maskEditLayerId: string | null;
  selectedCurveNodeId: string | null;
  engine: EditorEngine;
  onOpenFontManager: () => void;
  onUploadPatternImage: (file: File) => Promise<string | null>;
}) {
  const layer = normalizeTextLayer(rawLayer);
  const fillMode = layer.fillMode ?? 'solid';

  const update = (patch: Record<string, unknown>, label: string, mergeKey?: string) => {
    engine.updateLayerProperties([layer.id], patch, label, mergeKey);
  };

  if (activeTab === 'font') {
    const resolvedFont = fontRegistry.resolveTextLayerFont(layer);
    const activeFamilyGroup = resolvedFont.familyGroup;
    const isBoldActive = normalizeWeightValue(layer.fontWeight) >= 600;

    return (
      <div className="space-y-3">
        {layer.regionMetadata ? (
          <div className="space-y-1.5 rounded border border-[#3B82F6]/35 bg-[#0B0D11] p-2 text-[11px]">
            <div className="flex items-center justify-between gap-1">
              <span className="font-semibold text-[#60A5FA]">
                Region #{layer.regionMetadata.readingOrder}
              </span>
              <div className="flex items-center gap-1">
                {layer.regionMetadata.orientationMode ? (
                  <span className="rounded bg-[#171C25] px-1.5 py-0.5 text-[10px] text-[#93C5FD]">
                    {OCR_ORIENTATION_MODE_LABELS[layer.regionMetadata.orientationMode] ??
                      layer.regionMetadata.orientationMode}
                  </span>
                ) : null}
                {layer.regionMetadata.rotation ? (
                  <span className="rounded bg-[#171C25] px-1.5 py-0.5 font-mono-tabular text-[10px] text-[#FDE68A]">
                    {Math.round(layer.regionMetadata.rotation * 10) / 10}°
                  </span>
                ) : null}
                <span className="rounded bg-[#171C25] px-1.5 py-0.5 text-[10px] text-[#CBD5E1]">
                  {TEXT_REGION_CLASS_LABELS[layer.regionMetadata.regionClass] ??
                    layer.regionMetadata.regionClass}
                </span>
              </div>
            </div>
            {layer.regionMetadata.speakerLabel ? (
              <div className="text-[#93C5FD]">Speaker: {layer.regionMetadata.speakerLabel}</div>
            ) : null}
            {layer.regionMetadata.correctedSourceText ? (
              <div className="rounded border border-[#222A36] bg-[#12161D] px-2 py-1 text-[11px] text-[#CBD5E1] whitespace-pre-wrap">
                {layer.regionMetadata.correctedSourceText}
              </div>
            ) : null}
          </div>
        ) : null}

        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-medium text-[#9AA5B4]">Text Content</span>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => engine.beginInlineTextEdit(layer.id)}
            >
              <Type className="h-3 w-3" />
              <span>Edit on Canvas</span>
            </Button>
          </div>

          <textarea
            rows={3}
            value={layer.text}
            onChange={(e) => update({ text: e.target.value }, 'Edit Text', `text:${layer.id}`)}
            className="w-full rounded border border-[#2B3544] bg-[#0B0D11] p-2 text-xs text-[#E6EDF3] focus:border-[#3B82F6] focus:outline-none"
          />
        </div>

        {/* Font Family + Font Manager trigger */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <label className="text-[11px] text-[#6C7787]">
              Font ({fontFamilies.length} {fontFamilies.length === 1 ? 'family' : 'families'})
            </label>
            <button
              type="button"
              onClick={onOpenFontManager}
              className="text-[11px] text-[#60A5FA] hover:text-[#93C5FD]"
            >
              Manage Fonts...
            </button>
          </div>

          <FontCombobox
            currentFontFamily={layer.fontFamily}
            resolved={resolvedFont}
            families={fontFamilies}
            onOpenFontManager={onOpenFontManager}
            onSelect={(selection) => {
              if (selection.matchedVariant) {
                const v = selection.matchedVariant;
                update(
                  {
                    fontFamily: selection.fontFamily,
                    fontDisplayName: selection.fontDisplayName,
                    fontVariantId: v.id,
                    fontWeight: toTextFontWeight(v.weight_value),
                    italic: isItalicStyle(v.font_style, v.subfamily_name),
                  },
                  'Font Family'
                );
              } else {
                update(
                  {
                    fontFamily: selection.fontFamily,
                    fontDisplayName: selection.fontDisplayName,
                    fontVariantId: undefined,
                  },
                  'Font Family'
                );
              }
            }}
          />

          {activeFamilyGroup && activeFamilyGroup.variants.length > 1 ? (
            <div className="space-y-0.5 pt-0.5">
              <label className="block text-[10px] text-[#6C7787]">
                Family Variant ({activeFamilyGroup.variants.length} installed)
              </label>
              <select
                aria-label="Font variant"
                value={resolvedFont.matchedVariant?.id ?? ''}
                onChange={(e) => {
                  const picked = activeFamilyGroup.variants.find((v) => v.id === e.target.value);
                  if (!picked) return;
                  update(
                    {
                      fontFamily: activeFamilyGroup.familyName,
                      fontDisplayName: activeFamilyGroup.displayLabel,
                      fontVariantId: picked.id,
                      fontWeight: toTextFontWeight(picked.weight_value),
                      italic: isItalicStyle(picked.font_style, picked.subfamily_name),
                    },
                    'Font Variant'
                  );
                }}
                className="h-7 w-full rounded border border-[#2B3544] bg-[#0B0D11] px-1.5 text-xs text-[#E6EDF3]"
              >
                {activeFamilyGroup.variants.map((variant) => (
                  <option key={variant.id} value={variant.id}>
                    {getVariantDisplayLabel(variant)} ({variant.weight_value})
                  </option>
                ))}
              </select>
            </div>
          ) : null}
        </div>

        {/* Font Size + Style Toggles */}
        <div className="grid grid-cols-2 items-end gap-2">
          <div>
            <label className="block text-[11px] text-[#6C7787]">Font Size (px)</label>
            <input
              type="number"
              min={8}
              max={400}
              value={layer.fontSize}
              onChange={(e) =>
                update(
                  { fontSize: Math.max(8, Number(e.target.value) || 16) },
                  'Font Size',
                  `fsize:${layer.id}`
                )
              }
              className="mt-0.5 h-7 w-full rounded border border-[#2B3544] bg-[#0B0D11] px-2 font-mono-tabular text-xs text-[#E6EDF3]"
            />
          </div>

          <div>
            <label className="block text-[11px] text-[#6C7787]">Style</label>
            <div className="mt-0.5 flex items-center gap-1">
              <button
                type="button"
                onClick={() =>
                  update(
                    {
                      fontWeight: isBoldActive ? '400' : '700',
                      fontVariantId: undefined,
                    },
                    'Toggle Bold'
                  )
                }
                title={
                  activeFamilyGroup
                    ? activeFamilyGroup.hasRealBold || activeFamilyGroup.hasRealBoldItalic
                      ? 'Bold (real font variant available)'
                      : 'Bold (synthetic fallback — no bold file in family)'
                    : 'Bold'
                }
                className={`inline-flex h-7 flex-1 items-center justify-center rounded border ${
                  isBoldActive
                    ? 'border-[#3B82F6] bg-[#3B82F6]/20 text-[#E6EDF3]'
                    : 'border-[#2B3544] bg-[#0B0D11] text-[#9AA5B4]'
                }`}
              >
                <Bold className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() =>
                  update(
                    {
                      italic: !layer.italic,
                      fontVariantId: undefined,
                    },
                    'Toggle Italic'
                  )
                }
                title={
                  activeFamilyGroup
                    ? activeFamilyGroup.hasRealItalic || activeFamilyGroup.hasRealBoldItalic
                      ? 'Italic (real font variant available)'
                      : 'Italic (synthetic fallback — no italic file in family)'
                    : 'Italic'
                }
                className={`inline-flex h-7 flex-1 items-center justify-center rounded border ${
                  layer.italic
                    ? 'border-[#3B82F6] bg-[#3B82F6]/20 text-[#E6EDF3]'
                    : 'border-[#2B3544] bg-[#0B0D11] text-[#9AA5B4]'
                }`}
              >
                <Italic className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => update({ underline: !layer.underline }, 'Toggle Underline')}
                title="Underline"
                className={`inline-flex h-7 flex-1 items-center justify-center rounded border ${
                  layer.underline
                    ? 'border-[#3B82F6] bg-[#3B82F6]/20 text-[#E6EDF3]'
                    : 'border-[#2B3544] bg-[#0B0D11] text-[#9AA5B4]'
                }`}
              >
                <Underline className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </div>

        {/* Active variant / real vs synthetic / missing fallback status */}
        <div
          className={`text-[10px] leading-tight ${
            resolvedFont.status === 'missing'
              ? 'text-[#FCD34D]'
              : resolvedFont.isSyntheticBold || resolvedFont.isSyntheticItalic
                ? 'text-[#9AA5B4]'
                : 'text-[#6C7787]'
          }`}
        >
          {resolvedFont.variantStatusLabel}
        </div>
      </div>
    );
  }

  if (activeTab === 'layout') {
    return (
      <div className="space-y-3">
        <div className="grid grid-cols-2 items-end gap-2">
          <div>
            <label className="block text-[11px] text-[#6C7787]">Layout Direction</label>
            <select
              value={layer.orientation ?? 'horizontal'}
              onChange={(e) =>
                update(
                  { orientation: e.target.value as 'horizontal' | 'vertical' },
                  'Text Orientation'
                )
              }
              className="mt-0.5 h-7 w-full rounded border border-[#2B3544] bg-[#0B0D11] px-1.5 text-xs text-[#E6EDF3]"
            >
              <option value="horizontal">Horizontal (LTR)</option>
              <option value="vertical">Vertical (Manga RTL)</option>
            </select>
          </div>

          <div>
            <label className="block text-[11px] text-[#6C7787]">Alignment</label>
            <div className="mt-0.5 flex items-center gap-1">
              {(['left', 'center', 'right'] as const).map((al) => {
                const Icon = al === 'left' ? AlignLeft : al === 'center' ? AlignCenter : AlignRight;
                return (
                  <button
                    key={al}
                    type="button"
                    onClick={() => update({ align: al }, 'Text Alignment')}
                    title={`Align ${al}`}
                    className={`inline-flex h-7 flex-1 items-center justify-center rounded border ${
                      layer.align === al
                        ? 'border-[#3B82F6] bg-[#3B82F6]/20 text-[#E6EDF3]'
                        : 'border-[#2B3544] bg-[#0B0D11] text-[#9AA5B4]'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Line Spacing, Letter Spacing & Word Wrap */}
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="block text-[11px] text-[#6C7787]">Line Height</label>
            <input
              type="number"
              min={0.6}
              max={4}
              step={0.05}
              value={layer.lineHeight}
              onChange={(e) =>
                update(
                  { lineHeight: Math.max(0.6, Math.min(4, Number(e.target.value) || 1.2)) },
                  'Line Spacing',
                  `lh:${layer.id}`
                )
              }
              className="mt-0.5 h-7 w-full rounded border border-[#2B3544] bg-[#0B0D11] px-2 font-mono-tabular text-xs text-[#E6EDF3]"
            />
          </div>
          <div>
            <label className="block text-[11px] text-[#6C7787]">Letter Spacing (px)</label>
            <input
              type="number"
              min={-10}
              max={60}
              step={0.5}
              value={layer.letterSpacing ?? 0}
              onChange={(e) =>
                update(
                  { letterSpacing: Number(e.target.value) || 0 },
                  'Letter Spacing',
                  `ls:${layer.id}`
                )
              }
              className="mt-0.5 h-7 w-full rounded border border-[#2B3544] bg-[#0B0D11] px-2 font-mono-tabular text-xs text-[#E6EDF3]"
            />
          </div>
        </div>

        <label className="inline-flex items-center gap-1.5 text-[11px] text-[#E6EDF3]">
          <input
            type="checkbox"
            checked={layer.wordWrap}
            onChange={(e) => update({ wordWrap: e.target.checked }, 'Toggle Word Wrap')}
            className="h-3.5 w-3.5 accent-[#3B82F6]"
          />
          <span>Wrap text inside box bounds</span>
        </label>

        <div className="border-t border-[#222A36] pt-2.5">
          <TransformCoordinatesSection layer={layer} engine={engine} />
        </div>
      </div>
    );
  }

  if (activeTab === 'padding') {
    const pads = extractTextBoxPadding(rawLayer);
    const resolvedPad = resolveTextBoxPadding(layer.width, layer.height, pads);
    const hasAnyPadding =
      pads.paddingTop > 0 ||
      pads.paddingBottom > 0 ||
      pads.paddingLeft > 0 ||
      pads.paddingRight > 0;
    const hasLegacyFields = rawLayer.paddingX !== undefined || rawLayer.paddingY !== undefined;

    type PaddingSideKey = 'paddingTop' | 'paddingBottom' | 'paddingLeft' | 'paddingRight';
    const sideSpecs: Array<{
      key: PaddingSideKey;
      label: string;
      mergePrefix: string;
      value: number;
      sliderMax: number;
    }> = [
      {
        key: 'paddingTop',
        label: 'Padding Top',
        mergePrefix: 'pt',
        value: pads.paddingTop,
        sliderMax: Math.min(MAX_TEXT_PADDING, Math.max(40, Math.floor(layer.height * 0.75))),
      },
      {
        key: 'paddingBottom',
        label: 'Padding Bottom',
        mergePrefix: 'pb',
        value: pads.paddingBottom,
        sliderMax: Math.min(MAX_TEXT_PADDING, Math.max(40, Math.floor(layer.height * 0.75))),
      },
      {
        key: 'paddingLeft',
        label: 'Padding Left',
        mergePrefix: 'pl',
        value: pads.paddingLeft,
        sliderMax: Math.min(MAX_TEXT_PADDING, Math.max(40, Math.floor(layer.width * 0.75))),
      },
      {
        key: 'paddingRight',
        label: 'Padding Right',
        mergePrefix: 'pr',
        value: pads.paddingRight,
        sliderMax: Math.min(MAX_TEXT_PADDING, Math.max(40, Math.floor(layer.width * 0.75))),
      },
    ];

    const setSidePadding = (
      side: PaddingSideKey,
      label: string,
      mergePrefix: string,
      next: number
    ) => {
      const clamped = Number.isFinite(next)
        ? Math.max(0, Math.min(MAX_TEXT_PADDING, Math.round(next)))
        : 0;
      const patch: Record<string, unknown> = hasLegacyFields
        ? {
            paddingTop: pads.paddingTop,
            paddingBottom: pads.paddingBottom,
            paddingLeft: pads.paddingLeft,
            paddingRight: pads.paddingRight,
            paddingX: undefined,
            paddingY: undefined,
            [side]: clamped,
          }
        : { [side]: clamped };
      update(patch, label, `${mergePrefix}:${layer.id}`);
    };

    const isClamped =
      resolvedPad.effectivePaddingTop < pads.paddingTop ||
      resolvedPad.effectivePaddingBottom < pads.paddingBottom ||
      resolvedPad.effectivePaddingLeft < pads.paddingLeft ||
      resolvedPad.effectivePaddingRight < pads.paddingRight;

    return (
      <div className="space-y-2.5" data-testid="text-padding-tab">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-[11px] font-medium text-[#E6EDF3]">
            <span
              className="inline-block h-2.5 w-2.5 rounded-xs border border-[#10B981] bg-[#10B981]/35"
              aria-hidden="true"
            />
            <span>Individual Text Box Padding</span>
          </div>
          <button
            type="button"
            disabled={!hasAnyPadding}
            onClick={() =>
              update(
                {
                  paddingTop: 0,
                  paddingBottom: 0,
                  paddingLeft: 0,
                  paddingRight: 0,
                  paddingX: undefined,
                  paddingY: undefined,
                },
                'Reset Text Padding'
              )
            }
            className="rounded border border-[#2B3544] bg-[#0B0D11] px-2 py-0.5 text-[10px] font-medium text-[#9AA5B4] transition-colors hover:border-[#10B981]/60 hover:text-[#E6EDF3] disabled:pointer-events-none disabled:opacity-40"
          >
            Reset (0)
          </button>
        </div>

        <div className="space-y-2">
          {sideSpecs.map((spec) => (
            <div
              key={spec.key}
              className="space-y-1 rounded border border-[#222A36] bg-[#0B0D11]/70 px-2.5 py-2"
            >
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor={`${spec.key}-input-${layer.id}`}
                  className="text-[11px] font-medium text-[#CBD5E1]"
                >
                  {spec.label}
                </label>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    aria-label={`Decrease ${spec.label}`}
                    onClick={() =>
                      setSidePadding(spec.key, spec.label, spec.mergePrefix, spec.value - 1)
                    }
                    disabled={spec.value <= 0}
                    className="inline-flex h-6 w-6 items-center justify-center rounded border border-[#2B3544] bg-[#12161D] font-mono-tabular text-xs text-[#E6EDF3] hover:bg-[#1D2430] disabled:opacity-35"
                  >
                    -
                  </button>
                  <input
                    id={`${spec.key}-input-${layer.id}`}
                    type="number"
                    min={0}
                    max={MAX_TEXT_PADDING}
                    step={1}
                    value={spec.value}
                    onChange={(e) =>
                      setSidePadding(
                        spec.key,
                        spec.label,
                        spec.mergePrefix,
                        Number(e.target.value)
                      )
                    }
                    className="h-6 w-14 rounded border border-[#2B3544] bg-[#0B0D11] px-1.5 text-right font-mono-tabular text-xs text-[#E6EDF3] focus:border-[#10B981] focus:outline-none"
                  />
                  <button
                    type="button"
                    aria-label={`Increase ${spec.label}`}
                    onClick={() =>
                      setSidePadding(spec.key, spec.label, spec.mergePrefix, spec.value + 1)
                    }
                    disabled={spec.value >= MAX_TEXT_PADDING}
                    className="inline-flex h-6 w-6 items-center justify-center rounded border border-[#2B3544] bg-[#12161D] font-mono-tabular text-xs text-[#E6EDF3] hover:bg-[#1D2430] disabled:opacity-35"
                  >
                    +
                  </button>
                  <span className="text-[10px] text-[#6C7787]">px</span>
                </div>
              </div>
              <input
                type="range"
                aria-label={`${spec.label} slider`}
                min={0}
                max={spec.sliderMax}
                step={1}
                value={Math.min(spec.value, spec.sliderMax)}
                onChange={(e) =>
                  setSidePadding(
                    spec.key,
                    spec.label,
                    spec.mergePrefix,
                    Number(e.target.value)
                  )
                }
                className="h-1.5 w-full cursor-pointer accent-[#10B981]"
              />
            </div>
          ))}
        </div>

        {/* Live Content Area Summary */}
        <div className="rounded border border-[#10B981]/30 bg-[#10B981]/8 px-2.5 py-2 text-[11px] text-[#CBD5E1]">
          <div className="flex items-center justify-between font-mono-tabular">
            <span className="text-[#9AA5B4]">Inner text area</span>
            <span className="font-semibold text-[#6EE7B7]">
              {Math.round(resolvedPad.innerWidth)} × {Math.round(resolvedPad.innerHeight)} px
            </span>
          </div>
          <div className="mt-0.5 flex items-center justify-between font-mono-tabular text-[10px] text-[#6C7787]">
            <span>Outer text box (fixed)</span>
            <span>
              {Math.round(layer.width)} × {Math.round(layer.height)} px
            </span>
          </div>
          {isClamped ? (
            <div className="mt-1 text-[10px] text-[#FCD34D]">
              Clamped to keep text area usable (T:{Math.round(resolvedPad.effectivePaddingTop)} B:
              {Math.round(resolvedPad.effectivePaddingBottom)} L:
              {Math.round(resolvedPad.effectivePaddingLeft)} R:
              {Math.round(resolvedPad.effectivePaddingRight)} px).
            </div>
          ) : null}
        </div>
      </div>
    );
  }

  if (activeTab === 'text_fill') {
    return (
      <div className="space-y-3">
        <div className="space-y-2">
          <div className="text-[11px] font-medium text-[#9AA5B4]">Text Fill</div>
          <div className="grid grid-cols-3 gap-1">
            {(['solid', 'gradient', 'pattern'] as TextFillMode[]).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => update({ fillMode: mode }, `Fill Mode: ${mode}`)}
                className={`h-7 rounded border text-[11px] font-medium capitalize ${
                  fillMode === mode
                    ? 'border-[#3B82F6] bg-[#3B82F6]/20 text-[#E6EDF3]'
                    : 'border-[#2B3544] bg-[#0B0D11] text-[#9AA5B4]'
                }`}
              >
                {mode}
              </button>
            ))}
          </div>

          {fillMode === 'solid' ? (
            <div className="flex items-center justify-between rounded border border-[#222A36] bg-[#0B0D11] px-2 py-1.5">
              <div className="flex items-center gap-2">
                <span className="text-[11px] text-[#E6EDF3]">Fill Color</span>
                <span className="font-mono-tabular text-[11px] uppercase text-[#9AA5B4]">
                  {layer.color}
                </span>
              </div>
              <ColorPicker
                value={layer.color}
                ariaLabel="Text fill color"
                onChange={(nextHex) =>
                  update({ color: nextHex }, 'Text Color', `tcolor:${layer.id}`)
                }
                className="h-6 w-10"
              />
            </div>
          ) : fillMode === 'gradient' ? (
            <GradientEditorSection
              gradient={layer.gradient ?? createDefaultGradient()}
              onChange={(nextGrad, lbl, mk) =>
                update(
                  { gradient: nextGrad },
                  lbl ?? 'Edit Text Gradient',
                  mk ? `${layer.id}:${mk}` : undefined
                )
              }
            />
          ) : (
            <PatternFillSection
              pattern={layer.pattern ?? createDefaultPattern()}
              onChange={(nextPat, lbl, mk) =>
                update(
                  { pattern: nextPat },
                  lbl ?? 'Edit Text Pattern',
                  mk ? `${layer.id}:${mk}` : undefined
                )
              }
              onUploadPatternImage={onUploadPatternImage}
            />
          )}
        </div>

        <div className="border-t border-[#222A36] pt-2.5">
          <OpacityBlendSection layer={layer} engine={engine} />
        </div>
      </div>
    );
  }

  if (activeTab === 'outline') {
    return (
      <div className="space-y-2 [&>div]:border-t-0 [&>div]:pt-0">
        <OutlineManagerSection
          outlines={layer.outlines ?? []}
          onChange={(nextOutlines, lbl, mk) =>
            update(
              { outlines: nextOutlines },
              lbl ?? 'Update Outlines',
              mk ? `${layer.id}:${mk}` : undefined
            )
          }
        />
      </div>
    );
  }

  if (activeTab === 'curve') {
    return (
      <CurvedTextControls
        layer={layer}
        activeTool={activeTool}
        selectedCurveNodeId={selectedCurveNodeId}
        onSelectTool={(t) => engine.setActiveTool(t)}
        onAddCurvePoint={() => engine.addCurvePointAtMidpoint()}
        onDeleteCurvePoint={() => engine.deleteSelectedCurvePoint()}
        onToggleCurveNodeType={() => engine.toggleSelectedCurveNodeType()}
        onSelectCurveNode={(nodeId) => engine.setSelectedCurveNodeId(nodeId)}
        onUpdatePatch={update}
      />
    );
  }

  if (activeTab === 'motion_blur') {
    return (
      <MotionBlurControls
        layerId={layer.id}
        motionBlur={layer.motionBlur ?? createDefaultMotionBlur()}
        onChange={(nextMb, label, mk) => update({ motionBlur: nextMb }, label, mk)}
      />
    );
  }

  if (activeTab === 'perspective') {
    return (
      <PerspectiveControls
        layerId={layer.id}
        perspective={layer.perspective ?? createDefaultPerspective()}
        activeTool={activeTool}
        onSelectTool={(t) => engine.setActiveTool(t)}
        onConfirmPerspective={() => engine.confirmPerspectiveEdit()}
        onCancelPerspective={() => engine.cancelPerspectiveEdit()}
        onChange={(nextPersp, label, mk) => update({ perspective: nextPersp }, label, mk)}
      />
    );
  }

  // activeTab === 'element_mask'
  return (
    <ElementMaskSection
      layer={layer}
      maskEditLayerId={maskEditLayerId}
      engine={engine}
      standalone
    />
  );
}
