import fs from 'node:fs';
import sharp from 'sharp';
import {
  DEFAULT_CLEANING_CLASS_SELECTION,
  type CleaningDetectionClass,
  type CleaningDetectionRecord,
  type CleaningSegmentationClassSelection,
} from '../../../shared/types/phase7a.ts';
import { dilateBinaryMaskCircular } from '../../../shared/utils/maskTools.ts';

export { dilateBinaryMaskCircular };

export interface MaskBox {
  id: string;
  className: CleaningDetectionClass;
  x: number;
  y: number;
  width: number;
  height: number;
  confidence: number;
  includedInMask: boolean;
}

export type MaskGenerationDetectionInput = Pick<
  CleaningDetectionRecord,
  | 'id'
  | 'class_name'
  | 'x'
  | 'y'
  | 'width'
  | 'height'
  | 'confidence'
  | 'included_in_mask'
> &
  Partial<
    Pick<
      CleaningDetectionRecord,
      | 'review_status'
      | 'has_mask'
      | 'mask_relative_path'
      | 'mask_bbox_x'
      | 'mask_bbox_y'
      | 'mask_bbox_width'
      | 'mask_bbox_height'
      | 'mask_pixel_count'
    >
  >;

export interface GenerateMaskFromDetectionsOptions {
  width: number;
  height: number;
  detections: MaskGenerationDetectionInput[];
  maskExpansionPx?: number;
  mergeNearbyPx?: number;
  enabledClasses?: CleaningSegmentationClassSelection;
  selectedDetectionIds?: string[];
  /**
   * Resolves a stored `mask_relative_path` (for an unexpanded per-instance binary PNG)
   * to a safe absolute file path inside project storage.
   */
  resolveInstanceMaskPath?: (relativePath: string) => string;
  /**
   * Safety guard: `bubble` and `panel` class detections are NEVER automatically masked
   * unless explicitly enabled via `enabledClasses` or selected in `selectedDetectionIds`
   * with `allowExplicitBubbleIds: true`.
   */
  allowExplicitBubbleIds?: boolean;
}

export interface GeneratedMaskResult {
  maskPngBuffer: Buffer;
  width: number;
  height: number;
  maskedPixelCount: number;
  maskedCoverageRatio: number;
  includedDetectionIds: string[];
  usedSegmentationMaskCount: number;
  usedBoxFallbackCount: number;
  excludedBubbleCount: number;
  excludedPanelCount: number;
  excludedOnomatopoeiaCount: number;
  mergedBoxCount: number;
  warnings: string[];
}

interface Rect {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

/**
 * Maps any detection class (both RF-DETR Seg 2XL and legacy RT-DETR-v2) to the
 * 4 user-facing toggle groups (`text`, `onomatopoeia`, `bubble`, `panel`).
 */
export function resolveClassSelectionGroup(
  className: CleaningDetectionClass
): keyof CleaningSegmentationClassSelection {
  switch (className) {
    case 'text':
    case 'text_bubble':
    case 'text_free':
      return 'text';
    case 'onomatopoeia':
      return 'onomatopoeia';
    case 'bubble':
      return 'bubble';
    case 'panel':
      return 'panel';
  }
}

/**
 * Returns true if automatic text mask expansion (`maskExpansionPx`) should be
 * applied to this class. `bubble` and `panel` are excluded from automatic text
 * dilation so enabling them never unexpectedly spills outside outlines/borders.
 */
export function isTextExpansionClass(className: CleaningDetectionClass): boolean {
  return (
    className === 'text' ||
    className === 'onomatopoeia' ||
    className === 'text_bubble' ||
    className === 'text_free'
  );
}

/**
 * Re-exported from shared/utils/maskTools.ts for deterministic parity between
 * backend circular mask dilation and frontend Magic Wand selection expansion.
 */

/**
 * Merges nearby or overlapping text boxes within `mergeGapPx` (used only for legacy
 * bounding-box-only RT-DETR-v2 detections where no instance segmentation mask exists).
 */
export function mergeNearbyRects(rects: Rect[], mergeGapPx: number): Rect[] {
  if (rects.length <= 1 || mergeGapPx <= 0) {
    return rects.map((r) => ({ ...r }));
  }

  let current = rects.map((r) => ({ ...r }));
  let mergedAny = true;

  while (mergedAny) {
    mergedAny = false;
    const next: Rect[] = [];
    const used = new Array<boolean>(current.length).fill(false);

    for (let i = 0; i < current.length; i++) {
      if (used[i]) continue;
      let acc = { ...current[i] };
      used[i] = true;

      for (let j = i + 1; j < current.length; j++) {
        if (used[j]) continue;
        const other = current[j];
        const overlapsWithGap =
          acc.x1 - mergeGapPx <= other.x2 &&
          acc.x2 + mergeGapPx >= other.x1 &&
          acc.y1 - mergeGapPx <= other.y2 &&
          acc.y2 + mergeGapPx >= other.y1;

        if (overlapsWithGap) {
          acc = {
            x1: Math.min(acc.x1, other.x1),
            y1: Math.min(acc.y1, other.y1),
            x2: Math.max(acc.x2, other.x2),
            y2: Math.max(acc.y2, other.y2),
          };
          used[j] = true;
          mergedAny = true;
        }
      }
      next.push(acc);
    }

    current = next;
  }

  return current;
}

/**
 * Stage 2 (Mask Generation) — strictly separated from Stage 4 (Inpainting).
 *
 * Canonical Mask Specification:
 * - Exact original page resolution (width x height)
 * - Single-channel grayscale PNG
 * - White (255) = region to inpaint / remove text
 * - Black (0)   = region to preserve untouched
 *
 * Instance Segmentation Priority:
 * - When a detection carries an unexpanded instance segmentation mask (RF-DETR Seg 2XL),
 *   its irregular contour mask is loaded from disk, expanded independently via exact
 *   circular morphological dilation (from the ORIGINAL unexpanded mask every time),
 *   clamped to image boundaries, and composited into the final combined mask.
 * - Bounding boxes are NEVER filled as rectangles when a segmentation mask exists.
 * - `bubble` and `panel` classes are disabled by default and never receive automatic
 *   text expansion.
 */
export class MaskGenerationService {
  public async generateMaskFromDetections(
    options: GenerateMaskFromDetectionsOptions
  ): Promise<GeneratedMaskResult> {
    const { width, height, detections } = options;
    if (width < 1 || height < 1) {
      throw new Error('Target page dimensions must be positive for mask generation.');
    }

    const expansionPx = Math.max(0, Math.min(48, Math.round(options.maskExpansionPx ?? 8)));
    const mergeNearbyPx = Math.max(0, Math.min(48, Math.round(options.mergeNearbyPx ?? 6)));
    const enabledClasses: CleaningSegmentationClassSelection = {
      ...DEFAULT_CLEANING_CLASS_SELECTION,
      ...(options.enabledClasses ?? {}),
    };
    const explicitIdSet = options.selectedDetectionIds
      ? new Set(options.selectedDetectionIds)
      : null;

    const selectedDetections = detections.filter((det) => {
      // Explicitly rejected detections are NEVER included in automatic mask builds
      if (det.review_status === 'rejected') return false;

      if (explicitIdSet) {
        if (!explicitIdSet.has(det.id)) return false;
        if (
          (det.class_name === 'bubble' || det.class_name === 'panel') &&
          !options.allowExplicitBubbleIds &&
          !enabledClasses[det.class_name]
        ) {
          return false;
        }
        return true;
      }

      const group = resolveClassSelectionGroup(det.class_name);
      if (!enabledClasses[group]) return false;
      return det.included_in_mask;
    });

    const excludedBubbleCount = detections.filter(
      (d) => d.class_name === 'bubble' && !selectedDetections.some((s) => s.id === d.id)
    ).length;
    const excludedPanelCount = detections.filter(
      (d) => d.class_name === 'panel' && !selectedDetections.some((s) => s.id === d.id)
    ).length;
    const excludedOnomatopoeiaCount = detections.filter(
      (d) => d.class_name === 'onomatopoeia' && !selectedDetections.some((s) => s.id === d.id)
    ).length;

    const warnings: string[] = [];
    if (enabledClasses.bubble && selectedDetections.some((d) => d.class_name === 'bubble')) {
      warnings.push(
        'Bubble class is enabled — bubble masks are not auto-expanded and may erase bubble borders if left included.'
      );
    }
    if (enabledClasses.panel && selectedDetections.some((d) => d.class_name === 'panel')) {
      warnings.push(
        'Panel class is enabled — panel masks cover entire panel artwork and are not auto-expanded.'
      );
    }

    // Rasterize strictly binary single-channel buffer (0 = preserve, 255 = inpaint)
    const rawMask = Buffer.alloc(width * height, 0);

    let usedSegmentationMaskCount = 0;
    const boxOnlyDetections: MaskGenerationDetectionInput[] = [];

    for (const det of selectedDetections) {
      const hasSegMask =
        Boolean(det.has_mask) &&
        typeof det.mask_relative_path === 'string' &&
        det.mask_relative_path.length > 0 &&
        typeof det.mask_bbox_x === 'number' &&
        typeof det.mask_bbox_y === 'number' &&
        typeof det.mask_bbox_width === 'number' &&
        typeof det.mask_bbox_height === 'number' &&
        det.mask_bbox_width > 0 &&
        det.mask_bbox_height > 0 &&
        typeof options.resolveInstanceMaskPath === 'function';

      if (hasSegMask) {
        const absPath = options.resolveInstanceMaskPath!(det.mask_relative_path!);
        if (fs.existsSync(absPath)) {
          const { data: rawInstance, info } = await sharp(absPath)
            .greyscale()
            .raw()
            .toBuffer({ resolveWithObject: true });

          const instW = info.width;
          const instH = info.height;
          const baseX = Math.round(det.mask_bbox_x!);
          const baseY = Math.round(det.mask_bbox_y!);

          // Apply circular morphological expansion ONLY to text / onomatopoeia classes;
          // never auto-expand bubble or panel instances!
          const radius = isTextExpansionClass(det.class_name) ? expansionPx : 0;

          // Pad around the tight original instance mask by `radius` so dilation never clips at crop edges
          const workW = instW + radius * 2;
          const workH = instH + radius * 2;
          const workMask = new Uint8Array(workW * workH);

          for (let row = 0; row < instH; row++) {
            const srcRow = row * instW;
            const dstRow = (row + radius) * workW + radius;
            for (let col = 0; col < instW; col++) {
              if (rawInstance[srcRow + col] >= 128) {
                workMask[dstRow + col] = 255;
              }
            }
          }

          const finalInstance =
            radius > 0
              ? dilateBinaryMaskCircular(workMask, workW, workH, radius)
              : workMask;

          const originX = baseX - radius;
          const originY = baseY - radius;

          // Composite cleanly into full-page mask clamped to [0, width) x [0, height)
          const startRow = Math.max(0, -originY);
          const endRow = Math.min(workH, height - originY);
          const startCol = Math.max(0, -originX);
          const endCol = Math.min(workW, width - originX);

          for (let row = startRow; row < endRow; row++) {
            const pageY = originY + row;
            const srcRowBase = row * workW;
            const dstRowBase = pageY * width + originX;
            for (let col = startCol; col < endCol; col++) {
              if (finalInstance[srcRowBase + col] === 255) {
                rawMask[dstRowBase + col] = 255;
              }
            }
          }

          usedSegmentationMaskCount += 1;
          continue;
        }
      }

      // Bounding-box-only fallback (used for RT-DETR-v2 alternative detector)
      boxOnlyDetections.push(det);
    }

    let mergedBoxCount = 0;
    if (boxOnlyDetections.length > 0) {
      const expandedRects: Rect[] = boxOnlyDetections.map((det) => {
        const radius = isTextExpansionClass(det.class_name) ? expansionPx : 0;
        return {
          x1: Math.max(0, Math.floor(det.x - radius)),
          y1: Math.max(0, Math.floor(det.y - radius)),
          x2: Math.min(width, Math.ceil(det.x + det.width + radius)),
          y2: Math.min(height, Math.ceil(det.y + det.height + radius)),
        };
      });

      const mergedRects = mergeNearbyRects(expandedRects, mergeNearbyPx);
      mergedBoxCount = mergedRects.length;

      for (const rect of mergedRects) {
        const startY = Math.max(0, Math.min(height, rect.y1));
        const endY = Math.max(0, Math.min(height, rect.y2));
        const startX = Math.max(0, Math.min(width, rect.x1));
        const endX = Math.max(0, Math.min(width, rect.x2));
        if (endX <= startX || endY <= startY) continue;

        for (let y = startY; y < endY; y++) {
          rawMask.fill(255, y * width + startX, y * width + endX);
        }
      }
    }

    let maskedPixelCount = 0;
    for (let i = 0; i < rawMask.length; i++) {
      if (rawMask[i] === 255) maskedPixelCount += 1;
    }

    const maskPngBuffer = await sharp(rawMask, {
      raw: { width, height, channels: 1 },
    })
      .toColorspace('b-w')
      .png({ compressionLevel: 9 })
      .toBuffer();

    return {
      maskPngBuffer,
      width,
      height,
      maskedPixelCount,
      maskedCoverageRatio: width * height > 0 ? maskedPixelCount / (width * height) : 0,
      includedDetectionIds: selectedDetections.map((d) => d.id),
      usedSegmentationMaskCount,
      usedBoxFallbackCount: boxOnlyDetections.length,
      excludedBubbleCount,
      excludedPanelCount,
      excludedOnomatopoeiaCount,
      mergedBoxCount,
      warnings,
    };
  }
}

export const maskGenerationService = new MaskGenerationService();
