import crypto from 'node:crypto';
import type { LocationEntity } from '../../shared/types/database.ts';
import type { CreateLocationInput, UpdateLocationInput } from '../../shared/types/project.ts';
import { withTransaction } from '../db/connection.ts';
import { AppError } from '../middleware/errorHandler.ts';
import { locationRepository } from '../repositories/locationRepository.ts';
import { projectRepository } from '../repositories/projectRepository.ts';
import { assetService } from './assetService.ts';

export class LocationService {
  public listByProject(projectId: string): LocationEntity[] {
    const project = projectRepository.findById(projectId);
    if (!project) {
      throw new AppError(404, 'PROJECT_NOT_FOUND', `Project '${projectId}' was not found.`);
    }
    return locationRepository.findByProjectId(projectId);
  }

  public createLocation(projectId: string, input: CreateLocationInput): LocationEntity {
    return withTransaction((db) => {
      const project = projectRepository.findById(projectId, db);
      if (!project) {
        throw new AppError(404, 'PROJECT_NOT_FOUND', `Project '${projectId}' was not found.`);
      }

      const now = new Date().toISOString();
      const entity: LocationEntity = {
        id: crypto.randomUUID(),
        project_id: projectId,
        name: input.name.trim(),
        original_name: (input.original_name ?? '').trim(),
        alternative_names: (input.alternative_names ?? '').trim(),
        description: (input.description ?? '').trim(),
        translation_rules: (input.translation_rules ?? '').trim(),
        notes: (input.notes ?? '').trim(),
        reference_asset_id: null,
        created_at: now,
        updated_at: now,
      };

      const created = locationRepository.create(entity, db);
      projectRepository.update(projectId, {}, db);
      return created;
    });
  }

  public updateLocation(
    projectId: string,
    locationId: string,
    input: UpdateLocationInput
  ): LocationEntity {
    return withTransaction((db) => {
      const existing = locationRepository.findById(locationId, db);
      if (!existing || existing.project_id !== projectId) {
        throw new AppError(404, 'LOCATION_NOT_FOUND', `Location '${locationId}' was not found.`);
      }

      const updated = locationRepository.update(
        locationId,
        {
          ...input,
          name: input.name !== undefined ? input.name.trim() : undefined,
        },
        db
      );
      if (!updated) {
        throw new AppError(404, 'LOCATION_NOT_FOUND', `Location '${locationId}' was not found.`);
      }
      projectRepository.update(projectId, {}, db);
      return updated;
    });
  }

  public uploadReferenceImage(
    projectId: string,
    locationId: string,
    file: { originalname: string; mimetype: string; buffer: Buffer }
  ): LocationEntity {
    return withTransaction((db) => {
      const existing = locationRepository.findById(locationId, db);
      if (!existing || existing.project_id !== projectId) {
        throw new AppError(404, 'LOCATION_NOT_FOUND', `Location '${locationId}' was not found.`);
      }

      const previousAssetId = existing.reference_asset_id;
      const asset = assetService.saveImageAsset(
        {
          projectId,
          assetType: 'reference_image',
          originalName: file.originalname,
          mimeType: file.mimetype,
          buffer: file.buffer,
          subFolder: 'locations',
        },
        db
      );

      const updated = locationRepository.update(locationId, { reference_asset_id: asset.id }, db);
      if (previousAssetId) {
        assetService.deleteAsset(previousAssetId, db);
      }
      projectRepository.update(projectId, {}, db);
      return updated!;
    });
  }

  public deleteLocation(projectId: string, locationId: string): { deletedId: string } {
    return withTransaction((db) => {
      const existing = locationRepository.findById(locationId, db);
      if (!existing || existing.project_id !== projectId) {
        throw new AppError(404, 'LOCATION_NOT_FOUND', `Location '${locationId}' was not found.`);
      }
      const assetId = existing.reference_asset_id;
      locationRepository.delete(locationId, db);
      if (assetId) {
        assetService.deleteAsset(assetId, db);
      }
      projectRepository.update(projectId, {}, db);
      return { deletedId: locationId };
    });
  }
}

export const locationService = new LocationService();
