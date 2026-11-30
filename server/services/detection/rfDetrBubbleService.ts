import fs from 'node:fs';
import sharp from 'sharp';
import type {
  DetectedBubbleRecord,
  PageBubblesResponse,
  ProviderAvailabilityStatus,
  TextRegionRecord,
} from '../../../shared/types/phase5.ts';
import type { CleaningDetectionRecord, CleaningExecutionProvider } from '../../../shared/types/phase7a.ts';
import { AppError } from '../../middleware/errorHandler.ts';
import { assetRepository } from '../../repositories/assetRepository.ts';
import { chapterRepository } from '../../repositories/chapterRepository.ts';
import {
  cleaningRepository,
  type RfDetrPageCacheRecord,
} from '../../repositories/cleaningRepository.ts';
import { pageRepository } from '../../repositories/pageRepository.ts';
import { textRegionRepository } from '../../repositories/textRegionRepository.ts';
import { cleaningService } from '../cleaning/cleaningService.ts';
import {
  comicTextDetectionService,
  extractContourPolygonFromBinaryMask,
} from '../cleaning/comicTextDetectionService.ts';
import { KOHARU_RFDETR_SEG_MODEL_ID } from '../cleaning/modelCatalog.ts';
import { modelManager } from '../cleaning/modelManager.ts';
import { fileStorageService } from '../fileStorageService.ts';
import { settingsService } from '../settingsService.ts';

export const RFDETR_BUBBLE_CLASS_ID = 2;

export interface EnsureRfDetrPageResult {
  allDetections: CleaningDetectionRecord[];
  bubbles: DetectedBubbleRecord[];
  cacheHit: boolean;
  imageWidth: number;
  imageHeight: number;
  modelVersion: string;
  detectedAt: string;
}

/**
 * Shared RF-DETR Seg 2XL bubble detection service for Translation/OCR.
 *
 * Strictly reuses TypeBubbleX's existing RF-DETR Seg 2XL inference service
 * (`comicTextDetectionService`), ONNX session cache (`onnxInferenceService`),
 * Model Manager (`modelManager`), and persisted `cleaning_detections` +
 * `rfdetr_page_cache` tables.
 *
 * Guarantees:
 * - Zero duplicate ONNX sessions or parallel RF-DETR implementations.
 * - Zero YOLO fallback and zero automatic model downloads.
 * - Extracts class ID `2` (`bubble`) while preserving full segmentation masks
 *   (both immutable binary mask PNGs and original-coordinate contour polygons).
 * - Safely reuses valid cached detections across Image Cleaning and Translation/OCR
 *   and automatically invalidates cache when page image, model, or thresholds change.
 */
export class RfDetrBubbleService {
  public getAvailability(executionProviderOverride?: CleaningExecutionProvider): ProviderAvailabilityStatus {
    const modelStatus = modelManager.getModelStatus(KOHARU_RFDETR_SEG_MODEL_ID);
    const cleaningCfg = settingsService.getCleaningConfig();
    const rawExec = executionProviderOverride ?? cleaningCfg.executionProvider;
    const normalizedExec = rawExec === 'cuda' || rawExec === 'dml' ? rawExec : 'cpu';

    if (!modelStatus.installed || !modelStatus.filePath || !fs.existsSync(modelStatus.filePath)) {
      return {
        providerId: 'rfdetr_seg_2xl',
        label: 'Koharu RF-DETR Seg 2XL (Instance Segmentation)',
        available: false,
        reason:
          'Koharu RF-DETR Seg 2XL is not installed. Open Settings → Model Manager to download and install it before running bubble or text detection.',
        missingPaths: [modelStatus.filePath ?? modelStatus.fileName],
        executionProvider: normalizedExec,
        details: {
          modelId: KOHARU_RFDETR_SEG_MODEL_ID,
          modelName: modelStatus.name,
          modelVersion: modelStatus.version,
          bubbleClassId: RFDETR_BUBBLE_CLASS_ID,
          downloadStatus: modelStatus.downloadState.status,
        },
      };
    }

    return {
      providerId: 'rfdetr_seg_2xl',
      label: 'Koharu RF-DETR Seg 2XL (Instance Segmentation)',
      available: true,
      reason: null,
      missingPaths: [],
      executionProvider: normalizedExec,
      details: {
        modelId: KOHARU_RFDETR_SEG_MODEL_ID,
        modelName: modelStatus.name,
        modelVersion: modelStatus.version,
        modelPath: modelStatus.filePath,
        sha256: modelStatus.sha256,
        bubbleClassId: RFDETR_BUBBLE_CLASS_ID,
      },
    };
  }

  private resolvePageContext(projectId: string, chapterId: string, pageId: string) {
    const chapter = chapterRepository.findById(chapterId);
    if (!chapter || chapter.project_id !== projectId) {
      throw new AppError(404, 'CHAPTER_NOT_FOUND', 'Chapter not found.');
    }
    const page = pageRepository.findById(pageId);
    if (!page || page.chapter_id !== chapterId) {
      throw new AppError(404, 'PAGE_NOT_FOUND', 'Page not found in chapter.');
    }
    const originalAsset = page.original_asset_id
      ? assetRepository.findById(page.original_asset_id)
      : null;
    if (!originalAsset) {
      throw new AppError(400, 'ORIGINAL_ASSET_MISSING', 'Page has no original image asset.');
    }
    const originalAbsPath = fileStorageService.resolveStorageFilePath(originalAsset.relative_path);
    if (!fs.existsSync(originalAbsPath)) {
      throw new AppError(404, 'ORIGINAL_FILE_MISSING', 'Original page image file is missing on disk.');
    }
    return { chapter, page, originalAsset, originalAbsPath };
  }

  private isCacheEntryValid(params: {
    cache: RfDetrPageCacheRecord | null;
    detections: CleaningDetectionRecord[];
    sourceAssetId: string;
    sourceChecksum: string;
    modelSha256: string;
    modelVersion: string;
    confidenceThreshold: number;
    iouThreshold: number;
  }): boolean {
    const {
      cache,
      detections,
      sourceAssetId,
      sourceChecksum,
      modelSha256,
      modelVersion,
      confidenceThreshold,
      iouThreshold,
    } = params;

    if (!cache) return false;
    if (cache.model_id !== KOHARU_RFDETR_SEG_MODEL_ID) return false;
    if (cache.source_asset_id !== sourceAssetId) return false;
    if (cache.source_checksum !== sourceChecksum) return false;
    if (modelSha256 && cache.model_sha256 && cache.model_sha256 !== modelSha256) return false;
    if (modelVersion && cache.model_version && cache.model_version !== modelVersion) return false;
    if (Math.abs(cache.confidence_threshold - confidenceThreshold) > 1e-4) return false;
    if (Math.abs(cache.iou_threshold - iouThreshold) > 1e-4) return false;

    // Verify stored detections still correspond to RF-DETR and all referenced mask files exist
    if (cache.detection_count !== detections.length) return false;
    for (const det of detections) {
      if (det.model_id !== KOHARU_RFDETR_SEG_MODEL_ID) return false;
      if (det.has_mask && det.mask_relative_path) {
        const absMask = fileStorageService.resolveStorageFilePath(det.mask_relative_path);
        if (!fs.existsSync(absMask)) return false;
      }
    }

    return true;
  }

  /**
   * Non-destructively reads an immutable persisted binary instance mask PNG
   * and returns its simplified outer contour polygon in original image coordinates.
   */
  public async extractPolygonFromPersistedDetection(
    det: CleaningDetectionRecord
  ): Promise<Array<{ x: number; y: number }> | null> {
    if (!det.has_mask || !det.mask_relative_path) {
      return null;
    }
    const absPath = fileStorageService.resolveStorageFilePath(det.mask_relative_path);
    if (!fs.existsSync(absPath)) {
      return null;
    }
    try {
      const { data, info } = await sharp(absPath)
        .greyscale()
        .raw()
        .toBuffer({ resolveWithObject: true });

      const offsetX = det.mask_bbox_x ?? Math.round(det.x);
      const offsetY = det.mask_bbox_y ?? Math.round(det.y);
      const poly = extractContourPolygonFromBinaryMask(
        new Uint8Array(data.buffer, data.byteOffset, data.byteLength),
        info.width,
        info.height,
        offsetX,
        offsetY,
        64
      );
      return poly.length >= 3 ? poly : null;
    } catch {
      return null;
    }
  }

  private computeAssociatedRegionIds(
    bubble: CleaningDetectionRecord,
    regions: TextRegionRecord[]
  ): string[] {
    const associated: string[] = [];
    const bx1 = bubble.x;
    const by1 = bubble.y;
    const bx2 = bubble.x + bubble.width;
    const by2 = bubble.y + bubble.height;

    for (const region of regions) {
      const cx = region.x + region.width / 2;
      const cy = region.y + region.height / 2;
      const centerInside = cx >= bx1 && cx <= bx2 && cy >= by1 && cy <= by2;
      if (centerInside) {
        associated.push(region.id);
        continue;
      }
      // Also associate if >= 50% of the region's area overlaps this bubble
      const ix1 = Math.max(bx1, region.x);
      const iy1 = Math.max(by1, region.y);
      const ix2 = Math.min(bx2, region.x + region.width);
      const iy2 = Math.min(by2, region.y + region.height);
      const interArea = Math.max(0, ix2 - ix1) * Math.max(0, iy2 - iy1);
      const regArea = Math.max(1, region.width * region.height);
      if (interArea / regArea >= 0.5) {
        associated.push(region.id);
      }
    }
    return associated;
  }

  private async toDetectedBubbleRecords(
    detections: CleaningDetectionRecord[],
    existingRegions: TextRegionRecord[]
  ): Promise<DetectedBubbleRecord[]> {
    const bubbleDetections = detections
      .filter((d) => d.class_id === RFDETR_BUBBLE_CLASS_ID && d.class_name === 'bubble')
      .sort((a, b) => b.confidence - a.confidence);

    const results: DetectedBubbleRecord[] = [];
    for (const det of bubbleDetections) {
      const polygon = await this.extractPolygonFromPersistedDetection(det);
      const associatedIds = this.computeAssociatedRegionIds(det, existingRegions);
      results.push({
        id: det.id,
        page_id: det.page_id,
        model_id: det.model_id,
        class_id: RFDETR_BUBBLE_CLASS_ID,
        class_name: 'bubble',
        confidence: det.confidence,
        x: det.x,
        y: det.y,
        width: det.width,
        height: det.height,
        has_mask: det.has_mask,
        mask_relative_path: det.mask_relative_path,
        mask_bbox_x: det.mask_bbox_x,
        mask_bbox_y: det.mask_bbox_y,
        mask_bbox_width: det.mask_bbox_width,
        mask_bbox_height: det.mask_bbox_height,
        mask_pixel_count: det.mask_pixel_count,
        mask_polygon: polygon,
        associated_region_ids: associatedIds,
        created_at: det.created_at,
        updated_at: det.updated_at,
      });
    }
    return results;
  }

  /**
   * Returns current valid cached RF-DETR class-2 (`bubble`) detections for a page
   * without triggering inference or downloading models.
   */
  public async getPageBubbles(
    projectId: string,
    chapterId: string,
    pageId: string
  ): Promise<PageBubblesResponse> {
    const { page, originalAsset } = this.resolvePageContext(projectId, chapterId, pageId);
    const modelStatus = modelManager.getModelStatus(KOHARU_RFDETR_SEG_MODEL_ID);
    const cleaningCfg = settingsService.getCleaningConfig();
    const availability = this.getAvailability();

    const cache = cleaningRepository.getRfDetrPageCache(pageId);
    const allDetections = cleaningRepository.listDetectionsByPageId(pageId);
    const cacheValid = this.isCacheEntryValid({
      cache,
      detections: allDetections,
      sourceAssetId: originalAsset.id,
      sourceChecksum: originalAsset.checksum_sha256 ?? '',
      modelSha256: modelStatus.sha256 ?? '',
      modelVersion: modelStatus.version,
      confidenceThreshold: cleaningCfg.detectionConfidence,
      iouThreshold: cleaningCfg.detectionIouThreshold,
    });

    const regions = textRegionRepository.findByPageId(pageId);
    const bubbles = cacheValid
      ? await this.toDetectedBubbleRecords(allDetections, regions)
      : [];

    return {
      page_id: page.id,
      model_id: KOHARU_RFDETR_SEG_MODEL_ID,
      model_name: modelStatus.name,
      model_installed: availability.available,
      model_version: modelStatus.version,
      model_reason: availability.reason,
      cache_valid: cacheValid,
      cache_hit: cacheValid,
      image_width: cache?.image_width || page.width || 0,
      image_height: cache?.image_height || page.height || 0,
      detected_at: cacheValid ? (cache?.updated_at ?? null) : null,
      bubbles,
    };
  }

  /**
   * Ensures up-to-date RF-DETR Seg 2XL detections (all 4 classes + immutable
   * instance segmentation masks) exist for the page, reusing valid cache when
   * possible or invoking the shared `comicTextDetectionService` once.
   *
   * Throws `RF_DETR_MODEL_NOT_INSTALLED` (422) if Koharu RF-DETR Seg 2XL is not
   * installed — NEVER silently falls back to YOLO and NEVER auto-downloads.
   */
  public async ensurePageRfDetrDetections(
    projectId: string,
    chapterId: string,
    pageId: string,
    options?: {
      forceRefresh?: boolean;
      confidenceThreshold?: number;
      iouThreshold?: number;
      executionProvider?: CleaningExecutionProvider;
      skipAutoInsertBubbles?: boolean;
      onProgress?: (progress: number, stage: string) => void;
      shouldCancel?: () => boolean;
    }
  ): Promise<EnsureRfDetrPageResult> {
    const { page, originalAsset, originalAbsPath } = this.resolvePageContext(
      projectId,
      chapterId,
      pageId
    );
    const modelStatus = modelManager.getModelStatus(KOHARU_RFDETR_SEG_MODEL_ID);
    const availability = this.getAvailability(options?.executionProvider);

    if (!availability.available || !modelStatus.filePath) {
      throw new AppError(
        422,
        'RF_DETR_MODEL_NOT_INSTALLED',
        availability.reason ??
          'Koharu RF-DETR Seg 2XL is not installed. Open Settings → Model Manager to download and install it.'
      );
    }

    const cleaningCfg = settingsService.getCleaningConfig();
    const confidenceThreshold = options?.confidenceThreshold ?? cleaningCfg.detectionConfidence;
    const iouThreshold = options?.iouThreshold ?? cleaningCfg.detectionIouThreshold;
    const executionProvider = options?.executionProvider ?? cleaningCfg.executionProvider;

    const existingCache = cleaningRepository.getRfDetrPageCache(pageId);
    const existingDetections = cleaningRepository.listDetectionsByPageId(pageId);
    const cacheValid =
      !options?.forceRefresh &&
      this.isCacheEntryValid({
        cache: existingCache,
        detections: existingDetections,
        sourceAssetId: originalAsset.id,
        sourceChecksum: originalAsset.checksum_sha256 ?? '',
        modelSha256: modelStatus.sha256 ?? '',
        modelVersion: modelStatus.version,
        confidenceThreshold,
        iouThreshold,
      });

    const regions = textRegionRepository.findByPageId(pageId);

    if (cacheValid && existingCache) {
      options?.onProgress?.(100, 'Reusing cached RF-DETR Seg 2XL detections');
      const bubbles = await this.toDetectedBubbleRecords(existingDetections, regions);
      return {
        allDetections: existingDetections,
        bubbles,
        cacheHit: true,
        imageWidth: existingCache.image_width || page.width || 0,
        imageHeight: existingCache.image_height || page.height || 0,
        modelVersion: modelStatus.version,
        detectedAt: existingCache.updated_at,
      };
    }

    const rawResult = await comicTextDetectionService.detectPage(originalAbsPath, {
      modelId: KOHARU_RFDETR_SEG_MODEL_ID,
      modelPath: modelStatus.filePath,
      executionProvider,
      confidenceThreshold,
      iouThreshold,
      onProgress: options?.onProgress,
      shouldCancel: options?.shouldCancel,
    });

    const savedDetections = await cleaningService.persistDetectionsWithInstanceMasks({
      projectId,
      chapterId,
      pageId: page.id,
      pageNumber: page.page_number,
      modelId: KOHARU_RFDETR_SEG_MODEL_ID,
      rawDetections: rawResult.detections,
      skipAutoInsertBubbles: options?.skipAutoInsertBubbles,
      cacheMeta: {
        sourceAssetId: originalAsset.id,
        sourceChecksum: originalAsset.checksum_sha256 ?? '',
        modelSha256: modelStatus.sha256 ?? '',
        modelVersion: modelStatus.version,
        confidenceThreshold,
        iouThreshold,
        imageWidth: rawResult.width,
        imageHeight: rawResult.height,
      },
    });

    const latestRegions = textRegionRepository.findByPageId(pageId);
    const bubbles = await this.toDetectedBubbleRecords(savedDetections, latestRegions);
    const updatedCache = cleaningRepository.getRfDetrPageCache(pageId);

    return {
      allDetections: savedDetections,
      bubbles,
      cacheHit: false,
      imageWidth: rawResult.width,
      imageHeight: rawResult.height,
      modelVersion: modelStatus.version,
      detectedAt: updatedCache?.updated_at ?? new Date().toISOString(),
    };
  }

  /**
   * Public endpoint entrypoint for Translation/OCR Bubble Detection via RF-DETR Seg 2XL.
   */
  public async detectPageBubbles(
    projectId: string,
    chapterId: string,
    pageId: string,
    options?: { forceRefresh?: boolean }
  ): Promise<PageBubblesResponse> {
    const modelStatus = modelManager.getModelStatus(KOHARU_RFDETR_SEG_MODEL_ID);
    const ensured = await this.ensurePageRfDetrDetections(projectId, chapterId, pageId, {
      forceRefresh: options?.forceRefresh ?? false,
    });

    return {
      page_id: pageId,
      model_id: KOHARU_RFDETR_SEG_MODEL_ID,
      model_name: modelStatus.name,
      model_installed: true,
      model_version: ensured.modelVersion,
      model_reason: null,
      cache_valid: true,
      cache_hit: ensured.cacheHit,
      image_width: ensured.imageWidth,
      image_height: ensured.imageHeight,
      detected_at: ensured.detectedAt,
      bubbles: ensured.bubbles,
    };
  }

  /**
   * Streams the immutable unexpanded binary PNG segmentation mask for a single
   * detected RF-DETR class-2 bubble.
   */
  public getBubbleMaskBuffer(
    projectId: string,
    chapterId: string,
    pageId: string,
    bubbleId: string
  ): { buffer: Buffer; mimeType: string } {
    this.resolvePageContext(projectId, chapterId, pageId);
    const detections = cleaningRepository.listDetectionsByPageId(pageId);
    const target = detections.find(
      (d) =>
        d.id === bubbleId &&
        d.class_id === RFDETR_BUBBLE_CLASS_ID &&
        d.class_name === 'bubble'
    );
    if (!target || !target.has_mask || !target.mask_relative_path) {
      throw new AppError(404, 'BUBBLE_MASK_NOT_FOUND', 'Segmentation mask for bubble not found.');
    }
    const absPath = fileStorageService.resolveStorageFilePath(target.mask_relative_path);
    if (!fs.existsSync(absPath)) {
      throw new AppError(404, 'BUBBLE_MASK_FILE_MISSING', 'Bubble segmentation mask file is missing on disk.');
    }
    return {
      buffer: fs.readFileSync(absPath),
      mimeType: 'image/png',
    };
  }
}

export const rfDetrBubbleService = new RfDetrBubbleService();
