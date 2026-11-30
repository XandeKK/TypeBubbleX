import { Pipette, X } from 'lucide-react';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
} from 'react';
import { createPortal } from 'react-dom';
import {
  hexToHsv,
  hexToRgb,
  hsvToHex,
  normalizeHexColor,
  rgbToHex,
  type HsvColor,
} from '../../../../shared/utils/colorMath.ts';
import {
  computeFloatingPopoverPosition,
  type ComputedFloatingPosition,
} from '../../../../shared/utils/floatingPosition.ts';

interface EyeDropperResult {
  sRGBHex: string;
}

interface EyeDropperInstance {
  open: () => Promise<EyeDropperResult>;
}

type EyeDropperConstructor = new () => EyeDropperInstance;

const POPOVER_WIDTH = 248;
const ESTIMATED_POPOVER_HEIGHT = 316;

const QUICK_SWATCHES = [
  '#ffffff',
  '#f8fafc',
  '#cbd5e1',
  '#64748b',
  '#1e293b',
  '#000000',
  '#ef4444',
  '#f97316',
  '#facc15',
  '#22c55e',
  '#3b82f6',
  '#a855f7',
] as const;

const CHECKERBOARD_BG: CSSProperties = {
  backgroundImage:
    'linear-gradient(45deg, #2B3544 25%, transparent 25%), linear-gradient(-45deg, #2B3544 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #2B3544 75%), linear-gradient(-45deg, transparent 75%, #2B3544 75%)',
  backgroundSize: '8px 8px',
  backgroundPosition: '0 0, 0 4px, 4px -4px, -4px 0',
};

interface ColorPickerProps {
  value: string;
  onChange: (nextHex: string) => void;
  ariaLabel?: string;
  /** Optional preview opacity (0..1) rendered over checkerboard on the trigger swatch. */
  opacity?: number;
  /** Optional custom quick preset swatches. Defaults to standard editor swatches. */
  swatches?: readonly string[];
  dataTestId?: string;
  disabled?: boolean;
  className?: string;
}

/**
 * Viewport-aware floating color picker rendered via React Portal (`document.body`).
 *
 * Automatically flips and clamps inside the application viewport so it is never cut off
 * when triggered near the right, bottom, left, or top edges of the screen.
 */
export function ColorPicker({
  value,
  onChange,
  ariaLabel = 'Choose color',
  opacity = 1,
  swatches = QUICK_SWATCHES,
  dataTestId,
  disabled = false,
  className = 'h-6 w-10',
}: ColorPickerProps) {
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const svPlaneRef = useRef<HTMLDivElement | null>(null);
  const hueTrackRef = useRef<HTMLDivElement | null>(null);

  const normalizedHex = normalizeHexColor(value);

  const [open, setOpen] = useState(false);
  const [hsv, setHsv] = useState<HsvColor>(() => hexToHsv(normalizedHex));
  const [hexDraft, setHexDraft] = useState(normalizedHex.toUpperCase());
  const [position, setPosition] = useState<ComputedFloatingPosition | null>(null);

  const hsvRef = useRef(hsv);
  hsvRef.current = hsv;

  // Keep local HSV + hex draft synchronized when external value changes (e.g. undo/redo or layer switch)
  useEffect(() => {
    const currentFromHsv = hsvToHex(hsvRef.current.h, hsvRef.current.s, hsvRef.current.v);
    if (currentFromHsv !== normalizedHex) {
      const parsed = hexToHsv(normalizedHex);
      // Preserve current hue when moving to achromatic white/black/gray so the hue slider doesn't jump
      setHsv((prev) => ({
        h: parsed.s === 0 ? prev.h : parsed.h,
        s: parsed.s,
        v: parsed.v,
      }));
    }
    setHexDraft(normalizedHex.toUpperCase());
  }, [normalizedHex]);

  const updatePosition = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const measuredHeight = popoverRef.current?.offsetHeight || ESTIMATED_POPOVER_HEIGHT;
    const nextPos = computeFloatingPopoverPosition(
      {
        top: rect.top,
        bottom: rect.bottom,
        left: rect.left,
        right: rect.right,
        width: rect.width,
        height: rect.height,
      },
      { width: window.innerWidth, height: window.innerHeight },
      {
        width: POPOVER_WIDTH,
        preferredHeight: measuredHeight,
        preferredPlacement: 'bottom-end',
        gap: 6,
        margin: 10,
        constrainHeightToSide: false,
      }
    );
    setPosition(nextPos);
  }, []);

  useLayoutEffect(() => {
    if (!open) return;
    updatePosition();
    const rafId = window.requestAnimationFrame(() => updatePosition());
    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition, true);
    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
    };
  }, [open, updatePosition]);

  // Close on outside click or Escape key
  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (triggerRef.current?.contains(target)) return;
      if (popoverRef.current?.contains(target)) return;
      setOpen(false);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  const commitHsv = useCallback(
    (nextHsv: HsvColor) => {
      setHsv(nextHsv);
      const nextHex = hsvToHex(nextHsv.h, nextHsv.s, nextHsv.v);
      setHexDraft(nextHex.toUpperCase());
      onChange(nextHex);
    },
    [onChange]
  );

  const commitHex = useCallback(
    (rawHex: string) => {
      const nextHex = normalizeHexColor(rawHex, normalizedHex);
      const parsed = hexToHsv(nextHex);
      setHsv((prev) => ({
        h: parsed.s === 0 ? prev.h : parsed.h,
        s: parsed.s,
        v: parsed.v,
      }));
      setHexDraft(nextHex.toUpperCase());
      onChange(nextHex);
    },
    [normalizedHex, onChange]
  );

  const updateSvFromPointer = useCallback(
    (clientX: number, clientY: number) => {
      const plane = svPlaneRef.current;
      if (!plane) return;
      const rect = plane.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const s = Math.max(0, Math.min(100, ((clientX - rect.left) / rect.width) * 100));
      const v = Math.max(0, Math.min(100, (1 - (clientY - rect.top) / rect.height) * 100));
      commitHsv({ h: hsvRef.current.h, s, v });
    },
    [commitHsv]
  );

  const updateHueFromPointer = useCallback(
    (clientX: number) => {
      const track = hueTrackRef.current;
      if (!track) return;
      const rect = track.getBoundingClientRect();
      if (rect.width <= 0) return;
      const h = Math.max(0, Math.min(359.99, ((clientX - rect.left) / rect.width) * 360));
      commitHsv({ h, s: hsvRef.current.s, v: hsvRef.current.v });
    },
    [commitHsv]
  );

  const handleSvPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    updateSvFromPointer(event.clientX, event.clientY);
  };

  const handleSvPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
    updateSvFromPointer(event.clientX, event.clientY);
  };

  const handleHuePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    updateHueFromPointer(event.clientX);
  };

  const handleHuePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
    updateHueFromPointer(event.clientX);
  };

  const rgb = hexToRgb(normalizedHex);
  const pureHueHex = hsvToHex(hsv.h, 100, 100);
  const clampedOpacity = Math.max(0, Math.min(1, opacity));
  const supportsEyeDropper =
    typeof window !== 'undefined' &&
    typeof (window as unknown as { EyeDropper?: EyeDropperConstructor }).EyeDropper === 'function';

  const handleEyeDropper = async () => {
    const EyeDropperCtor = (window as unknown as { EyeDropper?: EyeDropperConstructor }).EyeDropper;
    if (!EyeDropperCtor) return;
    try {
      const dropper = new EyeDropperCtor();
      const result = await dropper.open();
      if (result?.sRGBHex) {
        commitHex(result.sRGBHex);
      }
    } catch {
      // User cancelled eyedropper
    }
  };

  const popoverNode =
    open && typeof document !== 'undefined'
      ? createPortal(
          <div
            ref={popoverRef}
            role="dialog"
            aria-label={ariaLabel}
            data-testid="floating-color-picker"
            style={{
              position: 'fixed',
              top: position ? `${position.top}px` : '-9999px',
              left: position ? `${position.left}px` : '-9999px',
              width: position ? `${position.width}px` : `${POPOVER_WIDTH}px`,
              maxHeight: position ? `${position.maxHeight}px` : undefined,
              visibility: position ? 'visible' : 'hidden',
            }}
            className="z-[9999] space-y-2.5 overflow-y-auto rounded-lg border border-[#2B3544] bg-[#12161D] p-2.5 shadow-2xl shadow-black/60"
          >
            {/* Header */}
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <span
                  className="h-4 w-4 shrink-0 rounded border border-[#2B3544]"
                  style={{ backgroundColor: normalizedHex }}
                />
                <span className="truncate text-[11px] font-medium text-[#E6EDF3]">
                  {ariaLabel}
                </span>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                {supportsEyeDropper ? (
                  <button
                    type="button"
                    onClick={() => void handleEyeDropper()}
                    title="Pick color from screen"
                    aria-label="Pick color from screen"
                    className="inline-flex h-6 w-6 items-center justify-center rounded border border-[#2B3544] bg-[#0B0D11] text-[#9AA5B4] hover:text-[#E6EDF3]"
                  >
                    <Pipette className="h-3 w-3" />
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  aria-label="Close color picker"
                  className="inline-flex h-6 w-6 items-center justify-center rounded text-[#9AA5B4] hover:bg-[#1D2430] hover:text-[#E6EDF3]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            {/* 2D Saturation / Brightness Field */}
            <div
              ref={svPlaneRef}
              onPointerDown={handleSvPointerDown}
              onPointerMove={handleSvPointerMove}
              role="slider"
              aria-label="Saturation and brightness"
              aria-valuetext={`Saturation ${Math.round(hsv.s)}%, Brightness ${Math.round(hsv.v)}%`}
              tabIndex={0}
              style={{
                backgroundColor: pureHueHex,
                backgroundImage:
                  'linear-gradient(to top, #000000, transparent), linear-gradient(to right, #ffffff, transparent)',
              }}
              className="relative h-36 w-full cursor-crosshair select-none rounded border border-[#2B3544] touch-none"
            >
              <div
                style={{
                  left: `${hsv.s}%`,
                  top: `${100 - hsv.v}%`,
                  backgroundColor: normalizedHex,
                }}
                className="pointer-events-none absolute h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow-[0_0_0_1px_rgba(0,0,0,0.75)]"
              />
            </div>

            {/* Hue Slider */}
            <div
              ref={hueTrackRef}
              onPointerDown={handleHuePointerDown}
              onPointerMove={handleHuePointerMove}
              role="slider"
              aria-label="Hue"
              aria-valuemin={0}
              aria-valuemax={360}
              aria-valuenow={Math.round(hsv.h)}
              tabIndex={0}
              style={{
                background:
                  'linear-gradient(to right, #ff0000 0%, #ffff00 17%, #00ff00 33%, #00ffff 50%, #0000ff 67%, #ff00ff 83%, #ff0000 100%)',
              }}
              className="relative h-3.5 w-full cursor-ew-resize select-none rounded border border-[#2B3544] touch-none"
            >
              <div
                style={{
                  left: `${(hsv.h / 360) * 100}%`,
                  backgroundColor: pureHueHex,
                }}
                className="pointer-events-none absolute top-1/2 h-4 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-sm border border-white shadow-[0_0_0_1px_rgba(0,0,0,0.75)]"
              />
            </div>

            {/* Hex + RGB Inputs */}
            <div className="grid grid-cols-12 gap-1.5">
              <div className="col-span-5">
                <label className="block text-[10px] text-[#6C7787]">HEX</label>
                <input
                  type="text"
                  value={hexDraft}
                  aria-label="Hex color value"
                  onChange={(e) => {
                    const raw = e.target.value;
                    setHexDraft(raw);
                    const cleaned = raw.trim().replace(/^#/, '');
                    if (/^[0-9a-fA-F]{6}$/.test(cleaned)) {
                      commitHex(`#${cleaned}`);
                    }
                  }}
                  onBlur={() => {
                    const cleaned = hexDraft.trim().replace(/^#/, '');
                    if (/^[0-9a-fA-F]{3}$/.test(cleaned) || /^[0-9a-fA-F]{6}$/.test(cleaned)) {
                      commitHex(`#${cleaned}`);
                    } else {
                      setHexDraft(normalizedHex.toUpperCase());
                    }
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      const cleaned = hexDraft.trim().replace(/^#/, '');
                      if (/^[0-9a-fA-F]{3}$/.test(cleaned) || /^[0-9a-fA-F]{6}$/.test(cleaned)) {
                        commitHex(`#${cleaned}`);
                      }
                    }
                  }}
                  className="mt-0.5 h-6 w-full rounded border border-[#2B3544] bg-[#0B0D11] px-1.5 font-mono-tabular text-[11px] uppercase text-[#E6EDF3] focus:border-[#3B82F6] focus:outline-none"
                />
              </div>

              {(
                [
                  { key: 'r', label: 'R', value: rgb.r },
                  { key: 'g', label: 'G', value: rgb.g },
                  { key: 'b', label: 'B', value: rgb.b },
                ] as const
              ).map((channel, idx) => (
                <div key={channel.key} className={idx === 2 ? 'col-span-3' : 'col-span-2'}>
                  <label className="block text-[10px] text-[#6C7787]">{channel.label}</label>
                  <input
                    type="number"
                    min={0}
                    max={255}
                    aria-label={`${channel.label} channel`}
                    value={channel.value}
                    onChange={(e) => {
                      const nextVal = Math.max(0, Math.min(255, Number(e.target.value) || 0));
                      const nextRgb = { ...rgb, [channel.key]: nextVal };
                      commitHex(rgbToHex(nextRgb.r, nextRgb.g, nextRgb.b));
                    }}
                    className="mt-0.5 h-6 w-full rounded border border-[#2B3544] bg-[#0B0D11] px-1 font-mono-tabular text-[11px] text-[#E6EDF3] focus:border-[#3B82F6] focus:outline-none"
                  />
                </div>
              ))}
            </div>

            {/* Quick Swatches */}
            <div className="grid grid-cols-6 gap-1.5 pt-0.5">
              {swatches.map((swatch) => {
                const normalizedSwatch = normalizeHexColor(swatch);
                const active = normalizedSwatch === normalizedHex;
                return (
                  <button
                    key={swatch}
                    type="button"
                    title={swatch.toUpperCase()}
                    aria-label={`Select color ${swatch.toUpperCase()}`}
                    onClick={() => commitHex(swatch)}
                    style={{ backgroundColor: swatch }}
                    className={`h-5 w-full rounded border transition-transform hover:scale-105 ${
                      active
                        ? 'border-[#3B82F6] ring-1 ring-[#3B82F6]'
                        : 'border-[#2B3544]'
                    }`}
                  />
                );
              })}
            </div>
          </div>,
          document.body
        )
      : null;

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        data-testid={dataTestId}
        aria-label={ariaLabel}
        aria-haspopup="dialog"
        aria-expanded={open}
        title={`${ariaLabel} (${normalizedHex.toUpperCase()})`}
        onClick={() => {
          if (disabled) return;
          setOpen((prev) => !prev);
        }}
        style={clampedOpacity < 1 ? CHECKERBOARD_BG : undefined}
        className={`relative shrink-0 cursor-pointer overflow-hidden rounded border border-[#2B3544] bg-[#0B0D11] p-0 transition-colors hover:border-[#3B82F6] focus:border-[#3B82F6] focus:outline-none disabled:cursor-not-allowed disabled:opacity-40 ${className}`}
      >
        <span
          className="block h-full w-full"
          style={{
            backgroundColor: normalizedHex,
            opacity: clampedOpacity,
          }}
        />
      </button>
      {popoverNode}
    </>
  );
}
