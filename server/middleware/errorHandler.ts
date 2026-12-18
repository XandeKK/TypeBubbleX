import type { NextFunction, Request, Response } from 'express';
import multer from 'multer';
import { ZodError } from 'zod';
import type { ApiErrorDetail, ApiErrorResponse } from '../../shared/types/api.ts';

export class AppError extends Error {
  public readonly statusCode: number;
  public readonly code: string;
  public readonly details?: ApiErrorDetail[];

  constructor(statusCode: number, code: string, message: string, details?: ApiErrorDetail[]) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

export function notFoundHandler(req: Request, _res: Response, next: NextFunction): void {
  next(new AppError(404, 'ROUTE_NOT_FOUND', `Endpoint ${req.method} ${req.originalUrl} does not exist.`));
}

export function errorHandler(err: unknown, _req: Request, res: Response, _next: NextFunction): void {
  if (err instanceof AppError) {
    const payload: ApiErrorResponse = {
      success: false,
      error: {
        code: err.code,
        message: err.message,
        details: err.details,
      },
      meta: {
        timestamp: new Date().toISOString(),
      },
    };
    res.status(err.statusCode).json(payload);
    return;
  }

  if (err instanceof ZodError) {
    const details: ApiErrorDetail[] = err.issues.map((issue) => ({
      field: issue.path.join('.'),
      message: issue.message,
    }));
    const payload: ApiErrorResponse = {
      success: false,
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Request validation failed.',
        details,
      },
      meta: {
        timestamp: new Date().toISOString(),
      },
    };
    res.status(400).json(payload);
    return;
  }

  if (err instanceof multer.MulterError) {
    const isFileTooLarge = err.code === 'LIMIT_FILE_SIZE';
    const payload: ApiErrorResponse = {
      success: false,
      error: {
        code: isFileTooLarge ? 'FILE_TOO_LARGE' : 'UPLOAD_ERROR',
        message: isFileTooLarge
          ? 'Uploaded file exceeds the maximum allowed size.'
          : err.message || 'File upload constraint violation.',
      },
      meta: {
        timestamp: new Date().toISOString(),
      },
    };
    res.status(isFileTooLarge ? 413 : 400).json(payload);
    return;
  }

  const sqliteErr = err as { code?: string; message?: string };
  if (sqliteErr?.code === 'SQLITE_CONSTRAINT_UNIQUE') {
    const payload: ApiErrorResponse = {
      success: false,
      error: {
        code: 'CONFLICT',
        message: 'A record with the same unique identifier already exists.',
      },
      meta: {
        timestamp: new Date().toISOString(),
      },
    };
    res.status(409).json(payload);
    return;
  }

  if (sqliteErr?.code === 'SQLITE_CONSTRAINT_FOREIGNKEY') {
    const payload: ApiErrorResponse = {
      success: false,
      error: {
        code: 'FOREIGN_KEY_VIOLATION',
        message: 'Referenced parent record does not exist.',
      },
      meta: {
        timestamp: new Date().toISOString(),
      },
    };
    res.status(400).json(payload);
    return;
  }

  console.error('[TypeBubbleX Server Error]', err);
  const payload: ApiErrorResponse = {
    success: false,
    error: {
      code: 'INTERNAL_SERVER_ERROR',
      message: 'An unexpected internal error occurred.',
    },
    meta: {
      timestamp: new Date().toISOString(),
    },
  };
  res.status(500).json(payload);
}
