/**
 * Pure, deterministic mask algorithms shared between the browser Cleaning
 * Workspace and the Node.js cleaning backend.
 *
 * Manual Edit Delta encoding (single-channel grayscale, exact image resolution):
 *   0   = Neutral (defer to expanded model-generated mask)
 *   128 = Manual Erase (force pixel to 0 / preserve, overriding model mask & expansion)
 *   255 = Manual Add   (force pixel to 255 / remove, surviving expansion shrink to 0px)
 */

export const MANUAL_DELTA_NEUTRAL = 0;
export const MANUAL_DELTA_ERASE = 128;
export const MANUAL_DELTA_ADD = 255;

export function normalizeManualDeltaValue(value: number): number {
  if (value >= 192) return MANUAL_DELTA_ADD;
  if (value >= 64) return MANUAL_DELTA_ERASE;
  return MANUAL_DELTA_NEUTRAL;
}

/**
 * Exact O(W * H) circular Euclidean morphological dilation using a 2-pass
 * squared Euclidean Distance Transform (Felzenszwalb & Huttenlocher).
 *
 * Input/output masks use canonical binary grayscale: >= 128 is foreground (255),
 * < 128 is background (0).
 */
export function dilateBinaryMaskCircular(
  mask: Uint8Array,
  width: number,
  height: number,
  radiusPx: number
): Uint8Array {
  const radius = Math.max(0, Math.round(radiusPx));
  if (radius <= 0 || width <= 0 || height <= 0) {
    return new Uint8Array(mask);
  }

  const INF = 1e9;
  const total = width * height;
  const g = new Int32Array(total);

  // Pass 1: vertical distance to nearest foreground pixel in each column
  for (let x = 0; x < width; x++) {
    let dist = INF;
    for (let y = 0; y < height; y++) {
      const idx = y * width + x;
      if (mask[idx] >= 128) {
        dist = 0;
      } else if (dist < INF) {
        dist += 1;
      }
      g[idx] = dist;
    }
    dist = INF;
    for (let y = height - 1; y >= 0; y--) {
      const idx = y * width + x;
      if (mask[idx] >= 128) {
        dist = 0;
      } else if (dist < INF) {
        dist += 1;
      }
      if (dist < g[idx]) {
        g[idx] = dist;
      }
    }
  }

  // Pass 2: 1D parabolic lower envelope across each row for exact Euclidean distance^2
  const out = new Uint8Array(total);
  const radiusSq = radius * radius;
  const v = new Int32Array(width);
  const z = new Float64Array(width + 1);
  const f = new Float64Array(width);

  for (let y = 0; y < height; y++) {
    const rowOffset = y * width;
    for (let x = 0; x < width; x++) {
      const d = g[rowOffset + x];
      f[x] = d >= INF ? 1e15 : d * d;
    }

    let k = 0;
    v[0] = 0;
    z[0] = -Infinity;
    z[1] = Infinity;

    for (let q = 1; q < width; q++) {
      let s = 0;
      while (true) {
        const vk = v[k];
        s = (f[q] + q * q - (f[vk] + vk * vk)) / (2 * (q - vk));
        if (s <= z[k]) {
          k -= 1;
          if (k < 0) {
            k = 0;
            break;
          }
        } else {
          break;
        }
      }
      k += 1;
      v[k] = q;
      z[k] = s;
      z[k + 1] = Infinity;
    }

    k = 0;
    for (let q = 0; q < width; q++) {
      while (z[k + 1] < q) {
        k += 1;
      }
      const dx = q - v[k];
      const distSq = dx * dx + f[v[k]];
      if (distSq <= radiusSq) {
        out[rowOffset + q] = 255;
      }
    }
  }

  return out;
}

/**
 * Deterministic 4-component mask composition:
 *   final[i] =
 *     255 if manualDelta[i] is Manual Add (>= 192)
 *     0   if manualDelta[i] is Manual Erase (>= 64 && < 192)
 *     255 if expandedModelMask[i] >= 128
 *     0   otherwise
 */
export function compositeCleaningMask(
  expandedModelMask: Uint8Array | null,
  manualDeltaMask: Uint8Array | null,
  pixelCount: number
): Uint8Array {
  const out = new Uint8Array(pixelCount);
  for (let i = 0; i < pixelCount; i++) {
    const delta = manualDeltaMask ? manualDeltaMask[i] : 0;
    if (delta >= 192) {
      out[i] = 255;
    } else if (delta >= 64) {
      out[i] = 0;
    } else if (expandedModelMask && expandedModelMask[i] >= 128) {
      out[i] = 255;
    } else {
      out[i] = 0;
    }
  }
  return out;
}

/**
 * Checks whether a manual delta mask contains at least one add or erase pixel.
 */
export function hasManualDeltaEdits(manualDeltaMask: Uint8Array | null | undefined): boolean {
  if (!manualDeltaMask) return false;
  for (let i = 0; i < manualDeltaMask.length; i++) {
    if (manualDeltaMask[i] >= 64) return true;
  }
  return false;
}

/**
 * Rasterizes a geometrically straight line segment with circular endcaps onto
 * the manual delta buffer (and optionally the effective mask buffer) using
 * exact point-to-segment distance. Strictly clamped to image boundaries.
 */
export function rasterizeStraightLineSegment(
  manualDelta: Uint8Array,
  effectiveMask: Uint8Array | null,
  width: number,
  height: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  brushDiameterPx: number,
  mode: 'add' | 'erase'
): { modifiedPixels: number } {
  if (width <= 0 || height <= 0) return { modifiedPixels: 0 };

  const radius = Math.max(0.5, brushDiameterPx / 2);
  const radiusSq = radius * radius;
  const deltaValue = mode === 'add' ? MANUAL_DELTA_ADD : MANUAL_DELTA_ERASE;
  const effectiveValue = mode === 'add' ? 255 : 0;

  const minX = Math.max(0, Math.floor(Math.min(x0, x1) - radius - 1));
  const maxX = Math.min(width - 1, Math.ceil(Math.max(x0, x1) + radius + 1));
  const minY = Math.max(0, Math.floor(Math.min(y0, y1) - radius - 1));
  const maxY = Math.min(height - 1, Math.ceil(Math.max(y0, y1) + radius + 1));

  const dx = x1 - x0;
  const dy = y1 - y0;
  const lenSq = dx * dx + dy * dy;

  let modifiedPixels = 0;
  for (let py = minY; py <= maxY; py++) {
    const cy = py + 0.5;
    const rowOffset = py * width;
    for (let px = minX; px <= maxX; px++) {
      const cx = px + 0.5;
      let t = 0;
      if (lenSq > 1e-6) {
        t = ((cx - x0) * dx + (cy - y0) * dy) / lenSq;
        if (t < 0) t = 0;
        else if (t > 1) t = 1;
      }
      const projX = x0 + t * dx;
      const projY = y0 + t * dy;
      const distX = cx - projX;
      const distY = cy - projY;
      if (distX * distX + distY * distY <= radiusSq) {
        const idx = rowOffset + px;
        if (manualDelta[idx] !== deltaValue) {
          manualDelta[idx] = deltaValue;
          modifiedPixels += 1;
        }
        if (effectiveMask) {
          effectiveMask[idx] = effectiveValue;
        }
      }
    }
  }

  return { modifiedPixels };
}

export interface MagicWandOptions {
  /** Color similarity tolerance in [0, 255] (Euclidean RGB distance normalized to 0..255). */
  tolerance: number;
  /** When true, only selects 4-connected pixels reachable from the seed. When false, selects all matching pixels on the page. */
  contiguous: boolean;
  /** Optional circular expansion radius in pixels (0..15) to capture antialiased edges around characters. */
  expandPx?: number;
}

export interface MagicWandSelectionResult {
  mask: Uint8Array;
  pixelCount: number;
  bounds: { minX: number; minY: number; maxX: number; maxY: number } | null;
  seedColor: { r: number; g: number; b: number };
}

/**
 * Fast, non-recursive Magic Wand selection on full-resolution RGBA image pixels.
 * Uses typed arrays (`Uint8Array` + `Int32Array` BFS ring/queue) so large manga
 * pages execute smoothly without call-stack overflow.
 */
export function computeMagicWandSelection(
  rgbaPixels: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  seedX: number,
  seedY: number,
  options: MagicWandOptions
): MagicWandSelectionResult {
  const total = width * height;
  if (width <= 0 || height <= 0 || rgbaPixels.length < total * 4) {
    return {
      mask: new Uint8Array(Math.max(0, total)),
      pixelCount: 0,
      bounds: null,
      seedColor: { r: 0, g: 0, b: 0 },
    };
  }

  const sx = Math.max(0, Math.min(width - 1, Math.floor(seedX)));
  const sy = Math.max(0, Math.min(height - 1, Math.floor(seedY)));
  const seedOffset = (sy * width + sx) * 4;
  const sr = rgbaPixels[seedOffset];
  const sg = rgbaPixels[seedOffset + 1];
  const sb = rgbaPixels[seedOffset + 2];

  // Normalize Euclidean RGB distance into 0..255 scale: max RGB distance is sqrt(3 * 255^2) = 255 * sqrt(3).
  // thresholdSq compares (dr^2 + dg^2 + db^2) <= 3 * tolerance^2 so tolerance=0 is exact match and tolerance=255 matches all colors.
  const clampedTol = Math.max(0, Math.min(255, options.tolerance));
  const thresholdSq = 3 * clampedTol * clampedTol;

  const baseMask = new Uint8Array(total);

  if (options.contiguous) {
    const visited = new Uint8Array(total);
    const queue = new Int32Array(total);
    let head = 0;
    let tail = 0;
    const startIdx = sy * width + sx;
    visited[startIdx] = 1;
    baseMask[startIdx] = 255;
    queue[tail++] = startIdx;

    while (head < tail) {
      const idx = queue[head++];
      const y = (idx / width) | 0;
      const x = idx - y * width;

      // 4-connected neighbors
      if (x > 0) {
        const nIdx = idx - 1;
        if (!visited[nIdx]) {
          visited[nIdx] = 1;
          const o = nIdx * 4;
          const dr = rgbaPixels[o] - sr;
          const dg = rgbaPixels[o + 1] - sg;
          const db = rgbaPixels[o + 2] - sb;
          if (dr * dr + dg * dg + db * db <= thresholdSq) {
            baseMask[nIdx] = 255;
            queue[tail++] = nIdx;
          }
        }
      }
      if (x + 1 < width) {
        const nIdx = idx + 1;
        if (!visited[nIdx]) {
          visited[nIdx] = 1;
          const o = nIdx * 4;
          const dr = rgbaPixels[o] - sr;
          const dg = rgbaPixels[o + 1] - sg;
          const db = rgbaPixels[o + 2] - sb;
          if (dr * dr + dg * dg + db * db <= thresholdSq) {
            baseMask[nIdx] = 255;
            queue[tail++] = nIdx;
          }
        }
      }
      if (y > 0) {
        const nIdx = idx - width;
        if (!visited[nIdx]) {
          visited[nIdx] = 1;
          const o = nIdx * 4;
          const dr = rgbaPixels[o] - sr;
          const dg = rgbaPixels[o + 1] - sg;
          const db = rgbaPixels[o + 2] - sb;
          if (dr * dr + dg * dg + db * db <= thresholdSq) {
            baseMask[nIdx] = 255;
            queue[tail++] = nIdx;
          }
        }
      }
      if (y + 1 < height) {
        const nIdx = idx + width;
        if (!visited[nIdx]) {
          visited[nIdx] = 1;
          const o = nIdx * 4;
          const dr = rgbaPixels[o] - sr;
          const dg = rgbaPixels[o + 1] - sg;
          const db = rgbaPixels[o + 2] - sb;
          if (dr * dr + dg * dg + db * db <= thresholdSq) {
            baseMask[nIdx] = 255;
            queue[tail++] = nIdx;
          }
        }
      }
    }
  } else {
    for (let idx = 0; idx < total; idx++) {
      const o = idx * 4;
      const dr = rgbaPixels[o] - sr;
      const dg = rgbaPixels[o + 1] - sg;
      const db = rgbaPixels[o + 2] - sb;
      if (dr * dr + dg * dg + db * db <= thresholdSq) {
        baseMask[idx] = 255;
      }
    }
  }

  const expandPx = Math.max(0, Math.min(20, Math.round(options.expandPx ?? 0)));
  const finalMask =
    expandPx > 0 ? dilateBinaryMaskCircular(baseMask, width, height, expandPx) : baseMask;

  let pixelCount = 0;
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < height; y++) {
    const rowOffset = y * width;
    for (let x = 0; x < width; x++) {
      if (finalMask[rowOffset + x] >= 128) {
        pixelCount += 1;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  return {
    mask: finalMask,
    pixelCount,
    bounds: pixelCount > 0 ? { minX, minY, maxX, maxY } : null,
    seedColor: { r: sr, g: sg, b: sb },
  };
}

/**
 * Unions two binary selection masks (for Shift-click / Add to Selection).
 */
export function unionBinaryMasks(a: Uint8Array, b: Uint8Array): Uint8Array {
  const len = Math.min(a.length, b.length);
  const out = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    out[i] = a[i] >= 128 || b[i] >= 128 ? 255 : 0;
  }
  return out;
}

/**
 * Applies a binary selection mask into the manual edit delta buffer so Magic Wand
 * additions and subtractions survive future Mask Expansion changes identically
 * to brush and straight-line edits.
 */
export function applySelectionToManualDelta(
  manualDelta: Uint8Array,
  selectionMask: Uint8Array,
  mode: 'add' | 'subtract'
): { modifiedPixels: number } {
  const len = Math.min(manualDelta.length, selectionMask.length);
  const targetVal = mode === 'add' ? MANUAL_DELTA_ADD : MANUAL_DELTA_ERASE;
  let modifiedPixels = 0;
  for (let i = 0; i < len; i++) {
    if (selectionMask[i] >= 128) {
      if (manualDelta[i] !== targetVal) {
        manualDelta[i] = targetVal;
        modifiedPixels += 1;
      }
    }
  }
  return { modifiedPixels };
}
