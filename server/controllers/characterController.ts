import type { Request, Response } from 'express';
import { AppError } from '../middleware/errorHandler.ts';
import { characterService } from '../services/characterService.ts';
import { sendSuccess } from '../utils/apiResponse.ts';

export function listCharacters(req: Request, res: Response): void {
  const items = characterService.listByProject(String(req.params.projectId));
  sendSuccess(res, items);
}

export function createCharacter(req: Request, res: Response): void {
  const created = characterService.createCharacter(String(req.params.projectId), req.body);
  sendSuccess(res, created, 201);
}

export function updateCharacter(req: Request, res: Response): void {
  const updated = characterService.updateCharacter(
    String(req.params.projectId),
    String(req.params.characterId),
    req.body
  );
  sendSuccess(res, updated);
}

export function uploadCharacterImage(req: Request, res: Response): void {
  if (!req.file) {
    throw new AppError(400, 'MISSING_FILE', 'A profile image file is required.');
  }
  const updated = characterService.uploadProfileImage(
    String(req.params.projectId),
    String(req.params.characterId),
    req.file
  );
  sendSuccess(res, updated);
}

export function deleteCharacter(req: Request, res: Response): void {
  const result = characterService.deleteCharacter(
    String(req.params.projectId),
    String(req.params.characterId)
  );
  sendSuccess(res, result);
}
