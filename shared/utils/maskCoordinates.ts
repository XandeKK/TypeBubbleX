export interface ImagePoint {
  x: number;
  y: number;
}

export interface MaskBrushStrokePoint {
  x: number;
  y: number;
}

export interface MaskBrushStroke {
  id: string;
  mode: 'add' | 'remove';
  radiusPx: number;
  points: MaskBrushStrokePoint[];
}

export interface ViewportTransform {
  offsetX: number;
  offsetY: number;
  scale: number;
}

/**
 * Converts a pointer position relative to the viewport container into exact original-image pixel coordinates.
 * Works identically at any zoom level or pan offset.
 */
export function screenToImagePoint(
  screenX: number,
  screenY: number,
  viewport: ViewportTransform,
  imageWidth: number,
  imageHeight: number
): ImagePoint {
  const safeScale = Math.max(0.0001, viewport.scale);
  const rawX = (screenX - viewport.offsetX) / safeScale;
  const rawY = (screenY - viewport.offsetY) / safeScale;
  return {
    x: Math.max(0, Math.min(imageWidth, rawX)),
    y: Math.max(0, Math.min(imageHeight, rawY)),
  };
}

/**
 * Converts an original-image pixel coordinate to viewport container screen coordinates.
 */
export function imageToScreenPoint(
  imageX: number,
  imageY: number,
  viewport: ViewportTransform
): ImagePoint {
  return {
    x: imageX * viewport.scale + viewport.offsetX,
    y: imageY * viewport.scale + viewport.offsetY,
  };
}

/**
 * Pure immutable undo/redo history stack for mask editing snapshots or stroke lists.
 */
export interface MaskHistoryState<T> {
  past: T[];
  present: T;
  future: T[];
  maxEntries: number;
}

export function createMaskHistory<T>(initial: T, maxEntries = 40): MaskHistoryState<T> {
  return {
    past: [],
    present: initial,
    future: [],
    maxEntries,
  };
}

export function pushMaskHistory<T>(
  state: MaskHistoryState<T>,
  nextPresent: T
): MaskHistoryState<T> {
  const nextPast = [...state.past, state.present];
  if (nextPast.length > state.maxEntries) {
    nextPast.splice(0, nextPast.length - state.maxEntries);
  }
  return {
    past: nextPast,
    present: nextPresent,
    future: [],
    maxEntries: state.maxEntries,
  };
}

export function undoMaskHistory<T>(state: MaskHistoryState<T>): MaskHistoryState<T> {
  if (state.past.length === 0) return state;
  const previous = state.past[state.past.length - 1];
  return {
    past: state.past.slice(0, -1),
    present: previous,
    future: [state.present, ...state.future],
    maxEntries: state.maxEntries,
  };
}

export function redoMaskHistory<T>(state: MaskHistoryState<T>): MaskHistoryState<T> {
  if (state.future.length === 0) return state;
  const next = state.future[0];
  return {
    past: [...state.past, state.present],
    present: next,
    future: state.future.slice(1),
    maxEntries: state.maxEntries,
  };
}

/**
 * Natural filename matching helper for external clean-page batch imports.
 * Never auto-commits — only suggests associations for user review.
 */
export function suggestExternalCleanPageMatch(
  fileName: string,
  fileIndex: number,
  pages: Array<{ id: string; page_number: number; original_file_name?: string | null }>
): { pageId: string | null; confidence: 'exact_name' | 'page_number' | 'order_fallback' | 'none'; reason: string } {
  if (pages.length === 0) {
    return { pageId: null, confidence: 'none', reason: 'Chapter has no pages' };
  }

  const stripExt = (name: string) => name.replace(/\.[^.]+$/, '').toLowerCase();
  const cleanTokens = (stem: string) =>
    stem
      .replace(/(_cleaned|_clean|-cleaned|-clean|_inpainted|-inpainted|_redraw|-redraw)$/i, '')
      .trim();

  const normalizedIncoming = cleanTokens(stripExt(fileName));

  // 1. Exact stem match against original page filename
  for (const p of pages) {
    if (!p.original_file_name) continue;
    const origStem = stripExt(p.original_file_name);
    if (origStem === normalizedIncoming || origStem === stripExt(fileName)) {
      return {
        pageId: p.id,
        confidence: 'exact_name',
        reason: `Matched original filename (${p.original_file_name})`,
      };
    }
  }

  // 2. Trailing/primary numeric page number match
  const numMatches = normalizedIncoming.match(/\d+/g);
  if (numMatches && numMatches.length > 0) {
    const candidateNum = parseInt(numMatches[numMatches.length - 1], 10);
    const byNum = pages.find((p) => p.page_number === candidateNum);
    if (byNum) {
      return {
        pageId: byNum.id,
        confidence: 'page_number',
        reason: `Matched Page ${byNum.page_number} by filename number`,
      };
    }
  }

  // 3. Order fallback (explicitly marked uncertain for user review)
  if (fileIndex >= 0 && fileIndex < pages.length) {
    return {
      pageId: pages[fileIndex].id,
      confidence: 'order_fallback',
      reason: `Suggested Page ${pages[fileIndex].page_number} by upload order (review required)`,
    };
  }

  return { pageId: null, confidence: 'none', reason: 'No automatic match found — select page manually' };
}
