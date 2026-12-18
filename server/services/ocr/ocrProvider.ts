import fs from 'node:fs';
import path from 'node:path';
import * as ort from 'onnxruntime-node';
import sharp from 'sharp';
import type { OcrOrientationMode, TextWritingDirection } from '../../../shared/constants/domain.ts';
import type {
  ExecutionProviderType,
  OcrLineBox,
  OcrPreprocessOptions,
  OcrProviderConfig,
  ProviderAvailabilityStatus,
} from '../../../shared/types/phase5.ts';
import {
  computeCenteredCropPlan,
  mapCropRectToPagePolygonAndBbox,
} from '../../../shared/utils/regionGeometry.ts';
import { AppError } from '../../middleware/errorHandler.ts';
import { fileStorageService } from '../fileStorageService.ts';
import {
  GPU_EP_ERROR_CODE,
  gpuDiagnosticsService,
} from '../runtime/gpuDiagnosticsService.ts';
import {
  buildOrtSessionOptions,
  delayMs,
  disposeOrtTensor,
  isCudaOutOfMemoryError,
  registerGpuSessionReleaser,
  releaseAllGpuSessions,
  releaseOtherGpuSessions,
} from '../runtime/gpuSessionCoordinator.ts';

export interface CropPreprocessResult {
  cropPngBuffer: Buffer;
  ocrInputPngBuffer: Buffer;
  cropX: number;
  cropY: number;
  cropWidth: number;
  cropHeight: number;
  wasUpscaled: boolean;
  preprocessScale: number;
  effectivePaddingPx: number;
  originCenterX: number;
  originCenterY: number;
  rotation: number;
  isVertical: boolean;
}

export interface OcrRecognitionOptions {
  isVertical: boolean;
  languageHint: string;
  writingDirection?: TextWritingDirection;
  orientationMode?: OcrOrientationMode;
  cropSize?: { width: number; height: number };
  preprocessScale?: number;
  cropOrigin?: {
    originCenterX: number;
    originCenterY: number;
    rotation: number;
  };
}

export interface OcrRecognitionOutput {
  providerId: string;
  rawText: string;
  confidence: number | null;
  language: string;
  lineBoxes?: OcrLineBox[];
}

export interface IOcrProvider {
  readonly id: string;
  readonly label: string;
  checkAvailability(config: OcrProviderConfig): ProviderAvailabilityStatus;
  validateModels?(config: OcrProviderConfig): Promise<ProviderAvailabilityStatus>;
  recognizeCrop(
    preprocessedPngBuffer: Buffer,
    options: OcrRecognitionOptions,
    config: OcrProviderConfig
  ): Promise<OcrRecognitionOutput>;
}

const ocrSessionCache = new Map<string, ort.InferenceSession>();
const ocrSessionEpCache = new Map<string, ExecutionProviderType>();
const vocabCache = new Map<string, string[]>();
const paddleDictCache = new Map<string, string[]>();
const pendingOcrSessionLoads = new Map<string, Promise<ort.InferenceSession>>();

async function releaseOcrSessionByKey(key: string): Promise<boolean> {
  const session = ocrSessionCache.get(key);
  if (!session) return false;
  ocrSessionCache.delete(key);
  ocrSessionEpCache.delete(key);
  try {
    await session.release();
  } catch {
    // Ignore session release error
  }
  return true;
}

export async function releaseOcrGpuSessions(exceptKeys?: ReadonlySet<string>): Promise<number> {
  const keysToRelease: string[] = [];
  for (const [key, ep] of ocrSessionEpCache.entries()) {
    if (ep !== 'cpu' && !exceptKeys?.has(key)) {
      keysToRelease.push(key);
    }
  }
  let released = 0;
  for (const key of keysToRelease) {
    if (await releaseOcrSessionByKey(key)) {
      released += 1;
    }
  }
  return released;
}

registerGpuSessionReleaser('ocr_onnx', releaseOcrGpuSessions);

export async function releaseOcrModelCachesForPath(filePath: string): Promise<void> {
  const resolved = path.resolve(filePath);
  for (const key of Array.from(ocrSessionCache.keys())) {
    if (key.startsWith(`${resolved}|`)) {
      await releaseOcrSessionByKey(key);
    }
  }
  for (const key of Array.from(vocabCache.keys())) {
    if (key.startsWith(`${resolved}|`)) {
      vocabCache.delete(key);
    }
  }
  for (const key of Array.from(paddleDictCache.keys())) {
    if (key.startsWith(`${resolved}|`)) {
      paddleDictCache.delete(key);
    }
  }
}

async function getOrCreateOcrSession(
  resolvedPath: string,
  executionProvider: ExecutionProviderType,
  options?: { preserveCompanionPaths?: string[] }
): Promise<ort.InferenceSession> {
  const stat = fs.statSync(resolvedPath);
  const cacheKey = `${resolvedPath}|${stat.mtimeMs}|${executionProvider}`;
  const existing = ocrSessionCache.get(cacheKey);
  if (existing) return existing;

  const inflight = pendingOcrSessionLoads.get(cacheKey);
  if (inflight) return inflight;

  const loadPromise = (async (): Promise<ort.InferenceSession> => {
    for (const key of Array.from(ocrSessionCache.keys())) {
      if (key.startsWith(`${resolvedPath}|`)) {
        await releaseOcrSessionByKey(key);
      }
    }

    if (executionProvider !== 'cpu') {
      const preserveKeys = new Set<string>([cacheKey]);
      if (options?.preserveCompanionPaths) {
        for (const compPath of options.preserveCompanionPaths) {
          const resolvedComp = path.resolve(compPath);
          for (const existingKey of ocrSessionCache.keys()) {
            if (existingKey.startsWith(`${resolvedComp}|`)) {
              preserveKeys.add(existingKey);
            }
          }
        }
      }
      // Evict heavy cleaning/detection GPU sessions (e.g. RF-DETR, LaMa) before loading OCR on GPU
      await releaseOtherGpuSessions('ocr_onnx', preserveKeys);
    }

    if (executionProvider === 'cuda') {
      await gpuDiagnosticsService.ensureCudaReadyForInference();
    }

    try {
      let session: ort.InferenceSession;
      try {
        session = await ort.InferenceSession.create(
          resolvedPath,
          buildOrtSessionOptions(executionProvider)
        );
      } catch (firstErr) {
        if (executionProvider === 'cuda' && isCudaOutOfMemoryError(firstErr)) {
          console.warn(
            `[TypeBubbleX][OCR] CUDA OOM initializing '${path.basename(
              resolvedPath
            )}'; releasing all resident GPU sessions and retrying in low-memory mode...`
          );
          await releaseAllGpuSessions();
          await delayMs(150);
          session = await ort.InferenceSession.create(
            resolvedPath,
            buildOrtSessionOptions('cuda', { lowMemoryMode: true })
          );
        } else {
          throw firstErr;
        }
      }
      ocrSessionCache.set(cacheKey, session);
      ocrSessionEpCache.set(cacheKey, executionProvider);
      return session;
    } catch (err) {
      if (executionProvider !== 'cpu' || gpuDiagnosticsService.isGpuRuntimeError(err)) {
        throw new AppError(
          500,
          GPU_EP_ERROR_CODE,
          gpuDiagnosticsService.formatGpuExecutionError(err, executionProvider)
        );
      }
      throw err;
    }
  })();

  pendingOcrSessionLoads.set(cacheKey, loadPromise);
  try {
    return await loadPromise;
  } finally {
    if (pendingOcrSessionLoads.get(cacheKey) === loadPromise) {
      pendingOcrSessionLoads.delete(cacheKey);
    }
  }
}

function loadVocabTokens(resolvedPath: string): string[] {
  const stat = fs.statSync(resolvedPath);
  const key = `${resolvedPath}|${stat.mtimeMs}`;
  const cached = vocabCache.get(key);
  if (cached) return cached;

  const raw = fs.readFileSync(resolvedPath, 'utf8');
  let tokens: string[] = [];
  if (resolvedPath.toLowerCase().endsWith('.json')) {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      tokens = parsed.map((v) => String(v));
    } else if (parsed?.model?.vocab && typeof parsed.model.vocab === 'object') {
      const entries = Object.entries(parsed.model.vocab as Record<string, number>);
      entries.sort((a, b) => a[1] - b[1]);
      tokens = entries.map(([tok]) => tok);
    } else if (typeof parsed === 'object' && parsed !== null) {
      const entries = Object.entries(parsed as Record<string, number>);
      entries.sort((a, b) => a[1] - b[1]);
      tokens = entries.map(([tok]) => tok);
    }
  } else {
    tokens = raw.split(/\r?\n/);
    if (tokens.length > 0 && tokens[tokens.length - 1] === '') {
      tokens.pop();
    }
  }

  vocabCache.set(key, tokens);
  return tokens;
}

export async function cropAndPreprocessRegion(
  sourceImagePath: string,
  bounds: { x: number; y: number; width: number; height: number; rotation?: number },
  writingDirection: TextWritingDirection,
  preprocess: OcrPreprocessOptions,
  orientationMode?: OcrOrientationMode
): Promise<CropPreprocessResult> {
  if (!fs.existsSync(sourceImagePath)) {
    throw new AppError(404, 'PAGE_IMAGE_MISSING', `Page image file not found: ${sourceImagePath}`);
  }

  const image = sharp(sourceImagePath);
  const meta = await image.metadata();
  const imgW = meta.width ?? 0;
  const imgH = meta.height ?? 0;
  if (imgW <= 0 || imgH <= 0) {
    throw new AppError(422, 'INVALID_IMAGE_DIMENSIONS', 'Could not read image dimensions for crop.');
  }

  const plan = computeCenteredCropPlan(bounds, preprocess.paddingPx ?? 0, imgW, imgH);

  let extractPipeline = sharp(sourceImagePath)
    .extract({
      left: plan.extractLeft,
      top: plan.extractTop,
      width: plan.extractWidth,
      height: plan.extractHeight,
    })
    .toColorspace('srgb')
    .removeAlpha();

  if (plan.extendTop > 0 || plan.extendBottom > 0 || plan.extendLeft > 0 || plan.extendRight > 0) {
    extractPipeline = extractPipeline.extend({
      top: plan.extendTop,
      bottom: plan.extendBottom,
      left: plan.extendLeft,
      right: plan.extendRight,
      background: { r: 255, g: 255, b: 255 },
    });
  }

  let cropPngBuffer: Buffer;

  if (plan.isRotated) {
    // Inverse rotate around exact centered patch so angled text is straightened before OCR
    const rotatedPatchBuffer = await extractPipeline
      .rotate(-plan.rotation, { background: { r: 255, g: 255, b: 255 } })
      .png()
      .toBuffer();

    const rotMeta = await sharp(rotatedPatchBuffer).metadata();
    const rotW = Math.max(plan.cropWidth, rotMeta.width ?? plan.cropWidth);
    const rotH = Math.max(plan.cropHeight, rotMeta.height ?? plan.cropHeight);
    const cropLeft = Math.max(0, Math.round((rotW - plan.cropWidth) / 2));
    const cropTop = Math.max(0, Math.round((rotH - plan.cropHeight) / 2));

    cropPngBuffer = await sharp(rotatedPatchBuffer)
      .extract({
        left: cropLeft,
        top: cropTop,
        width: Math.min(plan.cropWidth, rotW - cropLeft),
        height: Math.min(plan.cropHeight, rotH - cropTop),
      })
      .png()
      .toBuffer();
  } else {
    cropPngBuffer = await extractPipeline.png().toBuffer();
  }

  let pipeline = sharp(cropPngBuffer);
  if (preprocess.grayscale) {
    pipeline = pipeline.grayscale();
  }
  const contrast = Number(preprocess.contrastBoost ?? 1);
  if (Number.isFinite(contrast) && Math.abs(contrast - 1) > 0.01) {
    const intercept = -(128 * contrast) + 128;
    pipeline = pipeline.linear(contrast, intercept);
  }

  let wasUpscaled = false;
  let preprocessScale = 1;
  if (preprocess.upscaleSmallCrops && Math.min(plan.cropWidth, plan.cropHeight) < 48) {
    const scaleFactor = Math.min(
      4,
      Math.ceil(64 / Math.max(1, Math.min(plan.cropWidth, plan.cropHeight)))
    );
    pipeline = pipeline.resize(plan.cropWidth * scaleFactor, plan.cropHeight * scaleFactor, {
      kernel: sharp.kernel.lanczos3,
    });
    wasUpscaled = true;
    preprocessScale = scaleFactor;
  }

  const isVertical =
    orientationMode === 'vertical'
      ? true
      : orientationMode === 'horizontal'
      ? false
      : writingDirection === 'vertical_rtl' ||
        writingDirection === 'vertical_ltr' ||
        (writingDirection === 'auto' && plan.cropHeight > plan.cropWidth * 1.35);

  const ocrInputPngBuffer = await pipeline.png().toBuffer();

  return {
    cropPngBuffer,
    ocrInputPngBuffer,
    cropX: plan.desiredLeft,
    cropY: plan.desiredTop,
    cropWidth: plan.cropWidth,
    cropHeight: plan.cropHeight,
    wasUpscaled,
    preprocessScale,
    effectivePaddingPx: plan.effectivePaddingPx,
    originCenterX: plan.originCenterX,
    originCenterY: plan.originCenterY,
    rotation: plan.rotation,
    isVertical,
  };
}

function argmaxWithProb(logits: Float32Array, offset: number, vocabSize: number): { id: number; prob: number } {
  let maxVal = -Infinity;
  let maxIdx = 0;
  for (let i = 0; i < vocabSize; i++) {
    const v = logits[offset + i];
    if (v > maxVal) {
      maxVal = v;
      maxIdx = i;
    }
  }
  let sumExp = 0;
  for (let i = 0; i < vocabSize; i++) {
    sumExp += Math.exp(logits[offset + i] - maxVal);
  }
  const prob = sumExp > 0 ? 1 / sumExp : 0;
  return { id: maxIdx, prob };
}

export class MangaOcrOnnxProvider implements IOcrProvider {
  public readonly id = 'manga_ocr_onnx';
  public readonly label = 'Manga OCR ONNX (Encoder / Decoder)';

  public checkAvailability(config: OcrProviderConfig): ProviderAvailabilityStatus {
    const missingPaths: string[] = [];
    const required = [
      { label: 'Manga OCR Encoder (.onnx)', path: config.mangaOcrEncoderPath },
      { label: 'Manga OCR Decoder (.onnx)', path: config.mangaOcrDecoderPath },
      { label: 'Manga OCR Vocab (.txt/.json)', path: config.mangaOcrVocabPath },
    ];

    for (const item of required) {
      if (!item.path.trim()) {
        missingPaths.push(`${item.label} is not configured`);
      } else {
        const resolved = fileStorageService.resolveModelFilePath(item.path);
        if (!fs.existsSync(resolved)) {
          missingPaths.push(`${item.label}: ${item.path}`);
        }
      }
    }

    if (missingPaths.length > 0) {
      return {
        providerId: this.id,
        label: this.label,
        available: false,
        reason:
          'Manga OCR ONNX requires encoder.onnx, decoder.onnx, and vocab files configured in AI & OCR Settings.',
        missingPaths,
        executionProvider: config.executionProvider,
      };
    }

    return {
      providerId: this.id,
      label: this.label,
      available: true,
      reason: null,
      missingPaths: [],
      executionProvider: config.executionProvider,
      details: {
        encoder: path.basename(config.mangaOcrEncoderPath),
        decoder: path.basename(config.mangaOcrDecoderPath),
        vocab: path.basename(config.mangaOcrVocabPath),
      },
    };
  }

  public async validateModels(config: OcrProviderConfig): Promise<ProviderAvailabilityStatus> {
    const fileStatus = this.checkAvailability(config);
    if (!fileStatus.available) {
      return fileStatus;
    }

    try {
      const encoderPath = fileStorageService.resolveModelFilePath(config.mangaOcrEncoderPath);
      const decoderPath = fileStorageService.resolveModelFilePath(config.mangaOcrDecoderPath);
      const vocabPath = fileStorageService.resolveModelFilePath(config.mangaOcrVocabPath);

      const vocab = loadVocabTokens(vocabPath);
      if (vocab.length === 0) {
        return {
          providerId: this.id,
          label: this.label,
          available: false,
          reason: `Manga OCR vocabulary file is empty: ${config.mangaOcrVocabPath}`,
          missingPaths: [`Empty vocab: ${config.mangaOcrVocabPath}`],
          executionProvider: config.executionProvider,
        };
      }

      // Load sequentially to avoid concurrent peak GPU VRAM spikes during validation
      const encoderSession = await getOrCreateOcrSession(encoderPath, config.executionProvider);
      const encoderInputs = [...encoderSession.inputNames];
      if (config.executionProvider !== 'cpu') {
        await releaseOcrModelCachesForPath(encoderPath);
      }

      const decoderSession = await getOrCreateOcrSession(decoderPath, config.executionProvider);
      const decoderInputs = [...decoderSession.inputNames];
      if (config.executionProvider !== 'cpu') {
        await releaseOcrModelCachesForPath(decoderPath);
      }

      const hasEncoderInput = encoderInputs.length > 0;
      const hasDecoderInputs =
        decoderInputs.includes('input_ids') &&
        decoderInputs.some((n) => n.includes('encoder') || n.includes('hidden'));

      if (!hasEncoderInput || !hasDecoderInputs) {
        return {
          providerId: this.id,
          label: this.label,
          available: false,
          reason: `Incompatible Manga OCR ONNX signature. Encoder inputs=[${encoderInputs.join(', ')}], Decoder inputs=[${decoderInputs.join(', ')}].`,
          missingPaths: [],
          executionProvider: config.executionProvider,
        };
      }

      return {
        providerId: this.id,
        label: this.label,
        available: true,
        reason: null,
        missingPaths: [],
        executionProvider: config.executionProvider,
        details: {
          encoder: path.basename(config.mangaOcrEncoderPath),
          decoder: path.basename(config.mangaOcrDecoderPath),
          vocab: path.basename(config.mangaOcrVocabPath),
          vocabTokens: vocab.length,
          encoderInputs,
          decoderInputs,
        },
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return {
        providerId: this.id,
        label: this.label,
        available: false,
        reason: `Manga OCR ONNX load failed: ${msg}`,
        missingPaths: [],
        executionProvider: config.executionProvider,
      };
    }
  }

  public async recognizeCrop(
    preprocessedPngBuffer: Buffer,
    options: OcrRecognitionOptions,
    config: OcrProviderConfig
  ): Promise<OcrRecognitionOutput> {
    const status = this.checkAvailability(config);
    if (!status.available) {
      throw new AppError(
        422,
        'OCR_MODEL_UNAVAILABLE',
        status.reason ?? 'Manga OCR ONNX files are missing.',
        status.missingPaths.map((msg) => ({ field: 'ocrPath', message: msg }))
      );
    }

    const encoderPath = fileStorageService.resolveModelFilePath(config.mangaOcrEncoderPath);
    const decoderPath = fileStorageService.resolveModelFilePath(config.mangaOcrDecoderPath);
    const vocabPath = fileStorageService.resolveModelFilePath(config.mangaOcrVocabPath);

    const vocab = loadVocabTokens(vocabPath);
    const encoderSession = await getOrCreateOcrSession(encoderPath, config.executionProvider, {
      preserveCompanionPaths: [decoderPath],
    });

    // ViT pixel_values: [1, 3, 224, 224] normalized to [-1, 1]
    const size = 224;
    const { data: rawRgb } = await sharp(preprocessedPngBuffer)
      .removeAlpha()
      .resize(size, size, { fit: 'contain', background: { r: 255, g: 255, b: 255 } })
      .raw()
      .toBuffer({ resolveWithObject: true });

    const area = size * size;
    const pixelValues = new Float32Array(3 * area);
    for (let i = 0; i < area; i++) {
      pixelValues[i] = (rawRgb[i * 3] / 255 - 0.5) / 0.5;
      pixelValues[area + i] = (rawRgb[i * 3 + 1] / 255 - 0.5) / 0.5;
      pixelValues[2 * area + i] = (rawRgb[i * 3 + 2] / 255 - 0.5) / 0.5;
    }

    const encInputName = encoderSession.inputNames[0] || 'pixel_values';
    const pixelTensor = new ort.Tensor('float32', pixelValues, [1, 3, size, size]);
    let encOut: ort.InferenceSession.ReturnType;
    try {
      encOut = await encoderSession.run({
        [encInputName]: pixelTensor,
      });
    } catch (err) {
      disposeOrtTensor(pixelTensor);
      if (config.executionProvider !== 'cpu' && gpuDiagnosticsService.isGpuRuntimeError(err)) {
        throw new AppError(
          500,
          GPU_EP_ERROR_CODE,
          gpuDiagnosticsService.formatGpuExecutionError(err, config.executionProvider)
        );
      }
      throw err;
    }
    disposeOrtTensor(pixelTensor);
    const encoderHidden = encOut[encoderSession.outputNames[0]];
    if (!encoderHidden) {
      throw new AppError(422, 'OCR_INFERENCE_FAILED', 'Manga OCR encoder returned no hidden state.');
    }

    const clsId = Math.max(0, vocab.indexOf('[CLS]'));
    const sepId = vocab.indexOf('[SEP]');
    const eosId = vocab.indexOf('</s>');
    const padId = vocab.indexOf('[PAD]');

    const generatedIds: number[] = [clsId];
    const probs: number[] = [];
    const maxSteps = 256;

    try {
      const decoderSession = await getOrCreateOcrSession(decoderPath, config.executionProvider, {
        preserveCompanionPaths: [encoderPath],
      });

      const inputIdsName =
        decoderSession.inputNames.find((n) => n.includes('input_ids')) ?? decoderSession.inputNames[0];
      const hiddenInputName =
        decoderSession.inputNames.find((n) => n.includes('encoder_hidden')) ??
        decoderSession.inputNames[1];

      for (let step = 0; step < maxSteps; step++) {
        const idsArr = BigInt64Array.from(generatedIds.map((id) => BigInt(id)));
        const idsTensor = new ort.Tensor('int64', idsArr, [1, generatedIds.length]);
        const feeds: Record<string, ort.Tensor> = {
          [inputIdsName]: idsTensor,
        };
        if (hiddenInputName) {
          feeds[hiddenInputName] = encoderHidden;
        }

        let decOut: ort.InferenceSession.ReturnType;
        try {
          decOut = await decoderSession.run(feeds);
        } catch (err) {
          disposeOrtTensor(idsTensor);
          if (config.executionProvider !== 'cpu' && gpuDiagnosticsService.isGpuRuntimeError(err)) {
            throw new AppError(
              500,
              GPU_EP_ERROR_CODE,
              gpuDiagnosticsService.formatGpuExecutionError(err, config.executionProvider)
            );
          }
          throw err;
        }
        disposeOrtTensor(idsTensor);

        const logitsTensor = decOut[decoderSession.outputNames[0]];
        let nextId: number;
        let prob: number;
        try {
          const logitsData = logitsTensor.data as Float32Array;
          const dims = logitsTensor.dims;
          const vocabSize = dims[dims.length - 1];
          const seqLen = dims.length === 3 ? dims[1] : 1;
          const lastStepOffset = (seqLen - 1) * vocabSize;

          const picked = argmaxWithProb(logitsData, lastStepOffset, vocabSize);
          nextId = picked.id;
          prob = picked.prob;
        } finally {
          disposeOrtTensor(logitsTensor);
        }
        if (nextId === sepId || nextId === eosId || nextId === padId) {
          break;
        }
        generatedIds.push(nextId);
        probs.push(prob);
      }
    } finally {
      disposeOrtTensor(encoderHidden);
    }

    const pieces = generatedIds
      .slice(1)
      .map((id) => vocab[id] ?? '')
      .filter((tok) => tok && !tok.startsWith('[') && !tok.startsWith('<'))
      .map((tok) => (tok.startsWith('##') ? tok.slice(2) : tok));

    const rawText = pieces.join('').replace(/\u2581/g, ' ').trim();
    const confidence =
      probs.length > 0
        ? Number((probs.reduce((acc, v) => acc + v, 0) / probs.length).toFixed(4))
        : null;

    const lineBoxes: OcrLineBox[] | undefined =
      rawText && options.cropSize && options.cropOrigin
        ? [
            {
              text: rawText,
              confidence,
              ...mapCropRectToPagePolygonAndBbox(
                { x: 0, y: 0, width: options.cropSize.width, height: options.cropSize.height },
                options.cropSize,
                1,
                options.cropOrigin
              ),
            },
          ]
        : undefined;

    return {
      providerId: this.id,
      rawText,
      confidence,
      language: options.languageHint || 'ja',
      lineBoxes,
    };
  }
}

function loadPaddleDictionaryTokens(resolvedPath: string): string[] {
  const stat = fs.statSync(resolvedPath);
  const key = `${resolvedPath}|${stat.mtimeMs}`;
  const cached = paddleDictCache.get(key);
  if (cached) return cached;

  const raw = fs.readFileSync(resolvedPath, 'utf8').replace(/^\uFEFF/, '');
  const lower = resolvedPath.toLowerCase();
  let tokens: string[] = [];

  if (lower.endsWith('.yml') || lower.endsWith('.yaml')) {
    // Support PaddleOCR 3.x / PaddleX inference.yml embedded `character_dict:` list
    const lines = raw.split(/\r?\n/);
    let inCharDict = false;
    let baseIndent = 0;
    for (const line of lines) {
      if (!inCharDict) {
        const match = line.match(/^(\s*)character_dict\s*:\s*$/);
        if (match) {
          inCharDict = true;
          baseIndent = match[1].length;
        }
        continue;
      }
      if (!line.trim()) continue;
      const indentMatch = line.match(/^(\s*)/);
      const indent = indentMatch ? indentMatch[1].length : 0;
      const itemMatch = line.match(/^\s*-\s+(.*)$/);
      if (indent <= baseIndent && !itemMatch) {
        break;
      }
      if (itemMatch) {
        let val = itemMatch[1];
        if (
          (val.startsWith("'") && val.endsWith("'") && val.length >= 2) ||
          (val.startsWith('"') && val.endsWith('"') && val.length >= 2)
        ) {
          val = val.slice(1, -1);
        }
        tokens.push(val);
      }
    }
  } else {
    tokens = raw.split(/\r?\n/);
    while (tokens.length > 0 && tokens[tokens.length - 1] === '') {
      tokens.pop();
    }
  }

  paddleDictCache.set(key, tokens);
  return tokens;
}

function alignPaddleCtcDictionary(baseTokens: string[], numChars: number): string[] {
  // 1. Standard PP-OCRv3/v4/v5 CTC decoding with `use_space_char=True`: ['blank', ...dict, ' ']
  if (baseTokens.length + 2 === numChars) {
    return ['blank', ...baseTokens, ' '];
  }
  // 2. `use_space_char=False` or space already included in dictionary file
  if (baseTokens.length + 1 === numChars) {
    return ['blank', ...baseTokens];
  }
  // 3. Dictionary already contains blank at index 0
  if (baseTokens.length === numChars) {
    return baseTokens;
  }
  // 4. Some community ONNX exports append two trailing tokens
  if (baseTokens.length + 3 === numChars) {
    return ['blank', ...baseTokens, ' ', ' '];
  }

  throw new AppError(
    422,
    'OCR_DICTIONARY_MISMATCH',
    `PaddleOCR dictionary mismatch: rec.onnx outputs ${numChars} classes, but dictionary has ${baseTokens.length} entries (expected ~${Math.max(
      0,
      numChars - 2
    )} entries for PP-OCR CTC). Ensure your dict matches the exact model version/language (e.g. ppocr_keys_v1.txt vs japan_dict.txt vs ppocrv5_dict.txt).`
  );
}

function decodePaddleCtcStep(
  data: Float32Array,
  offset: number,
  numChars: number
): { id: number; prob: number } {
  let maxVal = -Infinity;
  let minVal = Infinity;
  let maxIdx = 0;
  let sum = 0;

  for (let i = 0; i < numChars; i++) {
    const v = data[offset + i];
    if (v > maxVal) {
      maxVal = v;
      maxIdx = i;
    }
    if (v < minVal) {
      minVal = v;
    }
    sum += v;
  }

  // PaddleOCR CTCHead exported with self.training=False already applies Softmax (`probs in [0,1], sum ~ 1.0`).
  // Double-applying softmax would collapse confidence toward ~0%; only apply softmax if raw logits are returned.
  const isAlreadyProbabilities = minVal >= -1e-3 && maxVal <= 1.001 && Math.abs(sum - 1.0) < 0.05;
  if (isAlreadyProbabilities) {
    return { id: maxIdx, prob: Math.max(0, Math.min(1, maxVal)) };
  }

  let sumExp = 0;
  for (let i = 0; i < numChars; i++) {
    sumExp += Math.exp(data[offset + i] - maxVal);
  }
  const prob = sumExp > 0 ? 1 / sumExp : 0;
  return { id: maxIdx, prob };
}

interface DetectedTextBox {
  x: number;
  y: number;
  width: number;
  height: number;
  score: number;
}

function extractDbNetTextBoxes(
  probMap: Float32Array,
  mapW: number,
  mapH: number,
  scaleX: number,
  scaleY: number,
  origW: number,
  origH: number,
  thresh = 0.3,
  boxThresh = 0.5,
  unclipRatio = 1.5
): DetectedTextBox[] {
  const total = mapW * mapH;
  const visited = new Uint8Array(total);
  const boxes: DetectedTextBox[] = [];
  const queue = new Int32Array(total);
  const dx = [-1, 0, 1, -1, 1, -1, 0, 1];
  const dy = [-1, -1, -1, 0, 0, 1, 1, 1];

  for (let y = 0; y < mapH; y++) {
    for (let x = 0; x < mapW; x++) {
      const startIdx = y * mapW + x;
      if (visited[startIdx] || probMap[startIdx] < thresh) continue;

      let head = 0;
      let tail = 0;
      queue[tail++] = startIdx;
      visited[startIdx] = 1;

      let minX = x;
      let maxX = x;
      let minY = y;
      let maxY = y;
      let area = 0;
      let probSum = 0;

      while (head < tail) {
        const cur = queue[head++];
        const cx = cur % mapW;
        const cy = (cur - cx) / mapW;
        area++;
        probSum += probMap[cur];

        if (cx < minX) minX = cx;
        if (cx > maxX) maxX = cx;
        if (cy < minY) minY = cy;
        if (cy > maxY) maxY = cy;

        for (let k = 0; k < 8; k++) {
          const nx = cx + dx[k];
          const ny = cy + dy[k];
          if (nx < 0 || nx >= mapW || ny < 0 || ny >= mapH) continue;
          const nIdx = ny * mapW + nx;
          if (!visited[nIdx] && probMap[nIdx] >= thresh) {
            visited[nIdx] = 1;
            queue[tail++] = nIdx;
          }
        }
      }

      const bw = maxX - minX + 1;
      const bh = maxY - minY + 1;
      if (area < 9 || bw < 3 || bh < 3) continue;

      const meanScore = probSum / area;
      if (meanScore < boxThresh) continue;

      // DBNet Vatti unclip approximation for axis-aligned line crops
      const boxArea = bw * bh;
      const perimeter = 2 * (bw + bh);
      const expand = perimeter > 0 ? (boxArea * unclipRatio) / perimeter : 2;
      const ox1 = Math.max(0, Math.floor((minX - expand) / scaleX));
      const oy1 = Math.max(0, Math.floor((minY - expand) / scaleY));
      const ox2 = Math.min(origW, Math.ceil((maxX + 1 + expand) / scaleX));
      const oy2 = Math.min(origH, Math.ceil((maxY + 1 + expand) / scaleY));
      const outW = ox2 - ox1;
      const outH = oy2 - oy1;
      if (outW >= 4 && outH >= 4) {
        boxes.push({
          x: ox1,
          y: oy1,
          width: outW,
          height: outH,
          score: meanScore,
        });
      }
    }
  }

  return boxes;
}

function getPositiveDim(dim: number | string | undefined): number | null {
  return typeof dim === 'number' && Number.isFinite(dim) && dim > 0 ? dim : null;
}

export class PaddleOcrOnnxProvider implements IOcrProvider {
  public readonly id = 'paddle_ocr_onnx';
  public readonly label = 'PaddleOCR ONNX (Rec / Det)';

  public checkAvailability(config: OcrProviderConfig): ProviderAvailabilityStatus {
    const missingPaths: string[] = [];
    const required = [
      { label: 'PaddleOCR Recognition Model (rec.onnx)', path: config.paddleRecModelPath, expectedExts: ['.onnx'] },
      { label: 'PaddleOCR Character Dictionary (.txt/.yml)', path: config.paddleDictPath, expectedExts: ['.txt', '.yml', '.yaml'] },
    ];

    for (const item of required) {
      if (!item.path.trim()) {
        missingPaths.push(`${item.label} is not configured`);
      } else {
        const resolved = fileStorageService.resolveModelFilePath(item.path);
        if (!fs.existsSync(resolved)) {
          missingPaths.push(`${item.label} not found: ${item.path}`);
        } else if (!fs.statSync(resolved).isFile()) {
          missingPaths.push(`${item.label} is not a file: ${item.path}`);
        } else {
          const ext = path.extname(resolved).toLowerCase();
          if (!item.expectedExts.includes(ext)) {
            missingPaths.push(
              `${item.label} must be ${item.expectedExts.join(' or ')} (got '${ext || 'no extension'}'). Export native Paddle (.pdmodel/.json) models using paddle2onnx.`
            );
          }
        }
      }
    }

    if (config.paddleDetModelPath.trim()) {
      const resolvedDet = fileStorageService.resolveModelFilePath(config.paddleDetModelPath);
      if (!fs.existsSync(resolvedDet)) {
        missingPaths.push(`PaddleOCR Detection Model (det.onnx) not found: ${config.paddleDetModelPath}`);
      } else if (!fs.statSync(resolvedDet).isFile()) {
        missingPaths.push(`PaddleOCR Detection Model is not a file: ${config.paddleDetModelPath}`);
      } else if (path.extname(resolvedDet).toLowerCase() !== '.onnx') {
        missingPaths.push(
          `PaddleOCR Detection Model must be .onnx (got '${path.extname(resolvedDet) || 'no extension'}'). Export with paddle2onnx.`
        );
      }
    }

    if (missingPaths.length > 0) {
      return {
        providerId: this.id,
        label: this.label,
        available: false,
        reason: missingPaths[0],
        missingPaths,
        executionProvider: config.executionProvider,
      };
    }

    return {
      providerId: this.id,
      label: this.label,
      available: true,
      reason: null,
      missingPaths: [],
      executionProvider: config.executionProvider,
      details: {
        recModel: path.basename(config.paddleRecModelPath),
        detModel: config.paddleDetModelPath.trim()
          ? path.basename(config.paddleDetModelPath)
          : 'optional-not-set',
        dict: path.basename(config.paddleDictPath),
      },
    };
  }

  public async validateModels(config: OcrProviderConfig): Promise<ProviderAvailabilityStatus> {
    const fileStatus = this.checkAvailability(config);
    if (!fileStatus.available) {
      return fileStatus;
    }

    const recPath = fileStorageService.resolveModelFilePath(config.paddleRecModelPath);
    const dictPath = fileStorageService.resolveModelFilePath(config.paddleDictPath);

    try {
      const recSession = await getOrCreateOcrSession(recPath, config.executionProvider);
      const dictTokens = loadPaddleDictionaryTokens(dictPath);
      if (dictTokens.length === 0) {
        return {
          providerId: this.id,
          label: this.label,
          available: false,
          reason: `PaddleOCR dictionary file is empty or could not be parsed: ${config.paddleDictPath}`,
          missingPaths: [config.paddleDictPath],
          executionProvider: config.executionProvider,
        };
      }

      const recInMeta = recSession.inputMetadata?.[0];
      const recOutMeta = recSession.outputMetadata?.[0];
      const recInShape = recInMeta && recInMeta.isTensor ? recInMeta.shape : [];
      const recOutShape = recOutMeta && recOutMeta.isTensor ? recOutMeta.shape : [];
      const outNumClasses =
        recOutShape.length > 0 ? getPositiveDim(recOutShape[recOutShape.length - 1]) : null;
      if (config.executionProvider !== 'cpu') {
        await releaseOcrModelCachesForPath(recPath);
      }

      if (outNumClasses !== null) {
        alignPaddleCtcDictionary(dictTokens, outNumClasses);
      }

      let detInShape: ReadonlyArray<number | string> | undefined;
      if (config.paddleDetModelPath.trim()) {
        const detPath = fileStorageService.resolveModelFilePath(config.paddleDetModelPath);
        const detSession = await getOrCreateOcrSession(detPath, config.executionProvider);
        const detInMeta = detSession.inputMetadata?.[0];
        detInShape = detInMeta && detInMeta.isTensor ? detInMeta.shape : undefined;
        if (config.executionProvider !== 'cpu') {
          await releaseOcrModelCachesForPath(detPath);
        }
      }

      return {
        providerId: this.id,
        label: this.label,
        available: true,
        reason: null,
        missingPaths: [],
        executionProvider: config.executionProvider,
        details: {
          ...fileStatus.details,
          recInputShape: recInShape,
          recOutputShape: recOutShape,
          detInputShape: detInShape,
          dictionaryEntries: dictTokens.length,
        },
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return {
        providerId: this.id,
        label: this.label,
        available: false,
        reason: `Failed to initialize PaddleOCR ONNX session: ${msg}`,
        missingPaths: [msg],
        executionProvider: config.executionProvider,
      };
    }
  }

  private async detectLinesInCrop(
    cropPngBuffer: Buffer,
    detSession: ort.InferenceSession,
    isVertical: boolean
  ): Promise<DetectedTextBox[]> {
    const meta = await sharp(cropPngBuffer).metadata();
    const origW = Math.max(1, meta.width ?? 1);
    const origH = Math.max(1, meta.height ?? 1);

    const detInMeta = detSession.inputMetadata?.[0];
    const detShape = detInMeta && detInMeta.isTensor ? detInMeta.shape : [];
    const staticH = getPositiveDim(detShape[2]);
    const staticW = getPositiveDim(detShape[3]);

    let detW: number;
    let detH: number;
    let resizedW: number;
    let resizedH: number;

    if (staticH && staticW) {
      detH = staticH;
      detW = staticW;
      const ratio = Math.min(detW / origW, detH / origH);
      resizedW = Math.max(1, Math.min(detW, Math.round(origW * ratio)));
      resizedH = Math.max(1, Math.min(detH, Math.round(origH * ratio)));
    } else {
      // Dynamic DBNet input: ensure short side >= 64 (for small bubble crops) and dims divisible by 32
      const maxSide = 960;
      const minSide = 64;
      let scale = 1;
      if (Math.min(origW, origH) < minSide) {
        scale = minSide / Math.min(origW, origH);
      }
      if (Math.max(origW, origH) * scale > maxSide) {
        scale = maxSide / Math.max(origW, origH);
      }
      resizedW = Math.max(1, Math.round(origW * scale));
      resizedH = Math.max(1, Math.round(origH * scale));
      detW = Math.max(32, Math.ceil(resizedW / 32) * 32);
      detH = Math.max(32, Math.ceil(resizedH / 32) * 32);
    }

    const { data: rawRgb } = await sharp(cropPngBuffer)
      .toColorspace('srgb')
      .removeAlpha()
      .resize(resizedW, resizedH, { fit: 'fill' })
      .extend({
        top: 0,
        left: 0,
        right: detW - resizedW,
        bottom: detH - resizedH,
        background: { r: 255, g: 255, b: 255 },
      })
      .raw()
      .toBuffer({ resolveWithObject: true });

    // Official PaddleOCR Det preprocessing: BGR channel order + ImageNet mean/std
    const mean = [0.485, 0.456, 0.406];
    const std = [0.229, 0.224, 0.225];
    const area = detH * detW;
    const chw = new Float32Array(3 * area);
    for (let i = 0; i < area; i++) {
      const b = rawRgb[i * 3 + 2] / 255;
      const g = rawRgb[i * 3 + 1] / 255;
      const r = rawRgb[i * 3] / 255;
      chw[i] = (b - mean[0]) / std[0];
      chw[area + i] = (g - mean[1]) / std[1];
      chw[2 * area + i] = (r - mean[2]) / std[2];
    }

    const inputName = detSession.inputNames[0] || 'x';
    const inputTensor = new ort.Tensor('float32', chw, [1, 3, detH, detW]);
    let out: ort.InferenceSession.ReturnType | null = null;
    let boxes: DetectedTextBox[] = [];
    try {
      try {
        out = await detSession.run({
          [inputName]: inputTensor,
        });
      } catch (err) {
        if (gpuDiagnosticsService.isGpuRuntimeError(err)) {
          throw new AppError(
            500,
            GPU_EP_ERROR_CODE,
            gpuDiagnosticsService.formatGpuExecutionError(err, 'cuda')
          );
        }
        throw err;
      }

      const outTensor = out[detSession.outputNames[0]];
      if (!outTensor) return [];

      const dims = outTensor.dims;
      const outH = dims.length === 4 ? dims[2] : dims.length === 3 ? dims[1] : detH;
      const outW = dims.length === 4 ? dims[3] : dims.length === 3 ? dims[2] : detW;
      const probMap = outTensor.data as Float32Array;

      const scaleX = (resizedW / origW) * (outW / detW);
      const scaleY = (resizedH / origH) * (outH / detH);
      boxes = extractDbNetTextBoxes(probMap, outW, outH, scaleX, scaleY, origW, origH);
    } finally {
      disposeOrtTensor(inputTensor);
      if (out) {
        for (const tensor of Object.values(out)) {
          disposeOrtTensor(tensor);
        }
      }
    }

    if (boxes.length <= 1) return boxes;

    if (isVertical) {
      // Right-to-left columns, top-to-bottom within column
      return boxes.sort((a, b) => {
        const ax = a.x + a.width / 2;
        const bx = b.x + b.width / 2;
        const colThresh = Math.max(a.width, b.width, 16) * 0.6;
        if (Math.abs(ax - bx) > colThresh) return bx - ax;
        return a.y - b.y;
      });
    }

    // Horizontal: top-to-bottom rows, left-to-right within row
    return boxes.sort((a, b) => {
      const ay = a.y + a.height / 2;
      const by = b.y + b.height / 2;
      const rowThresh = Math.max(a.height, b.height, 16) * 0.6;
      if (Math.abs(ay - by) > rowThresh) return ay - by;
      return a.x - b.x;
    });
  }

  private async recognizeSingleLine(
    linePngBuffer: Buffer,
    recSession: ort.InferenceSession,
    baseDictTokens: string[],
    rotateVerticalLine: boolean
  ): Promise<{ text: string; confidence: number | null }> {
    let imgPipeline = sharp(linePngBuffer).toColorspace('srgb').removeAlpha();
    if (rotateVerticalLine) {
      imgPipeline = imgPipeline.rotate(-90);
    }
    const rotBuffer = await imgPipeline.png().toBuffer();
    const meta = await sharp(rotBuffer).metadata();
    const srcW = Math.max(1, meta.width ?? 48);
    const srcH = Math.max(1, meta.height ?? 48);

    const recInMeta = recSession.inputMetadata?.[0];
    const recShape = recInMeta && recInMeta.isTensor ? recInMeta.shape : [];
    const targetH = getPositiveDim(recShape[2]) ?? 48; // 48 for PP-OCRv3/v4/v5, 32 for PP-OCRv2
    const fixedW = getPositiveDim(recShape[3]); // e.g. 320 for static exports, null for dynamic

    // Match official PaddleOCR `resize_norm_img`: preserve aspect ratio & zero-pad remainder in [-1, 1] space
    let resizedW = Math.max(1, Math.round((srcW / srcH) * targetH));
    let tensorW: number;
    if (fixedW !== null) {
      resizedW = Math.min(fixedW, resizedW);
      tensorW = fixedW;
    } else {
      resizedW = Math.min(1024, resizedW);
      tensorW = Math.max(32, Math.ceil(resizedW / 32) * 32);
    }

    const { data: rawRgb } = await sharp(rotBuffer)
      .toColorspace('srgb')
      .removeAlpha()
      .resize(resizedW, targetH, { fit: 'fill' })
      .raw()
      .toBuffer({ resolveWithObject: true });

    const area = targetH * tensorW;
    // Float32Array initializes to 0.0 (equivalent to PaddleOCR `padding_im = np.zeros(...)` after [-1, 1] norm)
    const chw = new Float32Array(3 * area);

    // Populate BGR channels (`DecodeImage img_mode: BGR`) into columns 0..resizedW-1
    for (let y = 0; y < targetH; y++) {
      const srcRow = y * resizedW;
      const dstRow = y * tensorW;
      for (let x = 0; x < resizedW; x++) {
        const sIdx = (srcRow + x) * 3;
        const dIdx = dstRow + x;
        chw[dIdx] = (rawRgb[sIdx + 2] / 255 - 0.5) / 0.5; // B
        chw[area + dIdx] = (rawRgb[sIdx + 1] / 255 - 0.5) / 0.5; // G
        chw[2 * area + dIdx] = (rawRgb[sIdx] / 255 - 0.5) / 0.5; // R
      }
    }

    const inputName = recSession.inputNames[0] || 'x';
    const inputTensor = new ort.Tensor('float32', chw, [1, 3, targetH, tensorW]);
    let out: ort.InferenceSession.ReturnType;
    try {
      out = await recSession.run({
        [inputName]: inputTensor,
      });
    } catch (err) {
      disposeOrtTensor(inputTensor);
      if (gpuDiagnosticsService.isGpuRuntimeError(err)) {
        throw new AppError(
          500,
          GPU_EP_ERROR_CODE,
          gpuDiagnosticsService.formatGpuExecutionError(err, 'cuda')
        );
      }
      throw new AppError(
        422,
        'OCR_INFERENCE_FAILED',
        `PaddleOCR rec.onnx inference failed for input [1, 3, ${targetH}, ${tensorW}] (model input shape: [${recShape.join(
          ', '
        )}]): ${err instanceof Error ? err.message : String(err)}`
      );
    }
    disposeOrtTensor(inputTensor);

    const outTensor = out[recSession.outputNames[0]];
    if (!outTensor) {
      throw new AppError(422, 'OCR_INFERENCE_FAILED', 'PaddleOCR recognition returned no output.');
    }

    try {
      const logits = outTensor.data as Float32Array;
      const dims = outTensor.dims;
      let steps: number;
      let numChars: number;
      if (dims.length === 3) {
        // Handle both [1, T, C] and [T, 1, C]
        if (dims[0] === 1) {
          steps = dims[1];
          numChars = dims[2];
        } else if (dims[1] === 1) {
          steps = dims[0];
          numChars = dims[2];
        } else {
          steps = dims[1];
          numChars = dims[2];
        }
      } else if (dims.length === 2) {
        steps = dims[0];
        numChars = dims[1];
      } else {
        throw new AppError(
          422,
          'OCR_INFERENCE_FAILED',
          `Unexpected PaddleOCR rec.onnx output tensor rank [${dims.join(', ')}].`
        );
      }

      const dictTokens = alignPaddleCtcDictionary(baseDictTokens, numChars);

      const chars: string[] = [];
      const confs: number[] = [];
      let prevIdx = 0;

      for (let t = 0; t < steps; t++) {
        const { id, prob } = decodePaddleCtcStep(logits, t * numChars, numChars);
        if (id > 0 && id !== prevIdx && id < dictTokens.length) {
          chars.push(dictTokens[id]);
          confs.push(prob);
        }
        prevIdx = id;
      }

      return {
        text: chars.join('').trim(),
        confidence:
          confs.length > 0
            ? Number((confs.reduce((a, b) => a + b, 0) / confs.length).toFixed(4))
            : null,
      };
    } finally {
      disposeOrtTensor(outTensor);
    }
  }

  public async recognizeCrop(
    preprocessedPngBuffer: Buffer,
    options: OcrRecognitionOptions,
    config: OcrProviderConfig
  ): Promise<OcrRecognitionOutput> {
    const status = this.checkAvailability(config);
    if (!status.available) {
      throw new AppError(
        422,
        'OCR_MODEL_UNAVAILABLE',
        status.reason ?? 'PaddleOCR ONNX files are missing.',
        status.missingPaths.map((msg) => ({ field: 'ocrPath', message: msg }))
      );
    }

    const recPath = fileStorageService.resolveModelFilePath(config.paddleRecModelPath);
    const dictPath = fileStorageService.resolveModelFilePath(config.paddleDictPath);

    const baseDictTokens = loadPaddleDictionaryTokens(dictPath);
    if (baseDictTokens.length === 0) {
      throw new AppError(
        422,
        'OCR_DICTIONARY_EMPTY',
        `PaddleOCR character dictionary file is empty: ${config.paddleDictPath}`
      );
    }

    const detPath = config.paddleDetModelPath.trim()
      ? fileStorageService.resolveModelFilePath(config.paddleDetModelPath)
      : null;

    const imgMeta = await sharp(preprocessedPngBuffer).metadata();
    const preprocessScale = options.preprocessScale && options.preprocessScale > 0 ? options.preprocessScale : 1;
    const unscaledCropSize = options.cropSize ?? {
      width: Math.max(1, (imgMeta.width ?? 1) / preprocessScale),
      height: Math.max(1, (imgMeta.height ?? 1) / preprocessScale),
    };
    const cropOrigin = options.cropOrigin ?? {
      originCenterX: unscaledCropSize.width / 2,
      originCenterY: unscaledCropSize.height / 2,
      rotation: 0,
    };

    const effectiveIsVertical =
      options.orientationMode === 'vertical'
        ? true
        : options.orientationMode === 'horizontal'
        ? false
        : options.isVertical;

    // Multi-line detection path when det.onnx is configured
    if (detPath) {
      const detSession = await getOrCreateOcrSession(detPath, config.executionProvider, {
        preserveCompanionPaths: [recPath],
      });
      const detectedBoxes = await this.detectLinesInCrop(
        preprocessedPngBuffer,
        detSession,
        effectiveIsVertical
      );

      if (detectedBoxes.length > 0) {
        const recSession = await getOrCreateOcrSession(recPath, config.executionProvider, {
          preserveCompanionPaths: [detPath],
        });
        const lineTexts: string[] = [];
        const lineConfs: number[] = [];
        const mappedLineBoxes: OcrLineBox[] = [];

        for (const box of detectedBoxes) {
          const lineBuffer = await sharp(preprocessedPngBuffer)
            .extract({
              left: box.x,
              top: box.y,
              width: box.width,
              height: box.height,
            })
            .png()
            .toBuffer();

          const rotateLine =
            options.orientationMode === 'horizontal'
              ? false
              : config.preprocess.preserveVerticalOrientation &&
                (options.orientationMode === 'vertical'
                  ? box.height > box.width * 1.15
                  : box.height > box.width * 1.5);

          const res = await this.recognizeSingleLine(
            lineBuffer,
            recSession,
            baseDictTokens,
            rotateLine
          );
          if (res.text) {
            lineTexts.push(res.text);
            if (res.confidence !== null) {
              lineConfs.push(res.confidence);
            }
            const mapped = mapCropRectToPagePolygonAndBbox(
              { x: box.x, y: box.y, width: box.width, height: box.height },
              unscaledCropSize,
              preprocessScale,
              cropOrigin
            );
            mappedLineBoxes.push({
              text: res.text,
              confidence: res.confidence,
              ...mapped,
            });
          }
        }

        if (lineTexts.length > 0) {
          return {
            providerId: this.id,
            rawText: lineTexts.join('\n').trim(),
            confidence:
              lineConfs.length > 0
                ? Number((lineConfs.reduce((a, b) => a + b, 0) / lineConfs.length).toFixed(4))
                : null,
            language: options.languageHint || 'ja',
            lineBoxes: mappedLineBoxes,
          };
        }
      }
    }

    const recSession = await getOrCreateOcrSession(recPath, config.executionProvider, {
      preserveCompanionPaths: detPath ? [detPath] : undefined,
    });

    // Single-line / fallback recognition path:
    const explicitVertical =
      options.orientationMode === 'vertical' ||
      (options.orientationMode !== 'horizontal' &&
        (options.writingDirection === 'vertical_rtl' ||
          options.writingDirection === 'vertical_ltr'));
    const shouldRotateSingleLine =
      options.orientationMode !== 'horizontal' &&
      config.preprocess.preserveVerticalOrientation &&
      explicitVertical &&
      effectiveIsVertical;

    const single = await this.recognizeSingleLine(
      preprocessedPngBuffer,
      recSession,
      baseDictTokens,
      shouldRotateSingleLine
    );

    const singleLineBoxes: OcrLineBox[] | undefined = single.text
      ? [
          {
            text: single.text,
            confidence: single.confidence,
            ...mapCropRectToPagePolygonAndBbox(
              {
                x: 0,
                y: 0,
                width: unscaledCropSize.width * preprocessScale,
                height: unscaledCropSize.height * preprocessScale,
              },
              unscaledCropSize,
              preprocessScale,
              cropOrigin
            ),
          },
        ]
      : undefined;

    return {
      providerId: this.id,
      rawText: single.text,
      confidence: single.confidence,
      language: options.languageHint || 'ja',
      lineBoxes: singleLineBoxes,
    };
  }
}

const ocrProviders = new Map<string, IOcrProvider>([
  ['manga_ocr_onnx', new MangaOcrOnnxProvider()],
  ['paddle_ocr_onnx', new PaddleOcrOnnxProvider()],
]);

export function getOcrProvider(providerId: string): IOcrProvider {
  const provider = ocrProviders.get(providerId);
  if (!provider) {
    throw new AppError(400, 'UNKNOWN_OCR_PROVIDER', `OCR provider '${providerId}' is not registered.`);
  }
  return provider;
}

export function listOcrProviderStatuses(config: OcrProviderConfig): ProviderAvailabilityStatus[] {
  return Array.from(ocrProviders.values()).map((provider) => provider.checkAvailability(config));
}
