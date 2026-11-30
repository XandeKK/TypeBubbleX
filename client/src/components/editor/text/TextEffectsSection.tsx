import { Check, Plus, RotateCcw, Trash2, X } from 'lucide-react';
import type {
  CurvedTextConfig,
  EditorToolId,
  MotionBlurConfig,
  PerspectiveConfig,
  TextLayer,
} from '../../../../../shared/types/editor.ts';
import {
  createDefaultCurvedText,
  createDefaultMotionBlur,
  createDefaultPerspective,
  normalizeCurvedText,
  normalizeMotionBlur,
  normalizePerspective,
} from '../../../editor/RichTextRenderer.ts';
import { Button } from '../../ui/Button.tsx';

interface MotionBlurControlsProps {
  layerId: string;
  motionBlur: MotionBlurConfig;
  onChange: (next: MotionBlurConfig, label: string, mergeKey?: string) => void;
}

export function MotionBlurControls({ layerId, motionBlur: rawMb, onChange }: MotionBlurControlsProps) {
  const motionBlur = normalizeMotionBlur(rawMb);
  return (
    <div className="space-y-1.5 rounded border border-[#222A36] bg-[#0B0D11] p-2">
      <label className="flex items-center justify-between text-[11px] font-medium text-[#E6EDF3]">
        <span>Motion Blur Shader</span>
        <input
          type="checkbox"
          checked={motionBlur.enabled}
          onChange={(e) =>
            onChange({ ...motionBlur, enabled: e.target.checked }, 'Toggle Motion Blur')
          }
          className="h-3.5 w-3.5 accent-[#3B82F6]"
        />
      </label>

      {motionBlur.enabled ? (
        <div className="space-y-1.5 pt-1">
          <div>
            <div className="flex justify-between text-[10px] text-[#9AA5B4]">
              <span>Intensity</span>
              <span className="font-mono-tabular">{motionBlur.intensity}%</span>
            </div>
            <input
              type="range"
              min={0}
              max={100}
              value={motionBlur.intensity}
              onChange={(e) =>
                onChange(
                  { ...motionBlur, intensity: Number(e.target.value) },
                  'Motion Blur Intensity',
                  `mb-int:${layerId}`
                )
              }
              className="w-full accent-[#3B82F6]"
            />
          </div>

          <div className="grid grid-cols-2 gap-1.5">
            <div>
              <label className="block text-[10px] text-[#6C7787]">Direction</label>
              <select
                value={motionBlur.direction}
                onChange={(e) =>
                  onChange(
                    {
                      ...motionBlur,
                      direction: e.target.value as MotionBlurConfig['direction'],
                    },
                    'Motion Blur Direction'
                  )
                }
                className="mt-0.5 h-6 w-full rounded border border-[#2B3544] bg-[#12161D] px-1 text-[11px] text-[#E6EDF3]"
              >
                <option value="bidirectional">Bidirectional</option>
                <option value="forward">Forward</option>
                <option value="backward">Backward</option>
              </select>
            </div>
            <div>
              <label className="block text-[10px] text-[#6C7787]">Distance (px)</label>
              <input
                type="number"
                min={0}
                max={160}
                value={motionBlur.distance}
                onChange={(e) =>
                  onChange(
                    {
                      ...motionBlur,
                      distance: Math.max(0, Number(e.target.value) || 0),
                    },
                    'Motion Blur Distance',
                    `mb-dist:${layerId}`
                  )
                }
                className="mt-0.5 h-6 w-full rounded border border-[#2B3544] bg-[#12161D] px-1.5 font-mono-tabular text-[11px] text-[#E6EDF3]"
              />
            </div>
          </div>

          <div>
            <div className="flex justify-between text-[10px] text-[#9AA5B4]">
              <span>Angle</span>
              <span className="font-mono-tabular">{motionBlur.angle}°</span>
            </div>
            <input
              type="range"
              min={-180}
              max={180}
              value={motionBlur.angle}
              onChange={(e) =>
                onChange(
                  { ...motionBlur, angle: Number(e.target.value) },
                  'Motion Blur Angle',
                  `mb-ang:${layerId}`
                )
              }
              className="w-full accent-[#3B82F6]"
            />
          </div>

          <div className="grid grid-cols-2 gap-1.5">
            <div>
              <div className="flex justify-between text-[10px] text-[#9AA5B4]">
                <span>Horizontal Blur</span>
                <span className="font-mono-tabular">{motionBlur.horizontalBlur}px</span>
              </div>
              <input
                type="range"
                min={0}
                max={120}
                value={motionBlur.horizontalBlur}
                onChange={(e) =>
                  onChange(
                    { ...motionBlur, horizontalBlur: Number(e.target.value) },
                    'Horizontal Motion Blur',
                    `mb-hb:${layerId}`
                  )
                }
                className="w-full accent-[#3B82F6]"
              />
            </div>
            <div>
              <div className="flex justify-between text-[10px] text-[#9AA5B4]">
                <span>Vertical Blur</span>
                <span className="font-mono-tabular">{motionBlur.verticalBlur}px</span>
              </div>
              <input
                type="range"
                min={0}
                max={120}
                value={motionBlur.verticalBlur}
                onChange={(e) =>
                  onChange(
                    { ...motionBlur, verticalBlur: Number(e.target.value) },
                    'Vertical Motion Blur',
                    `mb-vb:${layerId}`
                  )
                }
                className="w-full accent-[#3B82F6]"
              />
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

interface PerspectiveControlsProps {
  layerId: string;
  perspective: PerspectiveConfig;
  activeTool: EditorToolId;
  onSelectTool: (tool: EditorToolId) => void;
  onConfirmPerspective?: () => void;
  onCancelPerspective?: () => void;
  onChange: (next: PerspectiveConfig, label: string, mergeKey?: string) => void;
}

export function PerspectiveControls({
  layerId,
  perspective: rawPersp,
  activeTool,
  onSelectTool,
  onConfirmPerspective,
  onCancelPerspective,
  onChange,
}: PerspectiveControlsProps) {
  const perspective = normalizePerspective(rawPersp);
  return (
    <div className="space-y-1.5 rounded border border-[#222A36] bg-[#0B0D11] p-2">
      <label className="flex items-center justify-between text-[11px] font-medium text-[#E6EDF3]">
        <span>Perspective Transform</span>
        <input
          type="checkbox"
          checked={perspective.enabled}
          onChange={(e) =>
            onChange({ ...perspective, enabled: e.target.checked }, 'Toggle Perspective Transform')
          }
          className="h-3.5 w-3.5 accent-[#3B82F6]"
        />
      </label>

      {perspective.enabled ? (
        <div className="space-y-1.5 pt-1">
          <div className="flex items-center gap-1.5">
            {activeTool === 'perspective' ? (
              <>
                <Button
                  variant="primary"
                  size="sm"
                  onClick={() => onConfirmPerspective?.()}
                  className="flex-1"
                >
                  <Check className="h-3 w-3" />
                  <span>Confirm</span>
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => onCancelPerspective?.()}
                  className="flex-1"
                >
                  <X className="h-3 w-3" />
                  <span>Cancel</span>
                </Button>
              </>
            ) : (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => onSelectTool('perspective')}
                className="flex-1"
              >
                Edit 4 Corners
              </Button>
            )}
            <button
              type="button"
              title="Reset perspective"
              onClick={() =>
                onChange(
                  { ...createDefaultPerspective(), enabled: true },
                  'Reset Perspective'
                )
              }
              className="inline-flex h-7 w-7 items-center justify-center rounded border border-[#2B3544] bg-[#12161D] text-[#9AA5B4] hover:text-[#E6EDF3]"
            >
              <RotateCcw className="h-3 w-3" />
            </button>
          </div>

          <div className="flex items-center justify-between gap-2 text-[10px] text-[#9AA5B4]">
            <label className="inline-flex items-center gap-1.5 text-[#E6EDF3]">
              <input
                type="checkbox"
                checked={perspective.showHandles !== false}
                onChange={(e) =>
                  onChange(
                    { ...perspective, showHandles: e.target.checked },
                    'Toggle Perspective Handles'
                  )
                }
                className="h-3 w-3 accent-[#F59E0B]"
              />
              <span>Show Handles</span>
            </label>
            <label className="inline-flex items-center gap-1.5 text-[#E6EDF3]">
              <input
                type="checkbox"
                checked={perspective.showQuadOutline !== false}
                onChange={(e) =>
                  onChange(
                    { ...perspective, showQuadOutline: e.target.checked },
                    'Toggle Quad Outline'
                  )
                }
                className="h-3 w-3 accent-[#F59E0B]"
              />
              <span>Quad Outline</span>
            </label>
          </div>

          <div>
            <div className="flex justify-between text-[10px] text-[#9AA5B4]">
              <span>Horizontal Tilt</span>
              <span className="font-mono-tabular">{perspective.tiltX}</span>
            </div>
            <input
              type="range"
              min={-60}
              max={60}
              value={perspective.tiltX}
              onChange={(e) =>
                onChange(
                  { ...perspective, tiltX: Number(e.target.value) },
                  'Perspective Tilt X',
                  `persp-x:${layerId}`
                )
              }
              className="w-full accent-[#3B82F6]"
            />
          </div>

          <div>
            <div className="flex justify-between text-[10px] text-[#9AA5B4]">
              <span>Vertical Tilt</span>
              <span className="font-mono-tabular">{perspective.tiltY}</span>
            </div>
            <input
              type="range"
              min={-60}
              max={60}
              value={perspective.tiltY}
              onChange={(e) =>
                onChange(
                  { ...perspective, tiltY: Number(e.target.value) },
                  'Perspective Tilt Y',
                  `persp-y:${layerId}`
                )
              }
              className="w-full accent-[#3B82F6]"
            />
          </div>

          <div>
            <div className="flex justify-between text-[10px] text-[#9AA5B4]">
              <span>Mesh Rotation</span>
              <span className="font-mono-tabular">{perspective.rotation}°</span>
            </div>
            <input
              type="range"
              min={-45}
              max={45}
              value={perspective.rotation}
              onChange={(e) =>
                onChange(
                  { ...perspective, rotation: Number(e.target.value) },
                  'Perspective Rotation',
                  `persp-r:${layerId}`
                )
              }
              className="w-full accent-[#3B82F6]"
            />
          </div>
        </div>
      ) : null}
    </div>
  );
}

export interface CurvedTextControlsProps {
  layer: TextLayer;
  activeTool: EditorToolId;
  selectedCurveNodeId: string | null;
  onSelectTool: (tool: EditorToolId) => void;
  onAddCurvePoint?: () => void;
  onDeleteCurvePoint?: () => void;
  onToggleCurveNodeType?: () => void;
  onSelectCurveNode?: (nodeId: string) => void;
  onUpdatePatch: (patch: Record<string, unknown>, label: string, mergeKey?: string) => void;
}

export function CurvedTextControls({
  layer,
  activeTool,
  selectedCurveNodeId,
  onSelectTool,
  onAddCurvePoint,
  onDeleteCurvePoint,
  onToggleCurveNodeType,
  onSelectCurveNode,
  onUpdatePatch,
}: CurvedTextControlsProps) {
  const curved: CurvedTextConfig = normalizeCurvedText(
    layer.curvedText,
    layer.width,
    layer.height
  );
  const curveNodes = curved.nodes ?? [];
  const selectedNode =
    curveNodes.find((n) => n.id === selectedCurveNodeId) ?? curveNodes[0] ?? null;

  return (
    <div className="space-y-1.5 rounded border border-[#222A36] bg-[#0B0D11] p-2">
        <label className="flex items-center justify-between text-[11px] font-medium text-[#E6EDF3]">
          <span>Curved Text Path ({curveNodes.length} pts)</span>
          <input
            type="checkbox"
            checked={curved.enabled}
            onChange={(e) =>
              onUpdatePatch(
                { curvedText: { ...curved, enabled: e.target.checked } },
                'Toggle Curved Text'
              )
            }
            className="h-3.5 w-3.5 accent-[#3B82F6]"
          />
        </label>

        {curved.enabled ? (
          <div className="space-y-1.5 pt-1">
            <div className="flex items-center gap-1.5">
              <Button
                variant={activeTool === 'curve' ? 'primary' : 'secondary'}
                size="sm"
                onClick={() => onSelectTool(activeTool === 'curve' ? 'select' : 'curve')}
                className="flex-1"
              >
                {activeTool === 'curve' ? 'Editing Path (Click Curve to +)' : 'Edit Path on Canvas'}
              </Button>
              <button
                type="button"
                title="Reset curve"
                onClick={() =>
                  onUpdatePatch(
                    {
                      curvedText: {
                        ...createDefaultCurvedText(layer.width, layer.height),
                        enabled: true,
                      },
                    },
                    'Reset Curve Path'
                  )
                }
                className="inline-flex h-7 w-7 items-center justify-center rounded border border-[#2B3544] bg-[#12161D] text-[#9AA5B4] hover:text-[#E6EDF3]"
              >
                <RotateCcw className="h-3 w-3" />
              </button>
            </div>

            {/* Multi-Point Control Bar */}
            <div className="flex flex-wrap items-center gap-1 rounded border border-[#222A36] bg-[#12161D] p-1.5">
              <Button variant="secondary" size="sm" onClick={() => onAddCurvePoint?.()}>
                <Plus className="h-3 w-3" />
                <span>Add Point</span>
              </Button>
              <Button
                variant="secondary"
                size="sm"
                disabled={curveNodes.length <= 2 || !selectedCurveNodeId}
                onClick={() => onDeleteCurvePoint?.()}
              >
                <Trash2 className="h-3 w-3" />
                <span>Delete Point</span>
              </Button>
              {selectedNode ? (
                <button
                  type="button"
                  onClick={() => onToggleCurveNodeType?.()}
                  className="ml-auto rounded border border-[#2B3544] bg-[#0B0D11] px-1.5 py-1 text-[10px] font-medium text-[#22D3EE] hover:border-[#22D3EE]"
                >
                  Mode: {selectedNode.pointType === 'smooth' ? 'Smooth' : 'Corner'}
                </button>
              ) : null}
            </div>

            {/* Point selector chips */}
            <div className="flex flex-wrap gap-1">
              {curveNodes.map((n, idx) => (
                <button
                  key={n.id}
                  type="button"
                  onClick={() => onSelectCurveNode?.(n.id)}
                  className={`rounded border px-1.5 py-0.5 font-mono-tabular text-[10px] ${
                    selectedCurveNodeId === n.id
                      ? 'border-[#F59E0B] bg-[#F59E0B]/20 text-[#FCD34D]'
                      : 'border-[#2B3544] bg-[#12161D] text-[#9AA5B4] hover:text-[#E6EDF3]'
                  }`}
                >
                  P{idx + 1} ({n.pointType === 'corner' ? 'C' : 'S'})
                </button>
              ))}
            </div>

            <div className="grid grid-cols-2 gap-1.5">
              <div>
                <label className="block text-[10px] text-[#6C7787]">Path Align</label>
                <select
                  value={curved.align}
                  onChange={(e) =>
                    onUpdatePatch(
                      {
                        curvedText: {
                          ...curved,
                          align: e.target.value as CurvedTextConfig['align'],
                        },
                      },
                      'Curve Alignment'
                    )
                  }
                  className="mt-0.5 h-6 w-full rounded border border-[#2B3544] bg-[#12161D] px-1 text-[11px] text-[#E6EDF3]"
                >
                  <option value="left">Start</option>
                  <option value="center">Center</option>
                  <option value="right">End</option>
                </select>
              </div>
              <label className="mt-4 inline-flex items-center gap-1.5 text-[11px] text-[#E6EDF3]">
                <input
                  type="checkbox"
                  checked={curved.reverse}
                  onChange={(e) =>
                    onUpdatePatch(
                      { curvedText: { ...curved, reverse: e.target.checked } },
                      'Reverse Curve Direction'
                    )
                  }
                  className="h-3.5 w-3.5 accent-[#3B82F6]"
                />
                <span>Reverse Path</span>
              </label>
            </div>

            <div>
              <div className="flex justify-between text-[10px] text-[#9AA5B4]">
                <span>Glyph Spacing</span>
                <span className="font-mono-tabular">{curved.spacing}px</span>
              </div>
              <input
                type="range"
                min={-8}
                max={32}
                value={curved.spacing}
                onChange={(e) =>
                  onUpdatePatch(
                    { curvedText: { ...curved, spacing: Number(e.target.value) } },
                    'Curve Spacing',
                    `curve-sp:${layer.id}`
                  )
                }
                className="w-full accent-[#3B82F6]"
              />
            </div>

            <div>
              <div className="flex justify-between text-[10px] text-[#9AA5B4]">
                <span>Path Offset</span>
                <span className="font-mono-tabular">{curved.offset}%</span>
              </div>
              <input
                type="range"
                min={-50}
                max={50}
                value={curved.offset}
                onChange={(e) =>
                  onUpdatePatch(
                    { curvedText: { ...curved, offset: Number(e.target.value) } },
                    'Curve Offset',
                    `curve-off:${layer.id}`
                  )
                }
                className="w-full accent-[#3B82F6]"
              />
            </div>

            <div className="space-y-1.5 border-t border-[#222A36] pt-1.5">
              <label className="flex items-center justify-between text-[11px] text-[#E6EDF3]">
                <span>Wrap Text Along Curve</span>
                <input
                  type="checkbox"
                  checked={Boolean(curved.wordWrap)}
                  onChange={(e) =>
                    onUpdatePatch(
                      { curvedText: { ...curved, wordWrap: e.target.checked } },
                      'Toggle Curve Word Wrap'
                    )
                  }
                  className="h-3.5 w-3.5 accent-[#3B82F6]"
                />
              </label>

              {curved.wordWrap ? (
                <div className="grid grid-cols-2 gap-1.5">
                  <div>
                    <label className="block text-[10px] text-[#6C7787]">Wrap By</label>
                    <select
                      value={curved.wrapBy ?? 'width'}
                      onChange={(e) =>
                        onUpdatePatch(
                          {
                            curvedText: {
                              ...curved,
                              wrapBy: e.target.value as 'width' | 'chars',
                            },
                          },
                          'Curve Wrap Mode'
                        )
                      }
                      className="mt-0.5 h-6 w-full rounded border border-[#2B3544] bg-[#12161D] px-1 text-[11px] text-[#E6EDF3]"
                    >
                      <option value="width">Max Width (px)</option>
                      <option value="chars">Chars / Line</option>
                    </select>
                  </div>

                  {(curved.wrapBy ?? 'width') === 'chars' ? (
                    <div>
                      <label className="block text-[10px] text-[#6C7787]">Chars / Line</label>
                      <input
                        type="number"
                        min={1}
                        max={200}
                        value={curved.maxCharsPerLine ?? 18}
                        onChange={(e) =>
                          onUpdatePatch(
                            {
                              curvedText: {
                                ...curved,
                                maxCharsPerLine: Math.max(1, Number(e.target.value) || 1),
                              },
                            },
                            'Curve Max Chars',
                            `curve-mchars:${layer.id}`
                          )
                        }
                        className="mt-0.5 h-6 w-full rounded border border-[#2B3544] bg-[#12161D] px-1.5 font-mono-tabular text-[11px] text-[#E6EDF3]"
                      />
                    </div>
                  ) : (
                    <div>
                      <label className="block text-[10px] text-[#6C7787]">Max Width (0=Auto)</label>
                      <input
                        type="number"
                        min={0}
                        max={4000}
                        value={curved.maxWidth ?? 0}
                        onChange={(e) =>
                          onUpdatePatch(
                            {
                              curvedText: {
                                ...curved,
                                maxWidth: Math.max(0, Number(e.target.value) || 0),
                              },
                            },
                            'Curve Max Width',
                            `curve-mwidth:${layer.id}`
                          )
                        }
                        className="mt-0.5 h-6 w-full rounded border border-[#2B3544] bg-[#12161D] px-1.5 font-mono-tabular text-[11px] text-[#E6EDF3]"
                      />
                    </div>
                  )}

                  <div className="col-span-2">
                    <label className="block text-[10px] text-[#6C7787]">Curve Line Spacing</label>
                    <input
                      type="number"
                      min={0.7}
                      max={3}
                      step={0.05}
                      value={curved.lineSpacing ?? 1.25}
                      onChange={(e) =>
                        onUpdatePatch(
                          {
                            curvedText: {
                              ...curved,
                              lineSpacing: Math.max(0.7, Math.min(3, Number(e.target.value) || 1.25)),
                            },
                          },
                          'Curve Line Spacing',
                          `curve-lsp:${layer.id}`
                        )
                      }
                      className="mt-0.5 h-6 w-full rounded border border-[#2B3544] bg-[#12161D] px-1.5 font-mono-tabular text-[11px] text-[#E6EDF3]"
                    />
                  </div>
                </div>
              ) : null}
            </div>
          </div>
        ) : null}
      </div>
  );
}

interface TextEffectsSectionProps {
  layer: TextLayer;
  activeTool: EditorToolId;
  selectedCurveNodeId: string | null;
  onSelectTool: (tool: EditorToolId) => void;
  onConfirmPerspective?: () => void;
  onCancelPerspective?: () => void;
  onAddCurvePoint?: () => void;
  onDeleteCurvePoint?: () => void;
  onToggleCurveNodeType?: () => void;
  onSelectCurveNode?: (nodeId: string) => void;
  onUpdatePatch: (patch: Record<string, unknown>, label: string, mergeKey?: string) => void;
}

export function TextEffectsSection({
  layer,
  activeTool,
  selectedCurveNodeId,
  onSelectTool,
  onConfirmPerspective,
  onCancelPerspective,
  onAddCurvePoint,
  onDeleteCurvePoint,
  onToggleCurveNodeType,
  onSelectCurveNode,
  onUpdatePatch,
}: TextEffectsSectionProps) {
  const motionBlur: MotionBlurConfig = layer.motionBlur ?? createDefaultMotionBlur();
  const perspective: PerspectiveConfig = layer.perspective ?? createDefaultPerspective();

  return (
    <div className="space-y-2.5 border-t border-[#222A36] pt-2.5">
      <MotionBlurControls
        layerId={layer.id}
        motionBlur={motionBlur}
        onChange={(nextMb, label, mk) => onUpdatePatch({ motionBlur: nextMb }, label, mk)}
      />

      <PerspectiveControls
        layerId={layer.id}
        perspective={perspective}
        activeTool={activeTool}
        onSelectTool={onSelectTool}
        onConfirmPerspective={onConfirmPerspective}
        onCancelPerspective={onCancelPerspective}
        onChange={(nextPersp, label, mk) =>
          onUpdatePatch({ perspective: nextPersp }, label, mk)
        }
      />

      <CurvedTextControls
        layer={layer}
        activeTool={activeTool}
        selectedCurveNodeId={selectedCurveNodeId}
        onSelectTool={onSelectTool}
        onAddCurvePoint={onAddCurvePoint}
        onDeleteCurvePoint={onDeleteCurvePoint}
        onToggleCurveNodeType={onToggleCurveNodeType}
        onSelectCurveNode={onSelectCurveNode}
        onUpdatePatch={onUpdatePatch}
      />
    </div>
  );
}
