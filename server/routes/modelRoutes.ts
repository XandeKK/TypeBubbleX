import { Router } from 'express';
import {
  activateUnifiedModel,
  cancelUnifiedModelDownload,
  getUnifiedModelById,
  getUnifiedModelsOverview,
  pauseUnifiedModelDownload,
  removeUnifiedModel,
  startUnifiedModelDownload,
  validateUnifiedModel,
} from '../controllers/modelsController.ts';

export const modelRouter = Router();

modelRouter.get('/', getUnifiedModelsOverview);
modelRouter.get('/:modelId', getUnifiedModelById);
modelRouter.post('/:modelId/download', startUnifiedModelDownload);
modelRouter.post('/:modelId/pause', pauseUnifiedModelDownload);
modelRouter.post('/:modelId/cancel', cancelUnifiedModelDownload);
modelRouter.post('/:modelId/validate', validateUnifiedModel);
modelRouter.post('/:modelId/activate', activateUnifiedModel);
modelRouter.delete('/:modelId', removeUnifiedModel);
