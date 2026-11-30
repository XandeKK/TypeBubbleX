import { Router } from 'express';
import { z } from 'zod';
import {
  cancelBatchCleaningDetection,
  cancelCleaningModelDownload,
  getBatchCleaningDetection,
  getCleaningRuntimeOverview,
  listCleaningModels,
  pauseCleaningModelDownload,
  removeCleaningModel,
  retryFailedBatchCleaningDetection,
  startCleaningModelDownload,
  testCleaningRuntime,
  validateCleaningModel,
} from '../controllers/phase7aController.ts';
import { validateBody } from '../middleware/validateRequest.ts';

const testCleaningConfigSchema = z
  .object({
    detectorModelId: z.string().min(1).max(128).optional(),
    inpainterModelId: z.string().min(1).max(128).optional(),
    inpaintStrategy: z
      .enum(['lama_manga_onnx', 'aot_inpainting_onnx', 'flat_background_fill'])
      .optional(),
    executionProvider: z.enum(['cpu', 'cuda', 'dml', 'coreml']).optional(),
    maxConcurrentJobs: z.number().int().min(1).max(4).optional(),
    detectionConfidence: z.number().finite().min(0.05).max(0.95).optional(),
    detectionIouThreshold: z.number().finite().min(0.1).max(0.95).optional(),
    maskExpansionPx: z.number().int().min(0).max(48).optional(),
    mergeNearbyPx: z.number().int().min(0).max(48).optional(),
    tileSize: z.number().int().min(256).max(1024).optional(),
    tileOverlap: z.number().int().min(16).max(256).optional(),
    flatFillVarianceThreshold: z.number().finite().min(1).max(80).optional(),
  })
  .optional();

export const cleaningRouter = Router();

cleaningRouter.get('/runtime', getCleaningRuntimeOverview);
cleaningRouter.post('/runtime/test', validateBody(testCleaningConfigSchema), testCleaningRuntime);

cleaningRouter.get('/models', listCleaningModels);
cleaningRouter.post('/models/:modelId/download', startCleaningModelDownload);
cleaningRouter.post('/models/:modelId/pause', pauseCleaningModelDownload);
cleaningRouter.post('/models/:modelId/cancel', cancelCleaningModelDownload);
cleaningRouter.post('/models/:modelId/validate', validateCleaningModel);
cleaningRouter.delete('/models/:modelId', removeCleaningModel);

cleaningRouter.get('/batch-detect/:batchId', getBatchCleaningDetection);
cleaningRouter.post('/batch-detect/:batchId/cancel', cancelBatchCleaningDetection);
cleaningRouter.post('/batch-detect/:batchId/retry-failed', retryFailedBatchCleaningDetection);
