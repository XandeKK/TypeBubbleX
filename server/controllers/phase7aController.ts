import type { NextFunction, Request, Response } from 'express';
import { z } from 'zod';
import type {
  CleaningBatchDetectionScope,
  CleaningDetectionReviewStatus,
  CleaningExecutionProvider,
  CleaningInpaintStrategy,
  CleaningProviderConfig,
  CleaningSegmentationClassSelection,
  ExternalCleanImportMappingInput,
} from '../../shared/types/phase7a.ts';
import { AppError } from '../middleware/errorHandler.ts';
import { batchDetectionManager } from '../services/cleaning/batchDetectionManager.ts';
import { cleaningService } from '../services/cleaning/cleaningService.ts';
import { sendSuccess } from '../utils/apiResponse.ts';

const externalMappingItemSchema = z.object({
  fileIndex: z.number().int().min(0),
  pageId: z.string().min(1),
  approveImmediately: z.boolean().optional(),
});

const externalMappingsArraySchema = z.array(externalMappingItemSchema).min(1).max(200);

// =============================================================================
// NODE.JS ONNX CLEANING RUNTIME & MODEL MANAGER
// =============================================================================

export function getCleaningRuntimeOverview(
  _req: Request,
  res: Response,
  next: NextFunction
): void {
  try {
    const overview = cleaningService.getRuntimeOverview();
    sendSuccess(res, overview);
  } catch (err) {
    next(err);
  }
}

export async function testCleaningRuntime(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const override = (req.body ?? {}) as Partial<CleaningProviderConfig>;
    const overview = await cleaningService.testRuntimeOverview(override);
    sendSuccess(res, overview);
  } catch (err) {
    next(err);
  }
}

export function listCleaningModels(_req: Request, res: Response, next: NextFunction): void {
  try {
    sendSuccess(res, cleaningService.listModels());
  } catch (err) {
    next(err);
  }
}

export function startCleaningModelDownload(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  try {
    const status = cleaningService.startModelDownload(String(req.params.modelId));
    sendSuccess(res, status, 202);
  } catch (err) {
    next(err);
  }
}

export function pauseCleaningModelDownload(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  try {
    const status = cleaningService.pauseModelDownload(String(req.params.modelId));
    sendSuccess(res, status);
  } catch (err) {
    next(err);
  }
}

export function cancelCleaningModelDownload(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  try {
    const status = cleaningService.cancelModelDownload(String(req.params.modelId));
    sendSuccess(res, status);
  } catch (err) {
    next(err);
  }
}

export async function validateCleaningModel(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const status = await cleaningService.validateModel(String(req.params.modelId));
    sendSuccess(res, status);
  } catch (err) {
    next(err);
  }
}

export async function removeCleaningModel(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const status = await cleaningService.removeModel(String(req.params.modelId));
    sendSuccess(res, status);
  } catch (err) {
    next(err);
  }
}

// =============================================================================
// PAGE CLEANING STATE, DETECTIONS & MASKS
// =============================================================================

export function getPageCleaningState(req: Request, res: Response, next: NextFunction): void {
  try {
    const state = cleaningService.getPageCleaningState(
      String(req.params.projectId),
      String(req.params.chapterId),
      String(req.params.pageId)
    );
    sendSuccess(res, state);
  } catch (err) {
    next(err);
  }
}

export function toggleCleaningDetectionIncluded(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  try {
    const rawStatus = req.body?.review_status;
    const reviewStatus: CleaningDetectionReviewStatus | undefined =
      rawStatus === 'pending' || rawStatus === 'approved' || rawStatus === 'rejected'
        ? rawStatus
        : undefined;
    const record = cleaningService.toggleDetectionIncludedInMask(
      String(req.params.projectId),
      String(req.params.chapterId),
      String(req.params.pageId),
      String(req.params.detectionId),
      Boolean(req.body?.included_in_mask),
      reviewStatus
    );
    sendSuccess(res, record);
  } catch (err) {
    next(err);
  }
}

export async function reviewCleaningDetection(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const reviewStatus = req.body?.review_status as CleaningDetectionReviewStatus;
    const result = await cleaningService.reviewDetection(
      String(req.params.projectId),
      String(req.params.chapterId),
      String(req.params.pageId),
      String(req.params.detectionId),
      {
        reviewStatus,
        includedInMask:
          typeof req.body?.included_in_mask === 'boolean'
            ? req.body.included_in_mask
            : undefined,
        enabledClasses: req.body?.enabledClasses as CleaningSegmentationClassSelection | undefined,
        maskExpansionPx:
          typeof req.body?.maskExpansionPx === 'number' ? req.body.maskExpansionPx : undefined,
        mergeNearbyPx:
          typeof req.body?.mergeNearbyPx === 'number' ? req.body.mergeNearbyPx : undefined,
      }
    );
    sendSuccess(res, result);
  } catch (err) {
    next(err);
  }
}

export function approveAllCleaningDetections(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  try {
    const result = cleaningService.approveAllPendingDetections(
      String(req.params.projectId),
      String(req.params.chapterId),
      String(req.params.pageId)
    );
    sendSuccess(res, result);
  } catch (err) {
    next(err);
  }
}

export async function savePageMask(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const filesMap = req.files as Record<string, Express.Multer.File[]> | undefined;
    const file = req.file ?? filesMap?.file?.[0];
    const manualDeltaFile = filesMap?.manualDelta?.[0];

    if (!file || !file.buffer) {
      throw new AppError(400, 'MASK_FILE_REQUIRED', 'Upload a PNG mask file in the "file" field.');
    }

    const rawSourceType = typeof req.body?.sourceType === 'string' ? req.body.sourceType : undefined;
    const sourceType =
      rawSourceType === 'manual' ||
      rawSourceType === 'provider_generated' ||
      rawSourceType === 'edited_from_provider'
        ? rawSourceType
        : undefined;

    const mask = await cleaningService.savePageMask(
      String(req.params.projectId),
      String(req.params.chapterId),
      String(req.params.pageId),
      file.buffer,
      {
        sourceType,
        manualDeltaBuffer: manualDeltaFile?.buffer ?? null,
      }
    );
    sendSuccess(res, mask, 201);
  } catch (err) {
    next(err);
  }
}

export function clearPageMask(req: Request, res: Response, next: NextFunction): void {
  try {
    const state = cleaningService.clearActiveMask(
      String(req.params.projectId),
      String(req.params.chapterId),
      String(req.params.pageId)
    );
    sendSuccess(res, state);
  } catch (err) {
    next(err);
  }
}

export async function rebuildPageMask(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const result = await cleaningService.rebuildMaskFromCachedDetections(
      String(req.params.projectId),
      String(req.params.chapterId),
      String(req.params.pageId),
      {
        maskExpansionPx:
          typeof req.body?.maskExpansionPx === 'number' ? req.body.maskExpansionPx : undefined,
        mergeNearbyPx:
          typeof req.body?.mergeNearbyPx === 'number' ? req.body.mergeNearbyPx : undefined,
        enabledClasses: req.body?.enabledClasses as CleaningSegmentationClassSelection | undefined,
        activateClassGroups: Array.isArray(req.body?.activateClassGroups)
          ? (req.body.activateClassGroups as Array<keyof CleaningSegmentationClassSelection>)
          : undefined,
        selectedDetectionIds: Array.isArray(req.body?.selectedDetectionIds)
          ? (req.body.selectedDetectionIds as string[])
          : undefined,
        persistSettings:
          typeof req.body?.persistSettings === 'boolean' ? req.body.persistSettings : undefined,
      }
    );
    sendSuccess(res, result);
  } catch (err) {
    next(err);
  }
}

// =============================================================================
// ASYNCHRONOUS CLEANING JOBS (Stage 1 Detection, Stage 2 Mask, Stage 4 Inpaint)
// =============================================================================

export function startCleaningDetectionJob(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  try {
    const job = cleaningService.enqueueDetectionJob(
      String(req.params.projectId),
      String(req.params.chapterId),
      String(req.params.pageId),
      {
        modelId: typeof req.body?.modelId === 'string' ? req.body.modelId : undefined,
        confidenceThreshold:
          typeof req.body?.confidenceThreshold === 'number'
            ? req.body.confidenceThreshold
            : undefined,
        iouThreshold:
          typeof req.body?.iouThreshold === 'number' ? req.body.iouThreshold : undefined,
        executionProvider: req.body?.executionProvider as CleaningExecutionProvider | undefined,
        enabledClasses: req.body?.enabledClasses as CleaningSegmentationClassSelection | undefined,
        maskExpansionPx:
          typeof req.body?.maskExpansionPx === 'number' ? req.body.maskExpansionPx : undefined,
        autoGenerateMask:
          typeof req.body?.autoGenerateMask === 'boolean' ? req.body.autoGenerateMask : undefined,
      }
    );
    sendSuccess(res, job, 202);
  } catch (err) {
    next(err);
  }
}

export function startMaskGenerationJob(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  try {
    const job = cleaningService.enqueueMaskGenerationJob(
      String(req.params.projectId),
      String(req.params.chapterId),
      String(req.params.pageId),
      {
        modelId: typeof req.body?.modelId === 'string' ? req.body.modelId : undefined,
        maskExpansionPx:
          typeof req.body?.maskExpansionPx === 'number' ? req.body.maskExpansionPx : undefined,
        mergeNearbyPx:
          typeof req.body?.mergeNearbyPx === 'number' ? req.body.mergeNearbyPx : undefined,
        enabledClasses: req.body?.enabledClasses as CleaningSegmentationClassSelection | undefined,
        selectedDetectionIds: Array.isArray(req.body?.selectedDetectionIds)
          ? (req.body.selectedDetectionIds as string[])
          : undefined,
        runDetectionIfEmpty:
          typeof req.body?.runDetectionIfEmpty === 'boolean'
            ? req.body.runDetectionIfEmpty
            : undefined,
      }
    );
    sendSuccess(res, job, 202);
  } catch (err) {
    next(err);
  }
}

export function startInpaintingJob(req: Request, res: Response, next: NextFunction): void {
  try {
    const job = cleaningService.enqueueInpaintingJob(
      String(req.params.projectId),
      String(req.params.chapterId),
      String(req.params.pageId),
      {
        maskId: typeof req.body?.maskId === 'string' ? req.body.maskId : undefined,
        strategy: req.body?.strategy as CleaningInpaintStrategy | undefined,
        modelId: typeof req.body?.modelId === 'string' ? req.body.modelId : undefined,
        executionProvider: req.body?.executionProvider as CleaningExecutionProvider | undefined,
        tileSize: typeof req.body?.tileSize === 'number' ? req.body.tileSize : undefined,
        tileOverlap: typeof req.body?.tileOverlap === 'number' ? req.body.tileOverlap : undefined,
        flatFillVarianceThreshold:
          typeof req.body?.flatFillVarianceThreshold === 'number'
            ? req.body.flatFillVarianceThreshold
            : undefined,
      }
    );
    sendSuccess(res, job, 202);
  } catch (err) {
    next(err);
  }
}

export function getCleaningJob(req: Request, res: Response, next: NextFunction): void {
  try {
    const job = cleaningService.getJob(
      String(req.params.projectId),
      String(req.params.chapterId),
      String(req.params.pageId),
      String(req.params.jobId)
    );
    sendSuccess(res, job);
  } catch (err) {
    next(err);
  }
}

export function cancelCleaningJob(req: Request, res: Response, next: NextFunction): void {
  try {
    const job = cleaningService.cancelJob(
      String(req.params.projectId),
      String(req.params.chapterId),
      String(req.params.pageId),
      String(req.params.jobId)
    );
    sendSuccess(res, job);
  } catch (err) {
    next(err);
  }
}

export function retryCleaningJob(req: Request, res: Response, next: NextFunction): void {
  try {
    const job = cleaningService.retryJob(
      String(req.params.projectId),
      String(req.params.chapterId),
      String(req.params.pageId),
      String(req.params.jobId)
    );
    sendSuccess(res, job, 202);
  } catch (err) {
    next(err);
  }
}

// =============================================================================
// CLEAN VERSIONS (Approve / Reject)
// =============================================================================

export function approveCleanVersion(req: Request, res: Response, next: NextFunction): void {
  try {
    const state = cleaningService.approveCleanVersion(
      String(req.params.projectId),
      String(req.params.chapterId),
      String(req.params.pageId),
      String(req.params.versionId)
    );
    sendSuccess(res, state);
  } catch (err) {
    next(err);
  }
}

export function rejectCleanVersion(req: Request, res: Response, next: NextFunction): void {
  try {
    const state = cleaningService.rejectCleanVersion(
      String(req.params.projectId),
      String(req.params.chapterId),
      String(req.params.pageId),
      String(req.params.versionId)
    );
    sendSuccess(res, state);
  } catch (err) {
    next(err);
  }
}

// =============================================================================
// EXTERNAL CLEAN-PAGE IMPORT (Single & Batch)
// =============================================================================

export async function importExternalCleanPages(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const files = (req.files as Express.Multer.File[] | undefined) ?? [];
    if (files.length === 0) {
      throw new AppError(400, 'NO_FILES_UPLOADED', 'Upload at least one cleaned page image.');
    }

    const rawMappings = req.body?.mappings;
    let parsedJson: unknown;
    if (typeof rawMappings === 'string') {
      try {
        parsedJson = JSON.parse(rawMappings);
      } catch {
        throw new AppError(400, 'INVALID_MAPPINGS', 'Field "mappings" must be valid JSON.');
      }
    } else if (Array.isArray(rawMappings)) {
      parsedJson = rawMappings;
    } else {
      throw new AppError(
        400,
        'INVALID_MAPPINGS',
        'Field "mappings" is required to associate uploaded images with chapter pages.'
      );
    }

    const validation = externalMappingsArraySchema.safeParse(parsedJson);
    if (!validation.success) {
      throw new AppError(
        400,
        'INVALID_MAPPINGS',
        'Invalid page association mappings provided.',
        validation.error.issues.map((i) => ({
          field: i.path.join('.'),
          message: i.message,
        }))
      );
    }

    const mappings: ExternalCleanImportMappingInput[] = validation.data;
    const result = await cleaningService.importExternalCleanPages(
      String(req.params.projectId),
      String(req.params.chapterId),
      files.map((f) => ({
        originalname: f.originalname,
        mimetype: f.mimetype,
        buffer: f.buffer,
      })),
      mappings
    );

    sendSuccess(res, result, 201);
  } catch (err) {
    next(err);
  }
}

// =============================================================================
// BATCH TEXT DETECTION & SEGMENTATION ACROSS CHAPTER / WORK PAGES
// =============================================================================

export function startBatchCleaningDetection(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  try {
    const scope: CleaningBatchDetectionScope =
      req.body?.scope === 'project' ? 'project' : 'chapter';
    const record = batchDetectionManager.startBatch({
      projectId: String(req.params.projectId),
      chapterId: String(req.params.chapterId),
      scope,
      pageIds: Array.isArray(req.body?.pageIds) ? (req.body.pageIds as string[]) : undefined,
      modelId: typeof req.body?.modelId === 'string' ? req.body.modelId : undefined,
      confidenceThreshold:
        typeof req.body?.confidenceThreshold === 'number'
          ? req.body.confidenceThreshold
          : undefined,
      iouThreshold:
        typeof req.body?.iouThreshold === 'number' ? req.body.iouThreshold : undefined,
      executionProvider: req.body?.executionProvider as CleaningExecutionProvider | undefined,
      enabledClasses: req.body?.enabledClasses as CleaningSegmentationClassSelection | undefined,
      maskExpansionPx:
        typeof req.body?.maskExpansionPx === 'number' ? req.body.maskExpansionPx : undefined,
      skipAlreadyDetected:
        typeof req.body?.skipAlreadyDetected === 'boolean'
          ? req.body.skipAlreadyDetected
          : undefined,
    });
    sendSuccess(res, record, 202);
  } catch (err) {
    next(err);
  }
}

export function getLatestBatchCleaningDetection(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  try {
    const batch = batchDetectionManager.getLatestBatchForScope(
      String(req.params.projectId),
      String(req.params.chapterId)
    );
    sendSuccess(res, batch);
  } catch (err) {
    next(err);
  }
}

export function getBatchCleaningDetection(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  try {
    const batch = batchDetectionManager.getBatch(String(req.params.batchId));
    sendSuccess(res, batch);
  } catch (err) {
    next(err);
  }
}

export function cancelBatchCleaningDetection(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  try {
    const batch = batchDetectionManager.cancelBatch(String(req.params.batchId));
    sendSuccess(res, batch);
  } catch (err) {
    next(err);
  }
}

export function retryFailedBatchCleaningDetection(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  try {
    const batch = batchDetectionManager.retryFailedPages(String(req.params.batchId));
    sendSuccess(res, batch, 202);
  } catch (err) {
    next(err);
  }
}

