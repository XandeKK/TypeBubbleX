import crypto from 'node:crypto';
import fs from 'node:fs';
import type {
  Phase5ProvidersStatus,
  ProcessingJobRecord,
  ProviderAvailabilityStatus,
  TextRegionRecord,
} from '../../shared/types/phase5.ts';
import {
  buildTranslationRegionsFromRfDetr,
  validateRfDetrDetectionBatch,
} from '../../shared/utils/rfDetrRegionBuilder.ts';
import { AppError } from '../middleware/errorHandler.ts';
import { processingJobRepository } from '../repositories/processingJobRepository.ts';
import { textRegionRepository } from '../repositories/textRegionRepository.ts';
import {
  getDetectionProvider,
  listDetectionProviderStatuses,
  type DetectedTextRegionCandidate,
} from './detection/detectionProvider.ts';
import { rfDetrBubbleService } from './detection/rfDetrBubbleService.ts';
import { fileStorageService } from './fileStorageService.ts';
import {
  cropAndPreprocessRegion,
  getOcrProvider,
  listOcrProviderStatuses,
} from './ocr/ocrProvider.ts';
import { settingsService } from './settingsService.ts';
import { textRegionService } from './textRegionService.ts';
import { gpuDiagnosticsService } from './runtime/gpuDiagnosticsService.ts';

const pageExecutionQueue = new Map<string, Promise<void>>();
const cancelledJobIds = new Set<string>();

function runSerializedForPage(pageId: string, task: () => Promise<void>): void {
  const prev = pageExecutionQueue.get(pageId) ?? Promise.resolve();
  const next = prev
    .catch(() => undefined)
    .then(task)
    .finally(() => {
      if (pageExecutionQueue.get(pageId) === next) {
        pageExecutionQueue.delete(pageId);
      }
    });
  pageExecutionQueue.set(pageId, next);
}

export class ProcessingJobService {
  public recoverInterruptedJobsOnStartup(): number {
    return processingJobRepository.failInterruptedJobs();
  }

  public getProvidersStatus(): Phase5ProvidersStatus {
    const detConfig = settingsService.getDetectionConfig();
    const ocrConfig = settingsService.getOcrConfig();

    const detectionProvider = getDetectionProvider(detConfig.providerId);
    const ocrProvider = getOcrProvider(ocrConfig.providerId);

    return {
      detection: detectionProvider.checkAvailability(detConfig),
      ocr: ocrProvider.checkAvailability(ocrConfig),
      availableDetectionProviders: listDetectionProviderStatuses(detConfig),
      availableOcrProviders: listOcrProviderStatuses(ocrConfig),
    };
  }

  public async testProviderConfiguration(target: 'detection' | 'ocr' | 'all'): Promise<{
    detection?: ProviderAvailabilityStatus;
    ocr?: ProviderAvailabilityStatus;
  }> {
    const detConfig = settingsService.getDetectionConfig();
    const ocrConfig = settingsService.getOcrConfig();
    const result: {
      detection?: ProviderAvailabilityStatus;
      ocr?: ProviderAvailabilityStatus;
    } = {};

    if (target === 'detection' || target === 'all') {
      result.detection = getDetectionProvider(detConfig.providerId).checkAvailability(detConfig);
    }
    if (target === 'ocr' || target === 'all') {
      const ocrProvider = getOcrProvider(ocrConfig.providerId);
      result.ocr = ocrProvider.validateModels
        ? await ocrProvider.validateModels(ocrConfig)
        : ocrProvider.checkAvailability(ocrConfig);
    }
    return result;
  }

  public listJobsForPage(pageId: string): ProcessingJobRecord[] {
    return processingJobRepository.findByPageId(pageId, 20);
  }

  public getJobById(pageId: string, jobId: string): ProcessingJobRecord {
    const job = processingJobRepository.findById(jobId);
    if (!job || job.page_id !== pageId) {
      throw new AppError(404, 'PROCESSING_JOB_NOT_FOUND', `Processing job '${jobId}' was not found.`);
    }
    return job;
  }

  public enqueueDetectionJob(
    projectId: string,
    chapterId: string,
    pageId: string,
    options?: { replaceExistingAi?: boolean }
  ): ProcessingJobRecord {
    const imagePath = textRegionService.getPageImageFilePath(projectId, chapterId, pageId);
    if (!imagePath) {
      throw new AppError(400, 'PAGE_IMAGE_MISSING', 'This page has no original image file to analyze.');
    }

    const detConfig = settingsService.getDetectionConfig();
    const provider = getDetectionProvider(detConfig.providerId);
    const availability = provider.checkAvailability(detConfig);
    if (!availability.available) {
      throw new AppError(
        422,
        'DETECTION_MODEL_UNAVAILABLE',
        availability.reason ?? 'Detection ONNX model weights are not configured or missing.',
        availability.missingPaths.map((msg) => ({ field: 'modelPath', message: msg }))
      );
    }

    const now = new Date().toISOString();
    const job = processingJobRepository.create({
      id: crypto.randomUUID(),
      project_id: projectId,
      chapter_id: chapterId,
      page_id: pageId,
      job_type: 'detect_regions',
      provider_id: provider.id,
      status: 'queued',
      stage: 'Queued for text region detection',
      total_items: 1,
      completed_items: 0,
      failed_items: 0,
      target_region_ids: [],
      error_message: null,
      warnings: [],
      created_at: now,
      started_at: null,
      completed_at: null,
      updated_at: now,
    });

    runSerializedForPage(pageId, async () => {
      if (cancelledJobIds.has(job.id)) {
        cancelledJobIds.delete(job.id);
        return;
      }

      const startedAt = new Date().toISOString();
      processingJobRepository.update(job.id, {
        status: 'running',
        stage:
          detConfig.providerId === 'rfdetr_seg_2xl'
            ? 'Running Koharu RF-DETR Seg 2XL detection (checking shared cache)'
            : `Running ${detConfig.modelVariant.toUpperCase()} ONNX inference`,
        started_at: startedAt,
      });

      try {
        let candidates: DetectedTextRegionCandidate[] = [];
        let resultProviderId = provider.id;
        let resultModelVersion = '';
        let resultWarnings: string[] = [];

        if (detConfig.providerId === 'rfdetr_seg_2xl') {
          const ensured = await rfDetrBubbleService.ensurePageRfDetrDetections(
            projectId,
            chapterId,
            pageId,
            {
              executionProvider: detConfig.executionProvider,
              skipAutoInsertBubbles: true,
              shouldCancel: () => cancelledJobIds.has(job.id),
            }
          );
          if (cancelledJobIds.has(job.id)) {
            cancelledJobIds.delete(job.id);
            return;
          }

          resultModelVersion = ensured.modelVersion;
          if (ensured.cacheHit) {
            resultWarnings.push('Reused cached RF-DETR Seg 2XL segmentation detections for this page.');
          }

          const bubblePolygonById = new Map<string, Array<{ x: number; y: number }>>();
          for (const b of ensured.bubbles) {
            if (b.mask_polygon && b.mask_polygon.length >= 3) {
              bubblePolygonById.set(b.id, b.mask_polygon);
            }
          }

          const rawInputs = await Promise.all(
            ensured.allDetections.map(async (det) => {
              let polygon = bubblePolygonById.get(det.id) ?? null;
              if (!polygon && det.has_mask && det.class_id !== 3) {
                polygon = await rfDetrBubbleService.extractPolygonFromPersistedDetection(det);
              }
              return {
                id: det.id,
                classId: det.class_id,
                className: det.class_name,
                confidence: det.confidence,
                x: det.x,
                y: det.y,
                width: det.width,
                height: det.height,
                polygon,
              };
            })
          );

          const resolvedW = ensured.imageWidth > 0 ? ensured.imageWidth : 100000;
          const resolvedH = ensured.imageHeight > 0 ? ensured.imageHeight : 100000;
          const validation = validateRfDetrDetectionBatch(rawInputs, resolvedW, resolvedH);
          if (!validation.valid) {
            throw new AppError(
              422,
              'INVALID_DETECTION_RESULTS',
              validation.error ?? 'RF-DETR detection results failed validation.'
            );
          }

          const built = buildTranslationRegionsFromRfDetr(validation.detections);
          candidates = built.map((item) => ({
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
        } else {
          const result = await provider.detect(imagePath, detConfig);
          if (cancelledJobIds.has(job.id)) {
            cancelledJobIds.delete(job.id);
            return;
          }
          candidates = result.candidates;
          resultProviderId = result.providerId;
          resultModelVersion = result.modelVersion;
          resultWarnings = result.warnings;
        }

        processingJobRepository.update(job.id, {
          stage: `Saving ${candidates.length} detected regions & generating crops`,
          warnings: resultWarnings,
        });

        await textRegionService.createAiDetectedRegions(
          projectId,
          chapterId,
          pageId,
          candidates.map((cand) => ({
            region_class: cand.regionClass,
            x: cand.x,
            y: cand.y,
            width: cand.width,
            height: cand.height,
            outer_bbox: cand.outerBbox,
            segmentation: cand.segmentation,
            associated_text_detections: cand.associatedTextDetections ?? null,
            source_detection_id: cand.sourceDetectionId ?? null,
            detection_confidence: cand.confidence,
            detection_provider: resultProviderId,
            detection_model_version: resultModelVersion,
          })),
          { replaceExistingAi: options?.replaceExistingAi ?? false }
        );

        processingJobRepository.update(job.id, {
          status: 'completed',
          stage: `Detected ${candidates.length} text region${candidates.length === 1 ? '' : 's'}`,
          total_items: Math.max(1, candidates.length),
          completed_items: Math.max(1, candidates.length),
          completed_at: new Date().toISOString(),
        });
      } catch (err) {
        processingJobRepository.update(job.id, {
          status: 'failed',
          stage: 'Detection failed',
          failed_items: 1,
          error_message: err instanceof Error ? err.message : String(err),
          completed_at: new Date().toISOString(),
        });
      }
    });

    return job;
  }

  public enqueueOcrJob(
    projectId: string,
    chapterId: string,
    pageId: string,
    regionIds?: string[],
    languageOverride?: string
  ): ProcessingJobRecord {
    const imagePath = textRegionService.getPageImageFilePath(projectId, chapterId, pageId);
    if (!imagePath) {
      throw new AppError(400, 'PAGE_IMAGE_MISSING', 'This page has no original image file for OCR.');
    }

    const ocrConfig = settingsService.getOcrConfig();
    const provider = getOcrProvider(ocrConfig.providerId);
    const availability = provider.checkAvailability(ocrConfig);
    if (!availability.available) {
      throw new AppError(
        422,
        'OCR_MODEL_UNAVAILABLE',
        availability.reason ?? 'OCR ONNX model files are not configured or missing.',
        availability.missingPaths.map((msg) => ({ field: 'ocrPath', message: msg }))
      );
    }

    const pageRegions = textRegionService.listRegionsByPage(projectId, chapterId, pageId);
    const targets: TextRegionRecord[] =
      regionIds && regionIds.length > 0
        ? pageRegions.filter((r) => regionIds.includes(r.id))
        : pageRegions;

    if (targets.length === 0) {
      throw new AppError(
        400,
        'NO_OCR_TARGET_REGIONS',
        'No text regions found to run OCR on. Detect or manually draw at least one region first.'
      );
    }

    const now = new Date().toISOString();
    const jobType = targets.length === 1 ? 'ocr_single' : 'ocr_batch';
    const job = processingJobRepository.create({
      id: crypto.randomUUID(),
      project_id: projectId,
      chapter_id: chapterId,
      page_id: pageId,
      job_type: jobType,
      provider_id: provider.id,
      status: 'queued',
      stage: `Queued OCR for ${targets.length} region${targets.length === 1 ? '' : 's'}`,
      total_items: targets.length,
      completed_items: 0,
      failed_items: 0,
      target_region_ids: targets.map((t) => t.id),
      error_message: null,
      warnings: [],
      created_at: now,
      started_at: null,
      completed_at: null,
      updated_at: now,
    });

    runSerializedForPage(pageId, async () => {
      if (cancelledJobIds.has(job.id)) {
        cancelledJobIds.delete(job.id);
        return;
      }

      processingJobRepository.update(job.id, {
        status: 'running',
        stage: `Running ${provider.label} (0/${targets.length})`,
        started_at: new Date().toISOString(),
      });

      let completed = 0;
      let failed = 0;
      const warnings: string[] = [];

      for (let i = 0; i < targets.length; i++) {
        if (cancelledJobIds.has(job.id)) {
          cancelledJobIds.delete(job.id);
          return;
        }

        const latestRegion = textRegionRepository.findById(targets[i].id);
        if (!latestRegion) {
          failed++;
          warnings.push(`Region '${targets[i].id}' was deleted before OCR ran.`);
          continue;
        }

        try {
          const cropped = await cropAndPreprocessRegion(
            imagePath,
            {
              x: latestRegion.x,
              y: latestRegion.y,
              width: latestRegion.width,
              height: latestRegion.height,
              rotation: latestRegion.rotation,
            },
            latestRegion.writing_direction,
            ocrConfig.preprocess,
            latestRegion.orientation_mode
          );

          const savedCrop = fileStorageService.saveRegionCropFile(
            latestRegion.project_id,
            latestRegion.chapter_id,
            latestRegion.page_id,
            latestRegion.id,
            cropped.cropPngBuffer
          );

          const ocrOutput = await provider.recognizeCrop(
            cropped.ocrInputPngBuffer,
            {
              isVertical: cropped.isVertical,
              languageHint: languageOverride || latestRegion.ocr_language || 'ja',
              writingDirection: latestRegion.writing_direction,
              orientationMode: latestRegion.orientation_mode,
              cropSize: { width: cropped.cropWidth, height: cropped.cropHeight },
              preprocessScale: cropped.preprocessScale,
              cropOrigin: {
                originCenterX: cropped.originCenterX,
                originCenterY: cropped.originCenterY,
                rotation: cropped.rotation,
              },
            },
            ocrConfig
          );

          textRegionService.applyOcrResult(latestRegion.id, ocrOutput, {
            cropAssetPath: savedCrop.relativePath,
            cropChecksum: savedCrop.checksumSha256,
          });
          completed++;
        } catch (err) {
          failed++;
          const msg = err instanceof Error ? err.message : String(err);
          warnings.push(`Region #${latestRegion.reading_order}: ${msg}`);

          if (gpuDiagnosticsService.isGpuRuntimeError(err)) {
            const remaining = targets.length - (i + 1);
            if (remaining > 0) {
              failed += remaining;
              warnings.push(
                `Stopped remaining ${remaining} region${remaining === 1 ? '' : 's'} immediately because the GPU execution provider could not be initialized.`
              );
            }
            processingJobRepository.update(job.id, {
              stage: 'GPU execution provider initialization failed',
              completed_items: completed,
              failed_items: failed,
              warnings,
            });
            break;
          }
        }

        processingJobRepository.update(job.id, {
          stage: `Running ${provider.label} (${completed + failed}/${targets.length})`,
          completed_items: completed,
          failed_items: failed,
          warnings,
        });
      }

      const allFailed = completed === 0 && failed > 0;
      processingJobRepository.update(job.id, {
        status: allFailed ? 'failed' : 'completed',
        stage: allFailed
          ? 'OCR failed for all selected regions'
          : `OCR completed (${completed}/${targets.length} succeeded${
              failed > 0 ? `, ${failed} failed` : ''
            })`,
        completed_items: completed,
        failed_items: failed,
        warnings,
        error_message: allFailed ? warnings[0] ?? 'OCR failed' : null,
        completed_at: new Date().toISOString(),
      });
    });

    return job;
  }

  public cancelJob(pageId: string, jobId: string): ProcessingJobRecord {
    const job = this.getJobById(pageId, jobId);
    if (job.status !== 'queued' && job.status !== 'running') {
      return job;
    }
    cancelledJobIds.add(job.id);
    return processingJobRepository.update(job.id, {
      status: 'cancelled',
      stage: 'Cancelled by user',
      completed_at: new Date().toISOString(),
    })!;
  }

  public retryJob(
    projectId: string,
    chapterId: string,
    pageId: string,
    jobId: string
  ): ProcessingJobRecord {
    const job = this.getJobById(pageId, jobId);
    if (job.job_type === 'detect_regions') {
      return this.enqueueDetectionJob(projectId, chapterId, pageId);
    }
    return this.enqueueOcrJob(
      projectId,
      chapterId,
      pageId,
      job.target_region_ids.length > 0 ? job.target_region_ids : undefined
    );
  }
}

export const processingJobService = new ProcessingJobService();
