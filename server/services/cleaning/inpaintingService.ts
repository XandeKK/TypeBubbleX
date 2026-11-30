import sharp from 'sharp';
import type {
  CleaningExecutionProvider,
  CleaningInpaintStrategy,
} from '../../../shared/types/phase7a.ts';
import { AppError } from '../../middleware/errorHandler.ts';
import {
  GPU_EP_ERROR_CODE,
  gpuDiagnosticsService,
} from '../runtime/gpuDiagnosticsService.ts';
import { disposeOrtTensor } from '../runtime/gpuSessionCoordinator.ts';
import { onnxInferenceService } from './onnxInferenceService.ts';

export interface InpaintingTileSpec {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface InpaintingRunOptions {
  strategy: CleaningInpaintStrategy;
  modelId?: string;
  modelPath?: string;
  executionProvider?: CleaningExecutionProvider;
  tileSize?: number;
  tileOverlap?: number;
  flatFillVarianceThreshold?: number;
  onProgress?: (progress: number, stage: string) => void;
  shouldCancel?: () => boolean;
}

export interface InpaintingRunResult {
  outputPngBuffer: Buffer;
  width: number;
  height: number;
  strategy: CleaningInpaintStrategy;
  executionProvider: string;
  tilesProcessed: number;
  maskedPixelsProcessed: number;
  durationMs: number;
  warnings: string[];
}

interface MaskComponent {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  pixels: number[];
}

function clampByte(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return v <= 0 ? 0 : v >= 255 ? 255 : Math.round(v);
}

/**
 * Computes overlapping tiles covering only regions that actually contain masked pixels,
 * avoiding redundant ONNX passes over empty artwork while keeping memory bounded on
 * high-resolution manga pages and tall webtoon strips.
 */
export function computeActiveInpaintingTiles(
  width: number,
  height: number,
  maskRaw: Uint8Array,
  tileSize = 512,
  overlap = 64
): InpaintingTileSpec[] {
  const effectiveTile = Math.max(128, Math.min(1024, tileSize));
  const effectiveOverlap = Math.max(16, Math.min(Math.floor(effectiveTile / 2), overlap));
  const step = Math.max(32, effectiveTile - effectiveOverlap);

  const xs: number[] = [];
  if (width <= effectiveTile) {
    xs.push(0);
  } else {
    for (let x = 0; x < width; x += step) {
      if (x + effectiveTile >= width) {
        xs.push(Math.max(0, width - effectiveTile));
        break;
      }
      xs.push(x);
    }
  }

  const ys: number[] = [];
  if (height <= effectiveTile) {
    ys.push(0);
  } else {
    for (let y = 0; y < height; y += step) {
      if (y + effectiveTile >= height) {
        ys.push(Math.max(0, height - effectiveTile));
        break;
      }
      ys.push(y);
    }
  }

  const activeTiles: InpaintingTileSpec[] = [];
  for (const top of ys) {
    const tileH = Math.min(effectiveTile, height - top);
    for (const left of xs) {
      const tileW = Math.min(effectiveTile, width - left);
      // Skip tile if it contains zero masked pixels
      let hasMask = false;
      for (let y = top; y < top + tileH && !hasMask; y++) {
        const rowStart = y * width + left;
        for (let x = 0; x < tileW; x++) {
          if (maskRaw[rowStart + x] >= 128) {
            hasMask = true;
            break;
          }
        }
      }
      if (hasMask) {
        activeTiles.push({ left, top, width: tileW, height: tileH });
      }
    }
  }

  return activeTiles;
}

/**
 * Computes a smooth spatial blend weight inside a tile (1.0 in interior, tapering
 * linearly near interior overlapping edges) so adjacent overlapping tiles blend seamlessly.
 */
function computeTileFeatherWeight(
  localX: number,
  localY: number,
  tile: InpaintingTileSpec,
  pageWidth: number,
  pageHeight: number,
  featherPx: number
): number {
  let w = 1.0;
  if (tile.left > 0 && localX < featherPx) {
    w = Math.min(w, (localX + 1) / (featherPx + 1));
  }
  if (tile.left + tile.width < pageWidth && tile.width - 1 - localX < featherPx) {
    w = Math.min(w, (tile.width - localX) / (featherPx + 1));
  }
  if (tile.top > 0 && localY < featherPx) {
    w = Math.min(w, (localY + 1) / (featherPx + 1));
  }
  if (tile.top + tile.height < pageHeight && tile.height - 1 - localY < featherPx) {
    w = Math.min(w, (tile.height - localY) / (featherPx + 1));
  }
  return Math.max(0.05, w);
}

/**
 * Extracts a padded patch from the full RGB + mask buffers using edge-clamped reflection
 * so boundary tiles smaller than model input size (or needing mod-8 padding) never
 * introduce black border halos into neural convolutions.
 */
function extractPaddedTileBuffers(
  rgbFull: Uint8Array,
  maskFull: Uint8Array,
  pageW: number,
  pageH: number,
  tile: InpaintingTileSpec,
  targetW: number,
  targetH: number
): { tileRgb: Uint8Array; tileMask: Uint8Array } {
  const tileRgb = new Uint8Array(targetW * targetH * 3);
  const tileMask = new Uint8Array(targetW * targetH);

  for (let y = 0; y < targetH; y++) {
    const srcY = Math.min(pageH - 1, tile.top + Math.min(tile.height - 1, y));
    for (let x = 0; x < targetW; x++) {
      const srcX = Math.min(pageW - 1, tile.left + Math.min(tile.width - 1, x));
      const srcIdx = srcY * pageW + srcX;
      const dstIdx = y * targetW + x;

      tileRgb[dstIdx * 3] = rgbFull[srcIdx * 3];
      tileRgb[dstIdx * 3 + 1] = rgbFull[srcIdx * 3 + 1];
      tileRgb[dstIdx * 3 + 2] = rgbFull[srcIdx * 3 + 2];
      // Outside actual tile area, mark as unmasked (0)
      tileMask[dstIdx] = x < tile.width && y < tile.height && maskFull[srcIdx] >= 128 ? 255 : 0;
    }
  }

  return { tileRgb, tileMask };
}

/**
 * Connected-component segmentation of the binary mask for deterministic flat-background fill.
 */
function extractMaskComponents(
  maskRaw: Uint8Array,
  width: number,
  height: number
): MaskComponent[] {
  const visited = new Uint8Array(width * height);
  const components: MaskComponent[] = [];
  const queue = new Int32Array(width * height);

  for (let idx = 0; idx < width * height; idx++) {
    if (maskRaw[idx] < 128 || visited[idx]) continue;

    let head = 0;
    let tail = 0;
    queue[tail++] = idx;
    visited[idx] = 1;

    const pixels: number[] = [];
    let minX = width;
    let minY = height;
    let maxX = 0;
    let maxY = 0;

    while (head < tail) {
      const cur = queue[head++];
      pixels.push(cur);
      const cx = cur % width;
      const cy = Math.floor(cur / width);
      if (cx < minX) minX = cx;
      if (cx > maxX) maxX = cx;
      if (cy < minY) minY = cy;
      if (cy > maxY) maxY = cy;

      if (cx > 0 && !visited[cur - 1] && maskRaw[cur - 1] >= 128) {
        visited[cur - 1] = 1;
        queue[tail++] = cur - 1;
      }
      if (cx + 1 < width && !visited[cur + 1] && maskRaw[cur + 1] >= 128) {
        visited[cur + 1] = 1;
        queue[tail++] = cur + 1;
      }
      if (cy > 0 && !visited[cur - width] && maskRaw[cur - width] >= 128) {
        visited[cur - width] = 1;
        queue[tail++] = cur - width;
      }
      if (cy + 1 < height && !visited[cur + width] && maskRaw[cur + width] >= 128) {
        visited[cur + width] = 1;
        queue[tail++] = cur + width;
      }
    }

    components.push({ minX, minY, maxX, maxY, pixels });
  }

  return components;
}

function computeMedian(values: number[]): number {
  if (values.length === 0) return 255;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

/**
 * Optional deterministic non-AI flat-background fill for uniform speech bubbles.
 * Checks surrounding border color variance before filling so illustrated / screentone
 * backgrounds are never blindly flattened.
 */
function runFlatBackgroundFill(
  rgbFull: Uint8Array,
  maskRaw: Uint8Array,
  width: number,
  height: number,
  varianceThreshold: number
): { outRgb: Uint8Array; warnings: string[]; filledComponents: number; skippedComponents: number } {
  const outRgb = new Uint8Array(rgbFull);
  const components = extractMaskComponents(maskRaw, width, height);
  const warnings: string[] = [];
  let filledComponents = 0;
  let skippedComponents = 0;

  for (let c = 0; c < components.length; c++) {
    const comp = components[c];
    const borderR: number[] = [];
    const borderG: number[] = [];
    const borderB: number[] = [];

    const pad = 4;
    const xStart = Math.max(0, comp.minX - pad);
    const xEnd = Math.min(width - 1, comp.maxX + pad);
    const yStart = Math.max(0, comp.minY - pad);
    const yEnd = Math.min(height - 1, comp.maxY + pad);

    for (let y = yStart; y <= yEnd; y++) {
      for (let x = xStart; x <= xEnd; x++) {
        const idx = y * width + x;
        if (maskRaw[idx] >= 128) continue;
        // Sample only pixels adjacent to the component bounding band
        const nearBoundary =
          (x >= comp.minX - 3 && x <= comp.maxX + 3 && y >= comp.minY - 3 && y <= comp.maxY + 3);
        if (!nearBoundary) continue;
        borderR.push(rgbFull[idx * 3]);
        borderG.push(rgbFull[idx * 3 + 1]);
        borderB.push(rgbFull[idx * 3 + 2]);
      }
    }

    if (borderR.length === 0) {
      skippedComponents += 1;
      continue;
    }

    const meanR = borderR.reduce((a, b) => a + b, 0) / borderR.length;
    const meanG = borderG.reduce((a, b) => a + b, 0) / borderG.length;
    const meanB = borderB.reduce((a, b) => a + b, 0) / borderB.length;

    let sumSq = 0;
    for (let i = 0; i < borderR.length; i++) {
      const dr = borderR[i] - meanR;
      const dg = borderG[i] - meanG;
      const db = borderB[i] - meanB;
      sumSq += (dr * dr + dg * dg + db * db) / 3;
    }
    const stdDev = Math.sqrt(sumSq / borderR.length);

    if (stdDev > varianceThreshold) {
      skippedComponents += 1;
      warnings.push(
        `Skipped region #${c + 1} (${comp.maxX - comp.minX + 1}×${comp.maxY - comp.minY + 1}px): surrounding background is non-uniform (stdDev ${stdDev.toFixed(1)} > ${varianceThreshold}). Use LaMa or AOT neural inpainting for illustrated/screentone backgrounds.`
      );
      continue;
    }

    const fillR = computeMedian(borderR);
    const fillG = computeMedian(borderG);
    const fillB = computeMedian(borderB);

    for (const idx of comp.pixels) {
      outRgb[idx * 3] = fillR;
      outRgb[idx * 3 + 1] = fillG;
      outRgb[idx * 3 + 2] = fillB;
    }
    filledComponents += 1;
  }

  return { outRgb, warnings, filledComponents, skippedComponents };
}

export class InpaintingService {
  /**
   * Executes Stage 3 (Inpainting) using either:
   * - `lama_manga_onnx`: Big-LaMa FFCResNetGenerator (`mayocream/lama-manga-onnx`, fixed 512x512 tiled)
   * - `aot_inpainting_onnx`: AOT-GAN (`ogkalu/aot-inpainting`, dynamic mod-8 tiled, [-1, 1] normalization)
   * - `flat_background_fill`: Optional deterministic fill for uniform flat speech bubbles
   *
   * Strictly preserves exact original image width, height, and untouched pixels outside the mask.
   */
  public async inpaintPage(
    originalImagePath: string,
    maskImagePath: string,
    options: InpaintingRunOptions
  ): Promise<InpaintingRunResult> {
    const startedAt = Date.now();
    const warnings: string[] = [];

    options.onProgress?.(5, 'Reading original page and binary cleaning mask');
    const origSharp = sharp(originalImagePath).rotate();
    const origMeta = await origSharp.metadata();
    const width = origMeta.width ?? 0;
    const height = origMeta.height ?? 0;
    if (width < 4 || height < 4) {
      throw new Error('Original page has invalid dimensions for inpainting.');
    }

    const rgbFull = await sharp(originalImagePath)
      .rotate()
      .removeAlpha()
      .toColorspace('srgb')
      .raw()
      .toBuffer();

    const maskFull = await sharp(maskImagePath)
      .resize(width, height, { fit: 'fill', kernel: sharp.kernel.nearest })
      .grayscale()
      .raw()
      .toBuffer();

    let maskedPixelsProcessed = 0;
    for (let i = 0; i < maskFull.length; i++) {
      if (maskFull[i] >= 128) maskedPixelsProcessed += 1;
    }

    if (maskedPixelsProcessed === 0) {
      throw new Error('Active cleaning mask is empty (contains no white pixels to inpaint).');
    }

    // Strategy 1: Optional Non-AI Flat-Background Fill
    if (options.strategy === 'flat_background_fill') {
      options.onProgress?.(40, 'Analyzing masked bubble borders for flat-background fill');
      const threshold = options.flatFillVarianceThreshold ?? 14;
      const flatResult = runFlatBackgroundFill(rgbFull, maskFull, width, height, threshold);
      warnings.push(...flatResult.warnings);

      options.onProgress?.(88, 'Encoding clean page PNG');
      const outputPngBuffer = await sharp(Buffer.from(flatResult.outRgb), {
        raw: { width, height, channels: 3 },
      })
        .png({ compressionLevel: 6 })
        .toBuffer();

      return {
        outputPngBuffer,
        width,
        height,
        strategy: 'flat_background_fill',
        executionProvider: 'deterministic_cpu',
        tilesProcessed: 1,
        maskedPixelsProcessed,
        durationMs: Date.now() - startedAt,
        warnings,
      };
    }

    // Strategy 2 & 3: Neural ONNX Inpainting (LaMa Manga ONNX or AOT Inpainting ONNX)
    if (!options.modelId || !options.modelPath) {
      throw new Error(
        `Selected inpainting strategy "${options.strategy}" requires an installed ONNX model.`
      );
    }

    options.onProgress?.(12, `Loading ${options.modelId} ONNX session`);
    const cached = await onnxInferenceService.getOrCreateSession(
      options.modelId,
      options.modelPath,
      options.executionProvider ?? 'cpu'
    );
    const ort = await onnxInferenceService.getOrt();

    const imageInputMeta =
      cached.metadata.inputs.find((inp) => inp.name.toLowerCase().includes('image')) ??
      cached.metadata.inputs[0];
    const maskInputMeta =
      cached.metadata.inputs.find((inp) => inp.name.toLowerCase().includes('mask')) ??
      cached.metadata.inputs[1];
    const outputMeta = cached.metadata.outputs[0];

    if (!imageInputMeta || !outputMeta) {
      throw new Error('Inpainting ONNX model metadata is incomplete.');
    }

    // Detect fixed spatial size (e.g., lama-manga.onnx is fixed [batch, 3, 512, 512])
    const fixedH = typeof imageInputMeta.shape?.[2] === 'number' ? imageInputMeta.shape[2] : null;
    const fixedW = typeof imageInputMeta.shape?.[3] === 'number' ? imageInputMeta.shape[3] : null;
    const isFixedSpatial = fixedH !== null && fixedH > 0 && fixedW !== null && fixedW > 0;

    const tileSize = isFixedSpatial
      ? Math.min(fixedW!, fixedH!)
      : Math.max(256, Math.min(1024, Math.floor((options.tileSize ?? 512) / 8) * 8));
    const tileOverlap = Math.max(
      16,
      Math.min(Math.floor(tileSize / 2), options.tileOverlap ?? 64)
    );

    const tiles = computeActiveInpaintingTiles(width, height, maskFull, tileSize, tileOverlap);
    const isAot =
      options.strategy === 'aot_inpainting_onnx' ||
      options.modelId.toLowerCase().includes('aot');

    // Weighted accumulation buffers for seamless feathered blending across overlapping tiles
    const accumR = new Float32Array(width * height);
    const accumG = new Float32Array(width * height);
    const accumB = new Float32Array(width * height);
    const accumW = new Float32Array(width * height);
    const featherPx = Math.max(12, Math.floor(tileOverlap / 2));

    await onnxInferenceService.withInferenceSlot(async () => {
      for (let t = 0; t < tiles.length; t++) {
        if (options.shouldCancel?.()) {
          throw new Error('INPAINTING_CANCELLED');
        }

        const tile = tiles[t];
        const pct = 18 + Math.round(((t + 0.5) / Math.max(1, tiles.length)) * 72);
        options.onProgress?.(
          pct,
          `Inpainting tile ${t + 1}/${tiles.length} (${tile.width}×${tile.height} at ${tile.left},${tile.top})`
        );

        const targetW = isFixedSpatial
          ? fixedW!
          : Math.max(8, Math.ceil(tile.width / 8) * 8);
        const targetH = isFixedSpatial
          ? fixedH!
          : Math.max(8, Math.ceil(tile.height / 8) * 8);

        const { tileRgb, tileMask } = extractPaddedTileBuffers(
          rgbFull,
          maskFull,
          width,
          height,
          tile,
          targetW,
          targetH
        );

        const planeSize = targetW * targetH;
        const imgTensorData = new Float32Array(3 * planeSize);
        const maskTensorData = new Float32Array(planeSize);

        if (isAot) {
          // Empirically verified on ogkalu/aot-inpainting (aot.onnx):
          // image in [-1, 1] with masked region zeroed, mask in {0, 1}, output in [-1, 1]
          for (let i = 0; i < planeSize; i++) {
            const m = tileMask[i] >= 128 ? 1 : 0;
            maskTensorData[i] = m;
            if (m === 1) {
              imgTensorData[i] = 0;
              imgTensorData[planeSize + i] = 0;
              imgTensorData[2 * planeSize + i] = 0;
            } else {
              imgTensorData[i] = tileRgb[i * 3] / 127.5 - 1.0;
              imgTensorData[planeSize + i] = tileRgb[i * 3 + 1] / 127.5 - 1.0;
              imgTensorData[2 * planeSize + i] = tileRgb[i * 3 + 2] / 127.5 - 1.0;
            }
          }
        } else {
          // Empirically verified on mayocream/lama-manga-onnx (lama-manga.onnx):
          // image in [0, 1] with masked region zeroed, mask in {0, 1}, output in [0, 1]
          const inv255 = 1 / 255;
          for (let i = 0; i < planeSize; i++) {
            const m = tileMask[i] >= 128 ? 1 : 0;
            maskTensorData[i] = m;
            if (m === 1) {
              imgTensorData[i] = 0;
              imgTensorData[planeSize + i] = 0;
              imgTensorData[2 * planeSize + i] = 0;
            } else {
              imgTensorData[i] = tileRgb[i * 3] * inv255;
              imgTensorData[planeSize + i] = tileRgb[i * 3 + 1] * inv255;
              imgTensorData[2 * planeSize + i] = tileRgb[i * 3 + 2] * inv255;
            }
          }
        }

        const feeds: Record<string, import('onnxruntime-node').Tensor> = {};
        if (maskInputMeta) {
          feeds[imageInputMeta.name] = new ort.Tensor('float32', imgTensorData, [
            1,
            3,
            targetH,
            targetW,
          ]);
          feeds[maskInputMeta.name] = new ort.Tensor('float32', maskTensorData, [
            1,
            1,
            targetH,
            targetW,
          ]);
        } else {
          // Adaptive fallback if a user supplies a 4-channel [1, 4, H, W] graph
          const combined = new Float32Array(4 * planeSize);
          combined.set(imgTensorData, 0);
          combined.set(maskTensorData, 3 * planeSize);
          feeds[imageInputMeta.name] = new ort.Tensor('float32', combined, [
            1,
            4,
            targetH,
            targetW,
          ]);
        }

        let outputs: Record<string, import('onnxruntime-node').Tensor>;
        try {
          outputs = await cached.session.run(feeds);
        } catch (err) {
          for (const tensor of Object.values(feeds)) {
            disposeOrtTensor(tensor);
          }
          if (cached.activeEp !== 'cpu' && gpuDiagnosticsService.isGpuRuntimeError(err)) {
            throw new AppError(
              500,
              GPU_EP_ERROR_CODE,
              gpuDiagnosticsService.formatGpuExecutionError(err, cached.activeEp)
            );
          }
          throw err;
        }
        for (const tensor of Object.values(feeds)) {
          disposeOrtTensor(tensor);
        }

        const outTensor = outputs[outputMeta.name];
        if (!outTensor) {
          for (const tensor of Object.values(outputs)) {
            disposeOrtTensor(tensor);
          }
          throw new Error(`Inpainter model did not return expected output "${outputMeta.name}".`);
        }

        try {
          const outData = outTensor.data as Float32Array;
          // Auto-detect if an unexpected model variant outputs [0, 255] directly
          let sampleMax = -Infinity;
          for (let i = 0; i < Math.min(outData.length, 4096); i += 17) {
            if (outData[i] > sampleMax) sampleMax = outData[i];
          }
          const outputIs255Scale = !isAot && sampleMax > 2.0;

          for (let y = 0; y < tile.height; y++) {
            const pageY = tile.top + y;
            for (let x = 0; x < tile.width; x++) {
              const pageX = tile.left + x;
              const pageIdx = pageY * width + pageX;
              if (maskFull[pageIdx] < 128) continue;

              const localIdx = y * targetW + x;
              const rawR = outData[localIdx];
              const rawG = outData[planeSize + localIdx];
              const rawB = outData[2 * planeSize + localIdx];

              let r: number;
              let g: number;
              let b: number;
              if (isAot) {
                r = (rawR + 1.0) * 127.5;
                g = (rawG + 1.0) * 127.5;
                b = (rawB + 1.0) * 127.5;
              } else if (outputIs255Scale) {
                r = rawR;
                g = rawG;
                b = rawB;
              } else {
                r = rawR * 255.0;
                g = rawG * 255.0;
                b = rawB * 255.0;
              }

              const weight = computeTileFeatherWeight(x, y, tile, width, height, featherPx);
              accumR[pageIdx] += r * weight;
              accumG[pageIdx] += g * weight;
              accumB[pageIdx] += b * weight;
              accumW[pageIdx] += weight;
            }
          }
        } finally {
          for (const tensor of Object.values(outputs)) {
            disposeOrtTensor(tensor);
          }
        }
      }
    });

    options.onProgress?.(92, 'Compositing inpainted pixels and preserving untouched artwork');
    const finalRgb = Buffer.from(rgbFull);
    for (let i = 0; i < width * height; i++) {
      if (maskFull[i] >= 128 && accumW[i] > 0) {
        finalRgb[i * 3] = clampByte(accumR[i] / accumW[i]);
        finalRgb[i * 3 + 1] = clampByte(accumG[i] / accumW[i]);
        finalRgb[i * 3 + 2] = clampByte(accumB[i] / accumW[i]);
      }
    }

    const outputPngBuffer = await sharp(finalRgb, {
      raw: { width, height, channels: 3 },
    })
      .png({ compressionLevel: 6 })
      .toBuffer();

    return {
      outputPngBuffer,
      width,
      height,
      strategy: options.strategy,
      executionProvider: cached.activeEp,
      tilesProcessed: tiles.length,
      maskedPixelsProcessed,
      durationMs: Date.now() - startedAt,
      warnings,
    };
  }
}

export const inpaintingService = new InpaintingService();
