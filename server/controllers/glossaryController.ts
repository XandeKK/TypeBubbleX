import type { Request, Response } from 'express';
import { glossaryService } from '../services/glossaryService.ts';
import { sendSuccess } from '../utils/apiResponse.ts';

export function listGlossary(req: Request, res: Response): void {
  const data = glossaryService.listByProject(String(req.params.projectId));
  sendSuccess(res, data);
}

export function checkGlossaryDuplicates(req: Request, res: Response): void {
  const sourceTerm = String(req.query.term ?? '');
  const excludeId = typeof req.query.excludeId === 'string' ? req.query.excludeId : undefined;
  const result = glossaryService.checkDuplicates(
    String(req.params.projectId),
    sourceTerm,
    excludeId
  );
  sendSuccess(res, result);
}

export function createGlossaryEntry(req: Request, res: Response): void {
  const created = glossaryService.createEntry(String(req.params.projectId), req.body);
  sendSuccess(res, created, 201);
}

export function updateGlossaryEntry(req: Request, res: Response): void {
  const updated = glossaryService.updateEntry(
    String(req.params.projectId),
    String(req.params.entryId),
    req.body
  );
  sendSuccess(res, updated);
}

export function deleteGlossaryEntry(req: Request, res: Response): void {
  const result = glossaryService.deleteEntry(
    String(req.params.projectId),
    String(req.params.entryId)
  );
  sendSuccess(res, result);
}

export function createGlossaryCategory(req: Request, res: Response): void {
  const category = glossaryService.createCategory(
    String(req.params.projectId),
    String(req.body.name)
  );
  sendSuccess(res, category, 201);
}

export function deleteGlossaryCategory(req: Request, res: Response): void {
  const result = glossaryService.deleteCategory(
    String(req.params.projectId),
    String(req.params.categoryId)
  );
  sendSuccess(res, result);
}

export function importGlossaryEntries(req: Request, res: Response): void {
  const result = glossaryService.importEntries(
    String(req.params.projectId),
    req.body.entries,
    req.body.mode
  );
  sendSuccess(res, result, 201);
}
