import type { Request, Response } from 'express';
import type { ProjectStorageCleanupCategory } from '../../shared/types/storage.ts';
import { AppError } from '../middleware/errorHandler.ts';
import { projectService } from '../services/projectService.ts';
import { projectStorageCleanupService } from '../services/projectStorageCleanupService.ts';
import { sendSuccess } from '../utils/apiResponse.ts';

export function listProjects(_req: Request, res: Response): void {
  const projects = projectService.listProjects();
  sendSuccess(res, projects);
}

export function getProject(req: Request, res: Response): void {
  const project = projectService.getProjectById(String(req.params.id));
  sendSuccess(res, project);
}

export function createProject(req: Request, res: Response): void {
  const created = projectService.createProject(req.body);
  sendSuccess(res, created, 201);
}

export function updateProject(req: Request, res: Response): void {
  const updated = projectService.updateProject(String(req.params.id), req.body);
  sendSuccess(res, updated);
}

export function uploadProjectCover(req: Request, res: Response): void {
  if (!req.file) {
    throw new AppError(400, 'MISSING_FILE', 'A cover image file is required.');
  }
  const updated = projectService.uploadCoverImage(String(req.params.id), req.file);
  sendSuccess(res, updated);
}

export function duplicateProject(req: Request, res: Response): void {
  const title = typeof req.body?.title === 'string' ? req.body.title : undefined;
  const duplicated = projectService.duplicateProject(String(req.params.id), title);
  sendSuccess(res, duplicated, 201);
}

export function deleteProject(req: Request, res: Response): void {
  const result = projectService.deleteProject(String(req.params.id));
  sendSuccess(res, result);
}

export function getProjectStorageSummary(req: Request, res: Response): void {
  const summary = projectStorageCleanupService.getProjectStorageSummary(String(req.params.id));
  sendSuccess(res, summary);
}

export function cleanupProjectStorage(req: Request, res: Response): void {
  const result = projectStorageCleanupService.cleanupProjectStorage(
    String(req.params.id),
    req.body.categories as ProjectStorageCleanupCategory[],
    Boolean(req.body.confirmPermanentDeletion)
  );
  sendSuccess(res, result);
}
