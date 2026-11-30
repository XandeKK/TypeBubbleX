import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import type { TextOutline } from '../../../../../shared/types/editor.ts';
import { createDefaultGradient, createDefaultOutline } from '../../../editor/RichTextRenderer.ts';
import { ColorPicker } from '../../ui/ColorPicker.tsx';
import { GradientEditorSection } from './GradientEditorSection.tsx';

interface OutlineManagerSectionProps {
  outlines: TextOutline[];
  onChange: (next: TextOutline[], label?: string, mergeKey?: string) => void;
}

export function OutlineManagerSection({ outlines, onChange }: OutlineManagerSectionProps) {
  const addOutline = () => {
    const defaultColors = ['#FFFFFF', '#111827', '#EF4444', '#3B82F6'];
    const color = defaultColors[outlines.length % defaultColors.length];
    const thickness = Math.min(24, 4 + outlines.length * 4);
    onChange([...outlines, createDefaultOutline({ color, thickness })], 'Add Text Outline');
  };

  const updateOutline = (id: string, patch: Partial<TextOutline>, mergeKey?: string) => {
    const next = outlines.map((o) => (o.id === id ? { ...o, ...patch } : o));
    onChange(next, 'Update Outline', mergeKey);
  };

  const moveOutline = (index: number, dir: 'up' | 'down') => {
    const targetIdx = dir === 'up' ? index - 1 : index + 1;
    if (targetIdx < 0 || targetIdx >= outlines.length) return;
    const copy = [...outlines];
    const [moved] = copy.splice(index, 1);
    copy.splice(targetIdx, 0, moved);
    onChange(copy, 'Reorder Outlines');
  };

  const removeOutline = (id: string) => {
    onChange(outlines.filter((o) => o.id !== id), 'Remove Outline');
  };

  return (
    <div className="space-y-2 border-t border-[#222A36] pt-2.5">
      <div className="flex items-center justify-between">
        <span className="text-[11px] font-medium text-[#9AA5B4]">
          Outline Manager ({outlines.length})
        </span>
        <button
          type="button"
          onClick={addOutline}
          className="inline-flex items-center gap-1 rounded border border-[#2B3544] bg-[#0B0D11] px-2 py-0.5 text-[11px] text-[#E6EDF3] hover:border-[#3B82F6]"
        >
          <Plus className="h-3 w-3" />
          <span>Add Outline</span>
        </button>
      </div>

      {outlines.length === 0 ? (
        <p className="text-[11px] text-[#6C7787]">
          No outlines attached. Add layered strokes for SFX, dialogue bubbles, or titles.
        </p>
      ) : (
        <div className="space-y-2">
          {outlines.map((outline, index) => (
            <div
              key={outline.id}
              className="space-y-2 rounded border border-[#222A36] bg-[#0B0D11] p-2"
            >
              <div className="flex items-center justify-between gap-1.5">
                <label className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[#E6EDF3]">
                  <input
                    type="checkbox"
                    checked={outline.enabled}
                    onChange={(e) => updateOutline(outline.id, { enabled: e.target.checked })}
                    className="h-3.5 w-3.5 accent-[#3B82F6]"
                  />
                  <span>Outline {index + 1}</span>
                </label>

                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    disabled={index === 0}
                    onClick={() => moveOutline(index, 'up')}
                    title="Move up"
                    className="inline-flex h-5 w-5 items-center justify-center rounded text-[#9AA5B4] hover:bg-[#171C25] hover:text-[#E6EDF3] disabled:opacity-25 disabled:pointer-events-none"
                  >
                    <ArrowUp className="h-3 w-3" />
                  </button>
                  <button
                    type="button"
                    disabled={index === outlines.length - 1}
                    onClick={() => moveOutline(index, 'down')}
                    title="Move down"
                    className="inline-flex h-5 w-5 items-center justify-center rounded text-[#9AA5B4] hover:bg-[#171C25] hover:text-[#E6EDF3] disabled:opacity-25 disabled:pointer-events-none"
                  >
                    <ArrowDown className="h-3 w-3" />
                  </button>
                  <button
                    type="button"
                    onClick={() => removeOutline(outline.id)}
                    title="Remove outline"
                    className="inline-flex h-5 w-5 items-center justify-center rounded text-[#9AA5B4] hover:bg-[#DC2626]/20 hover:text-[#FCA5A5]"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-1.5">
                <div>
                  <label className="block text-[10px] text-[#6C7787]">Width (px)</label>
                  <input
                    type="number"
                    min={0.5}
                    max={48}
                    step={0.5}
                    value={outline.thickness}
                    onChange={(e) =>
                      updateOutline(
                        outline.id,
                        { thickness: Math.max(0.5, Number(e.target.value) || 1) },
                        `ol-w:${outline.id}`
                      )
                    }
                    className="mt-0.5 h-6 w-full rounded border border-[#2B3544] bg-[#12161D] px-1.5 font-mono-tabular text-[11px] text-[#E6EDF3]"
                  />
                </div>
                <div>
                  <label className="block text-[10px] text-[#6C7787]">Position</label>
                  <select
                    value={outline.position}
                    onChange={(e) =>
                      updateOutline(outline.id, {
                        position: e.target.value as TextOutline['position'],
                      })
                    }
                    className="mt-0.5 h-6 w-full rounded border border-[#2B3544] bg-[#12161D] px-1 text-[11px] text-[#E6EDF3]"
                  >
                    <option value="outside">Outside</option>
                    <option value="center">Center</option>
                    <option value="inside">Inside</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[10px] text-[#6C7787]">Blur (px)</label>
                  <input
                    type="number"
                    min={0}
                    max={24}
                    step={0.5}
                    value={outline.blur}
                    onChange={(e) =>
                      updateOutline(
                        outline.id,
                        { blur: Math.max(0, Number(e.target.value) || 0) },
                        `ol-b:${outline.id}`
                      )
                    }
                    className="mt-0.5 h-6 w-full rounded border border-[#2B3544] bg-[#12161D] px-1.5 font-mono-tabular text-[11px] text-[#E6EDF3]"
                  />
                </div>
              </div>

              <div className="flex items-center gap-2">
                <select
                  value={outline.fillMode}
                  onChange={(e) =>
                    updateOutline(outline.id, {
                      fillMode: e.target.value as 'solid' | 'gradient',
                      gradient: outline.gradient ?? createDefaultGradient(),
                    })
                  }
                  className="h-6 rounded border border-[#2B3544] bg-[#12161D] px-1.5 text-[11px] text-[#E6EDF3]"
                >
                  <option value="solid">Solid Color</option>
                  <option value="gradient">Gradient Stroke</option>
                </select>

                {outline.fillMode === 'solid' ? (
                  <ColorPicker
                    value={outline.color}
                    ariaLabel={`Outline ${index + 1} color`}
                    onChange={(nextHex) =>
                      updateOutline(outline.id, { color: nextHex }, `ol-c:${outline.id}`)
                    }
                    className="h-6 w-8"
                  />
                ) : null}

                <div className="flex flex-1 items-center gap-1">
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={Math.round(outline.opacity * 100)}
                    onChange={(e) =>
                      updateOutline(
                        outline.id,
                        { opacity: Number(e.target.value) / 100 },
                        `ol-o:${outline.id}`
                      )
                    }
                    className="w-full accent-[#3B82F6]"
                  />
                  <span className="w-8 text-right font-mono-tabular text-[10px] text-[#9AA5B4]">
                    {Math.round(outline.opacity * 100)}%
                  </span>
                </div>
              </div>

              {outline.fillMode === 'gradient' && outline.gradient ? (
                <GradientEditorSection
                  compact
                  gradient={outline.gradient}
                  onChange={(nextGrad, _lbl, mk) =>
                    updateOutline(outline.id, { gradient: nextGrad }, mk ? `ol:${outline.id}:${mk}` : undefined)
                  }
                />
              ) : null}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
