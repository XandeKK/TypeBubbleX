import type { CleaningPreviewMode } from './cleaningStateHelpers.ts';

export type CleaningMaskTool = 'add' | 'erase' | 'line_add' | 'line_erase' | 'magic_wand' | 'pan';
export type CleaningDetectionTool = 'select' | 'pan';

export type CleaningViewportPointerAction =
  | 'pan'
  | 'magic_wand'
  | 'line'
  | 'brush'
  | 'ignore';

export interface ResolveViewportPointerActionInput {
  viewMode: CleaningPreviewMode;
  brushTool: CleaningMaskTool;
  detectionTool: CleaningDetectionTool;
  button: number;
  isSpacePanning: boolean;
}

/**
 * Deterministically routes a canvas pointer-down event to the active tool's sole intended action.
 * Never triggers zoom or fit-to-screen behavior.
 */
export function resolveCleaningViewportPointerAction(
  input: ResolveViewportPointerActionInput
): CleaningViewportPointerAction {
  const { viewMode, brushTool, detectionTool, button, isSpacePanning } = input;

  // Middle mouse button or temporary Spacebar hold always pans without mutating masks
  if (button === 1 || isSpacePanning) {
    return 'pan';
  }

  // Ignore secondary / right-click / extra buttons
  if (button !== 0) {
    return 'ignore';
  }

  if (viewMode === 'detections') {
    return detectionTool === 'pan' ? 'pan' : 'pan';
  }

  if (viewMode !== 'mask_overlay') {
    return 'pan';
  }

  switch (brushTool) {
    case 'pan':
      return 'pan';
    case 'magic_wand':
      return 'magic_wand';
    case 'line_add':
    case 'line_erase':
      return 'line';
    case 'add':
    case 'erase':
      return 'brush';
    default:
      return 'ignore';
  }
}

/**
 * Returns true only when the circular brush/line cursor overlay should be shown.
 * Magic Wand and Pan use native crosshair / grab cursors and must never show a brush ring.
 */
export function supportsBrushCursorOverlay(
  viewMode: CleaningPreviewMode,
  brushTool: CleaningMaskTool,
  isSpacePanning: boolean
): boolean {
  if (viewMode !== 'mask_overlay' || isSpacePanning) return false;
  return (
    brushTool === 'add' ||
    brushTool === 'erase' ||
    brushTool === 'line_add' ||
    brushTool === 'line_erase'
  );
}

/**
 * Guards automatic initial fit-to-screen so it runs at most ONCE per loaded page image
 * when the viewport first has valid non-zero dimensions.
 *
 * Subsequent viewport resizes (e.g., contextual toolbars, tool switches, sidebar drags,
 * or window resizes) MUST NOT trigger fit-to-screen or alter the user's zoom/pan.
 */
export function shouldPerformInitialViewportFit(params: {
  fittedAssetKey: string | null;
  currentAssetKey: string | null | undefined;
  viewportWidth: number;
  viewportHeight: number;
  imageWidth: number;
  imageHeight: number;
}): boolean {
  const {
    fittedAssetKey,
    currentAssetKey,
    viewportWidth,
    viewportHeight,
    imageWidth,
    imageHeight,
  } = params;

  if (!currentAssetKey) return false;
  if (fittedAssetKey === currentAssetKey) return false;
  if (viewportWidth <= 0 || viewportHeight <= 0) return false;
  if (imageWidth <= 0 || imageHeight <= 0) return false;
  return true;
}

export interface ViewportTransformState {
  zoom: number;
  pan: { x: number; y: number };
}

export interface CleaningToolTransitionState {
  brushTool: CleaningMaskTool;
  interactionMode: 'none' | 'pan' | 'brush' | 'line' | 'pending_detection_click';
  isActivelyPanning: boolean;
  hasLinePreview: boolean;
  hasBrushHover: boolean;
  viewport: ViewportTransformState;
}

/**
 * Pure state transition for switching between Cleaning mask tools.
 * Guarantees:
 * - Cancels any in-flight pointer gesture (`interactionMode` -> `'none'`).
 * - Clears transient tool overlays (`linePreview`, non-brush `brushHover`, `isActivelyPanning`).
 * - Strictly preserves the exact `viewport.zoom` and `viewport.pan` without mutation.
 */
export function applyCleaningToolSwitch(
  state: CleaningToolTransitionState,
  nextTool: CleaningMaskTool
): CleaningToolTransitionState {
  return {
    brushTool: nextTool,
    interactionMode: 'none',
    isActivelyPanning: false,
    hasLinePreview: false,
    hasBrushHover:
      nextTool === 'pan' || nextTool === 'magic_wand' ? false : state.hasBrushHover,
    viewport: {
      zoom: state.viewport.zoom,
      pan: { x: state.viewport.pan.x, y: state.viewport.pan.y },
    },
  };
}
