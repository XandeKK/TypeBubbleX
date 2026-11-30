import crypto from 'node:crypto';
import fs from 'node:fs';
import type Database from 'better-sqlite3';
import type { AssetType } from '../../shared/constants/domain.ts';
import type { ProjectAssetEntity } from '../../shared/types/database.ts';
import { env } from '../config/env.ts';
import { AppError } from '../middleware/errorHandler.ts';
import { assetRepository } from '../repositories/assetRepository.ts';
import { fileStorageService } from './fileStorageService.ts';

export class AssetService {
  public saveImageAsset(
    params: {
      projectId: string;
      chapterId?: string | null;
      assetType: AssetType;
      originalName: string;
      mimeType: string;
      buffer: Buffer;
      subFolder?: string;
    },
    db?: Database.Database
  ): ProjectAssetEntity {
    const saved = fileStorageService.saveProjectFile(
      params.projectId,
      params.assetType,
      params.originalName,
      params.buffer,
      params.subFolder
    );

    const entity: ProjectAssetEntity = {
      id: crypto.randomUUID(),
      project_id: params.projectId,
      chapter_id: params.chapterId ?? null,
      asset_type: params.assetType,
      file_name: params.originalName,
      relative_path: saved.relativePath,
      mime_type: params.mimeType || 'application/octet-stream',
      size_bytes: saved.sizeBytes,
      checksum_sha256: saved.checksumSha256,
      metadata_json: '{}',
      created_at: new Date().toISOString(),
    };

    try {
      return assetRepository.create(entity, db);
    } catch (error) {
      fileStorageService.deleteRelativeFile(saved.relativePath);
      throw error;
    }
  }

  public getAssetFile(assetId: string): { asset: ProjectAssetEntity; absolutePath: string } {
    const asset = assetRepository.findById(assetId);
    if (!asset) {
      throw new AppError(404, 'ASSET_NOT_FOUND', `Asset '${assetId}' was not found.`);
    }

    const absolutePath = fileStorageService.resolveSafePath(env.storageDir, asset.relative_path);
    if (!fs.existsSync(absolutePath)) {
      throw new AppError(404, 'ASSET_FILE_MISSING', 'Asset file is missing from local storage.');
    }

    return { asset, absolutePath };
  }

  public deleteAsset(assetId: string, db?: Database.Database): void {
    const existing = assetRepository.findById(assetId, db);
    if (!existing) return;
    assetRepository.delete(assetId, db);
    fileStorageService.deleteRelativeFile(existing.relative_path);
  }
}

export const assetService = new AssetService();
