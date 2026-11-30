import { useEffect, useState } from 'react';
import type { BrushSettings, EditorEngine } from '../../editor/EditorEngine.ts';

interface MaskBrushControlsProps {
  engine: EditorEngine;
  brushSettings: BrushSettings;
  layout?: 'horizontal' | 'vertical';
}

export function MaskBrushControls({
  engine,
  brushSettings,
  layout = 'vertical',
}: MaskBrushControlsProps) {
  const sizeVal = Math.round(brushSettings.size);
  const opacityPercent = Math.round(brushSettings.opacity * 100);

  const [sizeDraft, setSizeDraft] = useState<string>(String(sizeVal));
  const [opacityDraft, setOpacityDraft] = useState<string>(String(opacityPercent));

  useEffect(() => {
    setSizeDraft(String(sizeVal));
  }, [sizeVal]);

  useEffect(() => {
    setOpacityDraft(String(opacityPercent));
  }, [opacityPercent]);

  const commitSize = (raw: string, finalCommit = false) => {
    setSizeDraft(raw);
    const trimmed = raw.trim();
    if (!trimmed) {
      if (finalCommit) setSizeDraft(String(sizeVal));
      return;
    }
    const parsed = Number(trimmed);
    if (Number.isFinite(parsed)) {
      const clamped = Math.max(4, Math.min(300, Math.round(parsed)));
      engine.updateBrushSettings({ size: clamped });
      if (finalCommit) setSizeDraft(String(clamped));
    } else if (finalCommit) {
      setSizeDraft(String(sizeVal));
    }
  };

  const commitOpacity = (raw: string, finalCommit = false) => {
    setOpacityDraft(raw);
    const trimmed = raw.trim();
    if (!trimmed) {
      if (finalCommit) setOpacityDraft(String(opacityPercent));
      return;
    }
    const parsed = Number(trimmed);
    if (Number.isFinite(parsed)) {
      const clamped = Math.max(0, Math.min(100, Math.round(parsed)));
      engine.updateBrushSettings({ opacity: clamped / 100 });
      if (finalCommit) setOpacityDraft(String(clamped));
    } else if (finalCommit) {
      setOpacityDraft(String(opacityPercent));
    }
  };

  if (layout === 'horizontal') {
    return (
      <div className="flex flex-wrap items-center gap-4">
        <label className="flex items-center gap-2 text-[11px] text-[#9AA5B4]">
          <span>Size</span>
          <input
            type="range"
            min={4}
            max={300}
            value={sizeVal}
            aria-label="Brush Size Slider"
            onChange={(e) => engine.updateBrushSettings({ size: Number(e.target.value) })}
            className="w-24 accent-[#3B82F6]"
          />
          <input
            type="number"
            min={4}
            max={300}
            step={1}
            value={sizeDraft}
            aria-label="Brush Size"
            onChange={(e) => commitSize(e.target.value, false)}
            onBlur={() => commitSize(sizeDraft, true)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                commitSize(sizeDraft, true);
                (e.target as HTMLInputElement).blur();
              }
            }}
            className="h-6 w-14 rounded border border-[#2B3544] bg-[#0B0D11] px-1.5 font-mono-tabular text-[11px] text-[#E6EDF3] focus:border-[#3B82F6] focus:outline-none"
          />
          <span className="font-mono-tabular text-[10px] text-[#6C7787]">px</span>
        </label>

        <label className="flex items-center gap-2 text-[11px] text-[#9AA5B4]">
          <span>Opacity</span>
          <input
            type="range"
            min={0}
            max={100}
            value={opacityPercent}
            aria-label="Brush Opacity Slider"
            onChange={(e) =>
              engine.updateBrushSettings({ opacity: Number(e.target.value) / 100 })
            }
            className="w-28 accent-[#3B82F6]"
          />
          <input
            type="number"
            min={0}
            max={100}
            step={1}
            value={opacityDraft}
            aria-label="Brush Opacity Percentage"
            onChange={(e) => commitOpacity(e.target.value, false)}
            onBlur={() => commitOpacity(opacityDraft, true)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                commitOpacity(opacityDraft, true);
                (e.target as HTMLInputElement).blur();
              }
            }}
            className="h-6 w-14 rounded border border-[#2B3544] bg-[#0B0D11] px-1.5 font-mono-tabular text-[11px] text-[#E6EDF3] focus:border-[#3B82F6] focus:outline-none"
          />
          <span className="min-w-[34px] font-mono-tabular text-[11px] font-semibold text-[#E6EDF3]">
            {opacityPercent}%
          </span>
        </label>
      </div>
    );
  }

  return (
    <div className="space-y-2.5">
      <div className="space-y-1">
        <div className="flex items-center justify-between text-[10px] text-[#9AA5B4]">
          <span>Size</span>
          <span className="font-mono-tabular text-[#E6EDF3]">{sizeVal} px</span>
        </div>
        <div className="flex items-center gap-2">
          <input
            type="range"
            min={4}
            max={300}
            value={sizeVal}
            aria-label="Brush Size Slider"
            onChange={(e) => engine.updateBrushSettings({ size: Number(e.target.value) })}
            className="min-w-0 flex-1 accent-[#3B82F6]"
          />
          <input
            type="number"
            min={4}
            max={300}
            step={1}
            value={sizeDraft}
            aria-label="Brush Size"
            onChange={(e) => commitSize(e.target.value, false)}
            onBlur={() => commitSize(sizeDraft, true)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                commitSize(sizeDraft, true);
                (e.target as HTMLInputElement).blur();
              }
            }}
            className="h-6 w-14 rounded border border-[#2B3544] bg-[#12161D] px-1.5 font-mono-tabular text-[11px] text-[#E6EDF3] focus:border-[#3B82F6] focus:outline-none"
          />
        </div>
      </div>

      <div className="space-y-1">
        <div className="flex items-center justify-between text-[10px] text-[#9AA5B4]">
          <span>Opacity</span>
          <span className="font-mono-tabular font-semibold text-[#E6EDF3]">
            {opacityPercent}%
          </span>
        </div>
        <div className="flex items-center gap-2">
          <input
            type="range"
            min={0}
            max={100}
            value={opacityPercent}
            aria-label="Brush Opacity Slider"
            onChange={(e) =>
              engine.updateBrushSettings({ opacity: Number(e.target.value) / 100 })
            }
            className="min-w-0 flex-1 accent-[#3B82F6]"
          />
          <input
            type="number"
            min={0}
            max={100}
            step={1}
            value={opacityDraft}
            aria-label="Brush Opacity Percentage"
            onChange={(e) => commitOpacity(e.target.value, false)}
            onBlur={() => commitOpacity(opacityDraft, true)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                commitOpacity(opacityDraft, true);
                (e.target as HTMLInputElement).blur();
              }
            }}
            className="h-6 w-14 rounded border border-[#2B3544] bg-[#12161D] px-1.5 font-mono-tabular text-[11px] text-[#E6EDF3] focus:border-[#3B82F6] focus:outline-none"
          />
        </div>
      </div>
    </div>
  );
}
