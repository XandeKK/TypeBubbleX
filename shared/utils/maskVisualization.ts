import { hexToRgb, normalizeHexColor } from './colorMath.ts';

export const DEFAULT_MASK_OVERLAY_COLOR = '#f43f5e';

export const MASK_OVERLAY_COLOR_STORAGE_KEY = 'typebubblex.cleaning_mask_color';

/**
 * High-contrast preset colors chosen to remain distinguishable across warm, cool,
 * monochrome, and full-color comic/manga artwork.
 */
export const MASK_OVERLAY_COLOR_PRESETS = [
  '#f43f5e', // Default Rose Red
  '#22c55e', // Bright Green
  '#06b6d4', // Cyan
  '#3b82f6', // Electric Blue
  '#facc15', // Vivid Yellow
  '#ec4899', // Magenta
  '#f97316', // Orange
  '#a855f7', // Purple
  '#84cc16', // Lime
  '#14b8a6', // Teal
  '#ffffff', // White
  '#111827', // Charcoal
] as const;

export function normalizeMaskOverlayColor(value: unknown): string {
  if (typeof value !== 'string') {
    return DEFAULT_MASK_OVERLAY_COLOR;
  }
  const trimmed = value.trim();
  if (!/^#?(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(trimmed)) {
    return DEFAULT_MASK_OVERLAY_COLOR;
  }
  return normalizeHexColor(trimmed, DEFAULT_MASK_OVERLAY_COLOR);
}

export function readCachedMaskOverlayColor(): string {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return DEFAULT_MASK_OVERLAY_COLOR;
    }
    const raw = window.localStorage.getItem(MASK_OVERLAY_COLOR_STORAGE_KEY);
    return normalizeMaskOverlayColor(raw);
  } catch {
    return DEFAULT_MASK_OVERLAY_COLOR;
  }
}

export function writeCachedMaskOverlayColor(hexColor: string): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return;
    }
    window.localStorage.setItem(
      MASK_OVERLAY_COLOR_STORAGE_KEY,
      normalizeMaskOverlayColor(hexColor)
    );
  } catch {
    // Non-fatal in restricted storage environments
  }
}

export function hexToRgbaString(hexColor: string, alpha: number): string {
  const { r, g, b } = hexToRgb(normalizeMaskOverlayColor(hexColor));
  const clampedAlpha = Math.max(0, Math.min(1, alpha));
  return `rgba(${r}, ${g}, ${b}, ${clampedAlpha})`;
}

/**
 * Pure visualization helper: paints masked pixels (>= 128) in the selected hex color
 * into an RGBA pixel buffer without ever mutating the underlying binary mask data.
 */
export function paintMaskOverlayPixels(
  effectiveMask: Uint8Array,
  width: number,
  height: number,
  hexColor: string,
  targetRgba?: Uint8ClampedArray
): Uint8ClampedArray {
  const total = width * height;
  const out =
    targetRgba && targetRgba.length === total * 4
      ? targetRgba
      : new Uint8ClampedArray(total * 4);
  const { r, g, b } = hexToRgb(normalizeMaskOverlayColor(hexColor));

  const len = Math.min(effectiveMask.length, total);
  for (let i = 0; i < len; i++) {
    const o = i * 4;
    if (effectiveMask[i] >= 128) {
      out[o] = r;
      out[o + 1] = g;
      out[o + 2] = b;
      out[o + 3] = 255;
    } else {
      out[o] = 0;
      out[o + 1] = 0;
      out[o + 2] = 0;
      out[o + 3] = 0;
    }
  }

  return out;
}
