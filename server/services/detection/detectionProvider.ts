import fs from 'node:fs';
import path from 'node:path';
import * as ort from 'onnxruntime-node';
import sharp from 'sharp';
import type { TextRegionClass } from '../../../shared/constants/domain.ts';
import type {
  AssociatedTextDetection,
  DetectionProviderConfig,
  ExecutionProviderType,
  OuterBoundingBox,
  ProviderAvailabilityStatus,
} from '../../../shared/types/phase5.ts';
import {
  buildTranslationRegionsFromRfDetr,
  validateRfDetrDetectionBatch,
} from '../../../shared/utils/rfDetrRegionBuilder.ts';
import { AppError } from '../../middleware/errorHandler.ts';
import {
  comicTextDetectionService,
  extractContourPolygonFromBinaryMask,
} from '../cleaning/comicTextDetectionService.ts';
import { KOHARU_RFDETR_SEG_MODEL_ID } from '../cleaning/modelCatalog.ts';
import { modelManager } from '../cleaning/modelManager.ts';
import { fileStorageService } from '../fileStorageService.ts';
import {
  disposeOrtTensor,
  registerGpuSessionReleaser,
} from '../runtime/gpuSessionCoordinator.ts';
import { rfDetrBubbleService } from './rfDetrBubbleService.ts';

export interface DetectedTextRegionCandidate {
  regionClass: TextRegionClass;
  x: number;
  y: number;
  width: number;
  height: number;
  confidence: number;
  outerBbox: OuterBoundingBox | null;
  segmentation: Array<{ x: number; y: number }> | null;
  associatedTextDetections?: AssociatedTextDetection[] | null;
  sourceDetectionId?: string | null;
  classIndex: number;
}

export interface DetectionInferenceResult {
  providerId: string;
  modelVariant: string;
  modelVersion: string;
  imageWidth: number;
  imageHeight: number;
  candidates: DetectedTextRegionCandidate[];
  warnings: string[];
}

export interface ITextRegionDetectionProvider {
  readonly id: string;
  readonly label: string;
  checkAvailability(config: DetectionProviderConfig): ProviderAvailabilityStatus;
  detect(imagePath: string, config: DetectionProviderConfig): Promise<DetectionInferenceResult>;
}

interface CachedSessionEntry {
  key: string;
  executionProvider: ExecutionProviderType;
  session: ort.InferenceSession;
}

const sessionCache = new Map<string, CachedSessionEntry>();
const pendingSessionLoads = new Map<string, Promise<ort.InferenceSession>>();

registerGpuSessionReleaser('yolo_detection', async (exceptKeys) => {
  let released = 0;
  for (const [key, entry] of Array.from(sessionCache.entries())) {
    if (entry.executionProvider !== 'cpu' && !exceptKeys?.has(key)) {
      sessionCache.delete(key);
      try {
        await entry.session.release();
      } catch {
        // Ignore release error
      }
      released += 1;
    }
  }
  return released;
});

function buildExecutionProviders(ep: ExecutionProviderType): string[] {
  if (ep === 'cuda') return ['cuda', 'cpu'];
  if (ep === 'dml') return ['dml', 'cpu'];
  return ['cpu'];
}

async function getOrCreateOnnxSession(
  resolvedModelPath: string,
  executionProvider: ExecutionProviderType
): Promise<ort.InferenceSession> {
  const stat = fs.statSync(resolvedModelPath);
  const cacheKey = `${resolvedModelPath}|${stat.mtimeMs}|${executionProvider}`;
  const existing = sessionCache.get(cacheKey);
  if (existing) return existing.session;

  const inflight = pendingSessionLoads.get(cacheKey);
  if (inflight) return inflight;

  const loadPromise = (async (): Promise<ort.InferenceSession> => {
    for (const [key, entry] of Array.from(sessionCache.entries())) {
      if (key.startsWith(`${resolvedModelPath}|`)) {
        sessionCache.delete(key);
        try {
          await entry.session.release();
        } catch {
          // Ignore stale session release errors
        }
      }
    }

    const session = await ort.InferenceSession.create(resolvedModelPath, {
      executionProviders: buildExecutionProviders(executionProvider),
    });
    sessionCache.set(cacheKey, { key: cacheKey, executionProvider, session });
    return session;
  })();

  pendingSessionLoads.set(cacheKey, loadPromise);
  try {
    return await loadPromise;
  } finally {
    if (pendingSessionLoads.get(cacheKey) === loadPromise) {
      pendingSessionLoads.delete(cacheKey);
    }
  }
}

interface RawBox {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  confidence: number;
  classIndex: number;
  maskCoeffs?: number[];
}

function computeIoU(a: RawBox, b: RawBox): number {
  const interX1 = Math.max(a.x1, b.x1);
  const interY1 = Math.max(a.y1, b.y1);
  const interX2 = Math.min(a.x2, b.x2);
  const interY2 = Math.min(a.y2, b.y2);
  const interW = Math.max(0, interX2 - interX1);
  const interH = Math.max(0, interY2 - interY1);
  const interArea = interW * interH;
  if (interArea <= 0) return 0;
  const areaA = Math.max(0, a.x2 - a.x1) * Math.max(0, a.y2 - a.y1);
  const areaB = Math.max(0, b.x2 - b.x1) * Math.max(0, b.y2 - b.y1);
  const union = areaA + areaB - interArea;
  return union > 0 ? interArea / union : 0;
}

function nonMaxSuppression(boxes: RawBox[], iouThreshold: number): RawBox[] {
  const sorted = [...boxes].sort((a, b) => b.confidence - a.confidence);
  const selected: RawBox[] = [];
  for (const candidate of sorted) {
    let suppressed = false;
    for (const kept of selected) {
      if (computeIoU(candidate, kept) > iouThreshold) {
        suppressed = true;
        break;
      }
    }
    if (!suppressed) {
      selected.push(candidate);
    }
  }
  return selected;
}

function extractMaskPolygonFromProto(
  coeffs: number[],
  protoData: Float32Array,
  protoDims: readonly number[],
  boxLetterbox: { x1: number; y1: number; x2: number; y2: number },
  inputSize: number,
  scale: number,
  padX: number,
  padY: number,
  origWidth: number,
  origHeight: number
): Array<{ x: number; y: number }> | null {
  if (protoDims.length !== 4 || coeffs.length === 0) return null;
  const [, nm, mh, mw] = protoDims;
  if (nm <= 0 || mh <= 0 || mw <= 0 || coeffs.length < nm) return null;

  const scaleX = mw / inputSize;
  const scaleY = mh / inputSize;
  const mx1 = Math.max(0, Math.floor(boxLetterbox.x1 * scaleX));
  const my1 = Math.max(0, Math.floor(boxLetterbox.y1 * scaleY));
  const mx2 = Math.min(mw - 1, Math.ceil(boxLetterbox.x2 * scaleX));
  const my2 = Math.min(mh - 1, Math.ceil(boxLetterbox.y2 * scaleY));

  if (mx2 <= mx1 || my2 <= my1) return null;

  const rowLeftX = new Map<number, number>();
  const rowRightX = new Map<number, number>();

  for (let my = my1; my <= my2; my++) {
    let minActiveX = -1;
    let maxActiveX = -1;
    for (let mx = mx1; mx <= mx2; mx++) {
      let sum = 0;
      for (let c = 0; c < nm; c++) {
        sum += coeffs[c] * protoData[c * mh * mw + my * mw + mx];
      }
      const prob = 1 / (1 + Math.exp(-sum));
      if (prob >= 0.5) {
        if (minActiveX === -1) minActiveX = mx;
        maxActiveX = mx;
      }
    }
    if (minActiveX !== -1) {
      rowLeftX.set(my, minActiveX);
      rowRightX.set(my, maxActiveX);
    }
  }

  const activeRows = Array.from(rowLeftX.keys()).sort((a, b) => a - b);
  if (activeRows.length < 3) return null;

  const step = Math.max(1, Math.floor(activeRows.length / 10));
  const sampledRows: number[] = [];
  for (let i = 0; i < activeRows.length; i += step) {
    sampledRows.push(activeRows[i]);
  }
  const lastRow = activeRows[activeRows.length - 1];
  if (sampledRows[sampledRows.length - 1] !== lastRow) {
    sampledRows.push(lastRow);
  }

  const toOrigPoint = (mx: number, my: number) => {
    const lx = (mx + 0.5) / scaleX;
    const ly = (my + 0.5) / scaleY;
    const ox = Math.max(0, Math.min(origWidth, (lx - padX) / scale));
    const oy = Math.max(0, Math.min(origHeight, (ly - padY) / scale));
    return { x: Math.round(ox), y: Math.round(oy) };
  };

  const polygon: Array<{ x: number; y: number }> = [];
  for (const r of sampledRows) {
    polygon.push(toOrigPoint(rowLeftX.get(r)!, r));
  }
  for (let i = sampledRows.length - 1; i >= 0; i--) {
    const r = sampledRows[i];
    polygon.push(toOrigPoint(rowRightX.get(r)!, r));
  }
  return polygon.length >= 4 ? polygon : null;
}

export class YoloOnnxDetectionProvider implements ITextRegionDetectionProvider {
  public readonly id: string;
  public readonly label: string;

  constructor(id = 'yolo_onnx', label = 'YOLO ONNX Detector (YOLO26 / YOLO11)') {
    this.id = id;
    this.label = label;
  }

  public checkAvailability(config: DetectionProviderConfig): ProviderAvailabilityStatus {
    const missingPaths: string[] = [];
    const configured = config.modelPath.trim();
    if (!configured) {
      missingPaths.push('Detection ONNX model path is not configured');
      return {
        providerId: config.providerId,
        label: this.label,
        available: false,
        reason:
          'No YOLO ONNX model weights file is configured. Set a .onnx model path in AI & OCR Settings (or place weights in data/models/).',
        missingPaths,
        executionProvider: config.executionProvider,
      };
    }

    const resolved = fileStorageService.resolveModelFilePath(configured);
    if (!fs.existsSync(resolved)) {
      missingPaths.push(configured);
      return {
        providerId: config.providerId,
        label: this.label,
        available: false,
        reason: `Configured detection ONNX model was not found on disk: ${configured}`,
        missingPaths,
        executionProvider: config.executionProvider,
        details: { resolvedPath: resolved },
      };
    }

    const stat = fs.statSync(resolved);
    if (!stat.isFile()) {
      missingPaths.push(configured);
      return {
        providerId: config.providerId,
        label: this.label,
        available: false,
        reason: `Configured detection path is not a file: ${configured}`,
        missingPaths,
        executionProvider: config.executionProvider,
      };
    }

    return {
      providerId: config.providerId,
      label: this.label,
      available: true,
      reason: null,
      missingPaths: [],
      executionProvider: config.executionProvider,
      details: {
        resolvedPath: resolved,
        fileName: path.basename(resolved),
        sizeBytes: stat.size,
        modelVariant: config.modelVariant,
        inputSize: config.inputSize,
      },
    };
  }

  public async detect(
    imagePath: string,
    config: DetectionProviderConfig
  ): Promise<DetectionInferenceResult> {
    const availability = this.checkAvailability(config);
    if (!availability.available) {
      throw new AppError(
        422,
        'DETECTION_MODEL_UNAVAILABLE',
        availability.reason ?? 'Detection ONNX model is unavailable.',
        availability.missingPaths.map((msg) => ({ field: 'modelPath', message: msg }))
      );
    }

    if (!fs.existsSync(imagePath)) {
      throw new AppError(404, 'PAGE_IMAGE_MISSING', `Page image file does not exist: ${imagePath}`);
    }

    const resolvedModelPath = fileStorageService.resolveModelFilePath(config.modelPath);
    const warnings: string[] = [];

    const meta = await sharp(imagePath).metadata();
    const origWidth = meta.width ?? 0;
    const origHeight = meta.height ?? 0;
    if (origWidth <= 0 || origHeight <= 0) {
      throw new AppError(422, 'INVALID_IMAGE_DIMENSIONS', 'Unable to read page image dimensions.');
    }

    const inputSize = Math.max(128, Math.round(config.inputSize || 640));
    const scale = Math.min(inputSize / origWidth, inputSize / origHeight);
    const resizedW = Math.max(1, Math.round(origWidth * scale));
    const resizedH = Math.max(1, Math.round(origHeight * scale));
    const padX = Math.floor((inputSize - resizedW) / 2);
    const padY = Math.floor((inputSize - resizedH) / 2);

    const { data: rgbBuffer } = await sharp(imagePath)
      .removeAlpha()
      .resize(resizedW, resizedH, { fit: 'fill' })
      .extend({
        top: padY,
        bottom: inputSize - resizedH - padY,
        left: padX,
        right: inputSize - resizedW - padX,
        background: { r: 114, g: 114, b: 114 },
      })
      .raw()
      .toBuffer({ resolveWithObject: true });

    const area = inputSize * inputSize;
    const chw = new Float32Array(3 * area);
    for (let i = 0; i < area; i++) {
      chw[i] = rgbBuffer[i * 3] / 255;
      chw[area + i] = rgbBuffer[i * 3 + 1] / 255;
      chw[2 * area + i] = rgbBuffer[i * 3 + 2] / 255;
    }

    let session: ort.InferenceSession;
    try {
      session = await getOrCreateOnnxSession(resolvedModelPath, config.executionProvider);
    } catch (err) {
      throw new AppError(
        422,
        'ONNX_SESSION_LOAD_FAILED',
        `Failed to load YOLO ONNX session from '${config.modelPath}': ${
          err instanceof Error ? err.message : String(err)
        }`
      );
    }

    const inputName = session.inputNames[0];
    if (!inputName) {
      throw new AppError(422, 'INVALID_ONNX_MODEL', 'YOLO ONNX model exposes no input tensor.');
    }

    const inputTensor = new ort.Tensor('float32', chw, [1, 3, inputSize, inputSize]);
    let outputs: ort.InferenceSession.ReturnType | null = null;
    const outerBubbles: Array<OuterBoundingBox & { used?: boolean }> = [];
    const textCandidates: DetectedTextRegionCandidate[] = [];

    try {
      outputs = await session.run({ [inputName]: inputTensor });

      const outputNames = session.outputNames;
      const primaryTensor = outputs[outputNames[0]];
      if (!primaryTensor) {
        throw new AppError(422, 'INVALID_ONNX_OUTPUT', 'YOLO ONNX inference produced no output.');
      }

    const protoTensor = outputNames.length > 1 ? outputs[outputNames[1]] : undefined;
    const protoDims = protoTensor?.dims ?? [];
    const protoData = protoTensor ? (protoTensor.data as Float32Array) : null;
    const maskDim = protoDims.length === 4 ? protoDims[1] : 0;

    const dims = primaryTensor.dims;
    const rawData = primaryTensor.data as Float32Array;
    const rawBoxes: RawBox[] = [];
    const confThresh = Math.max(0.01, Math.min(0.99, config.confidenceThreshold));
    const iouThresh = Math.max(0.05, Math.min(0.99, config.iouThreshold));

    const isEndToEndYolo26 =
      dims.length === 3 &&
      dims[2] >= 6 &&
      (config.modelVariant === 'yolo26' || dims[2] === 6 || dims[2] === 6 + maskDim);

    if (isEndToEndYolo26) {
      // Shape [1, N, 6 (+ maskDim)] -> [x1, y1, x2, y2, conf, classId, ...maskCoeffs]
      const numDet = dims[1];
      const stride = dims[2];
      for (let i = 0; i < numDet; i++) {
        const offset = i * stride;
        const conf = rawData[offset + 4];
        if (!Number.isFinite(conf) || conf < confThresh) continue;

        let x1 = rawData[offset];
        let y1 = rawData[offset + 1];
        let x2 = rawData[offset + 2];
        let y2 = rawData[offset + 3];
        if (Math.max(Math.abs(x1), Math.abs(y1), Math.abs(x2), Math.abs(y2)) <= 1.5) {
          x1 *= inputSize;
          y1 *= inputSize;
          x2 *= inputSize;
          y2 *= inputSize;
        }
        const classIndex = Math.max(0, Math.round(rawData[offset + 5]));
        const maskCoeffs =
          maskDim > 0 && stride >= 6 + maskDim
            ? Array.from(rawData.slice(offset + 6, offset + 6 + maskDim))
            : undefined;
        rawBoxes.push({ x1, y1, x2, y2, confidence: conf, classIndex, maskCoeffs });
      }
    } else if (dims.length === 3) {
      // YOLO11 / YOLOv8 standard shape: [1, 4 + C (+ maskDim), anchors] or [1, anchors, 4 + C (+ maskDim)]
      const dim1 = dims[1];
      const dim2 = dims[2];
      const transposed = dim1 > dim2 && dim2 >= 5;
      const channels = transposed ? dim2 : dim1;
      const numAnchors = transposed ? dim1 : dim2;
      const numClasses = Math.max(1, channels - 4 - maskDim);

      const readVal = (anchorIdx: number, chIdx: number) =>
        transposed
          ? rawData[anchorIdx * channels + chIdx]
          : rawData[chIdx * numAnchors + anchorIdx];

      const preNms: RawBox[] = [];
      for (let a = 0; a < numAnchors; a++) {
        let bestClass = 0;
        let bestScore = -Infinity;
        for (let c = 0; c < numClasses; c++) {
          const score = readVal(a, 4 + c);
          if (score > bestScore) {
            bestScore = score;
            bestClass = c;
          }
        }
        if (!Number.isFinite(bestScore) || bestScore < confThresh) continue;

        let cx = readVal(a, 0);
        let cy = readVal(a, 1);
        let bw = readVal(a, 2);
        let bh = readVal(a, 3);
        if (Math.max(Math.abs(cx), Math.abs(cy), Math.abs(bw), Math.abs(bh)) <= 1.5) {
          cx *= inputSize;
          cy *= inputSize;
          bw *= inputSize;
          bh *= inputSize;
        }
        const maskCoeffs: number[] = [];
        if (maskDim > 0) {
          for (let m = 0; m < maskDim; m++) {
            maskCoeffs.push(readVal(a, 4 + numClasses + m));
          }
        }
        preNms.push({
          x1: cx - bw / 2,
          y1: cy - bh / 2,
          x2: cx + bw / 2,
          y2: cy + bh / 2,
          confidence: bestScore,
          classIndex: bestClass,
          maskCoeffs: maskCoeffs.length > 0 ? maskCoeffs : undefined,
        });
      }
      rawBoxes.push(...nonMaxSuppression(preNms, iouThresh));
    } else if (dims.length === 2 && dims[1] >= 6) {
      // Flattened [N, 6(+maskDim)]
      const numDet = dims[0];
      const stride = dims[1];
      for (let i = 0; i < numDet; i++) {
        const offset = i * stride;
        const conf = rawData[offset + 4];
        if (!Number.isFinite(conf) || conf < confThresh) continue;
        let x1 = rawData[offset];
        let y1 = rawData[offset + 1];
        let x2 = rawData[offset + 2];
        let y2 = rawData[offset + 3];
        if (Math.max(Math.abs(x1), Math.abs(y1), Math.abs(x2), Math.abs(y2)) <= 1.5) {
          x1 *= inputSize;
          y1 *= inputSize;
          x2 *= inputSize;
          y2 *= inputSize;
        }
        const classIndex = Math.max(0, Math.round(rawData[offset + 5]));
        rawBoxes.push({ x1, y1, x2, y2, confidence: conf, classIndex });
      }
    } else {
      warnings.push(`Unrecognized YOLO output tensor shape [${dims.join(', ')}].`);
    }

    // Map letterbox detections to original page coordinates & split outer_bubble vs text detections

    for (const box of rawBoxes) {
      const ox1 = Math.max(0, Math.min(origWidth, (box.x1 - padX) / scale));
      const oy1 = Math.max(0, Math.min(origHeight, (box.y1 - padY) / scale));
      const ox2 = Math.max(0, Math.min(origWidth, (box.x2 - padX) / scale));
      const oy2 = Math.max(0, Math.min(origHeight, (box.y2 - padY) / scale));
      const bw = Math.round(ox2 - ox1);
      const bh = Math.round(oy2 - oy1);
      if (bw < 4 || bh < 4) continue;

      const mappedClass =
        config.classMapping[box.classIndex] ??
        config.classes[box.classIndex] ??
        'unknown_text';

      if (mappedClass === 'outer_bubble') {
        outerBubbles.push({
          x: Math.round(ox1),
          y: Math.round(oy1),
          width: bw,
          height: bh,
          confidence: Number(box.confidence.toFixed(4)),
        });
        continue;
      }

      const segmentation =
        box.maskCoeffs && protoData
          ? extractMaskPolygonFromProto(
              box.maskCoeffs,
              protoData,
              protoDims,
              box,
              inputSize,
              scale,
              padX,
              padY,
              origWidth,
              origHeight
            )
          : null;

      textCandidates.push({
        regionClass: mappedClass,
        x: Math.round(ox1),
        y: Math.round(oy1),
        width: bw,
        height: bh,
        confidence: Number(box.confidence.toFixed(4)),
        outerBbox: null,
        segmentation,
        classIndex: box.classIndex,
      });
    }
    } finally {
      disposeOrtTensor(inputTensor);
      if (outputs) {
        for (const tensor of Object.values(outputs)) {
          disposeOrtTensor(tensor);
        }
      }
    }

    // Associate outer bubble containers enclosing inner text detections
    for (const cand of textCandidates) {
      const cx = cand.x + cand.width / 2;
      const cy = cand.y + cand.height / 2;
      let bestBubble: (OuterBoundingBox & { used?: boolean }) | null = null;
      let bestArea = Infinity;
      for (const bubble of outerBubbles) {
        const inside =
          cx >= bubble.x &&
          cx <= bubble.x + bubble.width &&
          cy >= bubble.y &&
          cy <= bubble.y + bubble.height;
        if (inside) {
          const areaVal = bubble.width * bubble.height;
          if (areaVal < bestArea) {
            bestArea = areaVal;
            bestBubble = bubble;
          }
        }
      }
      if (bestBubble) {
        bestBubble.used = true;
        cand.outerBbox = {
          x: bestBubble.x,
          y: bestBubble.y,
          width: bestBubble.width,
          height: bestBubble.height,
          confidence: bestBubble.confidence,
        };
      }
    }

    // Fallback: any standalone outer_bubble with no inner text candidate becomes a speech_bubble region
    for (const bubble of outerBubbles) {
      if (!bubble.used) {
        textCandidates.push({
          regionClass: 'speech_bubble',
          x: bubble.x,
          y: bubble.y,
          width: bubble.width,
          height: bubble.height,
          confidence: bubble.confidence ?? 0.5,
          outerBbox: {
            x: bubble.x,
            y: bubble.y,
            width: bubble.width,
            height: bubble.height,
            confidence: bubble.confidence,
          },
          segmentation: null,
          classIndex: -1,
        });
      }
    }

    return {
      providerId: config.providerId,
      modelVariant: config.modelVariant,
      modelVersion: path.basename(resolvedModelPath),
      imageWidth: origWidth,
      imageHeight: origHeight,
      candidates: textCandidates,
      warnings,
    };
  }
}

/**
 * Translation/OCR Detection Provider backed by TypeBubbleX's existing Koharu
 * RF-DETR Seg 2XL ONNX instance segmentation pipeline (zero duplicate ONNX
 * sessions, zero YOLO fallback).
 *
 * Class mapping (verified against `onnx_config.json`):
 *   0: text -> `speech_bubble` (when inside a class-2 bubble) or `text_outside_bubble`
 *   1: onomatopoeia -> `sfx`
 *   2: bubble -> outer bubble container (`outerBbox` + segmentation contour polygon)
 *   3: panel -> ignored for text regions
 */
export class RfDetrSegDetectionProvider implements ITextRegionDetectionProvider {
  public readonly id = 'rfdetr_seg_2xl';
  public readonly label = 'Koharu RF-DETR Seg 2XL (Instance Segmentation)';

  public checkAvailability(config: DetectionProviderConfig): ProviderAvailabilityStatus {
    return rfDetrBubbleService.getAvailability(config.executionProvider);
  }

  public async detect(
    imagePath: string,
    config: DetectionProviderConfig
  ): Promise<DetectionInferenceResult> {
    const availability = this.checkAvailability(config);
    const modelStatus = modelManager.getModelStatus(KOHARU_RFDETR_SEG_MODEL_ID);
    if (!availability.available || !modelStatus.filePath) {
      throw new AppError(
        422,
        'DETECTION_MODEL_UNAVAILABLE',
        availability.reason ??
          'Koharu RF-DETR Seg 2XL is not installed. Open Settings → Model Manager to download and install it.'
      );
    }

    const result = await comicTextDetectionService.detectPage(imagePath, {
      modelId: KOHARU_RFDETR_SEG_MODEL_ID,
      modelPath: modelStatus.filePath,
      executionProvider: config.executionProvider,
      confidenceThreshold: config.confidenceThreshold,
      iouThreshold: config.iouThreshold,
    });

    const enrichedInputs = result.detections.map((d) => {
      const polygon =
        d.instanceMask && d.instanceMask.pixelCount > 0
          ? extractContourPolygonFromBinaryMask(
              d.instanceMask.data,
              d.instanceMask.width,
              d.instanceMask.height,
              d.instanceMask.x,
              d.instanceMask.y,
              64
            )
          : null;
      return {
        classId: d.classId,
        className: d.className,
        confidence: d.confidence,
        x: d.x,
        y: d.y,
        width: d.width,
        height: d.height,
        polygon: polygon && polygon.length >= 3 ? polygon : null,
      };
    });

    const validation = validateRfDetrDetectionBatch(
      enrichedInputs,
      result.width,
      result.height
    );
    if (!validation.valid) {
      throw new AppError(
        422,
        'INVALID_DETECTION_RESULTS',
        validation.error ?? 'RF-DETR detection results failed validation.'
      );
    }

    const built = buildTranslationRegionsFromRfDetr(validation.detections);
    const candidates: DetectedTextRegionCandidate[] = built.map((item) => ({
      regionClass: item.regionClass,
      x: item.x,
      y: item.y,
      width: item.width,
      height: item.height,
      confidence: item.confidence,
      outerBbox: item.outerBbox,
      segmentation: item.segmentation,
      associatedTextDetections: item.associatedTextDetections,
      sourceDetectionId: item.sourceDetectionId,
      classIndex:
        item.regionClass === 'speech_bubble'
          ? 2
          : item.regionClass === 'sfx'
            ? 1
            : 0,
    }));

    return {
      providerId: this.id,
      modelVariant: 'rfdetr-seg-2xl',
      modelVersion: modelStatus.version,
      imageWidth: result.width,
      imageHeight: result.height,
      candidates,
      warnings: [],
    };
  }
}

const detectionProviders = new Map<string, ITextRegionDetectionProvider>([
  ['rfdetr_seg_2xl', new RfDetrSegDetectionProvider()],
  ['yolo_onnx', new YoloOnnxDetectionProvider('yolo_onnx', 'YOLO ONNX Detector (YOLO26 / YOLO11)')],
  [
    'custom_yolo_onnx',
    new YoloOnnxDetectionProvider('custom_yolo_onnx', 'Custom YOLO ONNX Weights'),
  ],
]);

export function getDetectionProvider(providerId: string): ITextRegionDetectionProvider {
  const provider = detectionProviders.get(providerId);
  if (!provider) {
    throw new AppError(
      400,
      'UNKNOWN_DETECTION_PROVIDER',
      `Detection provider '${providerId}' is not registered.`
    );
  }
  return provider;
}

export function listDetectionProviderStatuses(
  config: DetectionProviderConfig
): ProviderAvailabilityStatus[] {
  return Array.from(detectionProviders.values()).map((provider) =>
    provider.checkAvailability({
      ...config,
      providerId: provider.id as DetectionProviderConfig['providerId'],
    })
  );
}
