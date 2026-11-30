import type {
  EditorLayer,
  ElementMaskData,
  LayerMaskStroke,
  MaskBrushStroke,
  MaskLayer,
} from '../../../shared/types/editor.ts';
import { getLayerCenter, rotatePointAround } from './EditorDocument.ts';

export function createDefaultElementMask(
  overrides?: Partial<ElementMaskData>
): ElementMaskData {
  return {
    enabled: true,
    shape: overrides?.shape ?? 'brush',
    baseFill: overrides?.baseFill ?? 'white',
    inverted: overrides?.inverted ?? false,
    cornerRadius: overrides?.cornerRadius ?? 0,
    previewOverlay: overrides?.previewOverlay ?? false,
    bounds: overrides?.bounds ? { ...overrides.bounds } : undefined,
    strokes: overrides?.strokes ? overrides.strokes.map((s) => ({ ...s, points: s.points.map((p) => ({ ...p })) })) : [],
  };
}

export function normalizeElementMask(
  raw?: ElementMaskData | null
): ElementMaskData | undefined {
  if (!raw) return undefined;
  return {
    enabled: raw.enabled ?? true,
    shape: raw.shape ?? 'brush',
    baseFill: raw.baseFill ?? (raw.shape === 'brush' ? 'white' : 'black'),
    inverted: Boolean(raw.inverted),
    cornerRadius: Math.max(0, Number(raw.cornerRadius) || 0),
    previewOverlay: Boolean(raw.previewOverlay),
    bounds: raw.bounds
      ? {
          x: Number(raw.bounds.x) || 0,
          y: Number(raw.bounds.y) || 0,
          width: Math.max(0.01, Number(raw.bounds.width) || 1),
          height: Math.max(0.01, Number(raw.bounds.height) || 1),
        }
      : undefined,
    strokes: (raw.strokes ?? []).map((s) => ({
      id: s.id || crypto.randomUUID(),
      points: (s.points ?? []).map((p) => ({
        x: Number(p.x) || 0,
        y: Number(p.y) || 0,
      })),
      size: Math.max(1, Number(s.size) || 24),
      hardness: Math.max(0, Math.min(1, Number(s.hardness) ?? 0.75)),
      opacity: Math.max(0, Math.min(1, Number(s.opacity) ?? 1)),
      refWidth: s.refWidth && s.refWidth > 0 ? s.refWidth : undefined,
      refHeight: s.refHeight && s.refHeight > 0 ? s.refHeight : undefined,
    })),
  };
}

/**
 * Migrates a legacy standalone MaskLayer into an owner-integrated ElementMaskData
 * expressed in owner-local normalized coordinates.
 */
export function convertLegacyMaskLayerToElementMask(
  maskLayer: MaskLayer,
  ownerLayer: EditorLayer
): ElementMaskData {
  const ownerW = Math.max(1, ownerLayer.width * Math.abs(ownerLayer.scaleX || 1));
  const ownerH = Math.max(1, ownerLayer.height * Math.abs(ownerLayer.scaleY || 1));
  const ownerCenter = getLayerCenter(ownerLayer);

  const strokes: LayerMaskStroke[] = (maskLayer.strokes ?? []).map((s: MaskBrushStroke) => {
    const localPts = (s.points ?? []).map((docPt) => {
      const unrot = rotatePointAround(docPt, ownerCenter, -ownerLayer.rotation);
      return {
        x: (unrot.x - ownerLayer.x) / ownerW,
        y: (unrot.y - ownerLayer.y) / ownerH,
      };
    });
    const rawOp = Math.max(0, Math.min(1, s.opacity ?? 1));
    const targetVisibility = s.tool === 'eraser' ? Math.max(0, 1 - rawOp) : rawOp;
    return {
      id: s.id || crypto.randomUUID(),
      points: localPts,
      size: Math.max(1, s.size || 24),
      hardness: Math.max(0, Math.min(1, s.hardness ?? 0.75)),
      opacity: targetVisibility,
      refWidth: ownerW,
      refHeight: ownerH,
    };
  });

  const maskW = Math.max(1, maskLayer.width * Math.abs(maskLayer.scaleX || 1));
  const maskH = Math.max(1, maskLayer.height * Math.abs(maskLayer.scaleY || 1));

  const bounds =
    maskLayer.shape !== 'brush'
      ? {
          x: (maskLayer.x - ownerLayer.x) / ownerW,
          y: (maskLayer.y - ownerLayer.y) / ownerH,
          width: maskW / ownerW,
          height: maskH / ownerH,
        }
      : undefined;

  return {
    enabled: maskLayer.visible !== false,
    shape: maskLayer.shape ?? 'brush',
    baseFill: maskLayer.baseFill ?? (maskLayer.shape === 'brush' ? 'black' : 'white'),
    inverted: Boolean(maskLayer.inverted),
    cornerRadius: Math.max(0, maskLayer.cornerRadius || 0),
    previewOverlay: Boolean(maskLayer.previewOverlay),
    bounds,
    strokes,
  };
}

export function getElementMaskCommittedSignature(
  rawMask: ElementMaskData,
  ownerWidth: number,
  ownerHeight: number,
  margin: number
): string {
  const mask = normalizeElementMask(rawMask)!;
  const strokeSummary = mask.strokes.map((s) => {
    const first = s.points[0];
    const last = s.points[s.points.length - 1];
    return `${s.id}:${s.points.length}:${Math.round(s.size * 10)}:${Math.round(s.hardness * 100)}:${Math.round(s.opacity * 1000)}:${Math.round((s.refWidth ?? 0) * 10)}x${Math.round((s.refHeight ?? 0) * 10)}:${first ? Math.round(first.x * 1000) : 0},${last ? Math.round(last.y * 1000) : 0}`;
  });
  return JSON.stringify({
    en: mask.enabled,
    ow: Math.round(ownerWidth),
    oh: Math.round(ownerHeight),
    mg: Math.round(margin),
    sh: mask.shape,
    bf: mask.baseFill,
    inv: mask.inverted,
    cr: Math.round(mask.cornerRadius * 10),
    bd: mask.bounds
      ? [
          Math.round(mask.bounds.x * 1000),
          Math.round(mask.bounds.y * 1000),
          Math.round(mask.bounds.width * 1000),
          Math.round(mask.bounds.height * 1000),
        ]
      : null,
    st: strokeSummary,
  });
}

export function getElementMaskSignature(
  rawMask: ElementMaskData,
  ownerWidth: number,
  ownerHeight: number,
  margin: number,
  activePreviewStroke?: LayerMaskStroke | null,
  includePreviewOverlay = false
): string {
  const base = getElementMaskCommittedSignature(rawMask, ownerWidth, ownerHeight, margin);
  const lastPt = activePreviewStroke?.points?.[activePreviewStroke.points.length - 1];
  const prevKey = activePreviewStroke
    ? `${activePreviewStroke.id}:${activePreviewStroke.points.length}:${Math.round(activePreviewStroke.size)}:${Math.round(activePreviewStroke.hardness * 100)}:${Math.round(activePreviewStroke.opacity * 1000)}:${lastPt ? `${Math.round(lastPt.x * 1000)},${Math.round(lastPt.y * 1000)}` : ''}`
    : '';
  return `${base}|pv:${prevKey}|ov:${includePreviewOverlay || rawMask.previewOverlay ? 1 : 0}`;
}

// Cache committed Float32Array mask buffers so active live brush drags do NOT re-rasterize history strokes
const committedBufferCache = new Map<
  string,
  { width: number; height: number; byteLength: number; data: Float32Array }
>();
const MAX_BUFFER_CACHE_ENTRIES = 16;
const MAX_BUFFER_CACHE_BYTES = 48 * 1024 * 1024;
let committedBufferCacheBytes = 0;

export function clearMaskBufferCache(): void {
  committedBufferCache.clear();
  committedBufferCacheBytes = 0;
}

function getCachedCommittedBuffer(key: string): Float32Array | null {
  const entry = committedBufferCache.get(key);
  if (!entry) return null;
  // Refresh LRU order
  committedBufferCache.delete(key);
  committedBufferCache.set(key, entry);
  return entry.data;
}

function setCachedCommittedBuffer(
  key: string,
  width: number,
  height: number,
  data: Float32Array
): void {
  const byteLength = data.byteLength;
  const existing = committedBufferCache.get(key);
  if (existing) {
    committedBufferCacheBytes = Math.max(0, committedBufferCacheBytes - existing.byteLength);
    committedBufferCache.delete(key);
  }
  while (
    committedBufferCache.size > 0 &&
    (committedBufferCache.size >= MAX_BUFFER_CACHE_ENTRIES ||
      committedBufferCacheBytes + byteLength > MAX_BUFFER_CACHE_BYTES)
  ) {
    const oldestKey = committedBufferCache.keys().next().value;
    if (oldestKey === undefined) break;
    const oldest = committedBufferCache.get(oldestKey);
    if (oldest) {
      committedBufferCacheBytes = Math.max(0, committedBufferCacheBytes - oldest.byteLength);
    }
    committedBufferCache.delete(oldestKey);
  }
  if (byteLength <= MAX_BUFFER_CACHE_BYTES) {
    committedBufferCache.set(key, { width, height, byteLength, data });
    committedBufferCacheBytes += byteLength;
  }
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function fillBaseShapeBuffer(
  buf: Float32Array,
  totalW: number,
  totalH: number,
  ownerW: number,
  ownerH: number,
  margin: number,
  mask: ElementMaskData
): void {
  if (mask.shape === 'brush') {
    const baseVal = mask.baseFill === 'black' ? 0 : 1;
    buf.fill(baseVal);
    return;
  }

  // Outside shape is hidden (0), inside shape is revealed (1) before optional inversion
  buf.fill(0);
  const bx = margin + (mask.bounds ? mask.bounds.x * ownerW : 0);
  const by = margin + (mask.bounds ? mask.bounds.y * ownerH : 0);
  const bw = Math.max(1, mask.bounds ? mask.bounds.width * ownerW : ownerW);
  const bh = Math.max(1, mask.bounds ? mask.bounds.height * ownerH : ownerH);

  const x0 = Math.max(0, Math.floor(bx) - 1);
  const y0 = Math.max(0, Math.floor(by) - 1);
  const x1 = Math.min(totalW - 1, Math.ceil(bx + bw) + 1);
  const y1 = Math.min(totalH - 1, Math.ceil(by + bh) + 1);

  if (mask.shape === 'ellipse') {
    const cx = bx + bw / 2;
    const cy = by + bh / 2;
    const rx = Math.max(0.5, bw / 2);
    const ry = Math.max(0.5, bh / 2);
    const aa = 1 / Math.max(1, Math.min(rx, ry));
    for (let y = y0; y <= y1; y++) {
      const ny = (y + 0.5 - cy) / ry;
      const ny2 = ny * ny;
      const rowOffset = y * totalW;
      for (let x = x0; x <= x1; x++) {
        const nx = (x + 0.5 - cx) / rx;
        const d = Math.sqrt(nx * nx + ny2);
        if (d <= 1 - aa) {
          buf[rowOffset + x] = 1;
        } else if (d < 1 + aa) {
          buf[rowOffset + x] = clamp01((1 + aa - d) / (2 * aa));
        }
      }
    }
    return;
  }

  // Rounded / rectangular shape via SDF for smooth anti-aliasing
  const r = Math.max(0, Math.min(mask.cornerRadius || 0, bw / 2, bh / 2));
  const halfW = bw / 2;
  const halfH = bh / 2;
  const cx = bx + halfW;
  const cy = by + halfH;
  const innerHalfW = Math.max(0, halfW - r);
  const innerHalfH = Math.max(0, halfH - r);

  for (let y = y0; y <= y1; y++) {
    const qy = Math.abs(y + 0.5 - cy) - innerHalfH;
    const rowOffset = y * totalW;
    for (let x = x0; x <= x1; x++) {
      const qx = Math.abs(x + 0.5 - cx) - innerHalfW;
      const ox = Math.max(qx, 0);
      const oy = Math.max(qy, 0);
      const signedDist = Math.hypot(ox, oy) + Math.min(Math.max(qx, qy), 0) - r;
      if (signedDist <= -0.5) {
        buf[rowOffset + x] = 1;
      } else if (signedDist < 0.5) {
        buf[rowOffset + x] = clamp01(0.5 - signedDist);
      }
    }
  }
}

/**
 * Zero-accumulation segment-capsule distance rasterizer.
 * Evaluates minimum distance to the entire stroke polyline per pixel once,
 * then blends directly toward Target Visibility Opacity:
 *   maskVal = maskVal * (1 - w) + target * w
 */
function applyStrokeZeroAccumulation(
  buf: Float32Array,
  totalW: number,
  totalH: number,
  ownerW: number,
  ownerH: number,
  margin: number,
  stroke: LayerMaskStroke,
  inverted: boolean
): void {
  const rawPts = stroke.points;
  if (!rawPts || rawPts.length === 0) return;

  const pxPts = rawPts.map((pt) => ({
    x: margin + pt.x * ownerW,
    y: margin + pt.y * ownerH,
  }));

  const scaleFactor =
    stroke.refWidth && stroke.refHeight && stroke.refWidth > 0 && stroke.refHeight > 0
      ? Math.sqrt((ownerW / stroke.refWidth) * (ownerH / stroke.refHeight))
      : 1;
  const radius = Math.max(1, (stroke.size / 2) * scaleFactor);
  const radiusSq = radius * radius;
  const hardness = clamp01(stroke.hardness);
  const innerR = radius * Math.min(0.999, hardness);
  const innerRSq = innerR * innerR;
  const featherSpan = Math.max(1e-4, radius - innerR);

  // Target visibility in pre-inversion buffer space so painting with target opacity
  // always yields the exact requested on-screen visibility regardless of invert toggle.
  const rawTarget = clamp01(stroke.opacity);
  const target = inverted ? 1 - rawTarget : rawTarget;

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of pxPts) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }

  const pad = Math.ceil(radius) + 2;
  const x0 = Math.max(0, Math.floor(minX - pad));
  const y0 = Math.max(0, Math.floor(minY - pad));
  const x1 = Math.min(totalW - 1, Math.ceil(maxX + pad));
  const y1 = Math.min(totalH - 1, Math.ceil(maxY + pad));
  if (x1 < x0 || y1 < y0) return;

  // Precompute segment deltas for tight inner loop
  const segCount = Math.max(0, pxPts.length - 1);
  const segs: Array<{
    ax: number;
    ay: number;
    dx: number;
    dy: number;
    invLenSq: number;
  }> = [];
  for (let i = 0; i < segCount; i++) {
    const a = pxPts[i];
    const b = pxPts[i + 1];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const lenSq = dx * dx + dy * dy;
    segs.push({
      ax: a.x,
      ay: a.y,
      dx,
      dy,
      invLenSq: lenSq > 1e-6 ? 1 / lenSq : 0,
    });
  }

  const p0 = pxPts[0];

  for (let y = y0; y <= y1; y++) {
    const cy = y + 0.5;
    const rowOffset = y * totalW;
    for (let x = x0; x <= x1; x++) {
      const cx = x + 0.5;
      let minDistSq: number;

      if (segs.length === 0) {
        const dx = cx - p0.x;
        const dy = cy - p0.y;
        minDistSq = dx * dx + dy * dy;
      } else {
        minDistSq = Infinity;
        for (let s = 0; s < segs.length; s++) {
          const seg = segs[s];
          let px = seg.ax;
          let py = seg.ay;
          if (seg.invLenSq > 0) {
            let u = ((cx - seg.ax) * seg.dx + (cy - seg.ay) * seg.dy) * seg.invLenSq;
            if (u < 0) u = 0;
            else if (u > 1) u = 1;
            px += u * seg.dx;
            py += u * seg.dy;
          }
          const ddx = cx - px;
          const ddy = cy - py;
          const dSq = ddx * ddx + ddy * ddy;
          if (dSq < minDistSq) {
            minDistSq = dSq;
          }
        }
      }

      if (minDistSq >= radiusSq) continue;

      let w: number;
      if (minDistSq <= innerRSq) {
        w = 1;
      } else {
        const dist = Math.sqrt(minDistSq);
        const t = clamp01((dist - innerR) / featherSpan);
        w = 1 - t * t * (3 - 2 * t);
      }

      const idx = rowOffset + x;
      buf[idx] = buf[idx] * (1 - w) + target * w;
    }
  }
}

export interface RenderedMaskCanvases {
  alphaMaskCanvas: HTMLCanvasElement;
  previewOverlayCanvas: HTMLCanvasElement | null;
  totalWidth: number;
  totalHeight: number;
  margin: number;
}

function ensureCanvas(
  existing: HTMLCanvasElement | undefined,
  w: number,
  h: number
): HTMLCanvasElement {
  if (existing) {
    if (existing.width !== w) existing.width = w;
    if (existing.height !== h) existing.height = h;
    return existing;
  }
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

/**
 * Generates a PixiJS v8 AlphaMask-compatible red-channel canvas (white=revealed, black=hidden, opaque alpha=255)
 * and an optional ruby-lith overlay canvas for live non-destructive mask editing.
 */
export function renderElementMaskToCanvases(params: {
  mask: ElementMaskData;
  ownerWidth: number;
  ownerHeight: number;
  margin: number;
  activePreviewStroke?: LayerMaskStroke | null;
  includePreviewOverlay?: boolean;
  existingMaskCanvas?: HTMLCanvasElement;
  existingPreviewCanvas?: HTMLCanvasElement;
}): RenderedMaskCanvases {
  const mask = normalizeElementMask(params.mask)!;
  const ownerW = Math.max(1, Math.round(params.ownerWidth));
  const ownerH = Math.max(1, Math.round(params.ownerHeight));
  const margin = Math.max(0, Math.round(params.margin));
  const totalW = Math.max(8, ownerW + margin * 2);
  const totalH = Math.max(8, ownerH + margin * 2);

  const committedKey = getElementMaskCommittedSignature(mask, ownerW, ownerH, margin);
  let committedBuf = getCachedCommittedBuffer(committedKey);
  if (!committedBuf || committedBuf.length !== totalW * totalH) {
    committedBuf = new Float32Array(totalW * totalH);
    fillBaseShapeBuffer(committedBuf, totalW, totalH, ownerW, ownerH, margin, mask);
    for (const stroke of mask.strokes) {
      applyStrokeZeroAccumulation(
        committedBuf,
        totalW,
        totalH,
        ownerW,
        ownerH,
        margin,
        stroke,
        mask.inverted
      );
    }
    setCachedCommittedBuffer(committedKey, totalW, totalH, committedBuf);
  }

  let workingBuf = committedBuf;
  if (params.activePreviewStroke && params.activePreviewStroke.points.length > 0) {
    workingBuf = new Float32Array(committedBuf);
    applyStrokeZeroAccumulation(
      workingBuf,
      totalW,
      totalH,
      ownerW,
      ownerH,
      margin,
      params.activePreviewStroke,
      mask.inverted
    );
  }

  const maskCanvas = ensureCanvas(params.existingMaskCanvas, totalW, totalH);
  const ctx = maskCanvas.getContext('2d')!;
  const imgData = ctx.createImageData(totalW, totalH);
  const d = imgData.data;

  const needPreview = Boolean(params.includePreviewOverlay || mask.previewOverlay);
  let previewCanvas: HTMLCanvasElement | null = null;
  let prevImgData: ImageData | null = null;
  let pd: Uint8ClampedArray | null = null;
  if (needPreview) {
    previewCanvas = ensureCanvas(params.existingPreviewCanvas, totalW, totalH);
    const pCtx = previewCanvas.getContext('2d')!;
    prevImgData = pCtx.createImageData(totalW, totalH);
    pd = prevImgData.data;
  }

  const len = workingBuf.length;
  const inverted = mask.inverted;
  for (let i = 0; i < len; i++) {
    const vis = inverted ? 1 - workingBuf[i] : workingBuf[i];
    const byteVal = Math.max(0, Math.min(255, Math.round(vis * 255)));
    const p = i * 4;
    d[p] = byteVal;
    d[p + 1] = byteVal;
    d[p + 2] = byteVal;
    d[p + 3] = 255;

    if (pd) {
      const hiddenRatio = 1 - vis;
      pd[p] = 239;
      pd[p + 1] = 68;
      pd[p + 2] = 68;
      pd[p + 3] = Math.max(0, Math.min(255, Math.round(hiddenRatio * 115)));
    }
  }

  ctx.putImageData(imgData, 0, 0);
  if (previewCanvas && prevImgData) {
    previewCanvas.getContext('2d')!.putImageData(prevImgData, 0, 0);
  }

  return {
    alphaMaskCanvas: maskCanvas,
    previewOverlayCanvas: previewCanvas,
    totalWidth: totalW,
    totalHeight: totalH,
    margin,
  };
}
