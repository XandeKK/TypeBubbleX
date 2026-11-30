import type { NextFunction, Request, Response } from 'express';
import { z } from 'zod';
import { unifiedModelManager } from '../services/models/unifiedModelManager.ts';
import { sendSuccess } from '../utils/apiResponse.ts';

const modelIdParamsSchema = z.object({
  modelId: z.string().trim().min(1).max(120),
});

export function getUnifiedModelsOverview(
  _req: Request,
  res: Response,
  next: NextFunction
): void {
  try {
    sendSuccess(res, unifiedModelManager.getOverview());
  } catch (err) {
    next(err);
  }
}

export function getUnifiedModelById(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  try {
    const { modelId } = modelIdParamsSchema.parse(req.params);
    sendSuccess(res, unifiedModelManager.getModelStatus(modelId));
  } catch (err) {
    next(err);
  }
}

export function startUnifiedModelDownload(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  try {
    const { modelId } = modelIdParamsSchema.parse(req.params);
    const status = unifiedModelManager.startModelDownload(modelId);
    sendSuccess(res, status, 202);
  } catch (err) {
    next(err);
  }
}

export function pauseUnifiedModelDownload(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  try {
    const { modelId } = modelIdParamsSchema.parse(req.params);
    sendSuccess(res, unifiedModelManager.pauseModelDownload(modelId));
  } catch (err) {
    next(err);
  }
}

export function cancelUnifiedModelDownload(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  try {
    const { modelId } = modelIdParamsSchema.parse(req.params);
    sendSuccess(res, unifiedModelManager.cancelModelDownload(modelId));
  } catch (err) {
    next(err);
  }
}

export async function validateUnifiedModel(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const { modelId } = modelIdParamsSchema.parse(req.params);
    const status = await unifiedModelManager.validateInstalledModel(modelId);
    sendSuccess(res, status);
  } catch (err) {
    next(err);
  }
}

export function activateUnifiedModel(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  try {
    const { modelId } = modelIdParamsSchema.parse(req.params);
    const overview = unifiedModelManager.activateModel(modelId);
    sendSuccess(res, overview);
  } catch (err) {
    next(err);
  }
}

export async function removeUnifiedModel(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const { modelId } = modelIdParamsSchema.parse(req.params);
    const status = await unifiedModelManager.removeModel(modelId);
    sendSuccess(res, status);
  } catch (err) {
    next(err);
  }
}
