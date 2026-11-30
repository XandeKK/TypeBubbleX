import type { Response } from 'express';
import type { ApiSuccessResponse } from '../../shared/types/api.ts';

export function sendSuccess<T>(res: Response, data: T, statusCode = 200): void {
  const payload: ApiSuccessResponse<T> = {
    success: true,
    data,
    meta: {
      timestamp: new Date().toISOString(),
    },
  };
  res.status(statusCode).json(payload);
}
