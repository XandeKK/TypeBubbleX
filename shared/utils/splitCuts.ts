import type { SplitCutLine, SplitSegmentPreview } from '../types/phase6.ts';

function generateId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `cut-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

export function normalizeCutLines(cuts: SplitCutLine[], imageHeight: number): SplitCutLine[] {
  if (imageHeight <= 1) return [];
  const maxY = Math.max(1, Math.floor(imageHeight) - 1);
  const sorted = [...cuts]
    .map((c) => ({
      id: c.id || generateId(),
      y: Math.max(1, Math.min(maxY, Math.round(c.y))),
      locked: Boolean(c.locked),
      manual: Boolean(c.manual),
    }))
    .sort((a, b) => a.y - b.y);

  const deduped: SplitCutLine[] = [];
  for (const cut of sorted) {
    const prev = deduped[deduped.length - 1];
    if (prev && prev.y === cut.y) {
      continue;
    }
    deduped.push(cut);
  }
  return deduped;
}

export function generateAutomaticCuts(
  imageHeight: number,
  targetPageHeight: number,
  finalPageHeight?: number | null
): SplitCutLine[] {
  const safeHeight = Math.max(1, Math.floor(imageHeight));
  const step = Math.max(64, Math.floor(targetPageHeight));
  if (safeHeight <= step && (!finalPageHeight || safeHeight <= finalPageHeight)) {
    return [];
  }

  const cuts: SplitCutLine[] = [];
  const hasCustomFinal =
    finalPageHeight !== undefined &&
    finalPageHeight !== null &&
    Number.isFinite(finalPageHeight) &&
    finalPageHeight >= 64 &&
    finalPageHeight < safeHeight;

  const limitY = hasCustomFinal ? safeHeight - Math.floor(finalPageHeight) : safeHeight;

  let y = step;
  while (y < limitY) {
    cuts.push({
      id: generateId(),
      y,
      locked: false,
      manual: false,
    });
    y += step;
  }

  if (hasCustomFinal && limitY >= 1 && limitY < safeHeight) {
    const last = cuts[cuts.length - 1];
    if (!last || last.y !== limitY) {
      cuts.push({
        id: generateId(),
        y: limitY,
        locked: false,
        manual: false,
      });
    }
  }

  return normalizeCutLines(cuts, safeHeight);
}

export function computeSplitSegments(
  imageWidth: number,
  imageHeight: number,
  rawCuts: SplitCutLine[],
  segmentOrder?: number[]
): SplitSegmentPreview[] {
  const safeWidth = Math.max(1, Math.floor(imageWidth));
  const safeHeight = Math.max(1, Math.floor(imageHeight));
  const cuts = normalizeCutLines(rawCuts, safeHeight);

  const boundaries = [0, ...cuts.map((c) => c.y), safeHeight];
  const naturalSegments: SplitSegmentPreview[] = [];
  for (let i = 0; i < boundaries.length - 1; i++) {
    const yStart = boundaries[i];
    const yEnd = boundaries[i + 1];
    if (yEnd > yStart) {
      naturalSegments.push({
        segmentIndex: i,
        outputOrder: i + 1,
        yStart,
        yEnd,
        width: safeWidth,
        height: yEnd - yStart,
      });
    }
  }

  if (!segmentOrder || segmentOrder.length !== naturalSegments.length) {
    return naturalSegments;
  }

  const seen = new Set<number>();
  const valid = segmentOrder.every((idx) => {
    if (!Number.isInteger(idx) || idx < 0 || idx >= naturalSegments.length || seen.has(idx)) {
      return false;
    }
    seen.add(idx);
    return true;
  });

  if (!valid) {
    return naturalSegments;
  }

  return segmentOrder.map((segIdx, orderIdx) => ({
    ...naturalSegments[segIdx],
    outputOrder: orderIdx + 1,
  }));
}

/**
 * Moves a single cutting line cleanly.
 * When adaptiveSpacing is true, adjusts ONLY the immediate next unlocked cutting line (i + 1)
 * to approximately newY + targetPageHeight while strictly respecting its bounds and never
 * overriding locked lines or cascading unexpectedly across multiple cuts.
 */
export function moveSplitCutLine(
  rawCuts: SplitCutLine[],
  cutId: string,
  requestedY: number,
  imageHeight: number,
  targetPageHeight: number,
  adaptiveSpacing: boolean
): SplitCutLine[] {
  const safeHeight = Math.max(2, Math.floor(imageHeight));
  const cuts = normalizeCutLines(rawCuts, safeHeight).map((c) => ({ ...c }));
  const idx = cuts.findIndex((c) => c.id === cutId);
  if (idx === -1) return cuts;

  const prevY = idx > 0 ? cuts[idx - 1].y : 0;
  const nextCut = idx < cuts.length - 1 ? cuts[idx + 1] : null;
  const minY = prevY + 1;
  const maxAllowedWithoutAdaptive = nextCut ? nextCut.y - 1 : safeHeight - 1;

  // If adaptive spacing can shift the immediate next unlocked line, allow moving past nextCut's old position
  // up to the boundary after nextCut, otherwise clamp strictly before nextCut.
  const canAdaptNext = adaptiveSpacing && nextCut !== null && !nextCut.locked;
  const nextAfterNextY = idx + 2 < cuts.length ? cuts[idx + 2].y : safeHeight;
  const maxY = canAdaptNext
    ? Math.max(minY, nextAfterNextY - 2)
    : Math.max(minY, maxAllowedWithoutAdaptive);

  const clampedY = Math.max(minY, Math.min(maxY, Math.round(requestedY)));
  cuts[idx] = {
    ...cuts[idx],
    y: clampedY,
    manual: true,
  };

  if (canAdaptNext && nextCut) {
    const desiredNextY = clampedY + Math.max(64, Math.round(targetPageHeight));
    const minNextY = clampedY + 1;
    const maxNextY = nextAfterNextY - 1;
    if (maxNextY >= minNextY) {
      cuts[idx + 1] = {
        ...nextCut,
        y: Math.max(minNextY, Math.min(maxNextY, desiredNextY)),
      };
    }
  }

  return normalizeCutLines(cuts, safeHeight);
}

export function addSplitCutLine(
  rawCuts: SplitCutLine[],
  y: number,
  imageHeight: number
): { cuts: SplitCutLine[]; addedId: string | null } {
  const safeHeight = Math.max(2, Math.floor(imageHeight));
  const clampedY = Math.max(1, Math.min(safeHeight - 1, Math.round(y)));
  const existing = normalizeCutLines(rawCuts, safeHeight);
  const duplicate = existing.find((c) => c.y === clampedY);
  if (duplicate) {
    return { cuts: existing, addedId: duplicate.id };
  }
  const newCut: SplitCutLine = {
    id: generateId(),
    y: clampedY,
    locked: false,
    manual: true,
  };
  return {
    cuts: normalizeCutLines([...existing, newCut], safeHeight),
    addedId: newCut.id,
  };
}
