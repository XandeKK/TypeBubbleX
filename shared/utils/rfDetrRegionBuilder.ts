import type { TextRegionClass } from '../constants/domain.ts';
import type { AssociatedTextDetection, OuterBoundingBox } from '../types/phase5.ts';

/**
 * Pure, deterministic RF-DETR Seg 2XL validation, bubble-first Translation region construction,
 * text-to-bubble spatial association, and deduplication utilities.
 *
 * Class mapping for Koharu RF-DETR Seg 2XL:
 *   0 = text
 *   1 = onomatopoeia
 *   2 = bubble
 *   3 = panel
 */

export interface RfDetrRawDetectionInput {
  id?: string | null;
  classId: number;
  className: string;
  confidence: number;
  x: number;
  y: number;
  width: number;
  height: number;
  polygon?: Array<{ x: number; y: number }> | null;
}

export interface ValidatedRfDetrDetection {
  id: string | null;
  classId: number;
  className: 'text' | 'onomatopoeia' | 'bubble' | 'panel';
  confidence: number;
  x: number;
  y: number;
  width: number;
  height: number;
  polygon: Array<{ x: number; y: number }> | null;
}

export interface RfDetrValidationResult {
  valid: boolean;
  error?: string;
  detections: ValidatedRfDetrDetection[];
}

export interface RfDetrRegionCandidate {
  regionClass: TextRegionClass;
  x: number;
  y: number;
  width: number;
  height: number;
  confidence: number;
  outerBbox: OuterBoundingBox | null;
  segmentation: Array<{ x: number; y: number }> | null;
  associatedTextDetections: AssociatedTextDetection[];
  sourceDetectionId: string | null;
}

export interface BoxLike {
  x: number;
  y: number;
  width: number;
  height: number;
}

const VALID_RFDETR_CLASS_BY_ID: Record<number, 'text' | 'onomatopoeia' | 'bubble' | 'panel'> = {
  0: 'text',
  1: 'onomatopoeia',
  2: 'bubble',
  3: 'panel',
};

const VALID_RFDETR_CLASS_ID_BY_NAME: Record<string, number> = {
  text: 0,
  onomatopoeia: 1,
  bubble: 2,
  panel: 3,
};

function roundCoord(value: number): number {
  return Math.round(value * 100) / 100;
}

export function computeIntersectionArea(a: BoxLike, b: BoxLike): number {
  const x1 = Math.max(a.x, b.x);
  const y1 = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.width, b.x + b.width);
  const y2 = Math.min(a.y + a.height, b.y + b.height);
  if (x2 <= x1 || y2 <= y1) return 0;
  return (x2 - x1) * (y2 - y1);
}

export function computeBoxIoU(a: BoxLike, b: BoxLike): number {
  const inter = computeIntersectionArea(a, b);
  if (inter <= 0) return 0;
  const areaA = Math.max(1e-6, a.width * a.height);
  const areaB = Math.max(1e-6, b.width * b.height);
  return inter / Math.max(1e-6, areaA + areaB - inter);
}

export function computeContainmentRatio(inner: BoxLike, outer: BoxLike): number {
  const innerArea = inner.width * inner.height;
  if (innerArea <= 0) return 0;
  return computeIntersectionArea(inner, outer) / innerArea;
}

export function isCenterInsideBox(inner: BoxLike, outer: BoxLike): boolean {
  const cx = inner.x + inner.width / 2;
  const cy = inner.y + inner.height / 2;
  return (
    cx >= outer.x &&
    cx <= outer.x + outer.width &&
    cy >= outer.y &&
    cy <= outer.y + outer.height
  );
}

/**
 * Validates raw RF-DETR inference detections strictly before any persistence or insertion.
 * Rejects malformed, partial, NaN, negative-dimension, or invalid-class detection payloads
 * so failed or corrupt inference outputs are never inserted into the workspace.
 */
export function validateRfDetrDetectionBatch(
  rawDetections: unknown,
  imageWidth: number,
  imageHeight: number
): RfDetrValidationResult {
  if (!Number.isFinite(imageWidth) || !Number.isFinite(imageHeight) || imageWidth <= 0 || imageHeight <= 0) {
    return {
      valid: false,
      error: `Invalid image dimensions (${imageWidth}x${imageHeight}) for RF-DETR detection validation.`,
      detections: [],
    };
  }

  if (!Array.isArray(rawDetections)) {
    return {
      valid: false,
      error: 'RF-DETR detection output is malformed: expected an array of detections.',
      detections: [],
    };
  }

  const validated: ValidatedRfDetrDetection[] = [];

  for (let i = 0; i < rawDetections.length; i++) {
    const raw = rawDetections[i] as Partial<RfDetrRawDetectionInput> | null | undefined;
    if (!raw || typeof raw !== 'object') {
      return {
        valid: false,
        error: `RF-DETR detection #${i} is null or malformed.`,
        detections: [],
      };
    }

    if (
      typeof raw.x !== 'number' ||
      typeof raw.y !== 'number' ||
      typeof raw.width !== 'number' ||
      typeof raw.height !== 'number' ||
      !Number.isFinite(raw.x) ||
      !Number.isFinite(raw.y) ||
      !Number.isFinite(raw.width) ||
      !Number.isFinite(raw.height)
    ) {
      return {
        valid: false,
        error: `RF-DETR detection #${i} has non-finite bounding box coordinates.`,
        detections: [],
      };
    }

    if (raw.width <= 0 || raw.height <= 0) {
      return {
        valid: false,
        error: `RF-DETR detection #${i} has non-positive dimensions (${raw.width}x${raw.height}).`,
        detections: [],
      };
    }

    if (
      typeof raw.confidence !== 'number' ||
      !Number.isFinite(raw.confidence) ||
      raw.confidence < 0 ||
      raw.confidence > 1.0001
    ) {
      return {
        valid: false,
        error: `RF-DETR detection #${i} has invalid confidence score (${String(raw.confidence)}).`,
        detections: [],
      };
    }

    let resolvedClassId = raw.classId;
    if (
      typeof resolvedClassId !== 'number' ||
      !Number.isInteger(resolvedClassId) ||
      !(resolvedClassId in VALID_RFDETR_CLASS_BY_ID)
    ) {
      const normalizedName = typeof raw.className === 'string' ? raw.className.trim().toLowerCase() : '';
      if (normalizedName in VALID_RFDETR_CLASS_ID_BY_NAME) {
        resolvedClassId = VALID_RFDETR_CLASS_ID_BY_NAME[normalizedName];
      } else {
        return {
          valid: false,
          error: `RF-DETR detection #${i} has unsupported class (${String(raw.classId)} / ${String(raw.className)}).`,
          detections: [],
        };
      }
    }

    const resolvedClassName = VALID_RFDETR_CLASS_BY_ID[resolvedClassId];

    // Clamp gently to original image pixel bounds without distorting valid boxes
    const x1 = Math.max(0, Math.min(imageWidth, raw.x));
    const y1 = Math.max(0, Math.min(imageHeight, raw.y));
    const x2 = Math.max(0, Math.min(imageWidth, raw.x + raw.width));
    const y2 = Math.max(0, Math.min(imageHeight, raw.y + raw.height));
    const clampedW = x2 - x1;
    const clampedH = y2 - y1;

    // Skip degenerate sub-4px boxes after clamping (e.g. off-edge slivers)
    if (clampedW < 4 || clampedH < 4) {
      continue;
    }

    let cleanPolygon: Array<{ x: number; y: number }> | null = null;
    if (Array.isArray(raw.polygon)) {
      const validPts: Array<{ x: number; y: number }> = [];
      for (const pt of raw.polygon) {
        if (
          pt &&
          typeof pt.x === 'number' &&
          typeof pt.y === 'number' &&
          Number.isFinite(pt.x) &&
          Number.isFinite(pt.y)
        ) {
          validPts.push({
            x: roundCoord(Math.max(0, Math.min(imageWidth, pt.x))),
            y: roundCoord(Math.max(0, Math.min(imageHeight, pt.y))),
          });
        }
      }
      if (validPts.length >= 3) {
        cleanPolygon = validPts;
      }
    }

    validated.push({
      id: typeof raw.id === 'string' && raw.id.trim().length > 0 ? raw.id : null,
      classId: resolvedClassId,
      className: resolvedClassName,
      confidence: Math.max(0, Math.min(1, raw.confidence)),
      x: roundCoord(x1),
      y: roundCoord(y1),
      width: roundCoord(clampedW),
      height: roundCoord(clampedH),
      polygon: cleanPolygon,
    });
  }

  return {
    valid: true,
    detections: validated,
  };
}

/**
 * Determines whether a candidate bubble/region box duplicates an existing region on the page.
 * Used both for Cleaning auto-insertion and Translation region deduplication.
 */
export function isDuplicateRegionBox(
  candidate: BoxLike & { sourceDetectionId?: string | null },
  existing: BoxLike & { source_detection_id?: string | null }
): boolean {
  if (
    candidate.sourceDetectionId &&
    existing.source_detection_id &&
    candidate.sourceDetectionId === existing.source_detection_id
  ) {
    return true;
  }

  const iou = computeBoxIoU(candidate, existing);
  if (iou >= 0.55) {
    return true;
  }

  const areaCandidate = Math.max(1e-6, candidate.width * candidate.height);
  const areaExisting = Math.max(1e-6, existing.width * existing.height);
  const inter = computeIntersectionArea(candidate, existing);
  const minAreaRatio = inter / Math.min(areaCandidate, areaExisting);
  if (
    minAreaRatio >= 0.72 &&
    (isCenterInsideBox(candidate, existing) || isCenterInsideBox(existing, candidate))
  ) {
    return true;
  }

  return false;
}

function deduplicateBubbles(bubbles: ValidatedRfDetrDetection[]): ValidatedRfDetrDetection[] {
  const sorted = [...bubbles].sort((a, b) => b.confidence - a.confidence);
  const kept: ValidatedRfDetrDetection[] = [];
  for (const bubble of sorted) {
    const dup = kept.some((k) => computeBoxIoU(bubble, k) >= 0.82);
    if (!dup) {
      kept.push(bubble);
    }
  }
  return kept;
}

function findEnclosingBubbleIndex(
  det: ValidatedRfDetrDetection,
  bubbles: ValidatedRfDetrDetection[],
  minContainmentRatio: number,
  requireCenterInside: boolean
): number {
  let bestIndex = -1;
  let bestScore = -1;
  let bestBubbleArea = Infinity;

  for (let i = 0; i < bubbles.length; i++) {
    const bubble = bubbles[i];
    const ratio = computeContainmentRatio(det, bubble);
    const centerIn = isCenterInsideBox(det, bubble);

    const matches = requireCenterInside
      ? centerIn && ratio >= minContainmentRatio
      : centerIn || ratio >= minContainmentRatio;

    if (!matches) continue;

    const bubbleArea = bubble.width * bubble.height;
    // Prefer highest containment ratio; when effectively equal, prefer the tighter (smaller) bubble.
    if (
      ratio > bestScore + 0.02 ||
      (Math.abs(ratio - bestScore) <= 0.02 && bubbleArea < bestBubbleArea)
    ) {
      bestIndex = i;
      bestScore = ratio;
      bestBubbleArea = bubbleArea;
    }
  }

  return bestIndex;
}

function toAssociatedMetadata(det: ValidatedRfDetrDetection): AssociatedTextDetection {
  return {
    id: det.id,
    class_id: det.classId,
    class_name: det.className,
    x: det.x,
    y: det.y,
    width: det.width,
    height: det.height,
    confidence: det.confidence,
  };
}

/**
 * Builds speech bubble region candidates from validated RF-DETR detections (class 2 = bubble).
 * Used for automatic RF-DETR bubble insertion during Image Cleaning & Bubble Detection.
 *
 * - Uses the exact class-2 bubble bounding box (x, y, width, height) in image pixels.
 * - Associates enclosed class-0 text (and strictly enclosed class-1) detections as metadata.
 * - Preserves bubbles without detected text as valid speech_bubble regions.
 */
export function buildBubbleRegionsFromRfDetr(
  detections: ValidatedRfDetrDetection[]
): RfDetrRegionCandidate[] {
  const bubbles = deduplicateBubbles(detections.filter((d) => d.classId === 2));
  if (bubbles.length === 0) return [];

  const textDets = detections.filter((d) => d.classId === 0);
  const sfxDets = detections.filter((d) => d.classId === 1);

  const associatedByBubbleIdx: AssociatedTextDetection[][] = bubbles.map(() => []);

  for (const det of textDets) {
    const idx = findEnclosingBubbleIndex(det, bubbles, 0.5, false);
    if (idx >= 0) {
      associatedByBubbleIdx[idx].push(toAssociatedMetadata(det));
    }
  }

  for (const det of sfxDets) {
    const idx = findEnclosingBubbleIndex(det, bubbles, 0.7, true);
    if (idx >= 0) {
      associatedByBubbleIdx[idx].push(toAssociatedMetadata(det));
    }
  }

  return bubbles.map((bubble, idx) => ({
    regionClass: 'speech_bubble',
    x: bubble.x,
    y: bubble.y,
    width: bubble.width,
    height: bubble.height,
    confidence: bubble.confidence,
    outerBbox: {
      x: bubble.x,
      y: bubble.y,
      width: bubble.width,
      height: bubble.height,
      confidence: bubble.confidence,
    },
    segmentation: bubble.polygon,
    associatedTextDetections: associatedByBubbleIdx[idx],
    sourceDetectionId: bubble.id,
  }));
}

/**
 * Builds Translation "Detect Text Regions" candidates from validated RF-DETR Seg 2XL detections:
 *
 * 1. Speech/thought bubbles (class 2):
 *    - ALWAYS use the complete class-2 `bubble` bounding box as the region boundary (x, y, width, height).
 *    - NEVER use inner class-0 `text` or class-1 `onomatopoeia` bounding boxes as speech bubble regions.
 *    - Multiple text detections inside one bubble collapse into ONE `speech_bubble` region with all
 *      enclosed detections recorded in `associatedTextDetections`.
 *    - Bubbles with NO detected text inside are still emitted as valid `speech_bubble` regions for OCR.
 * 2. Standalone text outside bubbles:
 *    - Class-0 (`text`) detections NOT enclosed by any bubble are preserved as `text_outside_bubble`.
 *    - Class-1 (`onomatopoeia`) detections NOT strictly enclosed by any bubble are preserved as `sfx`.
 * 3. Fallback when no bubbles are detected on the page:
 *    - All class-0 and class-1 detections are preserved as standalone regions without discarding text.
 * 4. Panel detections (class 3) are excluded from Translation text regions.
 */
export function buildTranslationRegionsFromRfDetr(
  detections: ValidatedRfDetrDetection[]
): RfDetrRegionCandidate[] {
  const bubbles = deduplicateBubbles(detections.filter((d) => d.classId === 2));
  const textDets = detections.filter((d) => d.classId === 0);
  const sfxDets = detections.filter((d) => d.classId === 1);

  const associatedByBubbleIdx: AssociatedTextDetection[][] = bubbles.map(() => []);
  const unassociatedTexts: ValidatedRfDetrDetection[] = [];
  const unassociatedSfx: ValidatedRfDetrDetection[] = [];

  for (const det of textDets) {
    const bubbleIdx = bubbles.length > 0 ? findEnclosingBubbleIndex(det, bubbles, 0.5, false) : -1;
    if (bubbleIdx >= 0) {
      associatedByBubbleIdx[bubbleIdx].push(toAssociatedMetadata(det));
    } else {
      unassociatedTexts.push(det);
    }
  }

  for (const det of sfxDets) {
    const bubbleIdx = bubbles.length > 0 ? findEnclosingBubbleIndex(det, bubbles, 0.7, true) : -1;
    if (bubbleIdx >= 0) {
      associatedByBubbleIdx[bubbleIdx].push(toAssociatedMetadata(det));
    } else {
      unassociatedSfx.push(det);
    }
  }

  const results: RfDetrRegionCandidate[] = [];

  // 1. One region per unique class-2 speech bubble (using complete bubble bounding box)
  bubbles.forEach((bubble, idx) => {
    results.push({
      regionClass: 'speech_bubble',
      x: bubble.x,
      y: bubble.y,
      width: bubble.width,
      height: bubble.height,
      confidence: bubble.confidence,
      outerBbox: {
        x: bubble.x,
        y: bubble.y,
        width: bubble.width,
        height: bubble.height,
        confidence: bubble.confidence,
      },
      segmentation: bubble.polygon,
      associatedTextDetections: associatedByBubbleIdx[idx],
      sourceDetectionId: bubble.id,
    });
  });

  // 2. Standalone text outside bubbles (class 0)
  const sortedStandaloneTexts = [...unassociatedTexts].sort((a, b) => b.confidence - a.confidence);
  for (const det of sortedStandaloneTexts) {
    const isDup = results.some((existing) => computeBoxIoU(det, existing) >= 0.75);
    if (isDup) continue;

    results.push({
      regionClass: 'text_outside_bubble',
      x: det.x,
      y: det.y,
      width: det.width,
      height: det.height,
      confidence: det.confidence,
      outerBbox: null,
      segmentation: det.polygon,
      associatedTextDetections: [],
      sourceDetectionId: det.id,
    });
  }

  // 3. Standalone onomatopoeia / SFX outside bubbles (class 1)
  const sortedStandaloneSfx = [...unassociatedSfx].sort((a, b) => b.confidence - a.confidence);
  for (const det of sortedStandaloneSfx) {
    const isDup = results.some((existing) => computeBoxIoU(det, existing) >= 0.75);
    if (isDup) continue;

    results.push({
      regionClass: 'sfx',
      x: det.x,
      y: det.y,
      width: det.width,
      height: det.height,
      confidence: det.confidence,
      outerBbox: null,
      segmentation: det.polygon,
      associatedTextDetections: [],
      sourceDetectionId: det.id,
    });
  }

  return results;
}
