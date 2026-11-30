import type { Request, Response } from 'express';
import { AppError } from '../middleware/errorHandler.ts';
import { locationService } from '../services/locationService.ts';
import { sendSuccess } from '../utils/apiResponse.ts';

export function listLocations(req: Request, res: Response): void {
  const items = locationService.listByProject(String(req.params.projectId));
  sendSuccess(res, items);
}

export function createLocation(req: Request, res: Response): void {
  const created = locationService.createLocation(String(req.params.projectId), req.body);
  sendSuccess(res, created, 201);
}

export function updateLocation(req: Request, res: Response): void {
  const updated = locationService.updateLocation(
    String(req.params.projectId),
    String(req.params.locationId),
    req.body
  );
  sendSuccess(res, updated);
}

export function uploadLocationImage(req: Request, res: Response): void {
  if (!req.file) {
    throw new AppError(400, 'MISSING_FILE', 'A reference image file is required.');
  }
  const updated = locationService.uploadReferenceImage(
    String(req.params.projectId),
    String(req.params.locationId),
    req.file
  );
  sendSuccess(res, updated);
}

export function deleteLocation(req: Request, res: Response): void {
  const result = locationService.deleteLocation(
    String(req.params.projectId),
    String(req.params.locationId)
  );
  sendSuccess(res, result);
}
