import { Router } from 'express';
import { serveAssetFile } from '../controllers/assetController.ts';

export const assetRouter = Router();

assetRouter.get('/:assetId/file', serveAssetFile);
