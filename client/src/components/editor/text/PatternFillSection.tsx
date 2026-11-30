import { Upload } from 'lucide-react';
import { useRef, useState } from 'react';
import type { PatternConfig, PatternPresetId } from '../../../../../shared/types/editor.ts';
import { normalizePattern, PATTERN_PRESETS } from '../../../editor/RichTextRenderer.ts';
import { Button } from '../../ui/Button.tsx';
import { ColorPicker } from '../../ui/ColorPicker.tsx';

interface PatternFillSectionProps {
  pattern: PatternConfig;
  onChange: (next: PatternConfig, label?: string, mergeKey?: string) => void;
  onUploadPatternImage: (file: File) => Promise<string | null>;
}

export function PatternFillSection({
  pattern: rawPattern,
  onChange,
  onUploadPatternImage,
}: PatternFillSectionProps) {
  const pattern = normalizePattern(rawPattern);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [uploading, setUploading] = useState(false);

  const handleFileChange = async (file: File) => {
    setUploading(true);
    try {
      const assetId = await onUploadPatternImage(file);
      if (assetId) {
        onChange(
          {
            ...pattern,
            sourceType: 'asset',
            assetId,
          },
          'Import Pattern Image'
        );
      }
    } finally {
      setUploading(false);
    }
  };

  const fgOpacity = pattern.foregroundOpacity ?? 1;
  const bgOpacity = pattern.backgroundOpacity ?? 1;
  const accentOpacity = pattern.accentOpacity ?? 0.85;
  const accentStop = pattern.accentStop ?? 0.5;

  return (
    <div className="space-y-2 rounded border border-[#222A36] bg-[#0B0D11] p-2">
      <input
        ref={fileRef}
        type="file"
        accept=".png,.jpg,.jpeg,.webp,image/png,image/jpeg,image/webp"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void handleFileChange(f);
          e.target.value = '';
        }}
      />

      <div className="grid grid-cols-2 gap-1.5">
        <button
          type="button"
          onClick={() => onChange({ ...pattern, sourceType: 'preset' }, 'Pattern Source: Preset')}
          className={`h-7 rounded border text-[11px] font-medium ${
            pattern.sourceType === 'preset'
              ? 'border-[#3B82F6] bg-[#3B82F6]/20 text-[#E6EDF3]'
              : 'border-[#2B3544] bg-[#12161D] text-[#9AA5B4]'
          }`}
        >
          Procedural Tile
        </button>
        <button
          type="button"
          onClick={() => onChange({ ...pattern, sourceType: 'asset' }, 'Pattern Source: Image')}
          className={`h-7 rounded border text-[11px] font-medium ${
            pattern.sourceType === 'asset'
              ? 'border-[#3B82F6] bg-[#3B82F6]/20 text-[#E6EDF3]'
              : 'border-[#2B3544] bg-[#12161D] text-[#9AA5B4]'
          }`}
        >
          Custom Image
        </button>
      </div>

      {pattern.sourceType === 'preset' ? (
        <div className="space-y-2">
          <select
            value={pattern.presetId}
            onChange={(e) =>
              onChange(
                { ...pattern, presetId: e.target.value as PatternPresetId },
                'Pattern Preset'
              )
            }
            className="h-7 w-full rounded border border-[#2B3544] bg-[#12161D] px-2 text-xs text-[#E6EDF3]"
          >
            {PATTERN_PRESETS.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </select>

          {/* Foreground (Ink) with independent Alpha */}
          <div className="space-y-1 rounded border border-[#222A36] bg-[#12161D] p-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-medium text-[#E6EDF3]">Foreground (Ink)</span>
              <div className="flex items-center gap-1.5">
                <ColorPicker
                  value={pattern.foregroundColor}
                  opacity={fgOpacity}
                  ariaLabel="Pattern ink color"
                  onChange={(nextHex) =>
                    onChange(
                      { ...pattern, foregroundColor: nextHex },
                      'Pattern Ink Color',
                      'pat-fg'
                    )
                  }
                  className="h-5 w-7"
                />
                <span className="w-8 text-right font-mono-tabular text-[10px] text-[#9AA5B4]">
                  {Math.round(fgOpacity * 100)}%
                </span>
              </div>
            </div>
            <input
              type="range"
              min={0}
              max={100}
              aria-label="Pattern ink opacity"
              value={Math.round(fgOpacity * 100)}
              onChange={(e) =>
                onChange(
                  { ...pattern, foregroundOpacity: Number(e.target.value) / 100 },
                  'Pattern Ink Opacity',
                  'pat-fga'
                )
              }
              className="w-full accent-[#3B82F6]"
            />
          </div>

          {/* Background (Base) with independent Alpha */}
          <div className="space-y-1 rounded border border-[#222A36] bg-[#12161D] p-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-medium text-[#E6EDF3]">Background (Base)</span>
              <div className="flex items-center gap-1.5">
                <ColorPicker
                  value={pattern.backgroundColor}
                  opacity={bgOpacity}
                  ariaLabel="Pattern background color"
                  onChange={(nextHex) =>
                    onChange(
                      { ...pattern, backgroundColor: nextHex },
                      'Pattern Base Color',
                      'pat-bg'
                    )
                  }
                  className="h-5 w-7"
                />
                <span className="w-8 text-right font-mono-tabular text-[10px] text-[#9AA5B4]">
                  {Math.round(bgOpacity * 100)}%
                </span>
              </div>
            </div>
            <input
              type="range"
              min={0}
              max={100}
              aria-label="Pattern background opacity"
              value={Math.round(bgOpacity * 100)}
              onChange={(e) =>
                onChange(
                  { ...pattern, backgroundOpacity: Number(e.target.value) / 100 },
                  'Pattern Base Opacity',
                  'pat-bga'
                )
              }
              className="w-full accent-[#3B82F6]"
            />
          </div>

          {/* Optional Accent Layer */}
          <div className="space-y-1 rounded border border-[#222A36] bg-[#12161D] p-1.5">
            <label className="flex items-center justify-between text-[10px] font-medium text-[#E6EDF3]">
              <span>Multi-Color Accent</span>
              <input
                type="checkbox"
                checked={Boolean(pattern.useAccentColor)}
                onChange={(e) =>
                  onChange(
                    { ...pattern, useAccentColor: e.target.checked },
                    'Toggle Pattern Accent'
                  )
                }
                className="h-3.5 w-3.5 accent-[#3B82F6]"
              />
            </label>

            {pattern.useAccentColor ? (
              <div className="space-y-1 pt-1">
                <div className="flex items-center justify-between gap-2">
                  <ColorPicker
                    value={pattern.accentColor ?? '#3B82F6'}
                    opacity={accentOpacity}
                    ariaLabel="Pattern accent color"
                    onChange={(nextHex) =>
                      onChange(
                        { ...pattern, accentColor: nextHex },
                        'Pattern Accent Color',
                        'pat-acc'
                      )
                    }
                    className="h-5 w-7"
                  />
                  <input
                    type="range"
                    min={0}
                    max={100}
                    aria-label="Pattern accent opacity"
                    value={Math.round(accentOpacity * 100)}
                    onChange={(e) =>
                      onChange(
                        { ...pattern, accentOpacity: Number(e.target.value) / 100 },
                        'Pattern Accent Opacity',
                        'pat-acca'
                      )
                    }
                    className="min-w-0 flex-1 accent-[#3B82F6]"
                  />
                  <span className="w-8 text-right font-mono-tabular text-[10px] text-[#9AA5B4]">
                    {Math.round(accentOpacity * 100)}%
                  </span>
                </div>

                <div className="flex items-center gap-1.5">
                  <span className="text-[10px] text-[#6C7787]">Position</span>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={Math.round(accentStop * 100)}
                    onChange={(e) =>
                      onChange(
                        { ...pattern, accentStop: Number(e.target.value) / 100 },
                        'Pattern Accent Position',
                        'pat-accs'
                      )
                    }
                    className="min-w-0 flex-1 accent-[#3B82F6]"
                  />
                  <span className="w-8 text-right font-mono-tabular text-[10px] text-[#9AA5B4]">
                    {Math.round(accentStop * 100)}%
                  </span>
                </div>
              </div>
            ) : null}
          </div>
        </div>
      ) : (
        <div className="space-y-1">
          <div className="flex items-center justify-between gap-2">
            <span className="truncate text-[10px] text-[#9AA5B4]">
              {pattern.assetId ? `Texture (${pattern.assetId.slice(0, 8)}) · Alpha preserved` : 'No image imported'}
            </span>
            <Button
              variant="secondary"
              size="sm"
              disabled={uploading}
              onClick={() => fileRef.current?.click()}
            >
              <Upload className="h-3 w-3" />
              <span>{uploading ? 'Uploading...' : 'Import Texture'}</span>
            </Button>
          </div>
        </div>
      )}

      <div className="grid grid-cols-2 gap-2 pt-1">
        <div>
          <label className="block text-[10px] text-[#6C7787]">
            Scale ({pattern.scale.toFixed(2)}×)
          </label>
          <input
            type="range"
            min={20}
            max={400}
            value={Math.round(pattern.scale * 100)}
            onChange={(e) =>
              onChange({ ...pattern, scale: Number(e.target.value) / 100 }, 'Pattern Scale', 'pat-s')
            }
            className="w-full accent-[#3B82F6]"
          />
        </div>
        <div>
          <label className="block text-[10px] text-[#6C7787]">
            Master Opacity ({Math.round(pattern.opacity * 100)}%)
          </label>
          <input
            type="range"
            min={0}
            max={100}
            value={Math.round(pattern.opacity * 100)}
            onChange={(e) =>
              onChange(
                { ...pattern, opacity: Number(e.target.value) / 100 },
                'Pattern Opacity',
                'pat-o'
              )
            }
            className="w-full accent-[#3B82F6]"
          />
        </div>
        <div>
          <label className="block text-[10px] text-[#6C7787]">Offset X (px)</label>
          <input
            type="number"
            value={Math.round(pattern.offsetX)}
            onChange={(e) =>
              onChange(
                { ...pattern, offsetX: Number(e.target.value) || 0 },
                'Pattern Offset X',
                'pat-ox'
              )
            }
            className="mt-0.5 h-6 w-full rounded border border-[#2B3544] bg-[#12161D] px-1.5 font-mono-tabular text-[11px] text-[#E6EDF3]"
          />
        </div>
        <div>
          <label className="block text-[10px] text-[#6C7787]">Offset Y (px)</label>
          <input
            type="number"
            value={Math.round(pattern.offsetY)}
            onChange={(e) =>
              onChange(
                { ...pattern, offsetY: Number(e.target.value) || 0 },
                'Pattern Offset Y',
                'pat-oy'
              )
            }
            className="mt-0.5 h-6 w-full rounded border border-[#2B3544] bg-[#12161D] px-1.5 font-mono-tabular text-[11px] text-[#E6EDF3]"
          />
        </div>
      </div>

      <div>
        <div className="flex items-center justify-between text-[10px] text-[#6C7787]">
          <span>Pattern Rotation</span>
          <span className="font-mono-tabular">{Math.round(pattern.rotation)}°</span>
        </div>
        <input
          type="range"
          min={-180}
          max={180}
          value={Math.round(pattern.rotation)}
          onChange={(e) =>
            onChange(
              { ...pattern, rotation: Number(e.target.value) },
              'Pattern Rotation',
              'pat-r'
            )
          }
          className="w-full accent-[#3B82F6]"
        />
      </div>
    </div>
  );
}
