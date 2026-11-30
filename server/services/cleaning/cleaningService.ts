import crypto from 'node:crypto';
import fs from 'node:fs';
import sharp from 'sharp';
import {
  DEFAULT_CLEANING_CLASS_SELECTION,
  type CleaningDetectionClass,
  type CleaningDetectionRecord,
  type CleaningDetectionReviewStatus,
  type CleaningExecutionProvider,
  type CleaningInpaintStrategy,
  type CleaningJobRecord,
  type CleaningMaskRecord,
  type CleaningMaskSourceType,
  type CleaningModelStatusRecord,
  type CleaningProviderConfig,
  type CleaningRuntimeOverview,
  type CleaningSegmentationClassSelection,
  type ExternalCleanImportMappingInput,
  type ExternalCleanImportResult,
  type PageCleaningState,
} from '../../../shared/types/phase7a.ts';
import {
  buildBubbleRegionsFromRfDetr,
  validateRfDetrDetectionBatch,
} from '../../../shared/utils/rfDetrRegionBuilder.ts';
import { AppError } from '../../middleware/errorHandler.ts';
import { assetRepository } from '../../repositories/assetRepository.ts';
import { chapterRepository } from '../../repositories/chapterRepository.ts';
import { cleaningRepository } from '../../repositories/cleaningRepository.ts';
import { pageRepository } from '../../repositories/pageRepository.ts';
import { settingsService } from '../settingsService.ts';
import { fileStorageService } from '../fileStorageService.ts';
import { textRegionService } from '../textRegionService.ts';
import { cleaningJobManager } from './cleaningJobManager.ts';
import { cleaningResultManager } from './cleaningResultManager.ts';
import {
  comicTextDetectionService,
  extractContourPolygonFromBinaryMask,
  type RawComicDetection,
} from './comicTextDetectionService.ts';
import { inpaintingService } from './inpaintingService.ts';
import { maskEditingService } from './maskEditingService.ts';
import { maskGenerationService } from './maskGenerationService.ts';
import { KOHARU_RFDETR_SEG_MODEL_ID } from './modelCatalog.ts';
import { modelManager } from './modelManager.ts';
import { onnxInferenceService } from './onnxInferenceService.ts';
import { gpuDiagnosticsService } from '../runtime/gpuDiagnosticsService.ts';

/**
 * High-level facade coordinating TypeBubbleX's strictly Node.js Native AI Cleaning Engine.
 * Zero Python dependencies, zero external subprocesses, zero cloud inference.
 *
 * Explicit multi-stage pipeline:
 *   Stage 1: Detect Text & Bubbles (`enqueueDetectionJob`) -> saves `bubble` / `text_bubble` / `text_free`
 *   Stage 2: Generate Initial Mask (`enqueueMaskGenerationJob`) -> masks text detections ONLY (never `bubble` outlines)
 *   Stage 3: Manual Mask Editing (`savePageMask` / `clearActiveMask`) -> user refines mask in UI
 *   Stage 4: Inpainting (`enqueueInpaintingJob`) -> LaMa Manga ONNX, AOT ONNX, or optional Flat-Background Fill
 *   Stage 5: Non-Destructive Review (`approveCleanVersion` / `rejectCleanVersion` / `importExternalCleanPages`)
 */
export class CleaningService {
  // ---------------------------------------------------------------------------
  // RUNTIME & MODEL MANAGEMENT
  // ---------------------------------------------------------------------------

  public getRuntimeOverview(configOverride?: Partial<CleaningProviderConfig>): CleaningRuntimeOverview {
    const baseConfig = settingsService.getCleaningConfig();
    const config: CleaningProviderConfig = {
      ...baseConfig,
      ...(configOverride ?? {}),
    };
    const models = modelManager.listModelStatuses();
    const gpuDiagnostics = gpuDiagnosticsService.getDiagnosticsSnapshot();

    return {
      engine: 'nodejs_onnxruntime',
      nodeVersion: process.version,
      onnxRuntimeVersion: onnxInferenceService.getRuntimeVersion(),
      platform: process.platform,
      arch: process.arch,
      availableExecutionProviders: onnxInferenceService.getCandidateExecutionProviders(),
      activeExecutionProvider: config.executionProvider,
      modelsDir: modelManager.getModelsDir(),
      maxConcurrentJobs: cleaningJobManager.getMaxConcurrentJobs(),
      activeJobs: cleaningJobManager.getActiveJobCount(),
      loadedSessions: onnxInferenceService.listLoadedSessions(),
      memoryUsageMb: onnxInferenceService.getMemoryUsageMb(),
      config,
      models,
      gpuDiagnostics,
      checkedAt: new Date().toISOString(),
    };
  }

  public async testRuntimeOverview(
    configOverride?: Partial<CleaningProviderConfig>
  ): Promise<CleaningRuntimeOverview> {
    const baseConfig = settingsService.getCleaningConfig();
    const config: CleaningProviderConfig = {
      ...baseConfig,
      ...(configOverride ?? {}),
    };
    const preDiag = gpuDiagnosticsService.getDiagnosticsSnapshot({ forceRefresh: true });
    const shouldProbeCuda =
      config.executionProvider === 'cuda' || preDiag.cudaEpBinaryFound || preDiag.gpuDetected;
    const gpuDiagnostics = await gpuDiagnosticsService.inspectRuntime({
      forceRefresh: true,
      runCudaProbe: shouldProbeCuda,
    });
    const models = modelManager.listModelStatuses();

    return {
      engine: 'nodejs_onnxruntime',
      nodeVersion: process.version,
      onnxRuntimeVersion: onnxInferenceService.getRuntimeVersion(),
      platform: process.platform,
      arch: process.arch,
      availableExecutionProviders: onnxInferenceService.getCandidateExecutionProviders(),
      activeExecutionProvider: config.executionProvider,
      modelsDir: modelManager.getModelsDir(),
      maxConcurrentJobs: cleaningJobManager.getMaxConcurrentJobs(),
      activeJobs: cleaningJobManager.getActiveJobCount(),
      loadedSessions: onnxInferenceService.listLoadedSessions(),
      memoryUsageMb: onnxInferenceService.getMemoryUsageMb(),
      config,
      models,
      gpuDiagnostics,
      checkedAt: new Date().toISOString(),
    };
  }

  public listModels(): CleaningModelStatusRecord[] {
    return modelManager.listModelStatuses();
  }

  public startModelDownload(modelId: string): CleaningModelStatusRecord {
    try {
      return modelManager.startModelDownload(modelId);
    } catch (err) {
      throw new AppError(
        400,
        'MODEL_DOWNLOAD_ERROR',
        err instanceof Error ? err.message : 'Failed to start model download.'
      );
    }
  }

  public pauseModelDownload(modelId: string): CleaningModelStatusRecord {
    try {
      return modelManager.pauseModelDownload(modelId);
    } catch (err) {
      throw new AppError(
        400,
        'MODEL_PAUSE_ERROR',
        err instanceof Error ? err.message : 'Failed to pause model download.'
      );
    }
  }

  public cancelModelDownload(modelId: string): CleaningModelStatusRecord {
    try {
      return modelManager.cancelModelDownload(modelId);
    } catch (err) {
      throw new AppError(
        400,
        'MODEL_CANCEL_ERROR',
        err instanceof Error ? err.message : 'Failed to cancel model download.'
      );
    }
  }

  public async validateModel(modelId: string): Promise<CleaningModelStatusRecord> {
    try {
      return await modelManager.validateInstalledModel(modelId);
    } catch (err) {
      throw new AppError(
        400,
        'MODEL_VALIDATION_ERROR',
        err instanceof Error ? err.message : 'Failed to validate ONNX model.'
      );
    }
  }

  public async removeModel(modelId: string): Promise<CleaningModelStatusRecord> {
    try {
      return await modelManager.removeModel(modelId);
    } catch (err) {
      throw new AppError(
        400,
        'MODEL_REMOVE_ERROR',
        err instanceof Error ? err.message : 'Failed to remove model.'
      );
    }
  }

  // ---------------------------------------------------------------------------
  // PAGE CONTEXT & STATE
  // ---------------------------------------------------------------------------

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

  public getPageCleaningState(
    projectId: string,
    chapterId: string,
    pageId: string
  ): PageCleaningState {
    const { page } = this.resolvePageContext(projectId, chapterId, pageId);
    const detections = cleaningRepository.listDetectionsByPageId(pageId);
    const masks = cleaningRepository.listMasksByPageId(pageId);
    const activeMask = masks.find((m) => m.is_active) ?? null;
    const cleanVersions = cleaningRepository.listCleanVersionsByPageId(pageId);
    const jobs = cleaningRepository.listJobsByPageId(pageId, 30);
    const summary = cleaningRepository.buildPageCleaningSummary(pageId);

    return {
      page_id: page.id,
      original_asset_id: page.original_asset_id,
      original_width: page.width,
      original_height: page.height,
      summary,
      detections,
      active_mask: activeMask,
      masks,
      clean_versions: cleanVersions,
      jobs,
    };
  }

  public toggleDetectionIncludedInMask(
    projectId: string,
    chapterId: string,
    pageId: string,
    detectionId: string,
    includedInMask: boolean,
    reviewStatus?: CleaningDetectionReviewStatus
  ): CleaningDetectionRecord {
    this.resolvePageContext(projectId, chapterId, pageId);
    const updated =
      reviewStatus !== undefined
        ? cleaningRepository.updateDetectionReviewState(pageId, detectionId, {
            included_in_mask: includedInMask,
            review_status: reviewStatus,
          })
        : cleaningRepository.updateDetectionIncludedInMask(pageId, detectionId, includedInMask);
    if (!updated) {
      throw new AppError(404, 'DETECTION_NOT_FOUND', 'Cleaning detection record not found.');
    }
    return updated;
  }

  /**
   * Updates a single detection's review status (`pending` | `approved` | `rejected`)
   * and atomically updates the active effective mask (preserving manual edits!)
   * whenever exclusion/restoration changes the model mask.
   */
  public async reviewDetection(
    projectId: string,
    chapterId: string,
    pageId: string,
    detectionId: string,
    options: {
      reviewStatus: CleaningDetectionReviewStatus;
      includedInMask?: boolean;
      enabledClasses?: CleaningSegmentationClassSelection;
      maskExpansionPx?: number;
      mergeNearbyPx?: number;
    }
  ): Promise<{ detection: CleaningDetectionRecord; state: PageCleaningState }> {
    this.resolvePageContext(projectId, chapterId, pageId);
    const existing = cleaningRepository.findDetectionById(pageId, detectionId);
    if (!existing) {
      throw new AppError(404, 'DETECTION_NOT_FOUND', 'Cleaning detection record not found.');
    }

    const defaultRestoredIncluded =
      existing.class_name === 'text' ||
      existing.class_name === 'onomatopoeia' ||
      existing.class_name === 'text_bubble' ||
      existing.class_name === 'text_free';

    const nextIncluded =
      options.reviewStatus === 'rejected'
        ? false
        : options.includedInMask !== undefined
          ? options.includedInMask
          : existing.review_status === 'rejected'
            ? defaultRestoredIncluded
            : existing.included_in_mask;

    const updated = cleaningRepository.updateDetectionReviewState(pageId, detectionId, {
      review_status: options.reviewStatus,
      included_in_mask: nextIncluded,
    });
    if (!updated) {
      throw new AppError(404, 'DETECTION_NOT_FOUND', 'Cleaning detection record not found.');
    }

    const maskInclusionChanged =
      existing.included_in_mask !== updated.included_in_mask ||
      existing.review_status === 'rejected' ||
      updated.review_status === 'rejected';

    if (maskInclusionChanged) {
      const rebuilt = await this.rebuildMaskFromCachedDetections(projectId, chapterId, pageId, {
        enabledClasses: options.enabledClasses,
        maskExpansionPx: options.maskExpansionPx,
        mergeNearbyPx: options.mergeNearbyPx,
        persistSettings: false,
      });
      return { detection: updated, state: rebuilt.state };
    }

    return {
      detection: updated,
      state: this.getPageCleaningState(projectId, chapterId, pageId),
    };
  }

  public approveAllPendingDetections(
    projectId: string,
    chapterId: string,
    pageId: string
  ): { approvedCount: number; state: PageCleaningState } {
    this.resolvePageContext(projectId, chapterId, pageId);
    const approvedCount = cleaningRepository.approveAllPendingDetectionsForPage(pageId);
    return {
      approvedCount,
      state: this.getPageCleaningState(projectId, chapterId, pageId),
    };
  }

  // ---------------------------------------------------------------------------
  // STAGE 3: MANUAL MASK EDITING & 4-COMPONENT PERSISTENCE
  // ---------------------------------------------------------------------------

  private async readMaskAssetRawGrayscale(
    assetId: string | null | undefined,
    targetWidth: number,
    targetHeight: number
  ): Promise<Uint8Array | null> {
    if (!assetId) return null;
    const asset = assetRepository.findById(assetId);
    if (!asset) return null;
    const absPath = fileStorageService.resolveStorageFilePath(asset.relative_path);
    if (!fs.existsSync(absPath)) return null;

    let img = sharp(absPath);
    const meta = await img.metadata();
    if (meta.width !== targetWidth || meta.height !== targetHeight) {
      img = img.resize(targetWidth, targetHeight, {
        fit: 'fill',
        kernel: sharp.kernel.nearest,
      });
    }
    const { data } = await img.grayscale().raw().toBuffer({ resolveWithObject: true });
    return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  }

  private persistMaskPngAsset(params: {
    projectId: string;
    chapterId: string;
    pageId: string;
    pageNumber: number;
    pngBuffer: Buffer;
    width: number;
    height: number;
    kind: 'cleaning_mask' | 'cleaning_base_mask' | 'cleaning_manual_delta';
    suffix: string;
  }): string {
    const fileName = `clean-${params.suffix}-p${String(params.pageNumber).padStart(3, '0')}-${Date.now()}-${crypto.randomBytes(3).toString('hex')}.png`;
    const savedFile = fileStorageService.saveProjectFile(
      params.projectId,
      'edited_page',
      fileName,
      params.pngBuffer,
      'cleaning/masks'
    );
    const now = new Date().toISOString();
    const savedAsset = assetRepository.create({
      id: crypto.randomUUID(),
      project_id: params.projectId,
      chapter_id: params.chapterId,
      asset_type: 'edited_page',
      file_name: savedFile.storedFileName,
      relative_path: savedFile.relativePath,
      mime_type: 'image/png',
      size_bytes: savedFile.sizeBytes,
      checksum_sha256: savedFile.checksumSha256,
      metadata_json: JSON.stringify({
        kind: params.kind,
        width: params.width,
        height: params.height,
        page_id: params.pageId,
      }),
      created_at: now,
    });
    return savedAsset.id;
  }

  public async savePageMask(
    projectId: string,
    chapterId: string,
    pageId: string,
    maskBuffer: Buffer,
    options?: {
      sourceType?: CleaningMaskSourceType;
      providerId?: string | null;
      baseMaskAssetId?: string | null;
      manualDeltaBuffer?: Buffer | null;
      manualDeltaAssetId?: string | null;
      metadata?: Record<string, unknown>;
    }
  ): Promise<CleaningMaskRecord> {
    const { page, originalAbsPath } = this.resolvePageContext(projectId, chapterId, pageId);
    let targetWidth = page.width;
    let targetHeight = page.height;
    if (!targetWidth || !targetHeight) {
      const meta = await sharp(originalAbsPath).rotate().metadata();
      targetWidth = meta.width ?? 0;
      targetHeight = meta.height ?? 0;
    }
    if (!targetWidth || !targetHeight) {
      throw new AppError(400, 'INVALID_ORIGINAL_IMAGE', 'Could not determine original page dimensions.');
    }

    const existingActive = cleaningRepository.findActiveMaskByPageId(pageId);
    const normalized = await maskEditingService.validateAndNormalizeMaskBuffer(
      maskBuffer,
      targetWidth,
      targetHeight
    );

    const isProviderFresh = options?.sourceType === 'provider_generated';

    // Determine Component 2 (base expanded model mask asset ID)
    let baseMaskAssetId: string | null =
      options?.baseMaskAssetId !== undefined
        ? options.baseMaskAssetId
        : existingActive?.base_mask_asset_id ??
          (existingActive?.source_type === 'provider_generated' ? existingActive.asset_id : null);

    // Determine Component 3 (3-state manual edit delta asset ID)
    let manualDeltaAssetId: string | null =
      options?.manualDeltaAssetId !== undefined
        ? options.manualDeltaAssetId
        : existingActive?.manual_delta_asset_id ?? null;

    let hasManualEdits = Boolean(manualDeltaAssetId);
    let manualAddPixels = 0;
    let manualErasePixels = 0;

    if (options?.manualDeltaBuffer && options.manualDeltaBuffer.length > 0) {
      const normalizedDelta = await maskEditingService.validateAndNormalizeManualDeltaBuffer(
        options.manualDeltaBuffer,
        targetWidth,
        targetHeight
      );
      hasManualEdits = normalizedDelta.hasManualEdits;
      manualAddPixels = normalizedDelta.addPixelCount;
      manualErasePixels = normalizedDelta.erasePixelCount;
      manualDeltaAssetId = normalizedDelta.hasManualEdits
        ? this.persistMaskPngAsset({
            projectId,
            chapterId,
            pageId,
            pageNumber: page.page_number,
            pngBuffer: normalizedDelta.pngBuffer,
            width: normalizedDelta.width,
            height: normalizedDelta.height,
            kind: 'cleaning_manual_delta',
            suffix: 'delta',
          })
        : null;
    } else if (!isProviderFresh && options?.manualDeltaAssetId === undefined) {
      // Backward-compatible manual edit delta derivation when only a flattened
      // edited mask PNG is uploaded (no separate manualDelta file provided).
      const baseRaw = await this.readMaskAssetRawGrayscale(
        baseMaskAssetId,
        targetWidth,
        targetHeight
      );
      const derivedDelta = await maskEditingService.deriveManualDeltaFromMasks(
        baseRaw,
        normalized.rawBinary,
        targetWidth,
        targetHeight
      );
      hasManualEdits = derivedDelta.hasManualEdits;
      manualAddPixels = derivedDelta.addPixelCount;
      manualErasePixels = derivedDelta.erasePixelCount;
      manualDeltaAssetId = derivedDelta.hasManualEdits
        ? this.persistMaskPngAsset({
            projectId,
            chapterId,
            pageId,
            pageNumber: page.page_number,
            pngBuffer: derivedDelta.pngBuffer,
            width: derivedDelta.width,
            height: derivedDelta.height,
            kind: 'cleaning_manual_delta',
            suffix: 'delta',
          })
        : null;
    }

    const effectiveAssetId = this.persistMaskPngAsset({
      projectId,
      chapterId,
      pageId,
      pageNumber: page.page_number,
      pngBuffer: normalized.pngBuffer,
      width: normalized.width,
      height: normalized.height,
      kind: 'cleaning_mask',
      suffix: 'mask',
    });

    if (isProviderFresh && !baseMaskAssetId) {
      baseMaskAssetId = effectiveAssetId;
    }

    const sourceType: CleaningMaskSourceType =
      options?.sourceType ??
      (baseMaskAssetId || existingActive?.source_type === 'provider_generated'
        ? hasManualEdits
          ? 'edited_from_provider'
          : 'provider_generated'
        : 'manual');

    const now = new Date().toISOString();
    return cleaningRepository.createMask({
      id: crypto.randomUUID(),
      project_id: projectId,
      chapter_id: chapterId,
      page_id: pageId,
      asset_id: effectiveAssetId,
      base_mask_asset_id: baseMaskAssetId,
      manual_delta_asset_id: manualDeltaAssetId,
      source_type: sourceType,
      provider_id: options?.providerId ?? existingActive?.provider_id ?? null,
      width: normalized.width,
      height: normalized.height,
      is_active: true,
      metadata: {
        ...(options?.metadata ?? {}),
        masked_pixel_count: normalized.maskedPixelCount,
        has_manual_edits: hasManualEdits,
        manual_add_pixel_count: manualAddPixels,
        manual_erase_pixel_count: manualErasePixels,
        convention: 'white_remove_black_preserve',
      },
      created_at: now,
      updated_at: now,
    });
  }

  /**
   * Saves a newly generated expanded model mask while preserving any existing
   * user-created manual edit delta (additions & removals) via deterministic
   * 4-component mask composition.
   */
  public async saveModelMaskPreservingManualEdits(params: {
    projectId: string;
    chapterId: string;
    pageId: string;
    pageNumber: number;
    width: number;
    height: number;
    expandedModelPngBuffer: Buffer;
    providerId: string | null;
    manualDeltaBufferOverride?: Buffer | null;
    preserveExistingManualEdits?: boolean;
    metadata?: Record<string, unknown>;
  }): Promise<CleaningMaskRecord> {
    const {
      projectId,
      chapterId,
      pageId,
      pageNumber,
      width,
      height,
      expandedModelPngBuffer,
      providerId,
      manualDeltaBufferOverride,
      preserveExistingManualEdits = true,
      metadata,
    } = params;

    const existingActive = cleaningRepository.findActiveMaskByPageId(pageId);

    // Normalize fresh Component 2 (expanded model-only mask)
    const normalizedBase = await maskEditingService.validateAndNormalizeMaskBuffer(
      expandedModelPngBuffer,
      width,
      height
    );
    const baseMaskAssetId = this.persistMaskPngAsset({
      projectId,
      chapterId,
      pageId,
      pageNumber,
      pngBuffer: normalizedBase.pngBuffer,
      width: normalizedBase.width,
      height: normalizedBase.height,
      kind: 'cleaning_base_mask',
      suffix: 'base',
    });

    // Resolve Component 3 (user manual edit delta)
    let manualDeltaRaw: Uint8Array | null = null;
    let manualDeltaAssetId: string | null = null;
    let hasManualEdits = false;

    if (manualDeltaBufferOverride && manualDeltaBufferOverride.length > 0) {
      const normDelta = await maskEditingService.validateAndNormalizeManualDeltaBuffer(
        manualDeltaBufferOverride,
        width,
        height
      );
      if (normDelta.hasManualEdits) {
        manualDeltaRaw = normDelta.rawDelta;
        hasManualEdits = true;
        manualDeltaAssetId = this.persistMaskPngAsset({
          projectId,
          chapterId,
          pageId,
          pageNumber,
          pngBuffer: normDelta.pngBuffer,
          width: normDelta.width,
          height: normDelta.height,
          kind: 'cleaning_manual_delta',
          suffix: 'delta',
        });
      }
    } else if (preserveExistingManualEdits && existingActive) {
      if (existingActive.manual_delta_asset_id) {
        manualDeltaRaw = await this.readMaskAssetRawGrayscale(
          existingActive.manual_delta_asset_id,
          width,
          height
        );
        if (manualDeltaRaw) {
          for (let i = 0; i < manualDeltaRaw.length; i++) {
            if (manualDeltaRaw[i] >= 64) {
              hasManualEdits = true;
              break;
            }
          }
          manualDeltaAssetId = hasManualEdits ? existingActive.manual_delta_asset_id : null;
        }
      } else if (existingActive.source_type !== 'provider_generated') {
        // Pre-migration fallback: derive delta from existing manual/edited mask
        const prevEffective = await this.readMaskAssetRawGrayscale(
          existingActive.asset_id,
          width,
          height
        );
        const prevBase = await this.readMaskAssetRawGrayscale(
          existingActive.base_mask_asset_id,
          width,
          height
        );
        if (prevEffective) {
          const derived = await maskEditingService.deriveManualDeltaFromMasks(
            prevBase,
            prevEffective,
            width,
            height
          );
          if (derived.hasManualEdits) {
            manualDeltaRaw = derived.rawDelta;
            hasManualEdits = true;
            manualDeltaAssetId = this.persistMaskPngAsset({
              projectId,
              chapterId,
              pageId,
              pageNumber,
              pngBuffer: derived.pngBuffer,
              width: derived.width,
              height: derived.height,
              kind: 'cleaning_manual_delta',
              suffix: 'delta',
            });
          }
        }
      }
    }

    // Reconstruct Component 4 (final effective mask) deterministically
    const composited = hasManualEdits
      ? await maskEditingService.compositeEffectiveMaskPng(
          normalizedBase.rawBinary,
          manualDeltaRaw,
          width,
          height
        )
      : normalizedBase;

    const effectiveAssetId = hasManualEdits
      ? this.persistMaskPngAsset({
          projectId,
          chapterId,
          pageId,
          pageNumber,
          pngBuffer: composited.pngBuffer,
          width: composited.width,
          height: composited.height,
          kind: 'cleaning_mask',
          suffix: 'mask',
        })
      : baseMaskAssetId;

    const now = new Date().toISOString();
    return cleaningRepository.createMask({
      id: crypto.randomUUID(),
      project_id: projectId,
      chapter_id: chapterId,
      page_id: pageId,
      asset_id: effectiveAssetId,
      base_mask_asset_id: baseMaskAssetId,
      manual_delta_asset_id: manualDeltaAssetId,
      source_type: hasManualEdits ? 'edited_from_provider' : 'provider_generated',
      provider_id: providerId,
      width: composited.width,
      height: composited.height,
      is_active: true,
      metadata: {
        ...(metadata ?? {}),
        masked_pixel_count: composited.maskedPixelCount,
        has_manual_edits: hasManualEdits,
        convention: 'white_remove_black_preserve',
      },
      created_at: now,
      updated_at: now,
    });
  }

  public clearActiveMask(
    projectId: string,
    chapterId: string,
    pageId: string
  ): PageCleaningState {
    this.resolvePageContext(projectId, chapterId, pageId);
    cleaningRepository.deactivateMasksForPage(pageId);
    return this.getPageCleaningState(projectId, chapterId, pageId);
  }

  /**
   * Persists detected instances AND writes each unexpanded RF-DETR segmentation
   * mask as a compact lossless 1-channel PNG inside `cleaning/instances/` so
   * expansion (0-15 px), class toggles, and per-instance inclusion changes can
   * rebuild the combined mask instantaneously without re-running ONNX inference.
   */
  public async persistDetectionsWithInstanceMasks(params: {
    projectId: string;
    chapterId: string;
    pageId: string;
    pageNumber: number;
    modelId: string;
    rawDetections: RawComicDetection[];
    skipAutoInsertBubbles?: boolean;
    cacheMeta?: {
      sourceAssetId: string;
      sourceChecksum: string;
      modelSha256: string;
      modelVersion: string;
      confidenceThreshold: number;
      iouThreshold: number;
      imageWidth: number;
      imageHeight: number;
    };
  }): Promise<CleaningDetectionRecord[]> {
    const { projectId, chapterId, pageId, pageNumber, modelId, rawDetections, cacheMeta } = params;

    if (!Array.isArray(rawDetections)) {
      throw new AppError(
        422,
        'INVALID_DETECTION_RESULTS',
        'Detection output is malformed: expected an array of detections.'
      );
    }

    const pageRecord = pageRepository.findById(pageId);
    const resolvedWidth =
      cacheMeta?.imageWidth && cacheMeta.imageWidth > 0
        ? cacheMeta.imageWidth
        : (pageRecord?.width ?? 0);
    const resolvedHeight =
      cacheMeta?.imageHeight && cacheMeta.imageHeight > 0
        ? cacheMeta.imageHeight
        : (pageRecord?.height ?? 0);

    const isRfDetrModel = modelId === KOHARU_RFDETR_SEG_MODEL_ID;

    // Strictly validate detection results BEFORE mutating stored detections or auto-inserting bubbles.
    // Partial, malformed, NaN, or non-positive results are rejected cleanly.
    if (isRfDetrModel) {
      const validation = validateRfDetrDetectionBatch(
        rawDetections,
        resolvedWidth > 0 ? resolvedWidth : 100000,
        resolvedHeight > 0 ? resolvedHeight : 100000
      );
      if (!validation.valid) {
        throw new AppError(
          422,
          'INVALID_DETECTION_RESULTS',
          validation.error ?? 'RF-DETR detection results failed validation.'
        );
      }
    } else {
      for (let i = 0; i < rawDetections.length; i++) {
        const det = rawDetections[i];
        if (
          !det ||
          !Number.isFinite(det.x) ||
          !Number.isFinite(det.y) ||
          !Number.isFinite(det.width) ||
          !Number.isFinite(det.height) ||
          det.width <= 0 ||
          det.height <= 0 ||
          !Number.isFinite(det.confidence) ||
          det.confidence < 0 ||
          det.confidence > 1.0001
        ) {
          throw new AppError(
            422,
            'INVALID_DETECTION_RESULTS',
            `Detection #${i} failed geometry/confidence validation.`
          );
        }
      }
    }

    // Remove stale per-instance mask PNGs for this page before saving fresh ones
    const previous = cleaningRepository.listDetectionsByPageId(pageId);
    for (const prev of previous) {
      if (prev.mask_relative_path) {
        try {
          const absPrev = fileStorageService.resolveStorageFilePath(prev.mask_relative_path);
          if (fs.existsSync(absPrev)) {
            fs.unlinkSync(absPrev);
          }
        } catch {
          // Non-fatal cleanup
        }
      }
    }

    const now = new Date().toISOString();
    const records: CleaningDetectionRecord[] = [];
    const polygonByDetectionId = new Map<string, Array<{ x: number; y: number }>>();

    for (const det of rawDetections) {
      const id = crypto.randomUUID();
      let hasMask = false;
      let maskRelativePath: string | null = null;
      let maskBboxX: number | null = null;
      let maskBboxY: number | null = null;
      let maskBboxW: number | null = null;
      let maskBboxH: number | null = null;
      let maskPixelCount = 0;

      if (det.instanceMask && det.instanceMask.pixelCount > 0) {
        const inst = det.instanceMask;
        const instPng = await sharp(Buffer.from(inst.data), {
          raw: { width: inst.width, height: inst.height, channels: 1 },
        })
          .toColorspace('b-w')
          .png({ compressionLevel: 9 })
          .toBuffer();

        const fileName = `inst-p${String(pageNumber).padStart(3, '0')}-${id.slice(0, 8)}.png`;
        const savedInst = fileStorageService.saveProjectFile(
          projectId,
          'edited_page',
          fileName,
          instPng,
          'cleaning/instances'
        );

        hasMask = true;
        maskRelativePath = savedInst.relativePath;
        maskBboxX = inst.x;
        maskBboxY = inst.y;
        maskBboxW = inst.width;
        maskBboxH = inst.height;
        maskPixelCount = inst.pixelCount;

        if (det.classId === 2 && det.className === 'bubble') {
          const poly = extractContourPolygonFromBinaryMask(
            inst.data,
            inst.width,
            inst.height,
            inst.x,
            inst.y,
            64
          );
          if (poly && poly.length >= 3) {
            polygonByDetectionId.set(id, poly);
          }
        }
      }

      // Safety rule: `bubble` and `panel` NEVER default to included_in_mask = true.
      // Text & onomatopoeia default to included_in_mask = true (onomatopoeia is gated
      // by enabledClasses.onomatopoeia = false by default until toggled ON).
      const defaultIncluded =
        det.className === 'text' ||
        det.className === 'onomatopoeia' ||
        det.className === 'text_bubble' ||
        det.className === 'text_free';

      records.push({
        id,
        project_id: projectId,
        chapter_id: chapterId,
        page_id: pageId,
        model_id: modelId,
        class_id: det.classId,
        class_name: det.className,
        confidence: det.confidence,
        x: det.x,
        y: det.y,
        width: det.width,
        height: det.height,
        tile_index: det.tileIndex,
        included_in_mask: defaultIncluded,
        // Validated detections are immediately approved — no manual approval step required
        review_status: 'approved',
        has_mask: hasMask,
        mask_relative_path: maskRelativePath,
        mask_bbox_x: maskBboxX,
        mask_bbox_y: maskBboxY,
        mask_bbox_width: maskBboxW,
        mask_bbox_height: maskBboxH,
        mask_pixel_count: maskPixelCount,
        created_at: now,
        updated_at: now,
      });
    }

    const saved = cleaningRepository.replacePageDetections(pageId, records);

    if (cacheMeta) {
      cleaningRepository.upsertRfDetrPageCache({
        page_id: pageId,
        project_id: projectId,
        chapter_id: chapterId,
        source_asset_id: cacheMeta.sourceAssetId,
        source_checksum: cacheMeta.sourceChecksum,
        model_id: modelId,
        model_sha256: cacheMeta.modelSha256,
        model_version: cacheMeta.modelVersion,
        confidence_threshold: cacheMeta.confidenceThreshold,
        iou_threshold: cacheMeta.iouThreshold,
        image_width: cacheMeta.imageWidth,
        image_height: cacheMeta.imageHeight,
        detection_count: saved.length,
        bubble_count: saved.filter((r) => r.class_id === 2 && r.class_name === 'bubble').length,
        created_at: now,
        updated_at: now,
      });
    } else {
      cleaningRepository.deleteRfDetrPageCache(pageId);
    }

    // Automatically insert validated RF-DETR class-2 speech bubble detections into the
    // page's bubble/region collection immediately after inference — no manual approval step.
    if (!params.skipAutoInsertBubbles && isRfDetrModel) {
      const bubbleInputs = saved.map((det) => ({
        id: det.id,
        classId: det.class_id,
        className: det.class_name,
        confidence: det.confidence,
        x: det.x,
        y: det.y,
        width: det.width,
        height: det.height,
        polygon: polygonByDetectionId.get(det.id) ?? null,
      }));
      const validated = validateRfDetrDetectionBatch(
        bubbleInputs,
        resolvedWidth > 0 ? resolvedWidth : 100000,
        resolvedHeight > 0 ? resolvedHeight : 100000
      );
      if (validated.valid) {
        const bubbleCandidates = buildBubbleRegionsFromRfDetr(validated.detections);
        if (bubbleCandidates.length > 0) {
          const modelVersion =
            cacheMeta?.modelVersion ||
            modelManager.getModelStatus(KOHARU_RFDETR_SEG_MODEL_ID).version ||
            'rfdetr-seg-2xl';
          await textRegionService.autoInsertDetectedBubbles(
            projectId,
            chapterId,
            pageId,
            bubbleCandidates.map((cand) => ({
              region_class: cand.regionClass,
              x: cand.x,
              y: cand.y,
              width: cand.width,
              height: cand.height,
              outer_bbox: cand.outerBbox,
              segmentation: cand.segmentation,
              associated_text_detections: cand.associatedTextDetections,
              source_detection_id: cand.sourceDetectionId,
              detection_confidence: cand.confidence,
              detection_provider: 'rfdetr_seg_2xl',
              detection_model_version: modelVersion,
            }))
          );
        }
      }
    }

    return saved;
  }

  /**
   * Synchronously rebuilds the active combined cleaning mask from cached page
   * detections and persisted original unexpanded instance masks — ZERO ONNX
   * re-inference! Used when toggling classes, toggling individual instances, or
   * adjusting the 0–15 px circular mask expansion slider.
   */
  public async rebuildMaskFromCachedDetections(
    projectId: string,
    chapterId: string,
    pageId: string,
    options?: {
      maskExpansionPx?: number;
      mergeNearbyPx?: number;
      enabledClasses?: CleaningSegmentationClassSelection;
      activateClassGroups?: Array<keyof CleaningSegmentationClassSelection>;
      selectedDetectionIds?: string[];
      persistSettings?: boolean;
    }
  ): Promise<{
    state: PageCleaningState;
    usedSegmentationMaskCount: number;
    usedBoxFallbackCount: number;
    includedCount: number;
    warnings: string[];
  }> {
    const { page, originalAbsPath } = this.resolvePageContext(projectId, chapterId, pageId);
    const cfg = settingsService.getCleaningConfig();
    const maskExpansionPx = Math.max(
      0,
      Math.min(48, Math.round(options?.maskExpansionPx ?? cfg.maskExpansionPx))
    );
    const mergeNearbyPx = Math.max(
      0,
      Math.min(48, Math.round(options?.mergeNearbyPx ?? cfg.mergeNearbyPx))
    );
    const enabledClasses: CleaningSegmentationClassSelection = {
      ...DEFAULT_CLEANING_CLASS_SELECTION,
      ...(cfg.enabledClasses ?? {}),
      ...(options?.enabledClasses ?? {}),
    };

    if (options?.persistSettings) {
      settingsService.updateSettings({
        cleaning_config: {
          ...cfg,
          maskExpansionPx,
          mergeNearbyPx,
          enabledClasses,
        },
      });
    }

    // When a user explicitly turns ON a class group that defaults to included_in_mask=false
    // (such as `bubble` or `panel`), activate its instances so the mask immediately reflects it.
    if (options?.activateClassGroups && options.activateClassGroups.length > 0) {
      const classesToEnable: CleaningDetectionClass[] = [];
      for (const group of options.activateClassGroups) {
        if (group === 'text') classesToEnable.push('text', 'text_bubble', 'text_free');
        else if (group === 'onomatopoeia') classesToEnable.push('onomatopoeia');
        else if (group === 'bubble') classesToEnable.push('bubble');
        else if (group === 'panel') classesToEnable.push('panel');
      }
      cleaningRepository.setClassIncludedInMask(pageId, classesToEnable, true);
    }

    const detections = cleaningRepository.listDetectionsByPageId(pageId);
    if (detections.length === 0) {
      throw new AppError(
        400,
        'NO_CACHED_DETECTIONS',
        'No cached detections exist for this page yet. Run text detection first.'
      );
    }

    let targetWidth = page.width;
    let targetHeight = page.height;
    if (!targetWidth || !targetHeight) {
      const meta = await sharp(originalAbsPath).rotate().metadata();
      targetWidth = meta.width ?? 0;
      targetHeight = meta.height ?? 0;
    }

    const generated = await maskGenerationService.generateMaskFromDetections({
      width: targetWidth,
      height: targetHeight,
      detections,
      maskExpansionPx,
      mergeNearbyPx,
      enabledClasses,
      selectedDetectionIds: options?.selectedDetectionIds,
      resolveInstanceMaskPath: (relPath) => fileStorageService.resolveStorageFilePath(relPath),
    });

    const providerId = detections[0]?.model_id ?? cfg.detectorModelId;
    await this.saveModelMaskPreservingManualEdits({
      projectId,
      chapterId,
      pageId,
      pageNumber: page.page_number,
      width: targetWidth,
      height: targetHeight,
      expandedModelPngBuffer: generated.maskPngBuffer,
      providerId,
      preserveExistingManualEdits: true,
      metadata: {
        mask_expansion_px: maskExpansionPx,
        merge_nearby_px: mergeNearbyPx,
        enabled_classes: enabledClasses,
        included_detection_ids: generated.includedDetectionIds,
        used_segmentation_masks: generated.usedSegmentationMaskCount,
        used_box_fallbacks: generated.usedBoxFallbackCount,
        excluded_bubble_count: generated.excludedBubbleCount,
        excluded_panel_count: generated.excludedPanelCount,
        excluded_onomatopoeia_count: generated.excludedOnomatopoeiaCount,
        merged_box_count: generated.mergedBoxCount,
        masked_coverage_ratio: Number(generated.maskedCoverageRatio.toFixed(5)),
        warnings: generated.warnings,
      },
    });

    return {
      state: this.getPageCleaningState(projectId, chapterId, pageId),
      usedSegmentationMaskCount: generated.usedSegmentationMaskCount,
      usedBoxFallbackCount: generated.usedBoxFallbackCount,
      includedCount: generated.includedDetectionIds.length,
      warnings: generated.warnings,
    };
  }

  // ---------------------------------------------------------------------------
  // STAGE 1: COMIC TEXT & SPEECH BUBBLE DETECTION JOB
  // ---------------------------------------------------------------------------

  public enqueueDetectionJob(
    projectId: string,
    chapterId: string,
    pageId: string,
    options?: {
      modelId?: string;
      confidenceThreshold?: number;
      iouThreshold?: number;
      executionProvider?: CleaningExecutionProvider;
      enabledClasses?: CleaningSegmentationClassSelection;
      maskExpansionPx?: number;
      autoGenerateMask?: boolean;
    }
  ): CleaningJobRecord {
    const { page, originalAsset, originalAbsPath } = this.resolvePageContext(
      projectId,
      chapterId,
      pageId
    );
    const cfg = settingsService.getCleaningConfig();
    const modelId = options?.modelId ?? cfg.detectorModelId;
    const confidenceThreshold = options?.confidenceThreshold ?? cfg.detectionConfidence;
    const iouThreshold = options?.iouThreshold ?? cfg.detectionIouThreshold;
    const executionProvider = options?.executionProvider ?? cfg.executionProvider;
    const enabledClasses: CleaningSegmentationClassSelection = {
      ...DEFAULT_CLEANING_CLASS_SELECTION,
      ...(cfg.enabledClasses ?? {}),
      ...(options?.enabledClasses ?? {}),
    };
    const maskExpansionPx = Math.max(
      0,
      Math.min(48, Math.round(options?.maskExpansionPx ?? cfg.maskExpansionPx))
    );
    const autoGenerateMask = options?.autoGenerateMask ?? true;

    const modelStatus = modelManager.getModelStatus(modelId);
    if (modelStatus.kind !== 'detector') {
      throw new AppError(400, 'INVALID_DETECTOR_MODEL', `Model "${modelId}" is not a text detector.`);
    }
    if (!modelStatus.installed || !modelStatus.filePath) {
      throw new AppError(
        400,
        'DETECTOR_MODEL_NOT_INSTALLED',
        `Detector model "${modelStatus.name}" is not installed. Download it in Settings → Model Manager or explicitly select an installed alternative detector.`
      );
    }

    return cleaningJobManager.enqueueJob(
      {
        projectId,
        chapterId,
        pageId,
        providerId: modelId,
        providerVersion: modelStatus.version,
        jobType: 'detect_text',
        inputImagePath: originalAsset.relative_path,
        config: {
          modelId,
          confidenceThreshold,
          iouThreshold,
          executionProvider,
          enabledClasses,
          maskExpansionPx,
          autoGenerateMask,
        },
      },
      async ({ isCancelled, updateProgress, appendLog }) => {
        if (isCancelled()) throw new Error('INPAINTING_CANCELLED');

        const result = await comicTextDetectionService.detectPage(originalAbsPath, {
          modelId,
          modelPath: modelStatus.filePath!,
          executionProvider,
          confidenceThreshold,
          iouThreshold,
          onProgress: (progress, stage) => updateProgress(progress, stage),
          shouldCancel: isCancelled,
        });

        if (isCancelled()) throw new Error('INPAINTING_CANCELLED');

        updateProgress(88, 'Saving detected instances and original segmentation masks');
        const records = await this.persistDetectionsWithInstanceMasks({
          projectId,
          chapterId,
          pageId: page.id,
          pageNumber: page.page_number,
          modelId,
          rawDetections: result.detections,
          cacheMeta:
            modelId === 'koharu-rfdetr-seg-2xl-onnx'
              ? {
                  sourceAssetId: originalAsset.id,
                  sourceChecksum: originalAsset.checksum_sha256 ?? '',
                  modelSha256: modelStatus.sha256 ?? '',
                  modelVersion: modelStatus.version,
                  confidenceThreshold,
                  iouThreshold,
                  imageWidth: result.width,
                  imageHeight: result.height,
                }
              : undefined,
        });

        const textCount = records.filter(
          (r) =>
            r.class_name === 'text' ||
            r.class_name === 'text_bubble' ||
            r.class_name === 'text_free'
        ).length;
        const sfxCount = records.filter((r) => r.class_name === 'onomatopoeia').length;
        const bubbleCount = records.filter((r) => r.class_name === 'bubble').length;
        const panelCount = records.filter((r) => r.class_name === 'panel').length;
        const segMaskCount = records.filter((r) => r.has_mask).length;

        appendLog(
          `Detected ${records.length} instance(s) (${textCount} text, ${sfxCount} onomatopoeia, ${bubbleCount} bubble, ${panelCount} panel; ${segMaskCount} segmentation mask(s)) across ${result.tilesProcessed} tile(s) via ${result.executionProvider} in ${result.durationMs}ms.`
        );

        let generatedMaskId: string | null = null;
        let generatedMaskPath: string | null = null;

        // Immediately generate the active binary cleaning mask from the persisted instances
        // so the mask overlay appears right after detection without extra clicks!
        if (autoGenerateMask && records.length > 0) {
          updateProgress(94, 'Building initial binary cleaning mask from selected classes');
          const generated = await maskGenerationService.generateMaskFromDetections({
            width: result.width,
            height: result.height,
            detections: records,
            maskExpansionPx,
            mergeNearbyPx: cfg.mergeNearbyPx,
            enabledClasses,
            resolveInstanceMaskPath: (relPath) => fileStorageService.resolveStorageFilePath(relPath),
          });

          const maskRecord = await this.saveModelMaskPreservingManualEdits({
            projectId,
            chapterId,
            pageId: page.id,
            pageNumber: page.page_number,
            width: result.width,
            height: result.height,
            expandedModelPngBuffer: generated.maskPngBuffer,
            providerId: modelId,
            preserveExistingManualEdits: true,
            metadata: {
              mask_expansion_px: maskExpansionPx,
              merge_nearby_px: cfg.mergeNearbyPx,
              enabled_classes: enabledClasses,
              included_detection_ids: generated.includedDetectionIds,
              used_segmentation_masks: generated.usedSegmentationMaskCount,
              used_box_fallbacks: generated.usedBoxFallbackCount,
              excluded_bubble_count: generated.excludedBubbleCount,
              excluded_panel_count: generated.excludedPanelCount,
              excluded_onomatopoeia_count: generated.excludedOnomatopoeiaCount,
              merged_box_count: generated.mergedBoxCount,
              masked_coverage_ratio: Number(generated.maskedCoverageRatio.toFixed(5)),
              warnings: generated.warnings,
            },
          });
          generatedMaskId = maskRecord.id;
          generatedMaskPath = assetRepository.findById(maskRecord.asset_id)?.relative_path ?? null;
          appendLog(
            `Initial mask built immediately (${generated.usedSegmentationMaskCount} segmentation mask(s), ${generated.usedBoxFallbackCount} box mask(s), expansion=${maskExpansionPx}px).`
          );
        }

        return {
          status: 'detection_review',
          stage:
            segMaskCount > 0
              ? `Segmented ${textCount} text, ${sfxCount} SFX, ${bubbleCount} bubble, ${panelCount} panel`
              : `Detected ${textCount} text region(s) & ${bubbleCount} bubble(s)`,
          maskId: generatedMaskId,
          maskPath: generatedMaskPath,
          providerVersion: `${modelStatus.version} (${result.executionProvider})`,
          summaryLog:
            generatedMaskId
              ? 'Detection and initial mask generation complete. Adjust class toggles, expansion, or refine with brush before inpainting.'
              : 'Stage 1 complete. Ready for Stage 2 (Mask Generation).',
        };
      }
    );
  }

  // ---------------------------------------------------------------------------
  // STAGE 2: INITIAL BINARY MASK GENERATION FROM DETECTIONS / INSTANCE MASKS
  // ---------------------------------------------------------------------------

  public enqueueMaskGenerationJob(
    projectId: string,
    chapterId: string,
    pageId: string,
    options?: {
      maskExpansionPx?: number;
      mergeNearbyPx?: number;
      enabledClasses?: CleaningSegmentationClassSelection;
      selectedDetectionIds?: string[];
      runDetectionIfEmpty?: boolean;
      modelId?: string;
    }
  ): CleaningJobRecord {
    const { page, originalAsset, originalAbsPath } = this.resolvePageContext(
      projectId,
      chapterId,
      pageId
    );
    const cfg = settingsService.getCleaningConfig();
    const maskExpansionPx = options?.maskExpansionPx ?? cfg.maskExpansionPx;
    const mergeNearbyPx = options?.mergeNearbyPx ?? cfg.mergeNearbyPx;
    const modelId = options?.modelId ?? cfg.detectorModelId;
    const enabledClasses: CleaningSegmentationClassSelection = {
      ...DEFAULT_CLEANING_CLASS_SELECTION,
      ...(cfg.enabledClasses ?? {}),
      ...(options?.enabledClasses ?? {}),
    };

    const existingDetections = cleaningRepository.listDetectionsByPageId(pageId);
    if (existingDetections.length === 0 && !options?.runDetectionIfEmpty) {
      const detectorStatus = modelManager.getModelStatus(modelId);
      if (!detectorStatus.installed || !detectorStatus.filePath) {
        throw new AppError(
          400,
          'NO_DETECTIONS_OR_MODEL',
          `No text detections exist for this page yet, and detector model "${detectorStatus.name}" is not installed. Download it in Model Manager or explicitly select an installed alternative detector.`
        );
      }
    }

    return cleaningJobManager.enqueueJob(
      {
        projectId,
        chapterId,
        pageId,
        providerId: modelId,
        providerVersion: 'mask-generator-v2',
        jobType: 'generate_mask',
        inputImagePath: originalAsset.relative_path,
        config: {
          maskExpansionPx,
          mergeNearbyPx,
          enabledClasses,
          selectedDetectionIds: options?.selectedDetectionIds ?? null,
          runDetectionIfEmpty: Boolean(options?.runDetectionIfEmpty),
        },
      },
      async ({ isCancelled, updateProgress, appendLog }) => {
        let detections = cleaningRepository.listDetectionsByPageId(pageId);

        if (detections.length === 0) {
          const detectorStatus = modelManager.getModelStatus(modelId);
          if (!detectorStatus.installed || !detectorStatus.filePath) {
            throw new Error(
              `Detector model "${detectorStatus.name}" is not installed. Download it in Model Manager or explicitly switch to an installed detector.`
            );
          }

          updateProgress(10, 'Running comic text detection before mask generation');
          const detResult = await comicTextDetectionService.detectPage(originalAbsPath, {
            modelId,
            modelPath: detectorStatus.filePath,
            executionProvider: cfg.executionProvider,
            confidenceThreshold: cfg.detectionConfidence,
            iouThreshold: cfg.detectionIouThreshold,
            onProgress: (p, stage) => updateProgress(10 + Math.round(p * 0.55), stage),
            shouldCancel: isCancelled,
          });
          if (isCancelled()) throw new Error('INPAINTING_CANCELLED');

          detections = await this.persistDetectionsWithInstanceMasks({
            projectId,
            chapterId,
            pageId,
            pageNumber: page.page_number,
            modelId,
            rawDetections: detResult.detections,
          });
        }

        if (isCancelled()) throw new Error('INPAINTING_CANCELLED');

        updateProgress(72, 'Combining instance segmentation masks with circular morphological dilation');
        let targetWidth = page.width;
        let targetHeight = page.height;
        if (!targetWidth || !targetHeight) {
          const meta = await sharp(originalAbsPath).rotate().metadata();
          targetWidth = meta.width ?? 0;
          targetHeight = meta.height ?? 0;
        }

        const generated = await maskGenerationService.generateMaskFromDetections({
          width: targetWidth,
          height: targetHeight,
          detections,
          maskExpansionPx,
          mergeNearbyPx,
          enabledClasses,
          selectedDetectionIds: options?.selectedDetectionIds,
          resolveInstanceMaskPath: (relPath) => fileStorageService.resolveStorageFilePath(relPath),
        });

        updateProgress(90, 'Saving binary mask asset');
        const maskRecord = await this.saveModelMaskPreservingManualEdits({
          projectId,
          chapterId,
          pageId,
          pageNumber: page.page_number,
          width: targetWidth,
          height: targetHeight,
          expandedModelPngBuffer: generated.maskPngBuffer,
          providerId: detections[0]?.model_id ?? modelId,
          preserveExistingManualEdits: true,
          metadata: {
            mask_expansion_px: maskExpansionPx,
            merge_nearby_px: mergeNearbyPx,
            enabled_classes: enabledClasses,
            included_detection_ids: generated.includedDetectionIds,
            used_segmentation_masks: generated.usedSegmentationMaskCount,
            used_box_fallbacks: generated.usedBoxFallbackCount,
              excluded_bubble_count: generated.excludedBubbleCount,
              excluded_panel_count: generated.excludedPanelCount,
              excluded_onomatopoeia_count: generated.excludedOnomatopoeiaCount,
              merged_box_count: generated.mergedBoxCount,
              masked_coverage_ratio: Number(generated.maskedCoverageRatio.toFixed(5)),
              warnings: generated.warnings,
            },
          }
        );

        const maskAsset = assetRepository.findById(maskRecord.asset_id);
        appendLog(
          `Generated binary mask (${generated.width}×${generated.height}) from ${generated.includedDetectionIds.length} instance(s) (${generated.usedSegmentationMaskCount} segmentation, ${generated.usedBoxFallbackCount} box; expansion=${maskExpansionPx}px; excluded ${generated.excludedBubbleCount} bubble, ${generated.excludedPanelCount} panel).`
        );

        return {
          status: 'mask_review',
          stage: `Mask ready (${generated.includedDetectionIds.length} instance(s), +${maskExpansionPx}px)`,
          maskId: maskRecord.id,
          maskPath: maskAsset?.relative_path ?? null,
          summaryLog: 'Stage 2 complete. Review/edit mask before running inpainting.',
        };
      }
    );
  }

  // ---------------------------------------------------------------------------
  // STAGE 4: MASK-GUIDED INPAINTING / OPTIONAL FLAT-BACKGROUND FILL
  // ---------------------------------------------------------------------------

  public enqueueInpaintingJob(
    projectId: string,
    chapterId: string,
    pageId: string,
    options?: {
      maskId?: string;
      strategy?: CleaningInpaintStrategy;
      modelId?: string;
      executionProvider?: CleaningExecutionProvider;
      tileSize?: number;
      tileOverlap?: number;
      flatFillVarianceThreshold?: number;
    }
  ): CleaningJobRecord {
    const { page, originalAsset, originalAbsPath } = this.resolvePageContext(
      projectId,
      chapterId,
      pageId
    );
    const cfg = settingsService.getCleaningConfig();
    const strategy: CleaningInpaintStrategy = options?.strategy ?? cfg.inpaintStrategy;
    const executionProvider = options?.executionProvider ?? cfg.executionProvider;
    const tileSize = options?.tileSize ?? cfg.tileSize;
    const tileOverlap = options?.tileOverlap ?? cfg.tileOverlap;
    const flatFillVarianceThreshold =
      options?.flatFillVarianceThreshold ?? cfg.flatFillVarianceThreshold;

    const maskRecord = options?.maskId
      ? cleaningRepository.findMaskById(options.maskId)
      : cleaningRepository.findActiveMaskByPageId(pageId);
    if (!maskRecord || maskRecord.page_id !== pageId) {
      throw new AppError(
        400,
        'MASK_REQUIRED',
        'No active cleaning mask exists for this page. Generate a mask from detections or paint a mask manually first.'
      );
    }

    const maskAsset = assetRepository.findById(maskRecord.asset_id);
    if (!maskAsset) {
      throw new AppError(404, 'MASK_ASSET_MISSING', 'Active cleaning mask asset is missing.');
    }
    const maskAbsPath = fileStorageService.resolveStorageFilePath(maskAsset.relative_path);
    if (!fs.existsSync(maskAbsPath)) {
      throw new AppError(404, 'MASK_FILE_MISSING', 'Active cleaning mask file is missing on disk.');
    }

    let resolvedModelId: string | undefined;
    let resolvedModelPath: string | undefined;
    let resolvedModelVersion: string | null = null;

    if (strategy !== 'flat_background_fill') {
      resolvedModelId =
        options?.modelId ??
        (strategy === 'aot_inpainting_onnx' ? 'aot-inpainting-onnx' : 'lama-manga-onnx');
      const modelStatus = modelManager.getModelStatus(resolvedModelId);
      if (modelStatus.kind !== 'inpainter') {
        throw new AppError(
          400,
          'INVALID_INPAINTER_MODEL',
          `Model "${resolvedModelId}" is not an inpainting model.`
        );
      }
      if (!modelStatus.installed || !modelStatus.filePath) {
        throw new AppError(
          400,
          'INPAINTER_MODEL_NOT_INSTALLED',
          `Inpainting model "${modelStatus.name}" is not installed. Download it in Settings → Cleaning Models, or select Flat-Background Fill for simple uniform speech bubbles.`
        );
      }
      resolvedModelPath = modelStatus.filePath;
      resolvedModelVersion = modelStatus.version;
    }

    const jobType = strategy === 'flat_background_fill' ? 'flat_fill' : 'inpaint';
    const providerId = resolvedModelId ?? 'flat_background_fill';

    return cleaningJobManager.enqueueJob(
      {
        projectId,
        chapterId,
        pageId,
        providerId,
        providerVersion: resolvedModelVersion ?? 'deterministic-v1',
        jobType,
        inputImagePath: originalAsset.relative_path,
        maskId: maskRecord.id,
        maskPath: maskAsset.relative_path,
        config: {
          strategy,
          modelId: resolvedModelId ?? null,
          executionProvider,
          tileSize,
          tileOverlap,
          flatFillVarianceThreshold,
        },
      },
      async ({ job, isCancelled, updateProgress, appendLog }) => {
        const result = await inpaintingService.inpaintPage(originalAbsPath, maskAbsPath, {
          strategy,
          modelId: resolvedModelId,
          modelPath: resolvedModelPath,
          executionProvider,
          tileSize,
          tileOverlap,
          flatFillVarianceThreshold,
          onProgress: (progress, stage) => updateProgress(progress, stage),
          shouldCancel: isCancelled,
        });

        if (isCancelled()) throw new Error('INPAINTING_CANCELLED');

        for (const w of result.warnings) {
          appendLog(`WARN: ${w}`);
        }

        updateProgress(95, 'Saving non-destructive clean page version');
        const version = await cleaningResultManager.storeCleanVersionFromBuffer({
          projectId,
          chapterId,
          pageId,
          pageNumber: page.page_number,
          originalWidth: page.width,
          originalHeight: page.height,
          buffer: result.outputPngBuffer,
          fileName: `clean-${strategy}-p${String(page.page_number).padStart(3, '0')}-${Date.now()}.png`,
          mimeType: 'image/png',
          sourceType: 'inpainting',
          providerId,
          providerVersion: `${resolvedModelVersion ?? 'deterministic'} (${result.executionProvider})`,
          maskId: maskRecord.id,
          jobId: job.id,
          approveImmediately: false,
          metadata: {
            strategy,
            execution_provider: result.executionProvider,
            tiles_processed: result.tilesProcessed,
            masked_pixels_processed: result.maskedPixelsProcessed,
            duration_ms: result.durationMs,
            warnings: result.warnings,
          },
        });

        const outAsset = assetRepository.findById(version.asset_id);
        appendLog(
          `Inpainting completed in ${result.durationMs}ms across ${result.tilesProcessed} tile(s) (${result.width}×${result.height}, ${result.executionProvider}). Clean candidate version ${version.id} saved.`
        );

        return {
          status: 'completed',
          stage: 'Clean version ready for review',
          outputAssetId: version.asset_id,
          outputImagePath: outAsset?.relative_path ?? null,
          providerVersion: version.provider_version,
          summaryLog: 'Original page image untouched.',
        };
      }
    );
  }

  // ---------------------------------------------------------------------------
  // JOB INSPECTION, CANCELLATION & RETRY
  // ---------------------------------------------------------------------------

  public getJob(
    projectId: string,
    chapterId: string,
    pageId: string,
    jobId: string
  ): CleaningJobRecord {
    this.resolvePageContext(projectId, chapterId, pageId);
    const job = cleaningRepository.findJobById(jobId);
    if (!job || job.page_id !== pageId) {
      throw new AppError(404, 'CLEANING_JOB_NOT_FOUND', 'Cleaning job not found.');
    }
    return job;
  }

  public cancelJob(
    projectId: string,
    chapterId: string,
    pageId: string,
    jobId: string
  ): CleaningJobRecord {
    this.resolvePageContext(projectId, chapterId, pageId);
    const job = cleaningRepository.findJobById(jobId);
    if (!job || job.page_id !== pageId) {
      throw new AppError(404, 'CLEANING_JOB_NOT_FOUND', 'Cleaning job not found.');
    }
    return cleaningJobManager.cancelJob(jobId) ?? job;
  }

  public retryJob(
    projectId: string,
    chapterId: string,
    pageId: string,
    jobId: string
  ): CleaningJobRecord {
    const job = this.getJob(projectId, chapterId, pageId, jobId);
    const cfg = job.config as Record<string, unknown>;

    if (job.job_type === 'detect_text') {
      return this.enqueueDetectionJob(projectId, chapterId, pageId, {
        modelId: typeof cfg.modelId === 'string' ? cfg.modelId : undefined,
        confidenceThreshold:
          typeof cfg.confidenceThreshold === 'number' ? cfg.confidenceThreshold : undefined,
        iouThreshold: typeof cfg.iouThreshold === 'number' ? cfg.iouThreshold : undefined,
      });
    }
    if (job.job_type === 'generate_mask') {
      return this.enqueueMaskGenerationJob(projectId, chapterId, pageId, {
        maskExpansionPx:
          typeof cfg.maskExpansionPx === 'number' ? cfg.maskExpansionPx : undefined,
        mergeNearbyPx: typeof cfg.mergeNearbyPx === 'number' ? cfg.mergeNearbyPx : undefined,
        runDetectionIfEmpty: true,
      });
    }
    return this.enqueueInpaintingJob(projectId, chapterId, pageId, {
      maskId: job.mask_id ?? undefined,
      strategy:
        cfg.strategy === 'lama_manga_onnx' ||
        cfg.strategy === 'aot_inpainting_onnx' ||
        cfg.strategy === 'flat_background_fill'
          ? cfg.strategy
          : undefined,
      modelId: typeof cfg.modelId === 'string' ? cfg.modelId : undefined,
    });
  }

  // ---------------------------------------------------------------------------
  // CLEAN VERSION APPROVAL, REJECTION & EXTERNAL IMPORT
  // ---------------------------------------------------------------------------

  public approveCleanVersion(
    projectId: string,
    chapterId: string,
    pageId: string,
    versionId: string
  ): PageCleaningState {
    this.resolvePageContext(projectId, chapterId, pageId);
    cleaningResultManager.approveCleanVersion(projectId, chapterId, pageId, versionId);
    return this.getPageCleaningState(projectId, chapterId, pageId);
  }

  public rejectCleanVersion(
    projectId: string,
    chapterId: string,
    pageId: string,
    versionId: string
  ): PageCleaningState {
    this.resolvePageContext(projectId, chapterId, pageId);
    cleaningResultManager.rejectCleanVersion(projectId, chapterId, pageId, versionId);
    return this.getPageCleaningState(projectId, chapterId, pageId);
  }

  public async importExternalCleanPages(
    projectId: string,
    chapterId: string,
    files: Array<{ originalname: string; mimetype: string; buffer: Buffer }>,
    mappings: ExternalCleanImportMappingInput[]
  ): Promise<ExternalCleanImportResult> {
    return cleaningResultManager.importExternalCleanPages(projectId, chapterId, files, mappings);
  }
}

export const cleaningService = new CleaningService();
