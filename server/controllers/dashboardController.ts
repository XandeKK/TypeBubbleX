import type { Request, Response } from 'express';
import { dashboardService } from '../services/dashboardService.ts';
import { sendSuccess } from '../utils/apiResponse.ts';

export function getDashboard(_req: Request, res: Response): void {
  const summary = dashboardService.getSummary();
  sendSuccess(res, summary);
}
