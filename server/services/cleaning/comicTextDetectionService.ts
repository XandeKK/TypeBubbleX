import sharp from 'sharp';
import type {
  CleaningDetectionClass,
  CleaningDetectorCapability,
  CleaningExecutionProvider,
} from '../../../shared/types/phase7a.ts';
import { gpuDiagnosticsService } from '../runtime/gpuDiagnosticsService.ts';
import { disposeOrtTensor } from '../runtime/gpuSessionCoordinator.ts';
import { onnxInferenceService } from './onnxInferenceService.ts';

export interface ReconstructedInstanceMask {
  /** Integer bounding box in original page pixel coordinates */
  x: number;
  y: number;
  width: number;
  height: number;
  /** Compact 1-channel binary buffer (width * height bytes; 0 = preserve, 255 = mask) */
  data: Uint8Array;
  pixelCount: number;
}

export interface RawComicDetection {
  classId: number;
  className: CleaningDetectionClass;
  confidence: number;
  x: number;
  y: number;
  width: number;
  height: number;
  tileIndex: number;
  /** Present when detected by an instance segmentation model (e.g. Koharu RF-DETR Seg 2XL) */
  instanceMask?: ReconstructedInstanceMask;
}

export interface VerticalTileSpec {
  tileIndex: number;
  top: number;
  height: number;
  width: number;
}

export interface LetterboxTransform {
  inputWidth: number;
  inputHeight: number;
  sourceWidth: number;
  sourceHeight: number;
  resizedWidth: number;
  resizedHeight: number;
  padX: number;
  padY: number;
  scaleX: number;
  scaleY: number;
}

export interface ComicDetectionOptions {
  modelId: string;
  modelPath: string;
  executionProvider?: CleaningExecutionProvider;
  confidenceThreshold?: number;
  iouThreshold?: number;
  tallAspectRatioThreshold?: number;
  maxSinglePassHeight?: number;
  tileOverlapRatio?: number;
  onProgress?: (progress: number, stage: string) => void;
  shouldCancel?: () => boolean;
}

const RTDETR_INPUT_SIZE = 640;
const RFDETR_INPUT_SIZE = 1152;
const IMAGENET_MEAN = [0.485, 0.456, 0.406] as const;
const IMAGENET_STD = [0.229, 0.224, 0.225] as const;

/**
 * Class mapping for legacy RT-DETR-v2 bounding-box detector
 * (`ogkalu/comic-text-and-bubble-detector`).
 */
export function mapDetectorClassId(classId: number): CleaningDetectionClass | null {
  switch (classId) {
    case 0:
      return 'bubble';
    case 1:
      return 'text_bubble';
    case 2:
      return 'text_free';
    default:
      return null;
  }
}

/**
 * Verified class mapping for Koharu RF-DETR Seg 2XL ONNX
 * (`ShiniShiho/koharu-layout-rfdetr-seg-2xl-1152-onnx` — `onnx_config.json`):
 *   0: text, 1: onomatopoeia, 2: bubble, 3: panel
 * Channel 4 of `labels [1, 300, 5]` is the final no-object channel and is ignored.
 */
export function mapRfDetrSegClassId(classId: number): CleaningDetectionClass | null {
  switch (classId) {
    case 0:
      return 'text';
    case 1:
      return 'onomatopoeia';
    case 2:
      return 'bubble';
    case 3:
      return 'panel';
    default:
      return null;
  }
}

/**
 * Computes per-class confidence thresholds for RF-DETR Seg 2XL based on verified
 * upstream defaults (text: 0.25, onomatopoeia: 0.20, bubble: 0.50, panel: 0.50)
 * while honoring the user's configured `confidenceThreshold`.
 */
export function getRfDetrClassThreshold(
  className: CleaningDetectionClass,
  userConfidenceThreshold: number
): number {
  const clamped = Math.max(0.05, Math.min(0.95, userConfidenceThreshold));
  switch (className) {
    case 'text':
      return clamped;
    case 'onomatopoeia':
      return Math.max(0.15, Math.min(0.9, clamped - 0.05));
    case 'bubble':
    case 'panel':
      return Math.max(0.45, clamped);
    default:
      return clamped;
  }
}

/**
 * Splits tall webtoon/manhwa pages into overlapping vertical tiles so small text
 * is never severely squashed when resized to the detector input size.
 */
export function computeVerticalDetectionTiles(
  width: number,
  height: number,
  options?: {
    tallAspectRatioThreshold?: number;
    maxSinglePassHeight?: number;
    tileOverlapRatio?: number;
  }
): VerticalTileSpec[] {
  const aspectThreshold = options?.tallAspectRatioThreshold ?? 1.85;
  const maxSinglePassHeight = options?.maxSinglePassHeight ?? 1800;
  const overlapRatio = Math.max(0.05, Math.min(0.45, options?.tileOverlapRatio ?? 0.2));

  if (height <= maxSinglePassHeight && height / Math.max(1, width) <= aspectThreshold) {
    return [{ tileIndex: 0, top: 0, height, width }];
  }

  // Target square-ish vertical window based on page width (clamped sensibly)
  const tileHeight = Math.max(
    Math.min(height, Math.round(Math.max(width * 1.25, 960))),
    Math.min(height, 640)
  );
  if (tileHeight >= height) {
    return [{ tileIndex: 0, top: 0, height, width }];
  }

  const overlapPx = Math.round(tileHeight * overlapRatio);
  const step = Math.max(64, tileHeight - overlapPx);

  const tiles: VerticalTileSpec[] = [];
  let top = 0;
  let tileIndex = 0;
  while (top < height) {
    const remaining = height - top;
    if (remaining <= tileHeight) {
      const adjustedTop = Math.max(0, height - tileHeight);
      if (tiles.length === 0 || tiles[tiles.length - 1].top !== adjustedTop) {
        tiles.push({
          tileIndex,
          top: adjustedTop,
          height: height - adjustedTop,
          width,
        });
      }
      break;
    }
    tiles.push({
      tileIndex,
      top,
      height: tileHeight,
      width,
    });
    tileIndex += 1;
    top += step;
  }

  return tiles;
}

export function computeBoxIoU(
  a: { x: number; y: number; width: number; height: number },
  b: { x: number; y: number; width: number; height: number }
): number {
  const x1 = Math.max(a.x, b.x);
  const y1 = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.width, b.x + b.width);
  const y2 = Math.min(a.y + a.height, b.y + b.height);
  const interW = Math.max(0, x2 - x1);
  const interH = Math.max(0, y2 - y1);
  const interArea = interW * interH;
  if (interArea <= 0) return 0;
  const areaA = Math.max(0, a.width) * Math.max(0, a.height);
  const areaB = Math.max(0, b.width) * Math.max(0, b.height);
  const union = areaA + areaB - interArea;
  return union > 0 ? interArea / union : 0;
}

/**
 * Unions two compact binary instance masks into a single tightly bounded
 * original-page binary instance mask (used when deduplicating a single text
 * instance split across overlapping vertical webtoon tiles).
 */
export function unionInstanceMasks(
  a: ReconstructedInstanceMask,
  b: ReconstructedInstanceMask
): ReconstructedInstanceMask {
  const x1 = Math.min(a.x, b.x);
  const y1 = Math.min(a.y, b.y);
  const x2 = Math.max(a.x + a.width, b.x + b.width);
  const y2 = Math.max(a.y + a.height, b.y + b.height);
  const width = Math.max(1, x2 - x1);
  const height = Math.max(1, y2 - y1);
  const merged = new Uint8Array(width * height);

  const blit = (m: ReconstructedInstanceMask) => {
    const ox = m.x - x1;
    const oy = m.y - y1;
    for (let row = 0; row < m.height; row++) {
      const srcRow = row * m.width;
      const dstRow = (oy + row) * width + ox;
      for (let col = 0; col < m.width; col++) {
        if (m.data[srcRow + col] > 0) {
          merged[dstRow + col] = 255;
        }
      }
    }
  };

  blit(a);
  blit(b);

  let pixelCount = 0;
  for (let i = 0; i < merged.length; i++) {
    if (merged[i] === 255) pixelCount += 1;
  }

  return { x: x1, y: y1, width, height, data: merged, pixelCount };
}

function perpendicularDistance(
  p: { x: number; y: number },
  a: { x: number; y: number },
  b: { x: number; y: number }
): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= 1e-9) {
    return Math.hypot(p.x - a.x, p.y - a.y);
  }
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

function simplifyPolylineRdp(
  points: Array<{ x: number; y: number }>,
  epsilon: number
): Array<{ x: number; y: number }> {
  if (points.length <= 3) return points;
  let maxDist = -1;
  let maxIdx = 0;
  const first = points[0];
  const last = points[points.length - 1];
  for (let i = 1; i < points.length - 1; i++) {
    const d = perpendicularDistance(points[i], first, last);
    if (d > maxDist) {
      maxDist = d;
      maxIdx = i;
    }
  }
  if (maxDist > epsilon) {
    const left = simplifyPolylineRdp(points.slice(0, maxIdx + 1), epsilon);
    const right = simplifyPolylineRdp(points.slice(maxIdx), epsilon);
    return [...left.slice(0, -1), ...right];
  }
  return [first, last];
}

/**
 * Extracts a simplified outer contour polygon in ORIGINAL image coordinates
 * from a compact 1-channel binary instance mask (`0` = background, `> 0` = mask).
 *
 * Uses Moore-neighbor outer boundary tracing so irregular, curved, and concave
 * speech bubbles retain faithful contours (not merely rectangular boxes), followed
 * by Ramer-Douglas-Peucker simplification for crisp, lightweight vector rendering.
 */
export function extractContourPolygonFromBinaryMask(
  data: Uint8Array,
  width: number,
  height: number,
  offsetX: number,
  offsetY: number,
  maxPoints = 64
): Array<{ x: number; y: number }> {
  if (width <= 0 || height <= 0 || data.length < width * height) {
    return [];
  }

  const isOn = (x: number, y: number): boolean =>
    x >= 0 && y >= 0 && x < width && y < height && data[y * width + x] > 127;

  // Locate the topmost-leftmost foreground pixel to begin Moore-neighbor tracing
  let startX = -1;
  let startY = -1;
  for (let y = 0; y < height && startX === -1; y++) {
    const rowOffset = y * width;
    for (let x = 0; x < width; x++) {
      if (data[rowOffset + x] > 127) {
        startX = x;
        startY = y;
        break;
      }
    }
  }
  if (startX === -1 || startY === -1) {
    return [];
  }

  // 8-connected clockwise neighbors starting from West (index 0)
  // W, NW, N, NE, E, SE, S, SW
  const dirs: ReadonlyArray<[number, number]> = [
    [-1, 0],
    [-1, -1],
    [0, -1],
    [1, -1],
    [1, 0],
    [1, 1],
    [0, 1],
    [-1, 1],
  ];

  const boundary: Array<{ x: number; y: number }> = [];
  let curX = startX;
  let curY = startY;
  // Backtrack pixel is strictly to the West of start pixel (guaranteed background)
  let backtrackDir = 0;
  const maxSteps = Math.min(200000, Math.max(64, width * height * 4));

  for (let step = 0; step < maxSteps; step++) {
    boundary.push({ x: offsetX + curX, y: offsetY + curY });

    let foundNext = false;
    // Start clockwise scan from the neighbor immediately after backtrackDir
    for (let offset = 1; offset <= 8; offset++) {
      const dirIdx = (backtrackDir + offset) % 8;
      const nx = curX + dirs[dirIdx][0];
      const ny = curY + dirs[dirIdx][1];
      if (isOn(nx, ny)) {
        // Previous neighbor in clockwise order was guaranteed background -> new backtrack
        const prevBgDir = (dirIdx + 7) % 8;
        const bgX = curX + dirs[prevBgDir][0];
        const bgY = curY + dirs[prevBgDir][1];
        curX = nx;
        curY = ny;
        // Find direction index from new (curX, curY) pointing back to (bgX, bgY)
        const dx = bgX - curX;
        const dy = bgY - curY;
        const foundBacktrack = dirs.findIndex(([ox, oy]) => ox === dx && oy === dy);
        backtrackDir = foundBacktrack >= 0 ? foundBacktrack : (dirIdx + 4) % 8;
        foundNext = true;
        break;
      }
    }

    if (!foundNext) {
      break;
    }
    if (curX === startX && curY === startY && boundary.length > 2) {
      break;
    }
  }

  if (boundary.length < 3) {
    // Fallback for tiny 1px / 2px masks: bounding rectangle of foreground pixels
    let minX = width;
    let minY = height;
    let maxX = 0;
    let maxY = 0;
    for (let y = 0; y < height; y++) {
      const rowOffset = y * width;
      for (let x = 0; x < width; x++) {
        if (data[rowOffset + x] > 127) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }
    return [
      { x: offsetX + minX, y: offsetY + minY },
      { x: offsetX + maxX + 1, y: offsetY + minY },
      { x: offsetX + maxX + 1, y: offsetY + maxY + 1 },
      { x: offsetX + minX, y: offsetY + maxY + 1 },
    ];
  }

  // Adaptive RDP simplification preserving curved speech bubble shapes cleanly
  const diag = Math.hypot(width, height);
  let epsilon = Math.max(1.25, diag * 0.008);
  let simplified = simplifyPolylineRdp([...boundary, boundary[0]], epsilon);
  if (simplified.length > 1) {
    simplified = simplified.slice(0, -1);
  }

  let iter = 0;
  while (simplified.length > maxPoints && iter < 8) {
    epsilon *= 1.45;
    const reduced = simplifyPolylineRdp([...simplified, simplified[0]], epsilon);
    simplified = reduced.length > 1 ? reduced.slice(0, -1) : reduced;
    iter += 1;
  }

  return simplified.map((pt) => ({
    x: Number(pt.x.toFixed(1)),
    y: Number(pt.y.toFixed(1)),
  }));
}

/**
 * Class-aware Non-Maximum Suppression to deduplicate overlapping boxes across
 * vertical tiles (and within a single pass) while keeping distinct classes
 * (e.g. `text`, `onomatopoeia`, `bubble`, `panel`) strictly separate!
 *
 * When merging duplicates from different vertical tiles that carry instance
 * segmentation masks, their masks are union-merged so instances straddling a
 * tile seam remain whole without artifacts.
 */
export function deduplicateDetectionsByClass(
  detections: RawComicDetection[],
  iouThreshold = 0.45
): RawComicDetection[] {
  const byClass = new Map<CleaningDetectionClass, RawComicDetection[]>();
  for (const det of detections) {
    const list = byClass.get(det.className) ?? [];
    list.push(det);
    byClass.set(det.className, list);
  }

  const kept: RawComicDetection[] = [];
  for (const [, classDetections] of byClass.entries()) {
    const sorted = [...classDetections].sort((a, b) => b.confidence - a.confidence);
    const classKept: RawComicDetection[] = [];

    for (const candidate of sorted) {
      let mergedWithExisting = false;
      for (let idx = 0; idx < classKept.length; idx++) {
        const existing = classKept[idx];
        const iou = computeBoxIoU(candidate, existing);
        if (iou >= iouThreshold) {
          // If the duplicate comes from an adjacent vertical tile and both carry instance masks,
          // union-merge the masks so text split across a tile boundary stays complete.
          if (
            candidate.tileIndex !== existing.tileIndex &&
            candidate.instanceMask &&
            existing.instanceMask
          ) {
            const mergedMask = unionInstanceMasks(existing.instanceMask, candidate.instanceMask);
            const minX = Math.min(existing.x, candidate.x);
            const minY = Math.min(existing.y, candidate.y);
            const maxX = Math.max(existing.x + existing.width, candidate.x + candidate.width);
            const maxY = Math.max(existing.y + existing.height, candidate.y + candidate.height);
            classKept[idx] = {
              ...existing,
              x: Math.round(minX * 10) / 10,
              y: Math.round(minY * 10) / 10,
              width: Math.round((maxX - minX) * 10) / 10,
              height: Math.round((maxY - minY) * 10) / 10,
              instanceMask: mergedMask,
            };
          }
          mergedWithExisting = true;
          break;
        }
      }
      if (!mergedWithExisting) {
        classKept.push(candidate);
      }
    }
    kept.push(...classKept);
  }

  return kept.sort((a, b) => (a.y !== b.y ? a.y - b.y : a.x - b.x));
}

/**
 * Computes an aspect-ratio-preserving letterbox transform fitting `(sourceWidth, sourceHeight)`
 * inside `(inputWidth, inputHeight)` with centered padding so comic text is never distorted.
 */
export function computeLetterboxTransform(
  sourceWidth: number,
  sourceHeight: number,
  inputWidth = RFDETR_INPUT_SIZE,
  inputHeight = RFDETR_INPUT_SIZE
): LetterboxTransform {
  const scale = Math.min(inputWidth / Math.max(1, sourceWidth), inputHeight / Math.max(1, sourceHeight));
  const resizedWidth = Math.max(1, Math.min(inputWidth, Math.round(sourceWidth * scale)));
  const resizedHeight = Math.max(1, Math.min(inputHeight, Math.round(sourceHeight * scale)));
  const padX = Math.floor((inputWidth - resizedWidth) / 2);
  const padY = Math.floor((inputHeight - resizedHeight) / 2);
  return {
    inputWidth,
    inputHeight,
    sourceWidth,
    sourceHeight,
    resizedWidth,
    resizedHeight,
    padX,
    padY,
    scaleX: resizedWidth / Math.max(1, sourceWidth),
    scaleY: resizedHeight / Math.max(1, sourceHeight),
  };
}

/**
 * Builds an ImageNet-normalized Float32 NCHW tensor (`[1, 3, H, W]`) from an RGB buffer
 * matching Koharu RF-DETR Seg 2XL preprocessing:
 *   x_norm = ((pixel / 255.0) - mean) / std
 */
export function buildRfDetrImageTensorData(
  rgbBuffer: Buffer,
  inputWidth = RFDETR_INPUT_SIZE,
  inputHeight = RFDETR_INPUT_SIZE
): Float32Array {
  const planeSize = inputWidth * inputHeight;
  const tensorData = new Float32Array(3 * planeSize);
  const inv255 = 1 / 255;
  const invStdR = 1 / IMAGENET_STD[0];
  const invStdG = 1 / IMAGENET_STD[1];
  const invStdB = 1 / IMAGENET_STD[2];

  for (let i = 0; i < planeSize; i++) {
    const offset = i * 3;
    tensorData[i] = (rgbBuffer[offset] * inv255 - IMAGENET_MEAN[0]) * invStdR;
    tensorData[planeSize + i] = (rgbBuffer[offset + 1] * inv255 - IMAGENET_MEAN[1]) * invStdG;
    tensorData[2 * planeSize + i] = (rgbBuffer[offset + 2] * inv255 - IMAGENET_MEAN[2]) * invStdB;
  }

  return tensorData;
}

/**
 * Reconstructs a pixel-accurate, tightly cropped binary instance mask in original page
 * coordinates by bilinearly sampling an RF-DETR low-res mask logit plane (`maskW x maskH`,
 * typically `288 x 288`) over the detection's bounding box and thresholding `logit > 0`.
 *
 * Uses `align_corners = false` coordinate mapping matching PyTorch `F.interpolate(..., mode='bilinear', align_corners=False)`.
 */
export function reconstructRfDetrInstanceMask(params: {
  maskLogits: ArrayLike<number>;
  queryIndex: number;
  maskWidth: number;
  maskHeight: number;
  boxX1: number;
  boxY1: number;
  boxX2: number;
  boxY2: number;
  tileTopOffset: number;
  letterbox: LetterboxTransform;
  logitThreshold?: number;
}): ReconstructedInstanceMask | null {
  const {
    maskLogits,
    queryIndex,
    maskWidth,
    maskHeight,
    boxX1,
    boxY1,
    boxX2,
    boxY2,
    tileTopOffset,
    letterbox,
  } = params;
  const threshold = params.logitThreshold ?? 0.0;

  // Include a 2px safety margin around the predicted box (clamped to tile) so soft edges are never clipped
  const margin = 2;
  const sampleX1 = Math.max(0, Math.floor(boxX1) - margin);
  const sampleY1 = Math.max(0, Math.floor(boxY1) - margin);
  const sampleX2 = Math.min(letterbox.sourceWidth, Math.ceil(boxX2) + margin);
  const sampleY2 = Math.min(letterbox.sourceHeight, Math.ceil(boxY2) + margin);
  const sampleW = sampleX2 - sampleX1;
  const sampleH = sampleY2 - sampleY1;
  if (sampleW <= 0 || sampleH <= 0) return null;

  const baseOffset = queryIndex * maskWidth * maskHeight;
  const tempMask = new Uint8Array(sampleW * sampleH);

  // Precompute bilinear X coordinates and weights for each column in [sampleX1, sampleX2)
  const x0Arr = new Int32Array(sampleW);
  const x1Arr = new Int32Array(sampleW);
  const wxArr = new Float32Array(sampleW);
  const maxMx = maskWidth - 1;
  const maxMy = maskHeight - 1;

  for (let dx = 0; dx < sampleW; dx++) {
    const tx = sampleX1 + dx;
    const inputX = (tx + 0.5) * letterbox.scaleX + letterbox.padX;
    let mx = (inputX * maskWidth) / letterbox.inputWidth - 0.5;
    if (mx < 0) mx = 0;
    else if (mx > maxMx) mx = maxMx;
    const x0 = Math.floor(mx);
    const x1 = Math.min(maxMx, x0 + 1);
    x0Arr[dx] = x0;
    x1Arr[dx] = x1;
    wxArr[dx] = mx - x0;
  }

  let minCol = sampleW;
  let maxCol = -1;
  let minRow = sampleH;
  let maxRow = -1;
  let pixelCount = 0;

  for (let dy = 0; dy < sampleH; dy++) {
    const ty = sampleY1 + dy;
    const inputY = (ty + 0.5) * letterbox.scaleY + letterbox.padY;
    let my = (inputY * maskHeight) / letterbox.inputHeight - 0.5;
    if (my < 0) my = 0;
    else if (my > maxMy) my = maxMy;
    const y0 = Math.floor(my);
    const y1 = Math.min(maxMy, y0 + 1);
    const wy = my - y0;
    const invWy = 1 - wy;
    const row0Base = baseOffset + y0 * maskWidth;
    const row1Base = baseOffset + y1 * maskWidth;
    const dstRowBase = dy * sampleW;

    for (let dx = 0; dx < sampleW; dx++) {
      const x0 = x0Arr[dx];
      const x1 = x1Arr[dx];
      const wx = wxArr[dx];
      const invWx = 1 - wx;

      const v00 = maskLogits[row0Base + x0];
      const v01 = maskLogits[row0Base + x1];
      const v10 = maskLogits[row1Base + x0];
      const v11 = maskLogits[row1Base + x1];

      const logit =
        (v00 * invWx + v01 * wx) * invWy + (v10 * invWx + v11 * wx) * wy;

      if (logit > threshold) {
        tempMask[dstRowBase + dx] = 255;
        pixelCount += 1;
        if (dx < minCol) minCol = dx;
        if (dx > maxCol) maxCol = dx;
        if (dy < minRow) minRow = dy;
        if (dy > maxRow) maxRow = dy;
      }
    }
  }

  if (pixelCount === 0 || maxCol < minCol || maxRow < minRow) {
    return null;
  }

  // Crop tightly to active mask pixels so storage & dilation stay ultra-compact and fast
  const tightW = maxCol - minCol + 1;
  const tightH = maxRow - minRow + 1;
  let tightData: Uint8Array;
  if (minCol === 0 && minRow === 0 && tightW === sampleW && tightH === sampleH) {
    tightData = tempMask;
  } else {
    tightData = new Uint8Array(tightW * tightH);
    for (let row = 0; row < tightH; row++) {
      const srcStart = (minRow + row) * sampleW + minCol;
      tightData.set(tempMask.subarray(srcStart, srcStart + tightW), row * tightW);
    }
  }

  return {
    x: sampleX1 + minCol,
    y: sampleY1 + minRow + tileTopOffset,
    width: tightW,
    height: tightH,
    data: tightData,
    pixelCount,
  };
}

/**
 * Decodes Koharu RF-DETR Seg 2XL ONNX outputs (`dets`, `labels`, `masks`) into
 * pixel-space detections + irregular binary instance segmentation masks mapped
 * accurately back to original page coordinates.
 *
 * Verified tensor contract (`ShiniShiho/koharu-layout-rfdetr-seg-2xl-1152-onnx`):
 * - `dets`:   float32[1, Q, 4] normalized [cx, cy, w, h] in [0, 1]
 * - `labels`: float32[1, Q, 5] class logits (channels 0..3 = text, onomatopoeia, bubble, panel; channel 4 = no-object)
 * - `masks`:  float32[1, Q, 288, 288] instance mask logits (bilinear upsample + threshold > 0)
 */
export function decodeRfDetrSegOutputs(params: {
  dets: ArrayLike<number>;
  labels: ArrayLike<number>;
  masks: ArrayLike<number>;
  numQueries: number;
  numLabelChannels: number;
  maskHeight: number;
  maskWidth: number;
  letterbox: LetterboxTransform;
  tileTopOffset: number;
  tileIndex: number;
  confidenceThreshold: number;
}): RawComicDetection[] {
  const {
    dets,
    labels,
    masks,
    numQueries,
    numLabelChannels,
    maskHeight,
    maskWidth,
    letterbox,
    tileTopOffset,
    tileIndex,
    confidenceThreshold,
  } = params;

  // Ignore the trailing no-object channel (channel 4 when numLabelChannels === 5)
  const activeClassCount = Math.min(4, numLabelChannels);
  const results: RawComicDetection[] = [];

  for (let q = 0; q < numQueries; q++) {
    const labelBase = q * numLabelChannels;
    let bestClassId = -1;
    let bestProb = 0;

    for (let c = 0; c < activeClassCount; c++) {
      const logit = Number(labels[labelBase + c]);
      if (!Number.isFinite(logit)) continue;
      const prob = 1 / (1 + Math.exp(-logit));
      if (prob > bestProb) {
        bestProb = prob;
        bestClassId = c;
      }
    }

    const className = mapRfDetrSegClassId(bestClassId);
    if (!className) continue;

    const effectiveThreshold = getRfDetrClassThreshold(className, confidenceThreshold);
    if (bestProb < effectiveThreshold) continue;

    const detBase = q * 4;
    const cx = Number(dets[detBase]) * letterbox.inputWidth;
    const cy = Number(dets[detBase + 1]) * letterbox.inputHeight;
    const bw = Number(dets[detBase + 2]) * letterbox.inputWidth;
    const bh = Number(dets[detBase + 3]) * letterbox.inputHeight;
    if (![cx, cy, bw, bh].every(Number.isFinite)) continue;

    const rawX1 = (cx - bw / 2 - letterbox.padX) / letterbox.scaleX;
    const rawY1 = (cy - bh / 2 - letterbox.padY) / letterbox.scaleY;
    const rawX2 = (cx + bw / 2 - letterbox.padX) / letterbox.scaleX;
    const rawY2 = (cy + bh / 2 - letterbox.padY) / letterbox.scaleY;

    const clampedX1 = Math.max(0, Math.min(letterbox.sourceWidth, rawX1));
    const clampedY1 = Math.max(0, Math.min(letterbox.sourceHeight, rawY1));
    const clampedX2 = Math.max(0, Math.min(letterbox.sourceWidth, rawX2));
    const clampedY2 = Math.max(0, Math.min(letterbox.sourceHeight, rawY2));

    const w = clampedX2 - clampedX1;
    const h = clampedY2 - clampedY1;
    if (w < 2 || h < 2) continue;

    const instanceMask = reconstructRfDetrInstanceMask({
      maskLogits: masks,
      queryIndex: q,
      maskWidth,
      maskHeight,
      boxX1: clampedX1,
      boxY1: clampedY1,
      boxX2: clampedX2,
      boxY2: clampedY2,
      tileTopOffset,
      letterbox,
    });

    results.push({
      classId: bestClassId,
      className,
      confidence: Math.round(bestProb * 10000) / 10000,
      x: Math.round(clampedX1 * 10) / 10,
      y: Math.round((clampedY1 + tileTopOffset) * 10) / 10,
      width: Math.round(w * 10) / 10,
      height: Math.round(h * 10) / 10,
      tileIndex,
      instanceMask: instanceMask ?? undefined,
    });
  }

  return results;
}

/**
 * Decodes RT-DETR-v2 outputs (`labels`, `boxes`, `scores`) into pixel-space
 * detections clamped to the tile/page bounds.
 *
 * Verified directly against `ogkalu/comic-text-and-bubble-detector` (`detector-v4-s_int8.onnx`):
 * - `labels`: int64 [1, 300]
 * - `boxes`: float32 [1, 300, 4] as [x1, y1, x2, y2] in `orig_target_sizes` ([W, H]) coordinates
 * - `scores`: float32 [1, 300]
 */
export function decodeRtDetrOutputs(params: {
  labels: ArrayLike<number | bigint>;
  boxes: ArrayLike<number>;
  scores: ArrayLike<number>;
  tileWidth: number;
  tileHeight: number;
  tileTopOffset: number;
  tileIndex: number;
  confidenceThreshold: number;
}): RawComicDetection[] {
  const {
    labels,
    boxes,
    scores,
    tileWidth,
    tileHeight,
    tileTopOffset,
    tileIndex,
    confidenceThreshold,
  } = params;

  const count = Math.min(labels.length, scores.length, Math.floor(boxes.length / 4));
  const results: RawComicDetection[] = [];

  for (let i = 0; i < count; i++) {
    const score = Number(scores[i]);
    if (!Number.isFinite(score) || score < confidenceThreshold) continue;

    const classId = Number(labels[i]);
    const className = mapDetectorClassId(classId);
    if (!className) continue;

    let x1 = Number(boxes[i * 4]);
    let y1 = Number(boxes[i * 4 + 1]);
    let x2 = Number(boxes[i * 4 + 2]);
    let y2 = Number(boxes[i * 4 + 3]);
    if (![x1, y1, x2, y2].every(Number.isFinite)) continue;

    // Handle normalized [0..1] boxes gracefully if a variant emits normalized coordinates
    if (x2 <= 1.05 && y2 <= 1.05 && x1 >= -0.05 && y1 >= -0.05 && tileWidth > 2 && tileHeight > 2) {
      x1 *= tileWidth;
      x2 *= tileWidth;
      y1 *= tileHeight;
      y2 *= tileHeight;
    }

    const clampedX1 = Math.max(0, Math.min(tileWidth, Math.min(x1, x2)));
    const clampedY1 = Math.max(0, Math.min(tileHeight, Math.min(y1, y2)));
    const clampedX2 = Math.max(0, Math.min(tileWidth, Math.max(x1, x2)));
    const clampedY2 = Math.max(0, Math.min(tileHeight, Math.max(y1, y2)));

    const w = clampedX2 - clampedX1;
    const h = clampedY2 - clampedY1;
    if (w < 2 || h < 2) continue;

    results.push({
      classId,
      className,
      confidence: Math.round(score * 10000) / 10000,
      x: Math.round(clampedX1 * 10) / 10,
      y: Math.round((clampedY1 + tileTopOffset) * 10) / 10,
      width: Math.round(w * 10) / 10,
      height: Math.round(h * 10) / 10,
      tileIndex,
    });
  }

  return results;
}

/**
 * Converts an RGB pixel buffer (640x640x3) into NCHW Float32 tensor normalized to [0, 1]
 * matching RTDetrImageProcessor (`do_rescale: true, do_normalize: false`).
 */
export function buildDetectorImageTensorData(
  rgbBuffer: Buffer,
  targetSize = RTDETR_INPUT_SIZE
): Float32Array {
  const planeSize = targetSize * targetSize;
  const tensorData = new Float32Array(3 * planeSize);
  const inv255 = 1 / 255;

  for (let i = 0; i < planeSize; i++) {
    const offset = i * 3;
    tensorData[i] = rgbBuffer[offset] * inv255;
    tensorData[planeSize + i] = rgbBuffer[offset + 1] * inv255;
    tensorData[2 * planeSize + i] = rgbBuffer[offset + 2] * inv255;
  }

  return tensorData;
}

export interface ComicTextDetectionResult {
  width: number;
  height: number;
  tilesProcessed: number;
  capability: CleaningDetectorCapability;
  executionProvider: string;
  durationMs: number;
  detections: RawComicDetection[];
}

export class ComicTextDetectionService {
  public async detectPage(
    imagePath: string,
    options: ComicDetectionOptions
  ): Promise<ComicTextDetectionResult> {
    const startedAt = Date.now();
    const confidenceThreshold = options.confidenceThreshold ?? 0.25;
    const iouThreshold = options.iouThreshold ?? 0.45;
    const requestedEp = options.executionProvider ?? 'cpu';

    const baseSharp = sharp(imagePath).rotate();
    const meta = await baseSharp.metadata();
    const width = meta.width ?? 0;
    const height = meta.height ?? 0;
    if (width < 4 || height < 4) {
      throw new Error('Source page image has invalid dimensions for text detection.');
    }

    options.onProgress?.(8, 'Loading detector ONNX session');
    const cached = await onnxInferenceService.getOrCreateSession(
      options.modelId,
      options.modelPath,
      requestedEp
    );
    const ort = await onnxInferenceService.getOrt();

    const maskOutputMeta = cached.metadata.outputs.find((o) =>
      o.name.toLowerCase().includes('mask')
    );
    const isInstanceSegmentation = Boolean(maskOutputMeta);
    const capability: CleaningDetectorCapability = isInstanceSegmentation
      ? 'instance_segmentation'
      : 'bounding_box';

    const imageInputMeta =
      cached.metadata.inputs.find(
        (inp) =>
          inp.name.toLowerCase() === 'input' ||
          inp.name.toLowerCase().includes('image') ||
          inp.name.toLowerCase() === 'pixel_values'
      ) ?? cached.metadata.inputs[0];
    const targetSizeMeta = cached.metadata.inputs.find((inp) =>
      inp.name.toLowerCase().includes('size')
    );

    const defaultInputSize = isInstanceSegmentation ? RFDETR_INPUT_SIZE : RTDETR_INPUT_SIZE;
    const inputH =
      typeof imageInputMeta?.shape?.[2] === 'number' && imageInputMeta.shape[2] > 0
        ? imageInputMeta.shape[2]
        : defaultInputSize;
    const inputW =
      typeof imageInputMeta?.shape?.[3] === 'number' && imageInputMeta.shape[3] > 0
        ? imageInputMeta.shape[3]
        : defaultInputSize;

    const tiles = computeVerticalDetectionTiles(width, height, {
      tallAspectRatioThreshold: options.tallAspectRatioThreshold,
      maxSinglePassHeight: options.maxSinglePassHeight ?? (isInstanceSegmentation ? 2200 : 1800),
      tileOverlapRatio: options.tileOverlapRatio,
    });

    const rawDetections: RawComicDetection[] = [];

    await onnxInferenceService.withInferenceSlot(async () => {
      for (let t = 0; t < tiles.length; t++) {
        if (options.shouldCancel?.()) {
          throw new Error('INPAINTING_CANCELLED');
        }

        const tile = tiles[t];
        const pct = 15 + Math.round(((t + 0.35) / tiles.length) * 65);
        options.onProgress?.(
          pct,
          isInstanceSegmentation
            ? tiles.length > 1
              ? `Running RF-DETR instance segmentation (tile ${t + 1}/${tiles.length})`
              : 'Running Koharu RF-DETR Seg 2XL instance segmentation'
            : tiles.length > 1
              ? `Detecting text & bubbles (tile ${t + 1}/${tiles.length})`
              : 'Running RT-DETR-v2 comic text & bubble detection'
        );

        if (isInstanceSegmentation) {
          const letterbox = computeLetterboxTransform(tile.width, tile.height, inputW, inputH);
          const padBottom = Math.max(0, inputH - letterbox.resizedHeight - letterbox.padY);
          const padRight = Math.max(0, inputW - letterbox.resizedWidth - letterbox.padX);

          const letterboxedRgb = await sharp(imagePath)
            .rotate()
            .extract({
              left: 0,
              top: tile.top,
              width: tile.width,
              height: tile.height,
            })
            .removeAlpha()
            .toColorspace('srgb')
            .resize(letterbox.resizedWidth, letterbox.resizedHeight, {
              fit: 'fill',
              kernel: sharp.kernel.linear,
            })
            .extend({
              top: letterbox.padY,
              bottom: padBottom,
              left: letterbox.padX,
              right: padRight,
              background: { r: 255, g: 255, b: 255 },
            })
            .raw()
            .toBuffer();

          const tensorData = buildRfDetrImageTensorData(letterboxedRgb, inputW, inputH);
          const feeds: Record<string, import('onnxruntime-node').Tensor> = {
            [imageInputMeta.name]: new ort.Tensor('float32', tensorData, [1, 3, inputH, inputW]),
          };

          let outputs: Record<string, import('onnxruntime-node').Tensor> | null = null;
          try {
            try {
              outputs = await cached.session.run(feeds);
            } catch (runErr) {
              if (cached.activeEp !== 'cpu' || gpuDiagnosticsService.isGpuRuntimeError(runErr)) {
                throw new Error(
                  gpuDiagnosticsService.formatGpuExecutionError(runErr, cached.activeEp)
                );
              }
              throw runErr;
            }

            if (options.shouldCancel?.()) {
              throw new Error('INPAINTING_CANCELLED');
            }

            options.onProgress?.(
              15 + Math.round(((t + 0.8) / tiles.length) * 65),
              tiles.length > 1
                ? `Reconstructing instance segmentation masks (tile ${t + 1}/${tiles.length})`
                : 'Reconstructing irregular instance segmentation masks'
            );

            const detsKey =
              cached.metadata.outputs.find(
                (o) => o.name.toLowerCase() === 'dets' || o.name.toLowerCase().includes('box')
              )?.name ?? cached.metadata.outputs[0]?.name;
            const labelsKey =
              cached.metadata.outputs.find(
                (o) => o.name.toLowerCase().includes('label') || o.name.toLowerCase().includes('logit')
              )?.name ?? cached.metadata.outputs[1]?.name;
            const masksKey = maskOutputMeta?.name ?? cached.metadata.outputs[2]?.name;

            const detsTensor = outputs[detsKey];
            const labelsTensor = outputs[labelsKey];
            const masksTensor = outputs[masksKey];

            if (!detsTensor || !labelsTensor || !masksTensor) {
              throw new Error(
                `RF-DETR segmentation model returned incomplete outputs (expected dets/labels/masks, got [${Object.keys(outputs).join(', ')}]).`
              );
            }

            const detsDims = detsTensor.dims;
            const labelsDims = labelsTensor.dims;
            const masksDims = masksTensor.dims;
            const numQueries = Number(detsDims[1] ?? labelsDims[1] ?? 300);
            const numLabelChannels = Number(labelsDims[2] ?? 5);
            const maskH = Number(masksDims[2] ?? 288);
            const maskW = Number(masksDims[3] ?? 288);

            const tileHits = decodeRfDetrSegOutputs({
              dets: detsTensor.data as ArrayLike<number>,
              labels: labelsTensor.data as ArrayLike<number>,
              masks: masksTensor.data as ArrayLike<number>,
              numQueries,
              numLabelChannels,
              maskHeight: maskH,
              maskWidth: maskW,
              letterbox,
              tileTopOffset: tile.top,
              tileIndex: tile.tileIndex,
              confidenceThreshold,
            });
            rawDetections.push(...tileHits);
          } finally {
            for (const tensor of Object.values(feeds)) {
              disposeOrtTensor(tensor);
            }
            if (outputs) {
              for (const tensor of Object.values(outputs)) {
                disposeOrtTensor(tensor);
              }
            }
          }
        } else {
          // Legacy RT-DETR-v2 bounding-box detector path (preserved 100%)
          const resizedRgb = await sharp(imagePath)
            .rotate()
            .extract({
              left: 0,
              top: tile.top,
              width: tile.width,
              height: tile.height,
            })
            .resize(inputW, inputH, { fit: 'fill', kernel: sharp.kernel.cubic })
            .removeAlpha()
            .toColorspace('srgb')
            .raw()
            .toBuffer();

          const tensorData = buildDetectorImageTensorData(resizedRgb, inputW);
          const feeds: Record<string, import('onnxruntime-node').Tensor> = {
            [imageInputMeta.name]: new ort.Tensor('float32', tensorData, [1, 3, inputH, inputW]),
          };

          if (targetSizeMeta) {
            // Empirically verified: ogkalu/comic-text-and-bubble-detector expects [width, height]
            feeds[targetSizeMeta.name] = new ort.Tensor(
              'int64',
              BigInt64Array.from([BigInt(tile.width), BigInt(tile.height)]),
              [1, 2]
            );
          }

          let outputs: Record<string, import('onnxruntime-node').Tensor> | null = null;
          try {
            try {
              outputs = await cached.session.run(feeds);
            } catch (runErr) {
              if (cached.activeEp !== 'cpu' || gpuDiagnosticsService.isGpuRuntimeError(runErr)) {
                throw new Error(
                  gpuDiagnosticsService.formatGpuExecutionError(runErr, cached.activeEp)
                );
              }
              throw runErr;
            }

            const labelKey =
              cached.metadata.outputs.find((o) => o.name.toLowerCase().includes('label'))?.name ??
              cached.metadata.outputs[0]?.name;
            const boxKey =
              cached.metadata.outputs.find((o) => o.name.toLowerCase().includes('box'))?.name ??
              cached.metadata.outputs[1]?.name;
            const scoreKey =
              cached.metadata.outputs.find((o) => o.name.toLowerCase().includes('score'))?.name ??
              cached.metadata.outputs[2]?.name;

            const labelTensor = outputs[labelKey];
            const boxTensor = outputs[boxKey];
            const scoreTensor = outputs[scoreKey];

            if (!labelTensor || !boxTensor || !scoreTensor) {
              throw new Error(
                `Detector model returned incomplete outputs (expected labels/boxes/scores, got [${Object.keys(outputs).join(', ')}]).`
              );
            }

            const tileHits = decodeRtDetrOutputs({
              labels: labelTensor.data as ArrayLike<number | bigint>,
              boxes: boxTensor.data as ArrayLike<number>,
              scores: scoreTensor.data as ArrayLike<number>,
              tileWidth: tile.width,
              tileHeight: tile.height,
              tileTopOffset: tile.top,
              tileIndex: tile.tileIndex,
              confidenceThreshold,
            });
            rawDetections.push(...tileHits);
          } finally {
            for (const tensor of Object.values(feeds)) {
              disposeOrtTensor(tensor);
            }
            if (outputs) {
              for (const tensor of Object.values(outputs)) {
                disposeOrtTensor(tensor);
              }
            }
          }
        }
      }
    });

    options.onProgress?.(85, 'Merging and deduplicating cross-tile detections');
    const deduplicated = deduplicateDetectionsByClass(rawDetections, iouThreshold);

    return {
      width,
      height,
      tilesProcessed: tiles.length,
      capability,
      executionProvider: cached.activeEp,
      durationMs: Date.now() - startedAt,
      detections: deduplicated,
    };
  }
}

export const comicTextDetectionService = new ComicTextDetectionService();
