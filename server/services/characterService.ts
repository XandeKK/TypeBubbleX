import crypto from 'node:crypto';
import type { CharacterEntity } from '../../shared/types/database.ts';
import type { CreateCharacterInput, UpdateCharacterInput } from '../../shared/types/project.ts';
import { withTransaction } from '../db/connection.ts';
import { AppError } from '../middleware/errorHandler.ts';
import { characterRepository } from '../repositories/characterRepository.ts';
import { projectRepository } from '../repositories/projectRepository.ts';
import { assetService } from './assetService.ts';

export class CharacterService {
  public listByProject(projectId: string): CharacterEntity[] {
    const project = projectRepository.findById(projectId);
    if (!project) {
      throw new AppError(404, 'PROJECT_NOT_FOUND', `Project '${projectId}' was not found.`);
    }
    return characterRepository.findByProjectId(projectId);
  }

  public createCharacter(projectId: string, input: CreateCharacterInput): CharacterEntity {
    return withTransaction((db) => {
      const project = projectRepository.findById(projectId, db);
      if (!project) {
        throw new AppError(404, 'PROJECT_NOT_FOUND', `Project '${projectId}' was not found.`);
      }

      const now = new Date().toISOString();
      const entity: CharacterEntity = {
        id: crypto.randomUUID(),
        project_id: projectId,
        name: input.name.trim(),
        original_name: (input.original_name ?? '').trim(),
        aliases: (input.aliases ?? '').trim(),
        gender: (input.gender ?? '').trim(),
        pronouns: (input.pronouns ?? '').trim(),
        role: (input.role ?? '').trim(),
        description: (input.description ?? '').trim(),
        speech_style: (input.speech_style ?? '').trim(),
        translation_preferences: (input.translation_preferences ?? '').trim(),
        notes: (input.notes ?? '').trim(),
        reference_asset_id: null,
        created_at: now,
        updated_at: now,
      };

      const created = characterRepository.create(entity, db);
      projectRepository.update(projectId, {}, db);
      return created;
    });
  }

  public updateCharacter(
    projectId: string,
    characterId: string,
    input: UpdateCharacterInput
  ): CharacterEntity {
    return withTransaction((db) => {
      const existing = characterRepository.findById(characterId, db);
      if (!existing || existing.project_id !== projectId) {
        throw new AppError(404, 'CHARACTER_NOT_FOUND', `Character '${characterId}' was not found.`);
      }

      const updated = characterRepository.update(
        characterId,
        {
          ...input,
          name: input.name !== undefined ? input.name.trim() : undefined,
        },
        db
      );
      if (!updated) {
        throw new AppError(404, 'CHARACTER_NOT_FOUND', `Character '${characterId}' was not found.`);
      }
      projectRepository.update(projectId, {}, db);
      return updated;
    });
  }

  public uploadProfileImage(
    projectId: string,
    characterId: string,
    file: { originalname: string; mimetype: string; buffer: Buffer }
  ): CharacterEntity {
    return withTransaction((db) => {
      const existing = characterRepository.findById(characterId, db);
      if (!existing || existing.project_id !== projectId) {
        throw new AppError(404, 'CHARACTER_NOT_FOUND', `Character '${characterId}' was not found.`);
      }

      const previousAssetId = existing.reference_asset_id;
      const asset = assetService.saveImageAsset(
        {
          projectId,
          assetType: 'reference_image',
          originalName: file.originalname,
          mimeType: file.mimetype,
          buffer: file.buffer,
          subFolder: 'characters',
        },
        db
      );

      const updated = characterRepository.update(characterId, { reference_asset_id: asset.id }, db);
      if (previousAssetId) {
        assetService.deleteAsset(previousAssetId, db);
      }
      projectRepository.update(projectId, {}, db);
      return updated!;
    });
  }

  public deleteCharacter(projectId: string, characterId: string): { deletedId: string } {
    return withTransaction((db) => {
      const existing = characterRepository.findById(characterId, db);
      if (!existing || existing.project_id !== projectId) {
        throw new AppError(404, 'CHARACTER_NOT_FOUND', `Character '${characterId}' was not found.`);
      }
      const assetId = existing.reference_asset_id;
      characterRepository.delete(characterId, db);
      if (assetId) {
        assetService.deleteAsset(assetId, db);
      }
      projectRepository.update(projectId, {}, db);
      return { deletedId: characterId };
    });
  }
}

export const characterService = new CharacterService();
