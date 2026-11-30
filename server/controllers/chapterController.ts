import type { NextFunction, Request, Response } from 'express';
import { AppError } from '../middleware/errorHandler.ts';
import { chapterService } from '../services/chapterService.ts';
import { projectStorageCleanupService } from '../services/projectStorageCleanupService.ts';
import { sendSuccess } from '../utils/apiResponse.ts';

export function listChapters(req: Request, res: Response): void {
  const chapters = chapterService.listByProject(String(req.params.projectId));
  sendSuccess(res, chapters);
}

export function getChapterDetail(req: Request, res: Response): void {
  const detail = chapterService.getChapterDetail(
    String(req.params.projectId),
    String(req.params.chapterId)
  );
  sendSuccess(res, detail);
}

export function createChapter(req: Request, res: Response): void {
  const chapter = chapterService.createChapter(String(req.params.projectId), req.body);
  sendSuccess(res, chapter, 201);
}

export function updateChapter(req: Request, res: Response): void {
  const chapter = chapterService.updateChapter(
    String(req.params.projectId),
    String(req.params.chapterId),
    req.body
  );
  sendSuccess(res, chapter);
}

export function uploadChapterCover(req: Request, res: Response): void {
  if (!req.file) {
    throw new AppError(400, 'MISSING_FILE', 'A chapter cover image file is required.');
  }
  const updated = chapterService.uploadCoverImage(
    String(req.params.projectId),
    String(req.params.chapterId),
    req.file
  );
  sendSuccess(res, updated);
}

export function reorderChapters(req: Request, res: Response): void {
  const orderedIds = req.body.orderedIds as string[];
  const chapters = chapterService.reorderChapters(String(req.params.projectId), orderedIds);
  sendSuccess(res, chapters);
}

export function duplicateChapter(req: Request, res: Response): void {
  const duplicated = chapterService.duplicateChapter(
    String(req.params.projectId),
    String(req.params.chapterId)
  );
  sendSuccess(res, duplicated, 201);
}

export function deleteChapter(req: Request, res: Response): void {
  const result = chapterService.deleteChapter(
    String(req.params.projectId),
    String(req.params.chapterId)
  );
  sendSuccess(res, result);
}

export function getChapterStorageSummary(req: Request, res: Response): void {
  const summary = projectStorageCleanupService.getChapterStorageSummary(
    String(req.params.projectId),
    String(req.params.chapterId)
  );
  sendSuccess(res, summary);
}

export function cleanupChapterStorage(req: Request, res: Response): void {
  const result = projectStorageCleanupService.cleanupChapterStorage(
    String(req.params.projectId),
    String(req.params.chapterId),
    req.body.categories,
    Boolean(req.body.confirmPermanentDeletion)
  );
  sendSuccess(res, result);
}

export async function importChapterPages(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const files = (req.files as Express.Multer.File[] | undefined) ?? [];
    const preserveOrder =
      req.body?.preserveOrder === 'true' || req.body?.preserveOrder === true;
    const pages = await chapterService.importPages(
      String(req.params.projectId),
      String(req.params.chapterId),
      files,
      { preserveOrder }
    );
    sendSuccess(res, pages, 201);
  } catch (error) {
    next(error);
  }
}

export function checkPageImportDuplicates(req: Request, res: Response): void {
  const candidates = Array.isArray(req.body?.candidates) ? req.body.candidates : [];
  const results = chapterService.checkImportDuplicates(
    String(req.params.projectId),
    String(req.params.chapterId),
    candidates
  );
  sendSuccess(res, results);
}

export function reorderChapterPages(req: Request, res: Response): void {
  const orderedIds = req.body.orderedIds as string[];
  const pages = chapterService.reorderPages(
    String(req.params.projectId),
    String(req.params.chapterId),
    orderedIds
  );
  sendSuccess(res, pages);
}

export function uploadEditedPageImage(req: Request, res: Response): void {
  if (!req.file) {
    throw new AppError(400, 'MISSING_FILE', 'An edited page image file is required.');
  }
  const pages = chapterService.uploadEditedPage(
    String(req.params.projectId),
    String(req.params.chapterId),
    String(req.params.pageId),
    req.file
  );
  sendSuccess(res, pages);
}

export function updatePageStatus(req: Request, res: Response): void {
  const pages = chapterService.updatePageStatus(
    String(req.params.projectId),
    String(req.params.chapterId),
    String(req.params.pageId),
    req.body.status
  );
  sendSuccess(res, pages);
}

export function deleteChapterPage(req: Request, res: Response): void {
  const pages = chapterService.deletePage(
    String(req.params.projectId),
    String(req.params.chapterId),
    String(req.params.pageId)
  );
  sendSuccess(res, pages);
}

export function removeChapterPages(req: Request, res: Response): void {
  const pages = chapterService.removePagesFromChapter(
    String(req.params.projectId),
    String(req.params.chapterId),
    req.body.pageIds as string[]
  );
  sendSuccess(res, pages);
}

export function listRecoverableChapterAssets(req: Request, res: Response): void {
  const assets = chapterService.listRecoverableAssets(
    String(req.params.projectId),
    String(req.params.chapterId)
  );
  sendSuccess(res, assets);
}

export async function restoreChapterAssetAsPage(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const pages = await chapterService.restoreAssetAsPage(
      String(req.params.projectId),
      String(req.params.chapterId),
      String(req.body.assetId)
    );
    sendSuccess(res, pages, 201);
  } catch (err) {
    next(err);
  }
}

export function deleteRecoverableChapterAsset(req: Request, res: Response): void {
  const result = chapterService.deleteRecoverableAssets(
    String(req.params.projectId),
    String(req.params.chapterId),
    [String(req.params.assetId)],
    { failOnBlocked: true }
  );
  sendSuccess(res, result);
}

export function deleteRecoverableChapterAssets(req: Request, res: Response): void {
  const result = chapterService.deleteRecoverableAssets(
    String(req.params.projectId),
    String(req.params.chapterId),
    req.body.assetIds as string[],
    { failOnBlocked: false }
  );
  sendSuccess(res, result);
}

export function listPageTranslations(req: Request, res: Response): void {
  const translations = chapterService.listTranslations(
    String(req.params.projectId),
    String(req.params.chapterId),
    String(req.params.pageId)
  );
  sendSuccess(res, translations);
}

export function createPageTranslation(req: Request, res: Response): void {
  const created = chapterService.createTranslation(
    String(req.params.projectId),
    String(req.params.chapterId),
    String(req.params.pageId),
    req.body
  );
  sendSuccess(res, created, 201);
}

export function updatePageTranslation(req: Request, res: Response): void {
  const updated = chapterService.updateTranslation(
    String(req.params.projectId),
    String(req.params.chapterId),
    String(req.params.pageId),
    String(req.params.translationId),
    req.body
  );
  sendSuccess(res, updated);
}

export function deletePageTranslation(req: Request, res: Response): void {
  const result = chapterService.deleteTranslation(
    String(req.params.projectId),
    String(req.params.chapterId),
    String(req.params.pageId),
    String(req.params.translationId)
  );
  sendSuccess(res, result);
}
