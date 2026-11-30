import type { Request, Response } from 'express';
import type { FontConflictStrategy } from '../../shared/types/font.ts';
import { fontService } from '../services/fontService.ts';
import { sendSuccess } from '../utils/apiResponse.ts';

export function listFonts(_req: Request, res: Response): void {
  sendSuccess(res, fontService.listLibrary());
}

export async function importFonts(req: Request, res: Response): Promise<void> {
  const files = (req.files as Array<{ originalname: string; mimetype: string; buffer: Buffer }>) ?? [];
  const categoryId =
    typeof req.body?.category_id === 'string' && req.body.category_id.trim()
      ? req.body.category_id.trim()
      : null;

  const rawStrategy =
    typeof req.body?.conflict_strategy === 'string' ? req.body.conflict_strategy.trim() : 'skip';
  const conflictStrategy: FontConflictStrategy =
    rawStrategy === 'replace' || rawStrategy === 'keep_both' ? rawStrategy : 'skip';

  const report = await fontService.importFonts(files, {
    categoryId,
    conflictStrategy,
  });
  sendSuccess(res, report, 201);
}

export function updateFont(req: Request, res: Response): void {
  const updated = fontService.updateFont(String(req.params.fontId), req.body);
  sendSuccess(res, updated);
}

export function deleteFont(req: Request, res: Response): void {
  sendSuccess(res, fontService.deleteFont(String(req.params.fontId)));
}

export function getFontsUsage(req: Request, res: Response): void {
  const fontIds = Array.isArray(req.body?.fontIds) ? req.body.fontIds.map(String) : [];
  sendSuccess(res, fontService.getFontsUsage(fontIds));
}

export function bulkDeleteFonts(req: Request, res: Response): void {
  const fontIds = Array.isArray(req.body?.fontIds) ? req.body.fontIds.map(String) : [];
  sendSuccess(res, fontService.bulkDeleteFonts(fontIds));
}

export function serveFontFile(req: Request, res: Response): void {
  const file = fontService.getFontFile(String(req.params.fontId));
  res.setHeader('Content-Type', file.mimeType);
  res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
  res.sendFile(file.absolutePath);
}

export function createFontCategory(req: Request, res: Response): void {
  const category = fontService.createCategory(req.body.name);
  sendSuccess(res, category, 201);
}

export function deleteFontCategory(req: Request, res: Response): void {
  sendSuccess(res, fontService.deleteCategory(String(req.params.categoryId)));
}
