import type { Request, Response } from 'express';
import { settingsService } from '../services/settingsService.ts';
import { sendSuccess } from '../utils/apiResponse.ts';

export function getSettings(_req: Request, res: Response): void {
  const settings = settingsService.getSettingsMap();
  const entries = settingsService.listRawSettings();
  sendSuccess(res, { settings, entries });
}

export function updateSettings(req: Request, res: Response): void {
  const updated = settingsService.updateSettings(req.body);
  const entries = settingsService.listRawSettings();
  sendSuccess(res, { settings: updated, entries });
}
