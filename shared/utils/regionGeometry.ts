export interface Point2D {
  x: number;
  y: number;
}

export interface OrientedRegionBox {
  x: number;
  y: number;
  width: number;
  height: number;
  rotation?: number;
}

export type RegionResizeHandle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';

export interface CenteredCropPlan {
  isRotated: boolean;
  rotation: number;
  effectivePaddingPx: number;
  originCenterX: number;
  originCenterY: number;
  cropWidth: number;
  cropHeight: number;
  desiredLeft: number;
  desiredTop: number;
  /** Clamped extract box inside [0, imgW] x [0, imgH] */
  extractLeft: number;
  extractTop: number;
  extractWidth: number;
  extractHeight: number;
  /** White border extensions needed if centered box extends past page bounds */
  extendTop: number;
  extendBottom: number;
  extendLeft: number;
  extendRight: number;
  /** For rotated crops: centered square patch radius around (originCenterX, originCenterY) */
  patchHalfSpan: number;
}

function roundTo2(value: number): number {
  const r = Math.round(value * 100) / 100;
  return Object.is(r, -0) ? 0 : r;
}

/**
 * Normalizes any degree angle into (-180, 180] rounded to 0.1 degree precision.
 */
export function normalizeRotationDegrees(angleDeg: number): number {
  if (!Number.isFinite(angleDeg)) return 0;
  let norm = ((angleDeg + 180) % 360 + 360) % 360 - 180;
  if (norm <= -180) norm += 360;
  const rounded = Math.round(norm * 10) / 10;
  if (Math.abs(rounded) < 0.05 || Math.abs(rounded - 360) < 0.05) return 0;
  if (rounded <= -180) return 180;
  return Object.is(rounded, -0) ? 0 : rounded;
}

export function getRegionCenter(region: OrientedRegionBox): Point2D {
  return {
    x: region.x + region.width / 2,
    y: region.y + region.height / 2,
  };
}

/**
 * Clockwise 2D rotation in Y-down image coordinates around `origin`.
 */
export function rotatePoint2D(point: Point2D, origin: Point2D, angleDeg: number): Point2D {
  const rad = (angleDeg * Math.PI) / 180;
  if (Math.abs(rad) < 1e-9) {
    return { x: point.x, y: point.y };
  }
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const dx = point.x - origin.x;
  const dy = point.y - origin.y;
  return {
    x: origin.x + dx * cos - dy * sin,
    y: origin.y + dx * sin + dy * cos,
  };
}

/**
 * Returns the 4 rotated corners [TL, TR, BR, BL] in page pixel coordinates.
 */
export function getRotatedRegionCorners(
  region: OrientedRegionBox
): [Point2D, Point2D, Point2D, Point2D] {
  const center = getRegionCenter(region);
  const rot = region.rotation ?? 0;
  const tl = rotatePoint2D({ x: region.x, y: region.y }, center, rot);
  const tr = rotatePoint2D({ x: region.x + region.width, y: region.y }, center, rot);
  const br = rotatePoint2D(
    { x: region.x + region.width, y: region.y + region.height },
    center,
    rot
  );
  const bl = rotatePoint2D({ x: region.x, y: region.y + region.height }, center, rot);
  return [tl, tr, br, bl];
}

export function getRotatedRegionAabb(region: OrientedRegionBox): {
  x: number;
  y: number;
  width: number;
  height: number;
} {
  const corners = getRotatedRegionCorners(region);
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const c of corners) {
    if (c.x < minX) minX = c.x;
    if (c.y < minY) minY = c.y;
    if (c.x > maxX) maxX = c.x;
    if (c.y > maxY) maxY = c.y;
  }
  return {
    x: minX,
    y: minY,
    width: Math.max(1, maxX - minX),
    height: Math.max(1, maxY - minY),
  };
}

export function pointInRotatedRegion(pt: Point2D, region: OrientedRegionBox): boolean {
  const center = getRegionCenter(region);
  const local = rotatePoint2D(pt, center, -(region.rotation ?? 0));
  return (
    local.x >= region.x &&
    local.x <= region.x + region.width &&
    local.y >= region.y &&
    local.y <= region.y + region.height
  );
}

/**
 * Clamps region geometry while preserving center-based rotation without drift.
 * Unrotated boxes stay inside [0, pageWidth] x [0, pageHeight].
 * Rotated boxes keep their center inside [0, pageWidth] x [0, pageHeight] so angled corners
 * near page borders never fail or snap uncontrollably.
 */
export function clampRegionGeometry(
  input: OrientedRegionBox,
  pageWidth?: number | null,
  pageHeight?: number | null
): { x: number; y: number; width: number; height: number; rotation: number } {
  const maxW = pageWidth && pageWidth > 0 ? pageWidth : 100000;
  const maxH = pageHeight && pageHeight > 0 ? pageHeight : 100000;
  const rotation = normalizeRotationDegrees(input.rotation ?? 0);

  if (Math.abs(rotation) < 0.05) {
    const x = Math.max(0, Math.min(maxW - 4, Math.round(input.x)));
    const y = Math.max(0, Math.min(maxH - 4, Math.round(input.y)));
    const width = Math.max(4, Math.min(maxW - x, Math.round(input.width)));
    const height = Math.max(4, Math.min(maxH - y, Math.round(input.height)));
    return { x, y, width, height, rotation: 0 };
  }

  const width = Math.max(4, Math.min(maxW, roundTo2(input.width)));
  const height = Math.max(4, Math.min(maxH, roundTo2(input.height)));
  const rawCenterX = input.x + input.width / 2;
  const rawCenterY = input.y + input.height / 2;
  const cx = Math.max(2, Math.min(maxW - 2, rawCenterX));
  const cy = Math.max(2, Math.min(maxH - 2, rawCenterY));

  return {
    x: roundTo2(cx - width / 2),
    y: roundTo2(cy - height / 2),
    width,
    height,
    rotation,
  };
}

/**
 * Computes a drift-free resize for an oriented bounding box around its rotated local axes.
 * The opposite handle/edge stays pinned while center shifts appropriately in rotated page space.
 */
export function resizeRotatedRegion(
  orig: { x: number; y: number; width: number; height: number; rotation: number },
  handle: RegionResizeHandle,
  startPt: Point2D,
  currPt: Point2D,
  limits?: { pageWidth?: number | null; pageHeight?: number | null; minSize?: number }
): { x: number; y: number; width: number; height: number; rotation: number } {
  const minSize = limits?.minSize ?? 8;
  const center0 = getRegionCenter(orig);
  const rot = normalizeRotationDegrees(orig.rotation);
  const localStart = rotatePoint2D(startPt, center0, -rot);
  const localCurr = rotatePoint2D(currPt, center0, -rot);
  const dlx = localCurr.x - localStart.x;
  const dly = localCurr.y - localStart.y;

  let left = -orig.width / 2;
  let right = orig.width / 2;
  let top = -orig.height / 2;
  let bottom = orig.height / 2;

  if (handle.includes('w')) left = Math.min(right - minSize, left + dlx);
  if (handle.includes('e')) right = Math.max(left + minSize, right + dlx);
  if (handle.includes('n')) top = Math.min(bottom - minSize, top + dly);
  if (handle.includes('s')) bottom = Math.max(top + minSize, bottom + dly);

  const newW = Math.max(minSize, right - left);
  const newH = Math.max(minSize, bottom - top);
  const localMidX = (left + right) / 2;
  const localMidY = (top + bottom) / 2;

  const newCenter = rotatePoint2D(
    { x: center0.x + localMidX, y: center0.y + localMidY },
    center0,
    rot
  );

  return clampRegionGeometry(
    {
      x: newCenter.x - newW / 2,
      y: newCenter.y - newH / 2,
      width: newW,
      height: newH,
      rotation: rot,
    },
    limits?.pageWidth,
    limits?.pageHeight
  );
}

/**
 * Plans a centered extraction & inverse-rotation crop around region center (cx, cy).
 * Adds extra padding for rotated regions so angled glyphs near box edges are never clipped.
 */
export function computeCenteredCropPlan(
  region: OrientedRegionBox,
  paddingPx: number,
  imgW: number,
  imgH: number
): CenteredCropPlan {
  const rotation = normalizeRotationDegrees(region.rotation ?? 0);
  const isRotated = Math.abs(rotation) > 0.05;
  const basePad = Math.max(0, Math.round(paddingPx));
  const effectivePaddingPx = isRotated ? Math.max(basePad, 10) : basePad;

  const cropWidth = Math.max(1, Math.round(region.width + 2 * effectivePaddingPx));
  const cropHeight = Math.max(1, Math.round(region.height + 2 * effectivePaddingPx));
  const originCenterX = Math.round(region.x + region.width / 2);
  const originCenterY = Math.round(region.y + region.height / 2);

  if (!isRotated) {
    const desiredLeft = Math.round(originCenterX - cropWidth / 2);
    const desiredTop = Math.round(originCenterY - cropHeight / 2);
    const desiredRight = desiredLeft + cropWidth;
    const desiredBottom = desiredTop + cropHeight;

    const extractLeft = Math.max(0, Math.min(imgW - 1, desiredLeft));
    const extractTop = Math.max(0, Math.min(imgH - 1, desiredTop));
    const extractRight = Math.max(extractLeft + 1, Math.min(imgW, desiredRight));
    const extractBottom = Math.max(extractTop + 1, Math.min(imgH, desiredBottom));

    return {
      isRotated: false,
      rotation: 0,
      effectivePaddingPx,
      originCenterX,
      originCenterY,
      cropWidth,
      cropHeight,
      desiredLeft,
      desiredTop,
      extractLeft,
      extractTop,
      extractWidth: extractRight - extractLeft,
      extractHeight: extractBottom - extractTop,
      extendTop: Math.max(0, extractTop - desiredTop),
      extendBottom: Math.max(0, desiredBottom - extractBottom),
      extendLeft: Math.max(0, extractLeft - desiredLeft),
      extendRight: Math.max(0, desiredRight - extractRight),
      patchHalfSpan: 0,
    };
  }

  const patchHalfSpan = Math.ceil(Math.hypot(cropWidth, cropHeight) / 2) + 8;
  const desiredLeft = originCenterX - patchHalfSpan;
  const desiredTop = originCenterY - patchHalfSpan;
  const desiredRight = originCenterX + patchHalfSpan;
  const desiredBottom = originCenterY + patchHalfSpan;

  const extractLeft = Math.max(0, Math.min(imgW - 1, desiredLeft));
  const extractTop = Math.max(0, Math.min(imgH - 1, desiredTop));
  const extractRight = Math.max(extractLeft + 1, Math.min(imgW, desiredRight));
  const extractBottom = Math.max(extractTop + 1, Math.min(imgH, desiredBottom));

  return {
    isRotated: true,
    rotation,
    effectivePaddingPx,
    originCenterX,
    originCenterY,
    cropWidth,
    cropHeight,
    desiredLeft: Math.round(originCenterX - cropWidth / 2),
    desiredTop: Math.round(originCenterY - cropHeight / 2),
    extractLeft,
    extractTop,
    extractWidth: extractRight - extractLeft,
    extractHeight: extractBottom - extractTop,
    extendTop: Math.max(0, extractTop - desiredTop),
    extendBottom: Math.max(0, desiredBottom - extractBottom),
    extendLeft: Math.max(0, extractLeft - desiredLeft),
    extendRight: Math.max(0, desiredRight - extractRight),
    patchHalfSpan,
  };
}

/**
 * Inverse-maps a bounding box from (possibly upscaled) OCR input crop coordinates back to
 * original page pixel coordinates (polygon + axis-aligned bounding box).
 */
export function mapCropRectToPagePolygonAndBbox(
  cropRect: { x: number; y: number; width: number; height: number },
  unscaledCropSize: { width: number; height: number },
  preprocessScale: number,
  cropOrigin: {
    originCenterX: number;
    originCenterY: number;
    rotation: number;
  }
): {
  cropBox: { x: number; y: number; width: number; height: number };
  pagePolygon: Point2D[];
  pageBbox: { x: number; y: number; width: number; height: number };
} {
  const safeScale = preprocessScale > 0 && Number.isFinite(preprocessScale) ? preprocessScale : 1;
  const ux = cropRect.x / safeScale;
  const uy = cropRect.y / safeScale;
  const uw = cropRect.width / safeScale;
  const uh = cropRect.height / safeScale;

  const halfCropW = unscaledCropSize.width / 2;
  const halfCropH = unscaledCropSize.height / 2;
  const center: Point2D = {
    x: cropOrigin.originCenterX,
    y: cropOrigin.originCenterY,
  };

  const cropCorners: Point2D[] = [
    { x: ux, y: uy },
    { x: ux + uw, y: uy },
    { x: ux + uw, y: uy + uh },
    { x: ux, y: uy + uh },
  ];

  const pagePolygon = cropCorners.map((pt) => {
    const pageUnrotated: Point2D = {
      x: center.x + (pt.x - halfCropW),
      y: center.y + (pt.y - halfCropH),
    };
    const rotated = rotatePoint2D(pageUnrotated, center, cropOrigin.rotation);
    return {
      x: roundTo2(rotated.x),
      y: roundTo2(rotated.y),
    };
  });

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const pt of pagePolygon) {
    if (pt.x < minX) minX = pt.x;
    if (pt.y < minY) minY = pt.y;
    if (pt.x > maxX) maxX = pt.x;
    if (pt.y > maxY) maxY = pt.y;
  }

  return {
    cropBox: {
      x: roundTo2(ux),
      y: roundTo2(uy),
      width: roundTo2(uw),
      height: roundTo2(uh),
    },
    pagePolygon,
    pageBbox: {
      x: roundTo2(minX),
      y: roundTo2(minY),
      width: roundTo2(Math.max(1, maxX - minX)),
      height: roundTo2(Math.max(1, maxY - minY)),
    },
  };
}
