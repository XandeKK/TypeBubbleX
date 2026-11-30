import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import type { ExportImageFormat, ExportSavedFileResult } from '../../shared/types/phase6.ts';
import { env } from '../config/env.ts';
import { withTransaction } from '../db/connection.ts';
import { AppError } from '../middleware/errorHandler.ts';
import { assetRepository } from '../repositories/assetRepository.ts';
import { chapterRepository } from '../repositories/chapterRepository.ts';
import { pageRepository } from '../repositories/pageRepository.ts';
import { projectRepository } from '../repositories/projectRepository.ts';
import { fileStorageService } from './fileStorageService.ts';

function sanitizeSubfolder(input: string | undefined): string {
  if (!input) return '';
  const cleaned = input
    .split(/[\\/]+/)
    .map((seg) => seg.trim().replace(/[^a-zA-Z0-9._-]+/g, '-'))
    .filter((seg) => seg && seg !== '.' && seg !== '..')
    .join('/');
  return cleaned;
}

export class ExportService {
  public async saveRenderedPageExport(params: {
    projectId: string;
    chapterId: string;
    pageId: string;
    file: { originalname: string; mimetype: string; buffer: Buffer };
    outputSubfolder?: string;
    format?: ExportImageFormat;
  }): Promise<ExportSavedFileResult> {
    const chapter = chapterRepository.findById(params.chapterId);
    if (!chapter || chapter.project_id !== params.projectId) {
      throw new AppError(404, 'CHAPTER_NOT_FOUND', `Chapter '${params.chapterId}' was not found.`);
    }
    const page = pageRepository.findById(params.pageId);
    if (!page || page.chapter_id !== params.chapterId) {
      throw new AppError(404, 'PAGE_NOT_FOUND', `Page '${params.pageId}' was not found.`);
    }

    const meta = await sharp(params.file.buffer, { limitInputPixels: false }).metadata();
    const safeSub = sanitizeSubfolder(params.outputSubfolder);
    const exportSubdir = safeSub
      ? path.posix.join(params.chapterId, safeSub)
      : params.chapterId;

    const saved = fileStorageService.saveProjectFile(
      params.projectId,
      'export',
      params.file.originalname,
      params.file.buffer,
      exportSubdir
    );

    const now = new Date().toISOString();
    let asset: ReturnType<typeof assetRepository.create>;
    try {
      asset = withTransaction((db) => {
        const created = assetRepository.create(
          {
            id: crypto.randomUUID(),
            project_id: params.projectId,
            chapter_id: params.chapterId,
            asset_type: 'export',
            file_name: params.file.originalname,
            relative_path: saved.relativePath,
            mime_type: params.file.mimetype || 'image/png',
            size_bytes: saved.sizeBytes,
            checksum_sha256: saved.checksumSha256,
            metadata_json: JSON.stringify({
              pageId: params.pageId,
              pageNumber: page.page_number,
              width: meta.width ?? page.width,
              height: meta.height ?? page.height,
              format: params.format ?? meta.format ?? 'png',
              outputSubfolder: safeSub,
            }),
            created_at: now,
          },
          db
        );
        chapterRepository.update(params.chapterId, {}, db);
        projectRepository.update(params.projectId, {}, db);
        return created;
      });
    } catch (err) {
      fileStorageService.deleteRelativeFile(saved.relativePath);
      throw err;
    }

    return {
      assetId: asset.id,
      relativePath: asset.relative_path,
      fileName: asset.file_name,
      sizeBytes: asset.size_bytes,
      width: meta.width ?? page.width ?? 0,
      height: meta.height ?? page.height ?? 0,
    };
  }

  public async renderRawPageAsset(params: {
    projectId: string;
    chapterId: string;
    pageId: string;
    format: ExportImageFormat;
    quality: number;
    targetWidth?: number;
    targetHeight?: number;
    transparentBackground?: boolean;
    backgroundColor?: string;
    useEditedIfAvailable?: boolean;
  }): Promise<{ buffer: Buffer; mimeType: string; fileName: string; width: number; height: number }> {
    const chapter = chapterRepository.findById(params.chapterId);
    if (!chapter || chapter.project_id !== params.projectId) {
      throw new AppError(404, 'CHAPTER_NOT_FOUND', `Chapter '${params.chapterId}' was not found.`);
    }
    const page = pageRepository.findById(params.pageId);
    if (!page || page.chapter_id !== params.chapterId) {
      throw new AppError(404, 'PAGE_NOT_FOUND', `Page '${params.pageId}' was not found.`);
    }

    const assetId = params.useEditedIfAvailable
      ? (page.edited_asset_id ?? page.original_asset_id)
      : (page.original_asset_id ?? page.edited_asset_id);
    if (!assetId) {
      throw new AppError(400, 'PAGE_IMAGE_MISSING', `Page ${page.page_number} has no image asset to export.`);
    }

    const asset = assetRepository.findById(assetId);
    if (!asset) {
      throw new AppError(404, 'ASSET_NOT_FOUND', 'Page image asset not found.');
    }
    const absPath = fileStorageService.resolveSafePath(env.storageDir, asset.relative_path);
    if (!fs.existsSync(absPath)) {
      throw new AppError(404, 'ASSET_FILE_MISSING', 'Page image file missing from storage.');
    }

    let pipeline = sharp(absPath, { limitInputPixels: false, sequentialRead: true });
    const meta = await pipeline.metadata();
    let outW = meta.width ?? page.width ?? 0;
    let outH = meta.height ?? page.height ?? 0;

    if (params.targetWidth && params.targetHeight && (params.targetWidth !== outW || params.targetHeight !== outH)) {
      outW = Math.max(1, Math.round(params.targetWidth));
      outH = Math.max(1, Math.round(params.targetHeight));
      pipeline = pipeline.resize(outW, outH, { kernel: 'lanczos3', fit: 'fill' });
    }

    if (params.format === 'jpeg' || !params.transparentBackground) {
      const hex = (params.backgroundColor || '#FFFFFF').trim().replace('#', '');
      const bg = /^[0-9a-fA-F]{6}$/.test(hex)
        ? {
            r: parseInt(hex.slice(0, 2), 16),
            g: parseInt(hex.slice(2, 4), 16),
            b: parseInt(hex.slice(4, 6), 16),
          }
        : { r: 255, g: 255, b: 255 };
      if (params.format === 'jpeg') {
        pipeline = pipeline.flatten({ background: bg });
      }
    }

    const q = Math.max(1, Math.min(100, Math.round(params.quality || 95)));
    let buffer: Buffer;
    let mimeType: string;
    let ext: string;

    if (params.format === 'jpeg') {
      buffer = await pipeline.jpeg({ quality: q, chromaSubsampling: '4:4:4' }).toBuffer();
      mimeType = 'image/jpeg';
      ext = '.jpg';
    } else if (params.format === 'webp') {
      buffer = await pipeline.webp(q >= 99 ? { lossless: true } : { quality: q }).toBuffer();
      mimeType = 'image/webp';
      ext = '.webp';
    } else {
      buffer = await pipeline.png({ compressionLevel: 6 }).toBuffer();
      mimeType = 'image/png';
      ext = '.png';
    }

    const padNum = String(page.page_number).padStart(3, '0');
    return {
      buffer,
      mimeType,
      fileName: `ch${chapter.chapter_number}-page-${padNum}${ext}`,
      width: outW,
      height: outH,
    };
  }
}

export const exportService = new ExportService();
