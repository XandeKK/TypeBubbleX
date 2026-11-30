import type { Request, Response } from 'express';
import { AppError } from '../middleware/errorHandler.ts';
import { editorDocumentService } from '../services/editorDocumentService.ts';
import { sendSuccess } from '../utils/apiResponse.ts';

export function getPageEditorDocument(req: Request, res: Response): void {
  const record = editorDocumentService.getOrCreateForPage(
    String(req.params.projectId),
    String(req.params.chapterId),
    String(req.params.pageId)
  );
  sendSuccess(res, record);
}

export function savePageEditorDocument(req: Request, res: Response): void {
  const saved = editorDocumentService.saveForPage(
    String(req.params.projectId),
    String(req.params.chapterId),
    String(req.params.pageId),
    req.body.document
  );
  sendSuccess(res, saved);
}

export function setPageEditorBackground(req: Request, res: Response): void {
  const updated = editorDocumentService.setPageBackgroundVersion(
    String(req.params.projectId),
    String(req.params.chapterId),
    String(req.params.pageId),
    req.body.activeVersion
  );
  sendSuccess(res, updated);
}

export function uploadEditorLayerAsset(req: Request, res: Response): void {
  if (!req.file) {
    throw new AppError(400, 'MISSING_FILE', 'An image file (PNG, JPG, JPEG, WebP) is required.');
  }
  const asset = editorDocumentService.uploadEditorAsset(
    String(req.params.projectId),
    String(req.params.chapterId),
    req.file
  );
  sendSuccess(res, asset, 201);
}
