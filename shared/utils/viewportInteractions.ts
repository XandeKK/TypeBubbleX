export interface ViewportPoint {
  x: number;
  y: number;
}

export interface CursorWheelZoomInput {
  currentZoom: number;
  currentPan: ViewportPoint;
  cursorX: number;
  cursorY: number;
  deltaY: number;
  minZoom?: number;
  maxZoom?: number;
}

export interface CursorWheelZoomResult {
  zoom: number;
  pan: ViewportPoint;
  imageX: number;
  imageY: number;
}

/**
 * Pure cursor-centered zoom calculation for mouse wheel and trackpad gestures.
 *
 * Uses smooth exponential scaling clamped per event so both discrete mouse
 * wheel ticks (~100–120px) and fine high-resolution trackpad deltas feel
 * responsive without jumping, while keeping the image point directly under
 * `(cursorX, cursorY)` anchored in place.
 */
export function computeCursorCenteredWheelZoom(
  input: CursorWheelZoomInput
): CursorWheelZoomResult {
  const {
    currentZoom,
    currentPan,
    cursorX,
    cursorY,
    deltaY,
    minZoom = 0.08,
    maxZoom = 4,
  } = input;

  const safeZoom = Math.max(minZoom, Math.min(maxZoom, currentZoom || 1));
  const imageX = (cursorX - currentPan.x) / safeZoom;
  const imageY = (cursorY - currentPan.y) / safeZoom;

  if (!Number.isFinite(deltaY) || deltaY === 0) {
    return {
      zoom: safeZoom,
      pan: { x: currentPan.x, y: currentPan.y },
      imageX,
      imageY,
    };
  }

  // Clamp extreme delta spikes while keeping trackpad small deltas proportional
  const clampedDelta = Math.max(-180, Math.min(180, deltaY));
  const zoomFactor = Math.exp(-clampedDelta * 0.0014);
  const nextZoom = Math.max(minZoom, Math.min(maxZoom, safeZoom * zoomFactor));

  return {
    zoom: nextZoom,
    pan: {
      x: cursorX - imageX * nextZoom,
      y: cursorY - imageY * nextZoom,
    },
    imageX,
    imageY,
  };
}

/**
 * Determines whether pointer movement from the initial press point has exceeded
 * the drag threshold and should promote a click-or-drag interaction into panning.
 */
export function shouldPromotePointerToPan(
  startX: number,
  startY: number,
  currentX: number,
  currentY: number,
  thresholdPx = 5
): boolean {
  return Math.hypot(currentX - startX, currentY - startY) >= thresholdPx;
}

export interface FitViewportInput {
  viewportWidth: number;
  viewportHeight: number;
  imageWidth: number;
  imageHeight: number;
  paddingPx?: number;
  minZoom?: number;
  maxFitZoom?: number;
}

export interface ViewportTransform {
  zoom: number;
  pan: ViewportPoint;
}

/**
 * Computes a centered fit-to-viewport zoom and pan offset for an image stage.
 */
export function computeFitViewportTransform(input: FitViewportInput): ViewportTransform {
  const {
    viewportWidth,
    viewportHeight,
    imageWidth,
    imageHeight,
    paddingPx = 24,
    minZoom = 0.1,
    maxFitZoom = 1,
  } = input;

  if (viewportWidth <= 0 || viewportHeight <= 0 || imageWidth <= 0 || imageHeight <= 0) {
    return { zoom: 1, pan: { x: 0, y: 0 } };
  }

  const availW = Math.max(40, viewportWidth - paddingPx * 2);
  const availH = Math.max(40, viewportHeight - paddingPx * 2);
  const rawFit = Math.min(availW / imageWidth, availH / imageHeight);
  const zoom = Math.max(minZoom, Math.min(maxFitZoom, rawFit));

  return {
    zoom,
    pan: {
      x: (viewportWidth - imageWidth * zoom) / 2,
      y: (viewportHeight - imageHeight * zoom) / 2,
    },
  };
}

export interface AnchoredZoomInput {
  currentZoom: number;
  currentPan: ViewportPoint;
  targetZoom: number;
  anchorX: number;
  anchorY: number;
  minZoom?: number;
  maxZoom?: number;
}

/**
 * Zooms smoothly to `targetZoom` while keeping the image point at
 * `(anchorX, anchorY)` in viewport coordinates fixed in place.
 */
export function computeAnchoredZoom(input: AnchoredZoomInput): ViewportTransform {
  const {
    currentZoom,
    currentPan,
    targetZoom,
    anchorX,
    anchorY,
    minZoom = 0.1,
    maxZoom = 6,
  } = input;

  const safeCurrent = Math.max(minZoom, Math.min(maxZoom, currentZoom || 1));
  const nextZoom = Math.max(minZoom, Math.min(maxZoom, targetZoom));
  const imageX = (anchorX - currentPan.x) / safeCurrent;
  const imageY = (anchorY - currentPan.y) / safeCurrent;

  return {
    zoom: nextZoom,
    pan: {
      x: anchorX - imageX * nextZoom,
      y: anchorY - imageY * nextZoom,
    },
  };
}

