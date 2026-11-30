import { Router } from 'express';
import { z } from 'zod';
import { getProvidersStatus, testProviderConfig } from '../controllers/phase5Controller.ts';
import { validateBody } from '../middleware/validateRequest.ts';

const testProviderSchema = z.object({
  target: z.enum(['detection', 'ocr', 'all']).optional(),
});

export const phase5AiRouter = Router();

phase5AiRouter.get('/providers/status', getProvidersStatus);
phase5AiRouter.post('/providers/test', validateBody(testProviderSchema), testProviderConfig);
