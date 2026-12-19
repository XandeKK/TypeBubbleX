import type { Request, Response } from 'express';
import type { FontConflictStrategy } from '../../shared/types/font.ts';
import {
  normalizeFontFormatFilter,
  normalizeFontPageSize,
  normalizeFontSortOption,
} from '../repositories/fontRepository.ts';
import { fontService, type UploadedFontInput } from '../services/fontService.ts';
import { sendSuccess } from '../utils/apiResponse.ts';

export function listFonts(_req: Request, res: Response): void {
  sendSuccess(res, fontService.listLibrary());
}

export function listFontsPage(req: Request, res: Response): void {
  const page = Math.max(1, Math.floor(Number(req.query.page) || 1));
  const pageSize = normalizeFontPageSize(req.query.pageSize);
  const search = typeof req.query.search === 'string' ? req.query.search.slice(0, 200) : '';
  const categoryId =
    typeof req.query.categoryId === 'string' && req.query.categoryId.trim()
      ? req.query.categoryId.trim()
      : 'all';
  const format = normalizeFontFormatFilter(req.query.format);
  const sortBy = normalizeFontSortOption(req.query.sortBy);

  sendSuccess(
    res,
    fontService.listFontsPage({
      page,
      pageSize,
      search,
      categoryId,
      format,
      sortBy,
    })
  );
}

export function getFontsByIds(req: Request, res: Response): void {
  const fontIds = Array.isArray(req.body?.fontIds) ? req.body.fontIds.map(String) : [];
  sendSuccess(res, { fonts: fontService.getFontsByIds(fontIds) });
}

export async function importFonts(req: Request, res: Response): Promise<void> {
  const files = (req.files as UploadedFontInput[]) ?? [];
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
