import sharp from 'sharp';
import {
  compositeCleaningMask,
  MANUAL_DELTA_ADD,
  MANUAL_DELTA_ERASE,
  MANUAL_DELTA_NEUTRAL,
  normalizeManualDeltaValue,
} from '../../../shared/utils/maskTools.ts';
import { AppError } from '../../middleware/errorHandler.ts';

export interface NormalizedMaskResult {
  pngBuffer: Buffer;
  rawBinary: Uint8Array;
  width: number;
  height: number;
  maskedPixelCount: number;
}

export interface NormalizedManualDeltaResult {
  pngBuffer: Buffer;
  rawDelta: Uint8Array;
  width: number;
  height: number;
  addPixelCount: number;
  erasePixelCount: number;
  hasManualEdits: boolean;
}

/**
 * Validates, normalizes, and composites cleaning masks into TypeBubbleX's
 * 4-component canonical architecture:
 * - Expanded model mask: 1-channel binary PNG (255 = remove, 0 = preserve)
 * - Manual edit delta:   1-channel 3-state PNG (0 = neutral, 128 = erase, 255 = add)
 * - Final effective mask: deterministic composition of expanded model + manual delta
 */
export class MaskEditingService {
  public async validateAndNormalizeMaskBuffer(
    inputBuffer: Buffer,
    targetWidth: number,
    targetHeight: number
  ): Promise<NormalizedMaskResult> {
    if (!inputBuffer || inputBuffer.length === 0) {
      throw new AppError(400, 'EMPTY_MASK', 'Uploaded cleaning mask buffer is empty.');
    }

    let img = sharp(inputBuffer);
    let srcWidth = 0;
    let srcHeight = 0;
    try {
      const meta = await img.metadata();
      srcWidth = meta.width ?? 0;
      srcHeight = meta.height ?? 0;
    } catch {
      throw new AppError(400, 'INVALID_MASK_IMAGE', 'Uploaded mask is not a valid image file.');
    }

    if (!srcWidth || !srcHeight) {
      throw new AppError(400, 'INVALID_MASK_IMAGE', 'Mask image dimensions could not be read.');
    }

    // Resize using nearest-neighbor only if source mask differs from target page size
    if (srcWidth !== targetWidth || srcHeight !== targetHeight) {
      img = img.resize(targetWidth, targetHeight, {
        fit: 'fill',
        kernel: sharp.kernel.nearest,
      });
    }

    const { data, info } = await img
      .grayscale()
      .raw()
      .toBuffer({ resolveWithObject: true });

    const binary = new Uint8Array(info.width * info.height);
    let maskedPixelCount = 0;
    for (let i = 0; i < binary.length; i++) {
      if (data[i] >= 128) {
        binary[i] = 255;
        maskedPixelCount += 1;
      } else {
        binary[i] = 0;
      }
    }

    const pngBuffer = await sharp(Buffer.from(binary.buffer, binary.byteOffset, binary.byteLength), {
      raw: { width: info.width, height: info.height, channels: 1 },
    })
      .toColorspace('b-w')
      .png({ compressionLevel: 9 })
      .toBuffer();

    return {
      pngBuffer,
      rawBinary: binary,
      width: info.width,
      height: info.height,
      maskedPixelCount,
    };
  }

  /**
   * Normalizes a 3-state manual edit delta image (0 = neutral, 128 = erase, 255 = add)
   * at exact original page dimensions.
   */
  public async validateAndNormalizeManualDeltaBuffer(
    inputBuffer: Buffer,
    targetWidth: number,
    targetHeight: number
  ): Promise<NormalizedManualDeltaResult> {
    if (!inputBuffer || inputBuffer.length === 0) {
      throw new AppError(400, 'EMPTY_MANUAL_DELTA', 'Manual mask delta buffer is empty.');
    }

    let img = sharp(inputBuffer);
    let srcWidth = 0;
    let srcHeight = 0;
    try {
      const meta = await img.metadata();
      srcWidth = meta.width ?? 0;
      srcHeight = meta.height ?? 0;
    } catch {
      throw new AppError(
        400,
        'INVALID_MANUAL_DELTA_IMAGE',
        'Uploaded manual mask delta is not a valid image file.'
      );
    }

    if (!srcWidth || !srcHeight) {
      throw new AppError(
        400,
        'INVALID_MANUAL_DELTA_IMAGE',
        'Manual mask delta dimensions could not be read.'
      );
    }

    if (srcWidth !== targetWidth || srcHeight !== targetHeight) {
      img = img.resize(targetWidth, targetHeight, {
        fit: 'fill',
        kernel: sharp.kernel.nearest,
      });
    }

    const { data, info } = await img
      .grayscale()
      .raw()
      .toBuffer({ resolveWithObject: true });

    const delta = new Uint8Array(info.width * info.height);
    let addPixelCount = 0;
    let erasePixelCount = 0;

    for (let i = 0; i < delta.length; i++) {
      const snapped = normalizeManualDeltaValue(data[i]);
      delta[i] = snapped;
      if (snapped === MANUAL_DELTA_ADD) addPixelCount += 1;
      else if (snapped === MANUAL_DELTA_ERASE) erasePixelCount += 1;
    }

    const pngBuffer = await sharp(Buffer.from(delta.buffer, delta.byteOffset, delta.byteLength), {
      raw: { width: info.width, height: info.height, channels: 1 },
    })
      .toColorspace('b-w')
      .png({ compressionLevel: 9 })
      .toBuffer();

    return {
      pngBuffer,
      rawDelta: delta,
      width: info.width,
      height: info.height,
      addPixelCount,
      erasePixelCount,
      hasManualEdits: addPixelCount > 0 || erasePixelCount > 0,
    };
  }

  /**
   * Derives a 3-state manual delta from a base model mask and an edited flattened
   * effective mask (backward-compatible fallback when a caller submits only the
   * flattened mask without an explicit manual delta buffer).
   */
  public async deriveManualDeltaFromMasks(
    baseModelBinary: Uint8Array | null,
    editedEffectiveBinary: Uint8Array,
    width: number,
    height: number
  ): Promise<NormalizedManualDeltaResult> {
    const total = width * height;
    const delta = new Uint8Array(total);
    let addPixelCount = 0;
    let erasePixelCount = 0;

    for (let i = 0; i < total; i++) {
      const baseOn = baseModelBinary ? baseModelBinary[i] >= 128 : false;
      const effOn = editedEffectiveBinary[i] >= 128;
      if (effOn && !baseOn) {
        delta[i] = MANUAL_DELTA_ADD;
        addPixelCount += 1;
      } else if (!effOn && baseOn) {
        delta[i] = MANUAL_DELTA_ERASE;
        erasePixelCount += 1;
      } else {
        delta[i] = MANUAL_DELTA_NEUTRAL;
      }
    }

    const pngBuffer = await sharp(Buffer.from(delta.buffer, delta.byteOffset, delta.byteLength), {
      raw: { width, height, channels: 1 },
    })
      .toColorspace('b-w')
      .png({ compressionLevel: 9 })
      .toBuffer();

    return {
      pngBuffer,
      rawDelta: delta,
      width,
      height,
      addPixelCount,
      erasePixelCount,
      hasManualEdits: addPixelCount > 0 || erasePixelCount > 0,
    };
  }

  /**
   * Deterministically composites an expanded model mask + a 3-state manual edit
   * delta into the final canonical binary mask PNG.
   */
  public async compositeEffectiveMaskPng(
    expandedModelBinary: Uint8Array | null,
    manualDeltaBinary: Uint8Array | null,
    width: number,
    height: number
  ): Promise<NormalizedMaskResult> {
    const total = width * height;
    const effective = compositeCleaningMask(expandedModelBinary, manualDeltaBinary, total);
    let maskedPixelCount = 0;
    for (let i = 0; i < total; i++) {
      if (effective[i] === 255) maskedPixelCount += 1;
    }

    const pngBuffer = await sharp(
      Buffer.from(effective.buffer, effective.byteOffset, effective.byteLength),
      { raw: { width, height, channels: 1 } }
    )
      .toColorspace('b-w')
      .png({ compressionLevel: 9 })
      .toBuffer();

    return {
      pngBuffer,
      rawBinary: effective,
      width,
      height,
      maskedPixelCount,
    };
  }
}

export const maskEditingService = new MaskEditingService();
