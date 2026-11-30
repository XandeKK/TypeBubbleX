import crypto from 'node:crypto';
import fs from 'node:fs';
import {
  DEFAULT_CLEANING_CLASS_SELECTION,
  type CleaningBatchDetectionRecord,
  type CleaningBatchDetectionScope,
  type CleaningBatchPageItem,
  type CleaningExecutionProvider,
  type CleaningSegmentationClassSelection,
} from '../../../shared/types/phase7a.ts';
import { AppError } from '../../middleware/errorHandler.ts';
import { assetRepository } from '../../repositories/assetRepository.ts';
import { chapterRepository } from '../../repositories/chapterRepository.ts';
import { cleaningRepository } from '../../repositories/cleaningRepository.ts';
import { pageRepository } from '../../repositories/pageRepository.ts';
import { fileStorageService } from '../fileStorageService.ts';
import { settingsService } from '../settingsService.ts';
import { cleaningService } from './cleaningService.ts';
import {
  comicTextDetectionService,
  type ComicTextDetectionResult,
} from './comicTextDetectionService.ts';
import { maskGenerationService } from './maskGenerationService.ts';
import { modelManager } from './modelManager.ts';

export interface StartBatchDetectionOptions {
  projectId: string;
  chapterId?: string | null;
  scope?: CleaningBatchDetectionScope;
  pageIds?: string[];
  modelId?: string;
  confidenceThreshold?: number;
  iouThreshold?: number;
  executionProvider?: CleaningExecutionProvider;
  enabledClasses?: CleaningSegmentationClassSelection;
  maskExpansionPx?: number;
  skipAlreadyDetected?: boolean;
  /**
   * Optional custom detector runner used exclusively by automated verification
   * tests when ONNX model weights are not installed on disk.
   */
  customDetectorRunner?: (params: {
    imageAbsPath: string;
    pageId: string;
    pageNumber: number;
    shouldCancel: () => boolean;
  }) => Promise<ComicTextDetectionResult>;
}

interface InternalBatchRun {
  record: CleaningBatchDetectionRecord;
  options: {
    modelId: string;
    modelPath: string | null;
    modelSha256: string;
    modelVersion: string;
    confidenceThreshold: number;
    iouThreshold: number;
    executionProvider: CleaningExecutionProvider;
    enabledClasses: CleaningSegmentationClassSelection;
    maskExpansionPx: number;
    mergeNearbyPx: number;
    skipAlreadyDetected: boolean;
    customDetectorRunner?: StartBatchDetectionOptions['customDetectorRunner'];
  };
  cancelRequested: boolean;
  completionPromise: Promise<CleaningBatchDetectionRecord>;
}

/**
 * Manages user-initiated Batch Text Detection & Instance Segmentation across
 * all eligible pages of a chapter or entire work.
 *
 * Key architectural guarantees:
 * - Strictly user-initiated (never auto-runs on startup or chapter open).
 * - Processes pages sequentially using the existing cached RF-DETR Seg 2XL
 *   ONNX session in `onnxInferenceService` (zero duplicate session allocations,
 *   bounded memory across large chapters).
 * - Individual page failures are recorded per-page and never abort remaining pages.
 * - Cooperative cancellation cleanly stops remaining queued pages without
 *   corrupting or rolling back already completed pages.
 * - Supports retrying only the failed pages from a completed/partial batch.
 */
export class BatchDetectionManager {
  private readonly batches = new Map<string, InternalBatchRun>();

  public startBatch(options: StartBatchDetectionOptions): CleaningBatchDetectionRecord {
    const scope: CleaningBatchDetectionScope = options.scope ?? 'chapter';
    const cfg = settingsService.getCleaningConfig();
    const modelId = options.modelId ?? cfg.detectorModelId;
    const confidenceThreshold = options.confidenceThreshold ?? cfg.detectionConfidence;
    const iouThreshold = options.iouThreshold ?? cfg.detectionIouThreshold;
    const executionProvider = options.executionProvider ?? cfg.executionProvider;
    const enabledClasses: CleaningSegmentationClassSelection = {
      ...DEFAULT_CLEANING_CLASS_SELECTION,
      ...(cfg.enabledClasses ?? {}),
      ...(options.enabledClasses ?? {}),
    };
    const maskExpansionPx = Math.max(
      0,
      Math.min(15, Math.round(options.maskExpansionPx ?? cfg.maskExpansionPx))
    );
    const mergeNearbyPx = cfg.mergeNearbyPx;
    const skipAlreadyDetected = Boolean(options.skipAlreadyDetected);

    let modelPath: string | null = null;
    let modelSha256 = '';
    let modelVersion = 'custom-test';

    if (!options.customDetectorRunner) {
      const modelStatus = modelManager.getModelStatus(modelId);
      if (modelStatus.kind !== 'detector') {
        throw new AppError(400, 'INVALID_DETECTOR_MODEL', `Model "${modelId}" is not a text detector.`);
      }
      if (!modelStatus.installed || !modelStatus.filePath) {
        throw new AppError(
          400,
          'DETECTOR_MODEL_NOT_INSTALLED',
          `Detector model "${modelStatus.name}" is not installed. Download it in Model Manager before starting batch detection.`
        );
      }
      modelPath = modelStatus.filePath;
      modelSha256 = modelStatus.sha256 ?? '';
      modelVersion = modelStatus.version;
    }

    // Collect eligible pages in reading order
    const chapters =
      scope === 'project'
        ? chapterRepository.findByProjectId(options.projectId)
        : options.chapterId
          ? [chapterRepository.findById(options.chapterId)].filter(
              (c): c is NonNullable<typeof c> => Boolean(c && c.project_id === options.projectId)
            )
          : [];

    if (chapters.length === 0) {
      throw new AppError(404, 'CHAPTER_NOT_FOUND', 'No chapters found for batch detection.');
    }

    const explicitPageIdSet =
      options.pageIds && options.pageIds.length > 0 ? new Set(options.pageIds) : null;

    const items: CleaningBatchPageItem[] = [];
    for (const ch of chapters) {
      const pages = pageRepository.findByChapterId(ch.id);
      for (const page of pages) {
        if (explicitPageIdSet && !explicitPageIdSet.has(page.id)) continue;
        if (!page.original_asset_id) continue;
        items.push({
          page_id: page.id,
          chapter_id: ch.id,
          chapter_title: ch.title || `Chapter ${ch.chapter_number}`,
          page_number: page.page_number,
          status: 'pending',
          detections_count: 0,
          segmentation_masks_count: 0,
          error_message: null,
          started_at: null,
          finished_at: null,
        });
      }
    }

    if (items.length === 0) {
      throw new AppError(
        400,
        'NO_ELIGIBLE_PAGES',
        'No pages with original images were found to process.'
      );
    }

    const now = new Date().toISOString();
    const record: CleaningBatchDetectionRecord = {
      id: crypto.randomUUID(),
      project_id: options.projectId,
      chapter_id: scope === 'chapter' ? (options.chapterId ?? chapters[0].id) : null,
      scope,
      status: 'queued',
      model_id: modelId,
      total_pages: items.length,
      completed_pages: 0,
      skipped_pages: 0,
      failed_pages: 0,
      cancelled_pages: 0,
      progress: 0,
      current_page_id: null,
      current_page_number: null,
      current_chapter_title: null,
      cancel_requested: false,
      created_at: now,
      started_at: null,
      finished_at: null,
      items,
    };

    const run: InternalBatchRun = {
      record,
      options: {
        modelId,
        modelPath,
        modelSha256,
        modelVersion,
        confidenceThreshold,
        iouThreshold,
        executionProvider,
        enabledClasses,
        maskExpansionPx,
        mergeNearbyPx,
        skipAlreadyDetected,
        customDetectorRunner: options.customDetectorRunner,
      },
      cancelRequested: false,
      completionPromise: Promise.resolve(record),
    };

    this.batches.set(record.id, run);
    run.completionPromise = this.executeBatchSequential(run);
    this.pruneFinishedBatches();

    return this.cloneRecord(record);
  }

  public getBatch(batchId: string): CleaningBatchDetectionRecord {
    const run = this.batches.get(batchId);
    if (!run) {
      throw new AppError(404, 'BATCH_DETECTION_NOT_FOUND', 'Batch detection job not found.');
    }
    return this.cloneRecord(run.record);
  }

  public getLatestBatchForScope(
    projectId: string,
    chapterId?: string | null
  ): CleaningBatchDetectionRecord | null {
    let latest: InternalBatchRun | null = null;
    for (const run of this.batches.values()) {
      if (run.record.project_id !== projectId) continue;
      if (chapterId && run.record.scope === 'chapter' && run.record.chapter_id !== chapterId) {
        continue;
      }
      if (!latest || run.record.created_at > latest.record.created_at) {
        latest = run;
      }
    }
    return latest ? this.cloneRecord(latest.record) : null;
  }

  public cancelBatch(batchId: string): CleaningBatchDetectionRecord {
    const run = this.batches.get(batchId);
    if (!run) {
      throw new AppError(404, 'BATCH_DETECTION_NOT_FOUND', 'Batch detection job not found.');
    }
    if (run.record.status === 'queued' || run.record.status === 'running') {
      run.cancelRequested = true;
      run.record.cancel_requested = true;
    }
    return this.cloneRecord(run.record);
  }

  public retryFailedPages(batchId: string): CleaningBatchDetectionRecord {
    const prev = this.batches.get(batchId);
    if (!prev) {
      throw new AppError(404, 'BATCH_DETECTION_NOT_FOUND', 'Batch detection job not found.');
    }
    const failedPageIds = prev.record.items
      .filter((item) => item.status === 'failed' || item.status === 'cancelled')
      .map((item) => item.page_id);

    if (failedPageIds.length === 0) {
      throw new AppError(
        400,
        'NO_FAILED_PAGES',
        'There are no failed or cancelled pages to retry in this batch.'
      );
    }

    return this.startBatch({
      projectId: prev.record.project_id,
      chapterId: prev.record.chapter_id,
      scope: prev.record.scope,
      pageIds: failedPageIds,
      modelId: prev.options.modelId,
      confidenceThreshold: prev.options.confidenceThreshold,
      iouThreshold: prev.options.iouThreshold,
      executionProvider: prev.options.executionProvider,
      enabledClasses: prev.options.enabledClasses,
      maskExpansionPx: prev.options.maskExpansionPx,
      skipAlreadyDetected: false,
      customDetectorRunner: prev.options.customDetectorRunner,
    });
  }

  public async waitForBatch(batchId: string): Promise<CleaningBatchDetectionRecord> {
    const run = this.batches.get(batchId);
    if (!run) {
      throw new AppError(404, 'BATCH_DETECTION_NOT_FOUND', 'Batch detection job not found.');
    }
    await run.completionPromise;
    return this.cloneRecord(run.record);
  }

  private async executeBatchSequential(
    run: InternalBatchRun
  ): Promise<CleaningBatchDetectionRecord> {
    const { record, options } = run;
    record.status = 'running';
    record.started_at = new Date().toISOString();

    for (let idx = 0; idx < record.items.length; idx++) {
      const item = record.items[idx];

      // Cooperative cancellation check before starting each page
      if (run.cancelRequested) {
        item.status = 'cancelled';
        item.finished_at = new Date().toISOString();
        record.cancelled_pages += 1;
        this.recalculateProgress(record);
        continue;
      }

      item.status = 'running';
      item.started_at = new Date().toISOString();
      record.current_page_id = item.page_id;
      record.current_page_number = item.page_number;
      record.current_chapter_title = item.chapter_title;

      try {
        if (options.skipAlreadyDetected) {
          const existingDets = cleaningRepository.listDetectionsByPageId(item.page_id);
          if (existingDets.length > 0) {
            item.status = 'skipped';
            item.detections_count = existingDets.length;
            item.segmentation_masks_count = existingDets.filter((d) => d.has_mask).length;
            item.finished_at = new Date().toISOString();
            record.skipped_pages += 1;
            this.recalculateProgress(record);
            continue;
          }
        }

        const page = pageRepository.findById(item.page_id);
        if (!page || !page.original_asset_id) {
          throw new Error('Page original image record not found.');
        }
        const originalAsset = assetRepository.findById(page.original_asset_id);
        if (!originalAsset) {
          throw new Error('Original page image asset record not found.');
        }
        const originalAbsPath = fileStorageService.resolveStorageFilePath(
          originalAsset.relative_path
        );
        if (!fs.existsSync(originalAbsPath)) {
          throw new Error(`Original page image file missing on disk: ${originalAsset.file_name}`);
        }

        // Run detection reusing the single cached RF-DETR ONNX session in onnxInferenceService
        const result = options.customDetectorRunner
          ? await options.customDetectorRunner({
              imageAbsPath: originalAbsPath,
              pageId: page.id,
              pageNumber: page.page_number,
              shouldCancel: () => run.cancelRequested,
            })
          : await comicTextDetectionService.detectPage(originalAbsPath, {
              modelId: options.modelId,
              modelPath: options.modelPath!,
              executionProvider: options.executionProvider,
              confidenceThreshold: options.confidenceThreshold,
              iouThreshold: options.iouThreshold,
              shouldCancel: () => run.cancelRequested,
            });

        if (run.cancelRequested) {
          item.status = 'cancelled';
          item.finished_at = new Date().toISOString();
          record.cancelled_pages += 1;
          this.recalculateProgress(record);
          continue;
        }

        const savedDetections = await cleaningService.persistDetectionsWithInstanceMasks({
          projectId: record.project_id,
          chapterId: item.chapter_id,
          pageId: page.id,
          pageNumber: page.page_number,
          modelId: options.modelId,
          rawDetections: result.detections,
          cacheMeta:
            options.modelId === 'koharu-rfdetr-seg-2xl-onnx'
              ? {
                  sourceAssetId: originalAsset.id,
                  sourceChecksum: originalAsset.checksum_sha256 ?? '',
                  modelSha256: options.modelSha256,
                  modelVersion: options.modelVersion,
                  confidenceThreshold: options.confidenceThreshold,
                  iouThreshold: options.iouThreshold,
                  imageWidth: result.width,
                  imageHeight: result.height,
                }
              : undefined,
        });

        // Build initial mask from persisted instances while preserving any manual edits
        if (savedDetections.length > 0) {
          const generated = await maskGenerationService.generateMaskFromDetections({
            width: result.width,
            height: result.height,
            detections: savedDetections,
            maskExpansionPx: options.maskExpansionPx,
            mergeNearbyPx: options.mergeNearbyPx,
            enabledClasses: options.enabledClasses,
            resolveInstanceMaskPath: (relPath) => fileStorageService.resolveStorageFilePath(relPath),
          });

          await cleaningService.saveModelMaskPreservingManualEdits({
            projectId: record.project_id,
            chapterId: item.chapter_id,
            pageId: page.id,
            pageNumber: page.page_number,
            width: result.width,
            height: result.height,
            expandedModelPngBuffer: generated.maskPngBuffer,
            providerId: options.modelId,
            preserveExistingManualEdits: true,
            metadata: {
              mask_expansion_px: options.maskExpansionPx,
              merge_nearby_px: options.mergeNearbyPx,
              enabled_classes: options.enabledClasses,
              included_detection_ids: generated.includedDetectionIds,
              used_segmentation_masks: generated.usedSegmentationMaskCount,
              used_box_fallbacks: generated.usedBoxFallbackCount,
              batch_detection_id: record.id,
            },
          });
        }

        item.status = 'completed';
        item.detections_count = savedDetections.length;
        item.segmentation_masks_count = savedDetections.filter((d) => d.has_mask).length;
        item.finished_at = new Date().toISOString();
        record.completed_pages += 1;
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Batch page detection failed.';
        if (run.cancelRequested || message === 'INPAINTING_CANCELLED') {
          item.status = 'cancelled';
          item.finished_at = new Date().toISOString();
          record.cancelled_pages += 1;
        } else {
          item.status = 'failed';
          item.error_message = message;
          item.finished_at = new Date().toISOString();
          record.failed_pages += 1;
        }
      }

      this.recalculateProgress(record);
    }

    record.current_page_id = null;
    record.current_page_number = null;
    record.current_chapter_title = null;
    record.finished_at = new Date().toISOString();

    if (run.cancelRequested) {
      record.status = 'cancelled';
    } else if (record.failed_pages > 0 && record.completed_pages === 0 && record.skipped_pages === 0) {
      record.status = 'failed';
    } else if (record.failed_pages > 0) {
      record.status = 'completed_with_errors';
    } else {
      record.status = 'completed';
    }

    record.progress = 100;
    return this.cloneRecord(record);
  }

  private recalculateProgress(record: CleaningBatchDetectionRecord): void {
    const done =
      record.completed_pages +
      record.skipped_pages +
      record.failed_pages +
      record.cancelled_pages;
    record.progress =
      record.total_pages > 0 ? Math.min(100, Math.round((done / record.total_pages) * 100)) : 100;
  }

  private cloneRecord(record: CleaningBatchDetectionRecord): CleaningBatchDetectionRecord {
    return {
      ...record,
      items: record.items.map((item) => ({ ...item })),
    };
  }

  private pruneFinishedBatches(): void {
    if (this.batches.size <= 25) return;
    const finished = Array.from(this.batches.entries())
      .filter(([, run]) => run.record.status !== 'queued' && run.record.status !== 'running')
      .sort((a, b) => a[1].record.created_at.localeCompare(b[1].record.created_at));
    while (this.batches.size > 25 && finished.length > 0) {
      const oldest = finished.shift();
      if (oldest) this.batches.delete(oldest[0]);
    }
  }
}

export const batchDetectionManager = new BatchDetectionManager();
