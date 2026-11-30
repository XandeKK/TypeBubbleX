import { Copy, Plus, Save, Trash2 } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type {
  CustomGradientPreset,
  EditorPoint2D,
  GradientConfig,
  GradientStop,
} from '../../../../../shared/types/editor.ts';
import {
  computeAngleFromPoints,
  computePointsFromAngle,
  GRADIENT_PRESETS,
  hexToRgba,
  normalizeGradient,
} from '../../../editor/RichTextRenderer.ts';
import { dataService } from '../../../services/httpDataService.ts';
import { ColorPicker } from '../../ui/ColorPicker.tsx';

interface GradientEditorSectionProps {
  gradient: GradientConfig;
  onChange: (next: GradientConfig, label?: string, mergeKey?: string) => void;
  compact?: boolean;
}

const CHECKERBOARD_STYLE = {
  backgroundImage:
    'linear-gradient(45deg, #252E3D 25%, transparent 25%), linear-gradient(-45deg, #252E3D 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #252E3D 75%), linear-gradient(-45deg, transparent 75%, #252E3D 75%)',
  backgroundSize: '10px 10px',
  backgroundPosition: '0 0, 0 5px, 5px -5px, -5px 0px',
  backgroundColor: '#131822',
};

let customPresetsCache: CustomGradientPreset[] | null = null;
let customPresetsPromise: Promise<CustomGradientPreset[]> | null = null;
const customPresetListeners = new Set<(list: CustomGradientPreset[]) => void>();

function notifyCustomPresets(list: CustomGradientPreset[]) {
  customPresetsCache = list;
  for (const listener of customPresetListeners) {
    listener(list);
  }
}

async function loadCustomGradientPresets(): Promise<CustomGradientPreset[]> {
  if (customPresetsCache) return customPresetsCache;
  if (!customPresetsPromise) {
    customPresetsPromise = dataService.settings
      .get()
      .then((res) => {
        const list = res.settings.custom_gradient_presets ?? [];
        notifyCustomPresets(list);
        return list;
      })
      .catch(() => {
        notifyCustomPresets([]);
        return [];
      });
  }
  return customPresetsPromise;
}

function interpolateHexColor(hexA: string, hexB: string, t: number): string {
  const parse = (hex: string) => {
    const clean = hex.replace('#', '');
    if (/^[0-9a-fA-F]{6}$/.test(clean)) {
      return [
        parseInt(clean.slice(0, 2), 16),
        parseInt(clean.slice(2, 4), 16),
        parseInt(clean.slice(4, 6), 16),
      ];
    }
    return [255, 255, 255];
  };
  const a = parse(hexA);
  const b = parse(hexB);
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  const r = clamp(a[0] + (b[0] - a[0]) * t);
  const g = clamp(a[1] + (b[1] - a[1]) * t);
  const bl = clamp(a[2] + (b[2] - a[2]) * t);
  return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${bl.toString(16).padStart(2, '0')}`.toUpperCase();
}

function sampleGradientAtOffset(stops: GradientStop[], offset: number): { color: string; opacity: number } {
  const sorted = [...stops].sort((a, b) => a.offset - b.offset);
  if (sorted.length === 0) return { color: '#3B82F6', opacity: 1 };
  if (offset <= sorted[0].offset) return { color: sorted[0].color, opacity: sorted[0].opacity };
  if (offset >= sorted[sorted.length - 1].offset) {
    const last = sorted[sorted.length - 1];
    return { color: last.color, opacity: last.opacity };
  }
  for (let i = 0; i < sorted.length - 1; i++) {
    const left = sorted[i];
    const right = sorted[i + 1];
    if (offset >= left.offset && offset <= right.offset) {
      const span = Math.max(0.0001, right.offset - left.offset);
      const t = (offset - left.offset) / span;
      return {
        color: interpolateHexColor(left.color, right.color, t),
        opacity: Math.round((left.opacity + (right.opacity - left.opacity) * t) * 100) / 100,
      };
    }
  }
  return { color: '#3B82F6', opacity: 1 };
}

export function GradientEditorSection({
  gradient: rawGradient,
  onChange,
  compact = false,
}: GradientEditorSectionProps) {
  const gradient = useMemo(() => normalizeGradient(rawGradient), [rawGradient]);
  const sortedStops = useMemo(
    () => [...gradient.stops].sort((a, b) => a.offset - b.offset),
    [gradient.stops]
  );

  const [selectedStopId, setSelectedStopId] = useState<string>(sortedStops[0]?.id ?? '');
  const [customPresets, setCustomPresets] = useState<CustomGradientPreset[]>(customPresetsCache ?? []);
  const [newPresetName, setNewPresetName] = useState('');
  const [savingPreset, setSavingPreset] = useState(false);
  const [showSaveInput, setShowSaveInput] = useState(false);

  const barRef = useRef<HTMLDivElement | null>(null);
  const padRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!gradient.stops.some((s) => s.id === selectedStopId)) {
      setSelectedStopId(sortedStops[0]?.id ?? '');
    }
  }, [gradient.stops, selectedStopId, sortedStops]);

  useEffect(() => {
    if (compact) return;
    const listener = (list: CustomGradientPreset[]) => setCustomPresets(list);
    customPresetListeners.add(listener);
    void loadCustomGradientPresets().then((list) => setCustomPresets(list));
    return () => {
      customPresetListeners.delete(listener);
    };
  }, [compact]);

  const activeStop =
    gradient.stops.find((s) => s.id === selectedStopId) ?? sortedStops[0] ?? gradient.stops[0];

  const barGradientCss = useMemo(() => {
    const stopsCss = sortedStops
      .map((s) => `${hexToRgba(s.color, s.opacity)} ${Math.round(s.offset * 1000) / 10}%`)
      .join(', ');
    return `linear-gradient(90deg, ${stopsCss})`;
  }, [sortedStops]);

  const padGradientCss = useMemo(() => {
    const stopsCss = sortedStops
      .map((s) => `${hexToRgba(s.color, s.opacity)} ${Math.round(s.offset * 1000) / 10}%`)
      .join(', ');
    if (gradient.type === 'linear') {
      return `linear-gradient(${Math.round(gradient.angle)}deg, ${stopsCss})`;
    }
    const cx = Math.round((gradient.center?.x ?? 0.5) * 100);
    const cy = Math.round((gradient.center?.y ?? 0.5) * 100);
    const rx = Math.round((gradient.radiusX ?? gradient.radius ?? 0.55) * 100);
    const ry = Math.round((gradient.radiusY ?? gradient.radius ?? 0.55) * 100);
    return `radial-gradient(${rx}% ${ry}% at ${cx}% ${cy}%, ${stopsCss})`;
  }, [gradient, sortedStops]);

  const updateStop = (stopId: string, patch: Partial<GradientStop>, mergeKey?: string) => {
    const nextStops = gradient.stops.map((s) => (s.id === stopId ? { ...s, ...patch } : s));
    onChange({ ...gradient, presetId: undefined, stops: nextStops }, 'Edit Gradient Stop', mergeKey);
  };

  const addStopAt = (offset = 0.5) => {
    const clamped = Math.max(0, Math.min(1, Math.round(offset * 1000) / 1000));
    const sampled = sampleGradientAtOffset(gradient.stops, clamped);
    const nextStop: GradientStop = {
      id: crypto.randomUUID(),
      offset: clamped,
      color: sampled.color,
      opacity: sampled.opacity,
    };
    setSelectedStopId(nextStop.id);
    onChange(
      { ...gradient, presetId: undefined, stops: [...gradient.stops, nextStop] },
      'Add Gradient Stop'
    );
  };

  const duplicateSelectedStop = () => {
    if (!activeStop) return;
    const nextOffset = Math.min(1, activeStop.offset + 0.08 > 1 ? Math.max(0, activeStop.offset - 0.08) : activeStop.offset + 0.08);
    const copy: GradientStop = {
      id: crypto.randomUUID(),
      offset: Math.round(nextOffset * 1000) / 1000,
      color: activeStop.color,
      opacity: activeStop.opacity,
    };
    setSelectedStopId(copy.id);
    onChange(
      { ...gradient, presetId: undefined, stops: [...gradient.stops, copy] },
      'Duplicate Gradient Stop'
    );
  };

  const removeStop = (stopId: string) => {
    if (gradient.stops.length <= 2) return;
    const remaining = gradient.stops.filter((s) => s.id !== stopId);
    if (selectedStopId === stopId) {
      setSelectedStopId(remaining[0]?.id ?? '');
    }
    onChange(
      { ...gradient, presetId: undefined, stops: remaining },
      'Remove Gradient Stop'
    );
  };

  const handleStopBarDrag = (stopId: string, startEvent: React.PointerEvent) => {
    startEvent.stopPropagation();
    startEvent.preventDefault();
    setSelectedStopId(stopId);

    const updateFromClientX = (clientX: number) => {
      const rect = barRef.current?.getBoundingClientRect();
      if (!rect || rect.width <= 0) return;
      const offset = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
      updateStop(stopId, { offset: Math.round(offset * 1000) / 1000 }, `gstop-o:${stopId}`);
    };

    const onMove = (ev: PointerEvent) => updateFromClientX(ev.clientX);
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const handleBarClick = (ev: React.MouseEvent<HTMLDivElement>) => {
    const rect = barRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return;
    const offset = Math.max(0, Math.min(1, (ev.clientX - rect.left) / rect.width));
    addStopAt(offset);
  };

  const handlePadHandleDrag = (
    role: 'start' | 'end' | 'center' | 'radius' | 'rx' | 'ry',
    ev: React.PointerEvent
  ) => {
    ev.stopPropagation();
    ev.preventDefault();

    const applyClientPt = (clientX: number, clientY: number) => {
      const rect = padRef.current?.getBoundingClientRect();
      if (!rect || rect.width <= 0 || rect.height <= 0) return;
      const nx = Math.max(-0.2, Math.min(1.2, (clientX - rect.left) / rect.width));
      const ny = Math.max(-0.2, Math.min(1.2, (clientY - rect.top) / rect.height));
      const pt: EditorPoint2D = {
        x: Math.round(nx * 1000) / 1000,
        y: Math.round(ny * 1000) / 1000,
      };

      if (role === 'start') {
        const end = gradient.endPoint ?? { x: 0.85, y: 0.85 };
        onChange(
          {
            ...gradient,
            presetId: undefined,
            startPoint: pt,
            angle: computeAngleFromPoints(pt, end),
          },
          'Gradient Start Point',
          'grad-start'
        );
      } else if (role === 'end') {
        const start = gradient.startPoint ?? { x: 0.15, y: 0.15 };
        onChange(
          {
            ...gradient,
            presetId: undefined,
            endPoint: pt,
            angle: computeAngleFromPoints(start, pt),
          },
          'Gradient End Point',
          'grad-end'
        );
      } else if (role === 'center') {
        const c = {
          x: Math.max(0, Math.min(1, pt.x)),
          y: Math.max(0, Math.min(1, pt.y)),
        };
        onChange(
          { ...gradient, presetId: undefined, center: c },
          'Radial Center',
          'grad-center'
        );
      } else if (role === 'radius') {
        const c = gradient.center ?? { x: 0.5, y: 0.5 };
        const dist = Math.max(0.01, Math.min(1.5, Math.hypot(pt.x - c.x, pt.y - c.y)));
        const r = Math.round(dist * 1000) / 1000;
        onChange(
          { ...gradient, presetId: undefined, radius: r, radiusX: r, radiusY: r },
          'Radial Radius',
          'grad-rad'
        );
      } else if (role === 'rx') {
        const c = gradient.center ?? { x: 0.5, y: 0.5 };
        const rx = Math.round(Math.max(0.01, Math.min(1.5, Math.abs(pt.x - c.x))) * 1000) / 1000;
        onChange(
          { ...gradient, presetId: undefined, radiusX: rx },
          'Radial Horizontal Radius',
          'grad-rx'
        );
      } else if (role === 'ry') {
        const c = gradient.center ?? { x: 0.5, y: 0.5 };
        const ry = Math.round(Math.max(0.01, Math.min(1.5, Math.abs(pt.y - c.y))) * 1000) / 1000;
        onChange(
          { ...gradient, presetId: undefined, radiusY: ry },
          'Radial Vertical Radius',
          'grad-ry'
        );
      }
    };

    applyClientPt(ev.clientX, ev.clientY);
    const onMove = (moveEv: PointerEvent) => applyClientPt(moveEv.clientX, moveEv.clientY);
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const handleSaveCustomPreset = async () => {
    const label = newPresetName.trim() || `Preset ${customPresets.length + 1}`;
    setSavingPreset(true);
    try {
      const created: CustomGradientPreset = {
        id: `custom-${crypto.randomUUID().slice(0, 8)}`,
        label,
        config: {
          type: gradient.type,
          angle: gradient.angle,
          opacity: gradient.opacity,
          startPoint: gradient.startPoint ? { ...gradient.startPoint } : undefined,
          endPoint: gradient.endPoint ? { ...gradient.endPoint } : undefined,
          center: gradient.center ? { ...gradient.center } : undefined,
          radius: gradient.radius,
          radiusX: gradient.radiusX,
          radiusY: gradient.radiusY,
          stops: gradient.stops.map((s) => ({ ...s, id: crypto.randomUUID() })),
        },
      };
      const nextList = [...customPresets, created];
      await dataService.settings.update({ custom_gradient_presets: nextList });
      notifyCustomPresets(nextList);
      setCustomPresets(nextList);
      setNewPresetName('');
      setShowSaveInput(false);
    } finally {
      setSavingPreset(false);
    }
  };

  const handleDeleteCustomPreset = async (presetId: string) => {
    const nextList = customPresets.filter((p) => p.id !== presetId);
    await dataService.settings.update({ custom_gradient_presets: nextList });
    notifyCustomPresets(nextList);
    setCustomPresets(nextList);
  };

  const startPt = gradient.startPoint ?? { x: 0.15, y: 0.15 };
  const endPt = gradient.endPoint ?? { x: 0.85, y: 0.85 };
  const centerPt = gradient.center ?? { x: 0.5, y: 0.5 };
  const rxVal = gradient.radiusX ?? gradient.radius ?? 0.55;
  const ryVal = gradient.radiusY ?? gradient.radius ?? 0.55;
  const radVal = gradient.radius ?? rxVal;

  return (
    <div className="space-y-2.5 rounded border border-[#222A36] bg-[#0B0D11] p-2">
      {/* Mode + Master Opacity */}
      <div className="grid grid-cols-2 gap-1.5">
        <div className="grid grid-cols-2 rounded border border-[#2B3544] bg-[#12161D] p-0.5">
          {(['linear', 'radial'] as const).map((mode) => (
            <button
              key={mode}
              type="button"
              onClick={() =>
                onChange(
                  { ...gradient, presetId: undefined, type: mode },
                  `Gradient Mode: ${mode}`
                )
              }
              className={`h-6 rounded text-[11px] font-medium capitalize transition-colors ${
                gradient.type === mode
                  ? 'bg-[#3B82F6] text-white'
                  : 'text-[#9AA5B4] hover:text-[#E6EDF3]'
              }`}
            >
              {mode}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-1.5 rounded border border-[#2B3544] bg-[#12161D] px-2">
          <span className="text-[10px] text-[#6C7787]">Alpha</span>
          <input
            type="range"
            min={0}
            max={100}
            value={Math.round(gradient.opacity * 100)}
            onChange={(e) =>
              onChange(
                { ...gradient, opacity: Number(e.target.value) / 100 },
                'Gradient Opacity',
                'grad-opacity'
              )
            }
            className="min-w-0 flex-1 accent-[#3B82F6]"
          />
          <span className="w-7 text-right font-mono-tabular text-[10px] text-[#E6EDF3]">
            {Math.round(gradient.opacity * 100)}%
          </span>
        </div>
      </div>

      {/* Godot-inspired Interactive Gradient Ramp Bar */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between text-[10px] text-[#9AA5B4]">
          <span>Click ramp to add stop · Drag handles</span>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => addStopAt(0.5)}
              title="Add stop at center"
              className="inline-flex items-center gap-0.5 rounded border border-[#2B3544] bg-[#12161D] px-1.5 py-0.5 text-[10px] text-[#60A5FA] hover:border-[#3B82F6]"
            >
              <Plus className="h-2.5 w-2.5" />
              <span>Add</span>
            </button>
            <button
              type="button"
              onClick={duplicateSelectedStop}
              title="Duplicate selected stop"
              className="inline-flex h-5 w-5 items-center justify-center rounded border border-[#2B3544] bg-[#12161D] text-[#9AA5B4] hover:text-[#E6EDF3]"
            >
              <Copy className="h-2.5 w-2.5" />
            </button>
            <button
              type="button"
              disabled={gradient.stops.length <= 2}
              onClick={() => activeStop && removeStop(activeStop.id)}
              title="Delete selected stop"
              className="inline-flex h-5 w-5 items-center justify-center rounded border border-[#2B3544] bg-[#12161D] text-[#9AA5B4] hover:text-[#FCA5A5] disabled:opacity-30 disabled:pointer-events-none"
            >
              <Trash2 className="h-2.5 w-2.5" />
            </button>
          </div>
        </div>

        <div className="pb-3 pt-0.5">
          <div
            ref={barRef}
            onClick={handleBarClick}
            style={CHECKERBOARD_STYLE}
            className="relative h-6 w-full cursor-crosshair rounded border border-[#2B3544]"
          >
            <div
              className="pointer-events-none absolute inset-0 rounded"
              style={{ backgroundImage: barGradientCss }}
            />
            {sortedStops.map((stop, idx) => {
              const isSelected = stop.id === activeStop?.id;
              return (
                <button
                  key={stop.id}
                  type="button"
                  aria-label={`Gradient stop ${idx + 1}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    setSelectedStopId(stop.id);
                  }}
                  onPointerDown={(e) => handleStopBarDrag(stop.id, e)}
                  style={{ left: `${stop.offset * 100}%` }}
                  className={`group absolute -bottom-2.5 -translate-x-1/2 cursor-ew-resize focus:outline-none ${
                    isSelected ? 'z-20 scale-110' : 'z-10'
                  }`}
                >
                  <div
                    className={`mx-auto h-0 w-0 border-x-[5px] border-b-[5px] border-x-transparent ${
                      isSelected ? 'border-b-[#F59E0B]' : 'border-b-[#E6EDF3]'
                    }`}
                  />
                  <div
                    className={`h-3 w-3 rounded-sm border ${
                      isSelected
                        ? 'border-[#F59E0B] ring-1 ring-[#F59E0B]/60'
                        : 'border-[#E6EDF3]'
                    }`}
                    style={{ backgroundColor: hexToRgba(stop.color, stop.opacity) }}
                  />
                </button>
              );
            })}
          </div>
        </div>

        {/* Selected Stop Inspector */}
        {activeStop ? (
          <div className="space-y-1.5 rounded border border-[#222A36] bg-[#12161D] p-1.5">
            <div className="flex items-center gap-1.5">
              <ColorPicker
                value={activeStop.color}
                opacity={activeStop.opacity}
                ariaLabel="Selected stop color"
                onChange={(nextHex) =>
                  updateStop(
                    activeStop.id,
                    { color: nextHex },
                    `gstop-c:${activeStop.id}`
                  )
                }
                className="h-6 w-8"
              />

              <span className="font-mono-tabular text-[10px] text-[#9AA5B4]">
                {activeStop.color.toUpperCase()}
              </span>

              <div className="ml-auto flex items-center gap-1">
                <span className="text-[10px] text-[#6C7787]">Pos</span>
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={Math.round(activeStop.offset * 100)}
                  aria-label="Selected stop position"
                  onChange={(e) =>
                    updateStop(
                      activeStop.id,
                      { offset: Math.max(0, Math.min(100, Number(e.target.value) || 0)) / 100 },
                      `gstop-o:${activeStop.id}`
                    )
                  }
                  className="h-6 w-12 rounded border border-[#2B3544] bg-[#0B0D11] px-1 font-mono-tabular text-[11px] text-[#E6EDF3]"
                />
                <span className="text-[10px] text-[#6C7787]">%</span>
              </div>
            </div>

            <div className="flex items-center gap-1.5">
              <span className="text-[10px] text-[#6C7787]">Opacity</span>
              <input
                type="range"
                min={0}
                max={100}
                value={Math.round(activeStop.opacity * 100)}
                aria-label="Selected stop opacity"
                onChange={(e) =>
                  updateStop(
                    activeStop.id,
                    { opacity: Number(e.target.value) / 100 },
                    `gstop-a:${activeStop.id}`
                  )
                }
                className="min-w-0 flex-1 accent-[#3B82F6]"
              />
              <span className="w-8 text-right font-mono-tabular text-[10px] text-[#E6EDF3]">
                {Math.round(activeStop.opacity * 100)}%
              </span>
            </div>
          </div>
        ) : null}
      </div>

      {/* Direction / Radial Geometry 2D Pad */}
      <div className="grid grid-cols-[88px_1fr] items-start gap-2 border-t border-[#222A36] pt-2">
        <div
          ref={padRef}
          style={CHECKERBOARD_STYLE}
          className="relative h-[88px] w-[88px] overflow-hidden rounded border border-[#2B3544]"
        >
          <div
            className="pointer-events-none absolute inset-0"
            style={{ backgroundImage: padGradientCss }}
          />
          {gradient.type === 'linear' ? (
            <>
              <svg className="pointer-events-none absolute inset-0 h-full w-full">
                <line
                  x1={`${startPt.x * 100}%`}
                  y1={`${startPt.y * 100}%`}
                  x2={`${endPt.x * 100}%`}
                  y2={`${endPt.y * 100}%`}
                  stroke="#FFFFFF"
                  strokeWidth="1.5"
                  strokeDasharray="3 2"
                />
              </svg>
              <button
                type="button"
                title="Drag Start Point"
                onPointerDown={(e) => handlePadHandleDrag('start', e)}
                style={{
                  left: `${Math.max(4, Math.min(96, startPt.x * 100))}%`,
                  top: `${Math.max(4, Math.min(96, startPt.y * 100))}%`,
                }}
                className="absolute h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 cursor-move rounded-full border border-[#0B0D11] bg-[#22D3EE] text-[8px] font-bold text-[#0B0D11] shadow"
              >
                S
              </button>
              <button
                type="button"
                title="Drag End Point"
                onPointerDown={(e) => handlePadHandleDrag('end', e)}
                style={{
                  left: `${Math.max(4, Math.min(96, endPt.x * 100))}%`,
                  top: `${Math.max(4, Math.min(96, endPt.y * 100))}%`,
                }}
                className="absolute h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 cursor-move rounded-full border border-[#0B0D11] bg-[#F59E0B] text-[8px] font-bold text-[#0B0D11] shadow"
              >
                E
              </button>
            </>
          ) : (
            <>
              <svg className="pointer-events-none absolute inset-0 h-full w-full">
                <ellipse
                  cx={`${centerPt.x * 100}%`}
                  cy={`${centerPt.y * 100}%`}
                  rx={`${Math.min(100, rxVal * 100)}%`}
                  ry={`${Math.min(100, ryVal * 100)}%`}
                  fill="none"
                  stroke="#FFFFFF"
                  strokeOpacity="0.7"
                  strokeWidth="1"
                  strokeDasharray="3 2"
                />
              </svg>
              {/* Center Handle */}
              <button
                type="button"
                title="Drag Radial Center"
                onPointerDown={(e) => handlePadHandleDrag('center', e)}
                style={{
                  left: `${centerPt.x * 100}%`,
                  top: `${centerPt.y * 100}%`,
                }}
                className="absolute h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 cursor-move rounded-full border border-[#0B0D11] bg-[#22D3EE] shadow"
              />
              {/* Horizontal Radius Handle */}
              <button
                type="button"
                title="Drag Horizontal Radius"
                onPointerDown={(e) => handlePadHandleDrag('rx', e)}
                style={{
                  left: `${Math.max(4, Math.min(96, (centerPt.x + rxVal) * 100))}%`,
                  top: `${centerPt.y * 100}%`,
                }}
                className="absolute h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 cursor-ew-resize rounded-sm border border-[#0B0D11] bg-[#F59E0B]"
              />
              {/* Vertical Radius Handle */}
              <button
                type="button"
                title="Drag Vertical Radius"
                onPointerDown={(e) => handlePadHandleDrag('ry', e)}
                style={{
                  left: `${centerPt.x * 100}%`,
                  top: `${Math.max(4, Math.min(96, (centerPt.y + ryVal) * 100))}%`,
                }}
                className="absolute h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 cursor-ns-resize rounded-sm border border-[#0B0D11] bg-[#A855F7]"
              />
            </>
          )}
        </div>

        {gradient.type === 'linear' ? (
          <div className="space-y-1.5">
            <div>
              <label className="block text-[10px] text-[#6C7787]">Angle (°)</label>
              <input
                type="number"
                min={0}
                max={360}
                value={Math.round(gradient.angle)}
                aria-label="Gradient direction angle"
                onChange={(e) => {
                  const angle = ((Number(e.target.value) || 0) % 360 + 360) % 360;
                  const pts = computePointsFromAngle(angle);
                  onChange(
                    {
                      ...gradient,
                      presetId: undefined,
                      angle,
                      startPoint: pts.startPoint,
                      endPoint: pts.endPoint,
                    },
                    'Gradient Angle',
                    'grad-angle'
                  );
                }}
                className="mt-0.5 h-6 w-full rounded border border-[#2B3544] bg-[#12161D] px-1.5 font-mono-tabular text-[11px] text-[#E6EDF3]"
              />
            </div>
            <div className="grid grid-cols-2 gap-1 text-[10px] text-[#9AA5B4]">
              <span className="rounded border border-[#222A36] bg-[#12161D] px-1.5 py-0.5 font-mono-tabular">
                S {Math.round(startPt.x * 100)},{Math.round(startPt.y * 100)}%
              </span>
              <span className="rounded border border-[#222A36] bg-[#12161D] px-1.5 py-0.5 font-mono-tabular">
                E {Math.round(endPt.x * 100)},{Math.round(endPt.y * 100)}%
              </span>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-1">
            <div>
              <label className="block text-[9px] text-[#6C7787]">Center X%</label>
              <input
                type="number"
                min={0}
                max={100}
                value={Math.round(centerPt.x * 100)}
                onChange={(e) =>
                  onChange(
                    {
                      ...gradient,
                      presetId: undefined,
                      center: { ...centerPt, x: Math.max(0, Math.min(100, Number(e.target.value) || 0)) / 100 },
                    },
                    'Radial Center X',
                    'grad-cx'
                  )
                }
                className="h-6 w-full rounded border border-[#2B3544] bg-[#12161D] px-1 font-mono-tabular text-[10px] text-[#E6EDF3]"
              />
            </div>
            <div>
              <label className="block text-[9px] text-[#6C7787]">Center Y%</label>
              <input
                type="number"
                min={0}
                max={100}
                value={Math.round(centerPt.y * 100)}
                onChange={(e) =>
                  onChange(
                    {
                      ...gradient,
                      presetId: undefined,
                      center: { ...centerPt, y: Math.max(0, Math.min(100, Number(e.target.value) || 0)) / 100 },
                    },
                    'Radial Center Y',
                    'grad-cy'
                  )
                }
                className="h-6 w-full rounded border border-[#2B3544] bg-[#12161D] px-1 font-mono-tabular text-[10px] text-[#E6EDF3]"
              />
            </div>
            <div>
              <label className="block text-[9px] text-[#6C7787]">Radius%</label>
              <input
                type="number"
                min={1}
                max={200}
                value={Math.round(radVal * 100)}
                onChange={(e) => {
                  const r = Math.max(1, Math.min(200, Number(e.target.value) || 50)) / 100;
                  onChange(
                    { ...gradient, presetId: undefined, radius: r, radiusX: r, radiusY: r },
                    'Radial Radius',
                    'grad-rad'
                  );
                }}
                className="h-6 w-full rounded border border-[#2B3544] bg-[#12161D] px-1 font-mono-tabular text-[10px] text-[#E6EDF3]"
              />
            </div>
            <div>
              <label className="block text-[9px] text-[#6C7787]">Rx / Ry%</label>
              <div className="flex gap-0.5">
                <input
                  type="number"
                  min={1}
                  max={200}
                  value={Math.round(rxVal * 100)}
                  onChange={(e) =>
                    onChange(
                      {
                        ...gradient,
                        presetId: undefined,
                        radiusX: Math.max(1, Math.min(200, Number(e.target.value) || 50)) / 100,
                      },
                      'Radial Rx',
                      'grad-rx'
                    )
                  }
                  className="h-6 w-1/2 rounded border border-[#2B3544] bg-[#12161D] px-1 font-mono-tabular text-[10px] text-[#E6EDF3]"
                />
                <input
                  type="number"
                  min={1}
                  max={200}
                  value={Math.round(ryVal * 100)}
                  onChange={(e) =>
                    onChange(
                      {
                        ...gradient,
                        presetId: undefined,
                        radiusY: Math.max(1, Math.min(200, Number(e.target.value) || 50)) / 100,
                      },
                      'Radial Ry',
                      'grad-ry'
                    )
                  }
                  className="h-6 w-1/2 rounded border border-[#2B3544] bg-[#12161D] px-1 font-mono-tabular text-[10px] text-[#E6EDF3]"
                />
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Presets + Custom SQLite User Presets */}
      {!compact ? (
        <div className="space-y-1.5 border-t border-[#222A36] pt-2">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-medium text-[#6C7787]">Presets</span>
            <button
              type="button"
              onClick={() => setShowSaveInput((v) => !v)}
              className="inline-flex items-center gap-1 text-[10px] text-[#60A5FA] hover:text-[#93C5FD]"
            >
              <Save className="h-2.5 w-2.5" />
              <span>Save Preset</span>
            </button>
          </div>

          {showSaveInput ? (
            <div className="flex items-center gap-1">
              <input
                type="text"
                placeholder="Preset name..."
                value={newPresetName}
                onChange={(e) => setNewPresetName(e.target.value)}
                className="h-6 flex-1 rounded border border-[#2B3544] bg-[#12161D] px-1.5 text-[11px] text-[#E6EDF3]"
              />
              <button
                type="button"
                disabled={savingPreset}
                onClick={() => void handleSaveCustomPreset()}
                className="h-6 rounded bg-[#3B82F6] px-2 text-[10px] font-medium text-white hover:bg-[#2563EB] disabled:opacity-50"
              >
                {savingPreset ? 'Saving' : 'Save'}
              </button>
            </div>
          ) : null}

          <div className="flex flex-wrap gap-1">
            {GRADIENT_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                onClick={() =>
                  onChange(
                    normalizeGradient({
                      ...preset.config,
                      presetId: preset.id,
                      stops: preset.config.stops.map((s) => ({
                        ...s,
                        id: crypto.randomUUID(),
                      })),
                    }),
                    `Preset: ${preset.label}`
                  )
                }
                className={`rounded border px-1.5 py-0.5 text-[10px] transition-colors ${
                  gradient.presetId === preset.id
                    ? 'border-[#3B82F6] bg-[#3B82F6]/20 text-[#E6EDF3]'
                    : 'border-[#2B3544] bg-[#12161D] text-[#9AA5B4] hover:text-[#E6EDF3]'
                }`}
              >
                {preset.label}
              </button>
            ))}

            {customPresets.map((preset) => (
              <div
                key={preset.id}
                className={`inline-flex items-center rounded border text-[10px] ${
                  gradient.presetId === preset.id
                    ? 'border-[#3B82F6] bg-[#3B82F6]/20 text-[#E6EDF3]'
                    : 'border-[#2B3544] bg-[#12161D] text-[#9AA5B4]'
                }`}
              >
                <button
                  type="button"
                  onClick={() =>
                    onChange(
                      normalizeGradient({
                        ...preset.config,
                        presetId: preset.id,
                        stops: preset.config.stops.map((s) => ({
                          ...s,
                          id: crypto.randomUUID(),
                        })),
                      }),
                      `Custom Preset: ${preset.label}`
                    )
                  }
                  className="px-1.5 py-0.5 hover:text-[#E6EDF3]"
                >
                  ★ {preset.label}
                </button>
                <button
                  type="button"
                  title="Delete custom preset"
                  onClick={() => void handleDeleteCustomPreset(preset.id)}
                  className="pr-1 text-[#6C7787] hover:text-[#FCA5A5]"
                >
                  ×
                </button>
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}
