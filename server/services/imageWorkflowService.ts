import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import sharp, { type OverlayOptions, type Sharp } from 'sharp';
import type { ProjectAssetEntity } from '../../shared/types/database.ts';
import type {
  CreateLongPageSplitInput,
  CreateStitchSplitInput,
  DeletedOriginalAssetsSummary,
  ExecuteLongPageSplitInput,
  LongPageSplitRecord,
  PageMergeConfig,
  PageMergePreviewResult,
  PageMergeRecord,
  SequencePlacementMode,
  SplitOutputPageRef,
  StitchAlignment,
  StitchConfig,
  StitchSourceLayoutRef,
  StitchWidthPolicy,
  UpdateLongPageSplitInput,
} from '../../shared/types/phase6.ts';
import type { PageDetail } from '../../shared/types/project.ts';
import {
  computeSplitSegments,
  generateAutomaticCuts,
  normalizeCutLines,
} from '../../shared/utils/splitCuts.ts';
import { env } from '../config/env.ts';
import { withTransaction } from '../db/connection.ts';
import { AppError } from '../middleware/errorHandler.ts';
import { assetRepository } from '../repositories/assetRepository.ts';
import { chapterRepository } from '../repositories/chapterRepository.ts';
import { pageRepository } from '../repositories/pageRepository.ts';
import { phase6Repository } from '../repositories/phase6Repository.ts';
import { projectRepository } from '../repositories/projectRepository.ts';
import { assetReferenceAuditService } from './assetReferenceAuditService.ts';
import { assetService } from './assetService.ts';
import { fileStorageService } from './fileStorageService.ts';

function openSharp(input: string | Buffer): Sharp {
  return sharp(input, {
    limitInputPixels: false,
    sequentialRead: true,
  });
}

function parseHexRgba(hex: string, transparent: boolean): { r: number; g: number; b: number; alpha: number } {
  if (transparent) {
    return { r: 0, g: 0, b: 0, alpha: 0 };
  }
  const clean = hex.trim().replace('#', '');
  if (/^[0-9a-fA-F]{6}$/.test(clean)) {
    return {
      r: parseInt(clean.slice(0, 2), 16),
      g: parseInt(clean.slice(2, 4), 16),
      b: parseInt(clean.slice(4, 6), 16),
      alpha: 1,
    };
  }
  return { r: 0, g: 0, b: 0, alpha: 1 };
}

function resolveOutputFormatSpec(sourceFormat: string | undefined): {
  format: 'png' | 'jpeg' | 'webp';
  ext: string;
  mimeType: string;
} {
  const f = (sourceFormat || 'png').toLowerCase();
  if (f === 'jpeg' || f === 'jpg') {
    return { format: 'jpeg', ext: '.jpg', mimeType: 'image/jpeg' };
  }
  if (f === 'webp') {
    return { format: 'webp', ext: '.webp', mimeType: 'image/webp' };
  }
  return { format: 'png', ext: '.png', mimeType: 'image/png' };
}

async function encodeSharpInFormat(
  pipeline: Sharp,
  format: 'png' | 'jpeg' | 'webp',
  quality = 100
): Promise<Buffer> {
  if (format === 'jpeg') {
    return pipeline
      .jpeg({
        quality: Math.max(1, Math.min(100, quality)),
        chromaSubsampling: '4:4:4',
      })
      .toBuffer();
  }
  if (format === 'webp') {
    if (quality >= 99) {
      return pipeline.webp({ lossless: true, effort: 4 }).toBuffer();
    }
    return pipeline.webp({ quality: Math.max(1, Math.min(100, quality)), effort: 4 }).toBuffer();
  }
  return pipeline.png({ compressionLevel: 6, adaptiveFiltering: true }).toBuffer();
}

export class ImageWorkflowService {
  private ensureChapter(projectId: string, chapterId: string) {
    const chapter = chapterRepository.findById(chapterId);
    if (!chapter || chapter.project_id !== projectId) {
      throw new AppError(404, 'CHAPTER_NOT_FOUND', `Chapter '${chapterId}' was not found.`);
    }
    return chapter;
  }

  private resolveAssetAbsolutePath(assetId: string, projectId: string): {
    asset: ProjectAssetEntity;
    absolutePath: string;
  } {
    const asset = assetRepository.findById(assetId);
    if (!asset || (asset.project_id && asset.project_id !== projectId)) {
      throw new AppError(404, 'ASSET_NOT_FOUND', `Asset '${assetId}' was not found.`);
    }
    const absolutePath = fileStorageService.resolveSafePath(env.storageDir, asset.relative_path);
    if (!fs.existsSync(absolutePath)) {
      throw new AppError(404, 'ASSET_FILE_MISSING', 'Source image file is missing from storage.');
    }
    return { asset, absolutePath };
  }

  // ===========================================================================
  // LONG PAGE SPLITTER
  // ===========================================================================

  public listSplits(projectId: string, chapterId: string): LongPageSplitRecord[] {
    this.ensureChapter(projectId, chapterId);
    return phase6Repository.listSplitsByChapter(chapterId);
  }

  public getSplit(projectId: string, chapterId: string, splitId: string): LongPageSplitRecord {
    this.ensureChapter(projectId, chapterId);
    const split = phase6Repository.findSplitById(splitId);
    if (!split || split.chapter_id !== chapterId || split.project_id !== projectId) {
      throw new AppError(404, 'SPLIT_NOT_FOUND', `Long page split '${splitId}' was not found.`);
    }
    return split;
  }

  private async buildStitchedVerticalStrip(
    projectId: string,
    chapterId: string,
    config: StitchConfig
  ): Promise<{
    stitchedAsset: ProjectAssetEntity;
    width: number;
    height: number;
    stitchSources: StitchSourceLayoutRef[];
  }> {
    if (!config.pageIds || config.pageIds.length < 1) {
      throw new AppError(400, 'STITCH_NO_PAGES', 'Select at least 1 chapter page to stitch.');
    }

    const chapterPages = pageRepository.findByChapterId(chapterId);
    const pageMap = new Map(chapterPages.map((p) => [p.id, p]));

    const rawSources: Array<{
      pageId: string;
      pageNumber: number;
      asset: ProjectAssetEntity;
      absolutePath: string;
      origWidth: number;
      origHeight: number;
    }> = [];

    for (const pageId of config.pageIds) {
      const page = pageMap.get(pageId);
      if (!page) {
        throw new AppError(404, 'PAGE_NOT_FOUND', `Page '${pageId}' was not found in chapter.`);
      }
      const assetId = page.original_asset_id ?? page.edited_asset_id;
      if (!assetId) {
        throw new AppError(400, 'PAGE_IMAGE_MISSING', `Page ${page.page_number} has no image asset.`);
      }
      const { asset, absolutePath } = this.resolveAssetAbsolutePath(assetId, projectId);
      const meta = await openSharp(absolutePath).metadata();
      const w = meta.width ?? page.width ?? 0;
      const h = meta.height ?? page.height ?? 0;
      if (w <= 0 || h <= 0) {
        throw new AppError(
          400,
          'INVALID_IMAGE',
          `Could not read dimensions for Page ${page.page_number}.`
        );
      }
      rawSources.push({
        pageId,
        pageNumber: page.page_number,
        asset,
        absolutePath,
        origWidth: w,
        origHeight: h,
      });
    }

    const widths = rawSources.map((s) => s.origWidth);
    const minW = Math.min(...widths);
    const maxW = Math.max(...widths);
    const spacing = Math.max(0, Math.min(2000, Math.round(config.spacing || 0)));

    let targetScaleW: number | null = null;
    if (config.widthPolicy === 'fit_max') targetScaleW = maxW;
    else if (config.widthPolicy === 'fit_min') targetScaleW = minW;
    else if (config.widthPolicy === 'custom' && config.customWidth && config.customWidth >= 64) {
      targetScaleW = Math.round(config.customWidth);
    }

    const scaledSources = rawSources.map((src) => {
      if (targetScaleW === null || src.origWidth === targetScaleW) {
        return {
          ...src,
          scaledWidth: src.origWidth,
          scaledHeight: src.origHeight,
        };
      }
      const ratio = targetScaleW / src.origWidth;
      return {
        ...src,
        scaledWidth: targetScaleW,
        scaledHeight: Math.max(1, Math.round(src.origHeight * ratio)),
      };
    });

    const canvasWidth =
      targetScaleW !== null ? targetScaleW : Math.max(...scaledSources.map((s) => s.scaledWidth));
    const canvasHeight =
      scaledSources.reduce((acc, s) => acc + s.scaledHeight, 0) +
      spacing * Math.max(0, scaledSources.length - 1);

    let yCursor = 0;
    const stitchSources: StitchSourceLayoutRef[] = [];
    const compositeInputs: OverlayOptions[] = [];

    for (const src of scaledSources) {
      let xOffset = 0;
      if (config.alignment === 'center') {
        xOffset = Math.round((canvasWidth - src.scaledWidth) / 2);
      } else if (config.alignment === 'right') {
        xOffset = canvasWidth - src.scaledWidth;
      }

      if (src.scaledWidth === src.origWidth && src.scaledHeight === src.origHeight) {
        // Stream directly from disk when unscaled to avoid duplicate buffers in heap
        compositeInputs.push({ input: src.absolutePath, left: xOffset, top: yCursor });
      } else {
        const resizedBuf = await openSharp(src.absolutePath)
          .resize(src.scaledWidth, src.scaledHeight, { kernel: 'lanczos3', fit: 'fill' })
          .png()
          .toBuffer();
        compositeInputs.push({ input: resizedBuf, left: xOffset, top: yCursor });
      }

      stitchSources.push({
        page_id: src.pageId,
        asset_id: src.asset.id,
        page_number: src.pageNumber,
        orig_width: src.origWidth,
        orig_height: src.origHeight,
        scaled_width: src.scaledWidth,
        scaled_height: src.scaledHeight,
        x_offset: xOffset,
        y_offset: yCursor,
      });

      yCursor += src.scaledHeight + spacing;
    }

    const bg = parseHexRgba(config.backgroundColor || '#000000', false);
    const stitchedBuffer = await sharp({
      create: {
        width: canvasWidth,
        height: canvasHeight,
        channels: 4,
        background: bg,
      },
      limitInputPixels: false,
    })
      .composite(compositeInputs)
      .png({ compressionLevel: 3, adaptiveFiltering: false })
      .toBuffer();

    const firstNum = rawSources[0].pageNumber;
    const lastNum = rawSources[rawSources.length - 1].pageNumber;
    const tempFileName = `stitched-ch-p${firstNum}-p${lastNum}.png`;

    const savedAsset = withTransaction((db) => {
      const asset = assetService.saveImageAsset(
        {
          projectId,
          chapterId,
          assetType: 'reference_image',
          originalName: tempFileName,
          mimeType: 'image/png',
          buffer: stitchedBuffer,
          subFolder: `long-splits/${chapterId}`,
        },
        db
      );
      db.prepare('UPDATE project_assets SET metadata_json = ? WHERE id = ?').run(
        JSON.stringify({
          generatedBy: 'stitch_for_split',
          temporary: true,
          sourcePageIds: config.pageIds,
          width: canvasWidth,
          height: canvasHeight,
        }),
        asset.id
      );
      chapterRepository.update(chapterId, {}, db);
      projectRepository.update(projectId, {}, db);
      return assetRepository.findById(asset.id, db) ?? asset;
    });

    return {
      stitchedAsset: savedAsset,
      width: canvasWidth,
      height: canvasHeight,
      stitchSources,
    };
  }

  public async stitchPagesAndCreateSplit(
    projectId: string,
    chapterId: string,
    input: CreateStitchSplitInput
  ): Promise<LongPageSplitRecord> {
    this.ensureChapter(projectId, chapterId);
    const config: StitchConfig = {
      pageIds: input.pageIds,
      spacing: Math.max(0, Math.min(2000, Math.round(input.spacing ?? 0))),
      alignment: (input.alignment ?? 'center') as StitchAlignment,
      widthPolicy: (input.widthPolicy ?? 'native_max') as StitchWidthPolicy,
      customWidth: input.customWidth ?? null,
      backgroundColor: input.backgroundColor ?? '#000000',
    };

    const { stitchedAsset, width, height, stitchSources } = await this.buildStitchedVerticalStrip(
      projectId,
      chapterId,
      config
    );

    const firstNum = stitchSources[0]?.page_number ?? 1;
    const lastNum = stitchSources[stitchSources.length - 1]?.page_number ?? stitchSources.length;
    const defaultName =
      input.name?.trim() ||
      (stitchSources.length === 1
        ? `Split Page ${firstNum}`
        : `Stitch & Split (P${firstNum}-P${lastNum})`);

    return this.createSplitRecord(projectId, chapterId, {
      operationMode: 'stitch_and_split',
      sourceAssetId: stitchedAsset.id,
      fileName: stitchedAsset.file_name,
      sourcePageIds: config.pageIds,
      stitchConfig: config,
      placementMode: 'replace_selected',
      imageWidth: width,
      imageHeight: height,
      name: defaultName,
      targetPageHeight: input.target_page_height,
      finalPageHeight: input.final_page_height,
      adaptiveSpacing: input.adaptive_spacing,
      metadata: { stitchSources, isTemporaryStitchedAsset: true },
    });
  }

  public async restitchSplit(
    projectId: string,
    chapterId: string,
    splitId: string,
    input: CreateStitchSplitInput
  ): Promise<LongPageSplitRecord> {
    const existing = this.getSplit(projectId, chapterId, splitId);
    const config: StitchConfig = {
      pageIds: input.pageIds,
      spacing: Math.max(0, Math.min(2000, Math.round(input.spacing ?? 0))),
      alignment: (input.alignment ?? 'center') as StitchAlignment,
      widthPolicy: (input.widthPolicy ?? 'native_max') as StitchWidthPolicy,
      customWidth: input.customWidth ?? null,
      backgroundColor: input.backgroundColor ?? '#000000',
    };

    const { stitchedAsset, width, height, stitchSources } = await this.buildStitchedVerticalStrip(
      projectId,
      chapterId,
      config
    );

    const targetPageHeight = Math.max(
      128,
      Math.min(height, Math.round(input.target_page_height ?? existing.target_page_height ?? 1600))
    );
    const finalPageHeight =
      input.final_page_height !== undefined
        ? input.final_page_height === null
          ? null
          : Math.max(64, Math.min(height, Math.round(input.final_page_height)))
        : existing.final_page_height;
    const cuts = generateAutomaticCuts(height, targetPageHeight, finalPageHeight);
    const segments = computeSplitSegments(width, height, cuts);

    const oldTempAssetId = existing.source_asset_id;
    let shouldDeleteOldTemp = false;
    if (oldTempAssetId && oldTempAssetId !== stitchedAsset.id) {
      const oldAsset = assetRepository.findById(oldTempAssetId);
      if (oldAsset) {
        try {
          const parsedMeta = JSON.parse(oldAsset.metadata_json || '{}') as Record<string, unknown>;
          shouldDeleteOldTemp = parsedMeta.generatedBy === 'stitch_for_split';
        } catch {
          shouldDeleteOldTemp = false;
        }
      }
    }

    const updated = withTransaction((db) => {
      const next = phase6Repository.updateSplit(
        splitId,
        {
          operation_mode: 'stitch_and_split',
          source_asset_id: stitchedAsset.id,
          source_page_ids: config.pageIds,
          stitch_config: config,
          name: input.name?.trim() || existing.name,
          image_width: width,
          image_height: height,
          target_page_height: targetPageHeight,
          final_page_height: finalPageHeight,
          adaptive_spacing: input.adaptive_spacing ?? existing.adaptive_spacing,
          cuts,
          segment_order: segments.map((s) => s.segmentIndex),
          metadata: {
            ...existing.metadata,
            stitchSources,
            isTemporaryStitchedAsset: true,
          },
        },
        db
      );
      if (shouldDeleteOldTemp) {
        assetService.deleteAsset(oldTempAssetId, db);
      }
      return next!;
    });

    return updated;
  }

  public async createSplitFromUpload(
    projectId: string,
    chapterId: string,
    file: { originalname: string; mimetype: string; buffer: Buffer },
    options?: {
      name?: string;
      target_page_height?: number;
      final_page_height?: number | null;
      adaptive_spacing?: boolean;
    }
  ): Promise<LongPageSplitRecord> {
    this.ensureChapter(projectId, chapterId);

    const meta = await openSharp(file.buffer).metadata();
    const width = meta.width ?? 0;
    const height = meta.height ?? 0;
    if (width <= 0 || height <= 0) {
      throw new AppError(400, 'INVALID_IMAGE', 'Could not read image dimensions from uploaded file.');
    }

    const savedAsset = withTransaction((db) => {
      const asset = assetService.saveImageAsset(
        {
          projectId,
          chapterId,
          assetType: 'reference_image',
          originalName: file.originalname,
          mimeType: file.mimetype,
          buffer: file.buffer,
          subFolder: `long-splits/${chapterId}`,
        },
        db
      );
      chapterRepository.update(chapterId, {}, db);
      projectRepository.update(projectId, {}, db);
      return asset;
    });

    return this.createSplitRecord(projectId, chapterId, {
      operationMode: 'single_image',
      sourceAssetId: savedAsset.id,
      fileName: savedAsset.file_name,
      sourcePageIds: [],
      stitchConfig: null,
      placementMode: 'append_end',
      imageWidth: width,
      imageHeight: height,
      name: options?.name,
      targetPageHeight: options?.target_page_height,
      finalPageHeight: options?.final_page_height,
      adaptiveSpacing: options?.adaptive_spacing,
    });
  }

  public async createSplitFromAsset(
    projectId: string,
    chapterId: string,
    input: CreateLongPageSplitInput
  ): Promise<LongPageSplitRecord> {
    this.ensureChapter(projectId, chapterId);
    const { asset, absolutePath } = this.resolveAssetAbsolutePath(input.source_asset_id, projectId);
    const meta = await openSharp(absolutePath).metadata();
    const width = meta.width ?? 0;
    const height = meta.height ?? 0;
    if (width <= 0 || height <= 0) {
      throw new AppError(400, 'INVALID_IMAGE', 'Could not read image dimensions from source asset.');
    }

    const matchingPage = pageRepository
      .findByChapterId(chapterId)
      .find((p) => p.original_asset_id === asset.id || p.edited_asset_id === asset.id);

    return this.createSplitRecord(projectId, chapterId, {
      operationMode: 'single_image',
      sourceAssetId: asset.id,
      fileName: asset.file_name,
      sourcePageIds: matchingPage ? [matchingPage.id] : [],
      stitchConfig: null,
      placementMode: 'append_end',
      imageWidth: width,
      imageHeight: height,
      name: input.name,
      targetPageHeight: input.target_page_height,
      finalPageHeight: input.final_page_height,
      adaptiveSpacing: input.adaptive_spacing,
    });
  }

  private createSplitRecord(
    projectId: string,
    chapterId: string,
    params: {
      operationMode?: 'stitch_and_split' | 'single_image';
      sourceAssetId: string;
      fileName: string;
      sourcePageIds?: string[];
      stitchConfig?: StitchConfig | null;
      placementMode?: SequencePlacementMode;
      imageWidth: number;
      imageHeight: number;
      name?: string;
      targetPageHeight?: number;
      finalPageHeight?: number | null;
      adaptiveSpacing?: boolean;
      metadata?: Record<string, unknown>;
    }
  ): LongPageSplitRecord {
    const targetPageHeight = Math.max(
      128,
      Math.min(params.imageHeight, Math.round(params.targetPageHeight ?? 1600))
    );
    const finalPageHeight =
      params.finalPageHeight !== undefined && params.finalPageHeight !== null
        ? Math.max(64, Math.min(params.imageHeight, Math.round(params.finalPageHeight)))
        : null;
    const cuts = generateAutomaticCuts(params.imageHeight, targetPageHeight, finalPageHeight);
    const segments = computeSplitSegments(params.imageWidth, params.imageHeight, cuts);
    const now = new Date().toISOString();

    const record: LongPageSplitRecord = {
      id: crypto.randomUUID(),
      project_id: projectId,
      chapter_id: chapterId,
      operation_mode: params.operationMode ?? 'single_image',
      source_asset_id: params.sourceAssetId,
      source_file_name: params.fileName,
      source_page_ids: params.sourcePageIds ?? [],
      stitch_config: params.stitchConfig ?? null,
      placement_mode: params.placementMode ?? 'append_end',
      name: (params.name?.trim() || path.parse(params.fileName).name || 'Long Page Split').slice(0, 140),
      image_width: params.imageWidth,
      image_height: params.imageHeight,
      target_page_height: targetPageHeight,
      final_page_height: finalPageHeight,
      adaptive_spacing: params.adaptiveSpacing ?? true,
      cuts,
      segment_order: segments.map((s) => s.segmentIndex),
      output_pages: [],
      status: 'draft',
      metadata: params.metadata ?? {},
      created_at: now,
      updated_at: now,
    };

    return phase6Repository.createSplit(record);
  }

  public updateSplit(
    projectId: string,
    chapterId: string,
    splitId: string,
    input: UpdateLongPageSplitInput
  ): LongPageSplitRecord {
    const existing = this.getSplit(projectId, chapterId, splitId);
    const nextCuts =
      input.cuts !== undefined
        ? normalizeCutLines(input.cuts, existing.image_height)
        : existing.cuts;

    const segments = computeSplitSegments(
      existing.image_width,
      existing.image_height,
      nextCuts,
      input.segment_order ?? existing.segment_order
    );

    const updated = phase6Repository.updateSplit(splitId, {
      name: input.name !== undefined ? input.name.trim() || existing.name : undefined,
      target_page_height:
        input.target_page_height !== undefined
          ? Math.max(64, Math.round(input.target_page_height))
          : undefined,
      final_page_height:
        input.final_page_height !== undefined
          ? input.final_page_height === null
            ? null
            : Math.max(64, Math.round(input.final_page_height))
          : undefined,
      adaptive_spacing: input.adaptive_spacing,
      cuts: nextCuts,
      segment_order: segments.map((s) => s.segmentIndex),
      placement_mode: input.placement_mode,
      metadata: input.metadata,
    });

    if (!updated) {
      throw new AppError(404, 'SPLIT_NOT_FOUND', `Long page split '${splitId}' was not found.`);
    }
    return updated;
  }

  public deleteSplit(projectId: string, chapterId: string, splitId: string): { deletedId: string } {
    this.getSplit(projectId, chapterId, splitId);
    phase6Repository.deleteSplit(splitId);
    return { deletedId: splitId };
  }

  public async getSplitOverviewImage(
    projectId: string,
    chapterId: string,
    splitId: string,
    maxWidth = 200
  ): Promise<{ buffer: Buffer; mimeType: string }> {
    const split = this.getSplit(projectId, chapterId, splitId);
    const { absolutePath } = this.resolveAssetAbsolutePath(split.source_asset_id, projectId);
    const clampedW = Math.max(60, Math.min(480, Math.round(maxWidth)));
    const scaledH = Math.round((split.image_height / split.image_width) * clampedW);

    const pipeline = openSharp(absolutePath).resize({
      width: clampedW,
      height: scaledH > 14000 ? 14000 : undefined,
      fit: 'inside',
      withoutEnlargement: true,
    });
    const buffer = await pipeline.jpeg({ quality: 82 }).toBuffer();
    return { buffer, mimeType: 'image/jpeg' };
  }

  public async getSplitWorkspaceSlice(
    projectId: string,
    chapterId: string,
    splitId: string,
    params: { top: number; height: number; maxWidth?: number }
  ): Promise<{ buffer: Buffer; mimeType: string; top: number; height: number }> {
    const split = this.getSplit(projectId, chapterId, splitId);
    const { absolutePath } = this.resolveAssetAbsolutePath(split.source_asset_id, projectId);

    const safeTop = Math.max(0, Math.min(split.image_height - 1, Math.floor(params.top)));
    const safeHeight = Math.max(
      1,
      Math.min(split.image_height - safeTop, Math.ceil(params.height))
    );
    const targetMaxW = Math.max(200, Math.min(2400, Math.round(params.maxWidth ?? 1200)));

    let pipeline = openSharp(absolutePath).extract({
      left: 0,
      top: safeTop,
      width: split.image_width,
      height: safeHeight,
    });
    if (split.image_width > targetMaxW) {
      pipeline = pipeline.resize({ width: targetMaxW, withoutEnlargement: true });
    }
    const buffer = await pipeline.png({ compressionLevel: 4 }).toBuffer();
    return { buffer, mimeType: 'image/png', top: safeTop, height: safeHeight };
  }

  public async getCutInspectionSlice(
    projectId: string,
    chapterId: string,
    splitId: string,
    params: { y: number; radius?: number; maxWidth?: number }
  ): Promise<{
    buffer: Buffer;
    mimeType: string;
    extractTop: number;
    extractHeight: number;
    cutY: number;
  }> {
    const split = this.getSplit(projectId, chapterId, splitId);
    const { absolutePath } = this.resolveAssetAbsolutePath(split.source_asset_id, projectId);

    const cutY = Math.max(1, Math.min(split.image_height - 1, Math.round(params.y)));
    const radius = Math.max(60, Math.min(1200, Math.round(params.radius ?? 260)));
    const extractTop = Math.max(0, cutY - radius);
    const extractBottom = Math.min(split.image_height, cutY + radius);
    const extractHeight = Math.max(1, extractBottom - extractTop);
    const maxWidth = Math.max(240, Math.min(2400, Math.round(params.maxWidth ?? 1400)));

    let pipeline = openSharp(absolutePath).extract({
      left: 0,
      top: extractTop,
      width: split.image_width,
      height: extractHeight,
    });
    if (split.image_width > maxWidth) {
      pipeline = pipeline.resize({ width: maxWidth, withoutEnlargement: true });
    }
    const buffer = await pipeline.png({ compressionLevel: 4 }).toBuffer();
    return {
      buffer,
      mimeType: 'image/png',
      extractTop,
      extractHeight,
      cutY,
    };
  }

  public async getSplitSegmentPreview(
    projectId: string,
    chapterId: string,
    splitId: string,
    params: { yStart: number; yEnd: number; maxWidth?: number }
  ): Promise<{ buffer: Buffer; mimeType: string }> {
    const split = this.getSplit(projectId, chapterId, splitId);
    const { absolutePath } = this.resolveAssetAbsolutePath(split.source_asset_id, projectId);

    const yStart = Math.max(0, Math.min(split.image_height - 1, Math.floor(params.yStart)));
    const yEnd = Math.max(yStart + 1, Math.min(split.image_height, Math.ceil(params.yEnd)));
    const segHeight = yEnd - yStart;
    const maxWidth = Math.max(160, Math.min(1600, Math.round(params.maxWidth ?? 640)));

    let pipeline = openSharp(absolutePath).extract({
      left: 0,
      top: yStart,
      width: split.image_width,
      height: segHeight,
    });
    if (split.image_width > maxWidth) {
      pipeline = pipeline.resize({ width: maxWidth, withoutEnlargement: true });
    }
    const buffer = await pipeline.jpeg({ quality: 88 }).toBuffer();
    return { buffer, mimeType: 'image/jpeg' };
  }

  public async executeSplit(
    projectId: string,
    chapterId: string,
    splitId: string,
    input: ExecuteLongPageSplitInput
  ): Promise<{
    split: LongPageSplitRecord;
    createdPages: PageDetail[];
    allChapterPages: PageDetail[];
    deletedOriginalAssets: DeletedOriginalAssetsSummary;
  }> {
    const existingSplit = this.getSplit(projectId, chapterId, splitId);
    const { asset: sourceAsset, absolutePath } = this.resolveAssetAbsolutePath(
      existingSplit.source_asset_id,
      projectId
    );

    const deleteOriginalAssets = Boolean(input.deleteOriginalAssets);
    const placementMode: SequencePlacementMode =
      input.placementMode ??
      (deleteOriginalAssets
        ? 'replace_selected'
        : existingSplit.operation_mode === 'stitch_and_split'
          ? existingSplit.placement_mode || 'replace_selected'
          : 'append_end');

    if (deleteOriginalAssets && placementMode !== 'replace_selected') {
      throw new AppError(
        400,
        'INVALID_REPLACE_ORIGINAL_PLACEMENT',
        'Deleting original images is only allowed when replacing the selected source pages in the chapter.'
      );
    }

    // Snapshot original page asset IDs BEFORE any transaction removes old page rows.
    const originalSourceAssetIds = new Set<string>();
    if (deleteOriginalAssets) {
      for (const srcPageId of existingSplit.source_page_ids) {
        const srcPage = pageRepository.findById(srcPageId);
        if (srcPage && srcPage.chapter_id === chapterId && srcPage.original_asset_id) {
          originalSourceAssetIds.add(srcPage.original_asset_id);
        }
      }
      if (
        existingSplit.operation_mode === 'single_image' &&
        sourceAsset.asset_type === 'original_page' &&
        sourceAsset.project_id === projectId
      ) {
        originalSourceAssetIds.add(sourceAsset.id);
      }
    }

    const meta = await openSharp(absolutePath).metadata();
    const imgWidth = meta.width ?? existingSplit.image_width;
    const imgHeight = meta.height ?? existingSplit.image_height;
    const formatSpec = resolveOutputFormatSpec(meta.format);

    const normalizedCuts = normalizeCutLines(input.cuts, imgHeight);
    const orderedSegments = computeSplitSegments(
      imgWidth,
      imgHeight,
      normalizedCuts,
      input.segment_order
    );

    if (orderedSegments.length === 0) {
      throw new AppError(400, 'NO_SEGMENTS', 'No valid image segments were produced by the cutting lines.');
    }

    const baseName = path.parse(sourceAsset.file_name).name || 'split-page';
    const writtenFiles: Array<{
      relativePath: string;
      absolutePath: string;
      storedFileName: string;
      fileName: string;
      sizeBytes: number;
      checksumSha256: string;
      segmentIndex: number;
      outputOrder: number;
      yStart: number;
      yEnd: number;
      width: number;
      height: number;
    }> = [];

    try {
      // Extract and write each segment sequentially to keep memory usage bounded (O(1) slice in RAM)
      for (let i = 0; i < orderedSegments.length; i++) {
        const seg = orderedSegments[i];
        const pipeline = openSharp(absolutePath).extract({
          left: 0,
          top: seg.yStart,
          width: imgWidth,
          height: seg.height,
        });
        const sliceBuffer = await encodeSharpInFormat(pipeline, formatSpec.format, 100);
        const padNum = String(seg.outputOrder).padStart(3, '0');
        const outFileName = `${baseName}-part-${padNum}${formatSpec.ext}`;
        const saved = fileStorageService.saveProjectFile(
          projectId,
          'original_page',
          outFileName,
          sliceBuffer,
          chapterId
        );
        if (!fs.existsSync(saved.absolutePath) || fs.statSync(saved.absolutePath).size <= 0) {
          throw new AppError(
            500,
            'SPLIT_OUTPUT_VERIFICATION_FAILED',
            `Generated split file "${outFileName}" could not be verified on disk. Original files were left untouched.`
          );
        }
        writtenFiles.push({
          relativePath: saved.relativePath,
          absolutePath: saved.absolutePath,
          storedFileName: saved.storedFileName,
          fileName: outFileName,
          sizeBytes: saved.sizeBytes,
          checksumSha256: saved.checksumSha256,
          segmentIndex: seg.segmentIndex,
          outputOrder: seg.outputOrder,
          yStart: seg.yStart,
          yEnd: seg.yEnd,
          width: seg.width,
          height: seg.height,
        });
      }

      const createdPageIds: string[] = [];
      const createdAssetIds = new Set<string>();
      const oldOutputPageIdsToDelete =
        input.replacePreviousOutputs && existingSplit.output_pages.length > 0
          ? existingSplit.output_pages.map((p) => p.page_id)
          : [];

      const updatedSplit = withTransaction((db) => {
        if (oldOutputPageIdsToDelete.length > 0) {
          for (const pageId of oldOutputPageIdsToDelete) {
            const oldPage = pageRepository.findById(pageId, db);
            if (oldPage && oldPage.chapter_id === chapterId) {
              pageRepository.delete(pageId, db);
            }
          }
          const remaining = pageRepository.findByChapterId(chapterId, db);
          if (remaining.length > 0) {
            pageRepository.reorder(
              chapterId,
              remaining.map((p) => p.id),
              db
            );
          }
        }

        let nextPageNum = pageRepository.getNextPageNumber(chapterId, db);
        const now = new Date().toISOString();
        const outputRefs: SplitOutputPageRef[] = [];

        for (const item of writtenFiles) {
          const assetId = crypto.randomUUID();
          createdAssetIds.add(assetId);
          assetRepository.create(
            {
              id: assetId,
              project_id: projectId,
              chapter_id: chapterId,
              asset_type: 'original_page',
              file_name: item.fileName,
              relative_path: item.relativePath,
              mime_type: formatSpec.mimeType,
              size_bytes: item.sizeBytes,
              checksum_sha256: item.checksumSha256,
              metadata_json: JSON.stringify({
                generatedBy: 'long_page_splitter',
                operationMode: existingSplit.operation_mode,
                splitId: existingSplit.id,
                sourceAssetId: sourceAsset.id,
                sourcePageIds: existingSplit.source_page_ids,
                yStart: item.yStart,
                yEnd: item.yEnd,
              }),
              created_at: now,
            },
            db
          );

          const pageId = crypto.randomUUID();
          pageRepository.create(
            {
              id: pageId,
              chapter_id: chapterId,
              page_number: nextPageNum,
              original_asset_id: assetId,
              edited_asset_id: null,
              width: item.width,
              height: item.height,
              status: 'pending',
              created_at: now,
              updated_at: now,
            },
            db
          );

          createdPageIds.push(pageId);
          outputRefs.push({
            page_id: pageId,
            asset_id: assetId,
            page_number: nextPageNum,
            segment_index: item.segmentIndex,
            y_start: item.yStart,
            y_end: item.yEnd,
            width: item.width,
            height: item.height,
          });
          nextPageNum += 1;
        }

        // Apply chosen sequence placement (old original files are NEVER deleted inside the transaction;
        // if deleteOriginalAssets is enabled, they are safely deleted only AFTER this commit succeeds).
        pageRepository.placePagesInSequence(
          chapterId,
          createdPageIds,
          placementMode,
          existingSplit.source_page_ids,
          db
        );

        const finalPagesInTx = pageRepository.findByChapterId(chapterId, db);
        const pageNumMap = new Map(finalPagesInTx.map((p) => [p.id, p.page_number]));
        const syncedOutputRefs = outputRefs.map((ref) => ({
          ...ref,
          page_number: pageNumMap.get(ref.page_id) ?? ref.page_number,
        }));

        // In single_image mode, if the split's own source_asset_id is being permanently replaced,
        // repoint source_asset_id to the first newly created output asset so ON DELETE CASCADE
        // does not wipe the completed split record.
        const replacementSourceAssetId =
          deleteOriginalAssets &&
          originalSourceAssetIds.has(existingSplit.source_asset_id) &&
          syncedOutputRefs.length > 0
            ? syncedOutputRefs[0].asset_id
            : undefined;

        const savedSplit = phase6Repository.updateSplit(
          existingSplit.id,
          {
            ...(replacementSourceAssetId ? { source_asset_id: replacementSourceAssetId } : {}),
            target_page_height:
              input.target_page_height ?? existingSplit.target_page_height,
            final_page_height:
              input.final_page_height !== undefined
                ? input.final_page_height
                : existingSplit.final_page_height,
            adaptive_spacing:
              input.adaptive_spacing !== undefined
                ? input.adaptive_spacing
                : existingSplit.adaptive_spacing,
            placement_mode: placementMode,
            cuts: normalizedCuts,
            segment_order: orderedSegments.map((s) => s.segmentIndex),
            output_pages: syncedOutputRefs,
            status: 'completed',
          },
          db
        );

        chapterRepository.update(chapterId, {}, db);
        projectRepository.update(projectId, {}, db);

        return savedSplit!;
      });

      // ONLY AFTER all replacement files are verified on disk and the DB transaction has committed:
      const deletedOriginalAssets: DeletedOriginalAssetsSummary = {
        requested: deleteOriginalAssets,
        deletedCount: 0,
        freedBytes: 0,
        skippedReferences: [],
      };

      if (deleteOriginalAssets && originalSourceAssetIds.size > 0) {
        for (const oldAssetId of originalSourceAssetIds) {
          if (createdAssetIds.has(oldAssetId)) continue;
          const delRes = assetReferenceAuditService.safeDeleteAssetIfUnreferenced(oldAssetId, {
            ignoreSplitIds: [existingSplit.id],
          });
          if (delRes.deleted) {
            deletedOriginalAssets.deletedCount += 1;
            deletedOriginalAssets.freedBytes += delRes.freedBytes;
          } else if (delRes.reasons.length > 0) {
            deletedOriginalAssets.skippedReferences.push({
              assetId: oldAssetId,
              fileName: delRes.fileName || oldAssetId,
              reasons: delRes.reasons,
            });
          }
        }
      }

      const allChapterPages = pageRepository.findByChapterId(chapterId);
      const createdSet = new Set(createdPageIds);
      return {
        split: updatedSplit,
        createdPages: allChapterPages.filter((p) => createdSet.has(p.id)),
        allChapterPages,
        deletedOriginalAssets,
      };
    } catch (error) {
      for (const wf of writtenFiles) {
        fileStorageService.deleteRelativeFile(wf.relativePath);
      }
      throw error;
    }
  }

  // ===========================================================================
  // PAGE MERGING
  // ===========================================================================

  public listMerges(projectId: string, chapterId: string): PageMergeRecord[] {
    this.ensureChapter(projectId, chapterId);
    return phase6Repository.listMergesByChapter(chapterId);
  }

  private async prepareMergeLayout(
    projectId: string,
    chapterId: string,
    config: PageMergeConfig
  ): Promise<{
    sources: Array<{
      pageId: string;
      asset: ProjectAssetEntity;
      absolutePath: string;
      origWidth: number;
      origHeight: number;
      scaledWidth: number;
      scaledHeight: number;
      left: number;
      top: number;
    }>;
    uncroppedWidth: number;
    uncroppedHeight: number;
    cropRect: { x: number; y: number; width: number; height: number } | null;
    finalWidth: number;
    finalHeight: number;
  }> {
    this.ensureChapter(projectId, chapterId);
    if (!config.pageIds || config.pageIds.length < 2) {
      throw new AppError(400, 'MERGE_REQUIRES_MULTIPLE_PAGES', 'Select at least 2 pages to merge.');
    }

    const chapterPages = pageRepository.findByChapterId(chapterId);
    const pageMap = new Map(chapterPages.map((p) => [p.id, p]));

    const rawSources: Array<{
      pageId: string;
      asset: ProjectAssetEntity;
      absolutePath: string;
      origWidth: number;
      origHeight: number;
    }> = [];

    for (const pageId of config.pageIds) {
      const page = pageMap.get(pageId);
      if (!page) {
        throw new AppError(404, 'PAGE_NOT_FOUND', `Page '${pageId}' was not found in chapter.`);
      }
      const assetId = page.original_asset_id ?? page.edited_asset_id;
      if (!assetId) {
        throw new AppError(400, 'PAGE_IMAGE_MISSING', `Page ${page.page_number} has no image asset.`);
      }
      const { asset, absolutePath } = this.resolveAssetAbsolutePath(assetId, projectId);
      const meta = await openSharp(absolutePath).metadata();
      const w = meta.width ?? page.width ?? 0;
      const h = meta.height ?? page.height ?? 0;
      if (w <= 0 || h <= 0) {
        throw new AppError(400, 'INVALID_IMAGE', `Could not read dimensions for Page ${page.page_number}.`);
      }
      rawSources.push({
        pageId,
        asset,
        absolutePath,
        origWidth: w,
        origHeight: h,
      });
    }

    const isVertical = config.direction === 'vertical';
    const spacing = Math.max(0, Math.min(2000, Math.round(config.spacing || 0)));

    const crossAxisValues = rawSources.map((s) => (isVertical ? s.origWidth : s.origHeight));
    const minCross = Math.min(...crossAxisValues);
    const maxCross = Math.max(...crossAxisValues);

    let targetCross: number | null = null;
    if (config.scaling === 'fit_min') targetCross = minCross;
    else if (config.scaling === 'fit_max') targetCross = maxCross;
    else if (config.scaling === 'custom' && config.customTargetSize && config.customTargetSize >= 32) {
      targetCross = Math.round(config.customTargetSize);
    }

    const scaled = rawSources.map((src) => {
      if (targetCross === null) {
        return {
          ...src,
          scaledWidth: src.origWidth,
          scaledHeight: src.origHeight,
        };
      }
      const currentCross = isVertical ? src.origWidth : src.origHeight;
      if (currentCross === targetCross) {
        return {
          ...src,
          scaledWidth: src.origWidth,
          scaledHeight: src.origHeight,
        };
      }
      const ratio = targetCross / currentCross;
      return {
        ...src,
        scaledWidth: isVertical ? targetCross : Math.max(1, Math.round(src.origWidth * ratio)),
        scaledHeight: isVertical ? Math.max(1, Math.round(src.origHeight * ratio)) : targetCross,
      };
    });

    const uncroppedWidth = isVertical
      ? Math.max(...scaled.map((s) => s.scaledWidth))
      : scaled.reduce((acc, s) => acc + s.scaledWidth, 0) + spacing * (scaled.length - 1);

    const uncroppedHeight = isVertical
      ? scaled.reduce((acc, s) => acc + s.scaledHeight, 0) + spacing * (scaled.length - 1)
      : Math.max(...scaled.map((s) => s.scaledHeight));

    let cursor = 0;
    const positioned = scaled.map((src) => {
      let left = 0;
      let top = 0;
      if (isVertical) {
        top = cursor;
        cursor += src.scaledHeight + spacing;
        if (config.alignment === 'center') {
          left = Math.round((uncroppedWidth - src.scaledWidth) / 2);
        } else if (config.alignment === 'end') {
          left = uncroppedWidth - src.scaledWidth;
        }
      } else {
        left = cursor;
        cursor += src.scaledWidth + spacing;
        if (config.alignment === 'center') {
          top = Math.round((uncroppedHeight - src.scaledHeight) / 2);
        } else if (config.alignment === 'end') {
          top = uncroppedHeight - src.scaledHeight;
        }
      }
      return {
        ...src,
        left,
        top,
      };
    });

    let cropRect: { x: number; y: number; width: number; height: number } | null = null;
    if (config.crop && config.crop.width > 0 && config.crop.height > 0) {
      const cx = Math.max(0, Math.min(uncroppedWidth - 1, Math.round(config.crop.x)));
      const cy = Math.max(0, Math.min(uncroppedHeight - 1, Math.round(config.crop.y)));
      const cw = Math.max(1, Math.min(uncroppedWidth - cx, Math.round(config.crop.width)));
      const ch = Math.max(1, Math.min(uncroppedHeight - cy, Math.round(config.crop.height)));
      cropRect = { x: cx, y: cy, width: cw, height: ch };
    }

    return {
      sources: positioned,
      uncroppedWidth,
      uncroppedHeight,
      cropRect,
      finalWidth: cropRect ? cropRect.width : uncroppedWidth,
      finalHeight: cropRect ? cropRect.height : uncroppedHeight,
    };
  }

  private async renderMergedSharp(
    layout: Awaited<ReturnType<ImageWorkflowService['prepareMergeLayout']>>,
    config: PageMergeConfig,
    scaleFactor = 1
  ): Promise<Sharp> {
    const canTransparent = config.outputFormat !== 'jpeg' && Boolean(config.transparentBackground);
    const bg = parseHexRgba(config.backgroundColor || '#000000', canTransparent);

    const canvasW = Math.max(1, Math.round(layout.uncroppedWidth * scaleFactor));
    const canvasH = Math.max(1, Math.round(layout.uncroppedHeight * scaleFactor));

    const compositeInputs: OverlayOptions[] = [];
    for (const src of layout.sources) {
      const targetW = Math.max(1, Math.round(src.scaledWidth * scaleFactor));
      const targetH = Math.max(1, Math.round(src.scaledHeight * scaleFactor));
      const left = Math.max(0, Math.min(canvasW - 1, Math.round(src.left * scaleFactor)));
      const top = Math.max(0, Math.min(canvasH - 1, Math.round(src.top * scaleFactor)));

      let buf: Buffer;
      if (targetW === src.origWidth && targetH === src.origHeight) {
        buf = fs.readFileSync(src.absolutePath);
      } else {
        buf = await openSharp(src.absolutePath)
          .resize(targetW, targetH, { kernel: 'lanczos3', fit: 'fill' })
          .png()
          .toBuffer();
      }
      compositeInputs.push({ input: buf, left, top });
    }

    let canvas = sharp({
      create: {
        width: canvasW,
        height: canvasH,
        channels: 4,
        background: bg,
      },
      limitInputPixels: false,
    }).composite(compositeInputs);

    if (layout.cropRect) {
      const cx = Math.max(0, Math.min(canvasW - 1, Math.round(layout.cropRect.x * scaleFactor)));
      const cy = Math.max(0, Math.min(canvasH - 1, Math.round(layout.cropRect.y * scaleFactor)));
      const cw = Math.max(1, Math.min(canvasW - cx, Math.round(layout.cropRect.width * scaleFactor)));
      const ch = Math.max(1, Math.min(canvasH - cy, Math.round(layout.cropRect.height * scaleFactor)));
      // Materialize composite before extracting crop so Sharp processes composite -> extract cleanly
      const materialized = await canvas.png().toBuffer();
      canvas = openSharp(materialized).extract({ left: cx, top: cy, width: cw, height: ch });
    }

    return canvas;
  }

  public async previewMerge(
    projectId: string,
    chapterId: string,
    config: PageMergeConfig
  ): Promise<PageMergePreviewResult> {
    const layout = await this.prepareMergeLayout(projectId, chapterId, config);
    const maxDim = Math.max(layout.uncroppedWidth, layout.uncroppedHeight);
    const scaleFactor = maxDim > 1200 ? 1200 / maxDim : 1;

    const rendered = await this.renderMergedSharp(layout, config, scaleFactor);
    const previewBuffer = await rendered.png({ compressionLevel: 5 }).toBuffer();

    return {
      width: layout.finalWidth,
      height: layout.finalHeight,
      uncroppedWidth: layout.uncroppedWidth,
      uncroppedHeight: layout.uncroppedHeight,
      previewDataUrl: `data:image/png;base64,${previewBuffer.toString('base64')}`,
    };
  }

  public async executeMerge(
    projectId: string,
    chapterId: string,
    config: PageMergeConfig
  ): Promise<{
    merge: PageMergeRecord;
    asset: ProjectAssetEntity;
    page: PageDetail | null;
    pages: PageDetail[];
    deletedOriginalAssets: DeletedOriginalAssetsSummary;
  }> {
    const addAsPage = config.addAsChapterPage ?? true;
    const deleteOriginalAssets = Boolean(config.deleteOriginalAssets);
    const mergePlacement: SequencePlacementMode =
      config.placementMode ?? (deleteOriginalAssets ? 'replace_selected' : 'append_end');

    if (deleteOriginalAssets && (!addAsPage || mergePlacement !== 'replace_selected')) {
      throw new AppError(
        400,
        'INVALID_MERGE_REPLACE_CONFIG',
        'Deleting original images requires adding the merged output as a chapter page with placementMode "replace_selected".'
      );
    }

    const layout = await this.prepareMergeLayout(projectId, chapterId, config);
    const originalSourceAssetIds = new Set<string>(
      layout.sources.map((s) => s.asset.id)
    );

    const rendered = await this.renderMergedSharp(layout, config, 1);

    const format = config.outputFormat || 'png';
    const ext = format === 'jpeg' ? '.jpg' : format === 'webp' ? '.webp' : '.png';
    const mimeType =
      format === 'jpeg' ? 'image/jpeg' : format === 'webp' ? 'image/webp' : 'image/png';
    const quality = config.quality ?? (format === 'png' ? 100 : 98);

    const outputBuffer = await encodeSharpInFormat(rendered, format, quality);
    const baseTitle =
      (config.fileName?.trim().replace(/\.[^.]+$/, '') || `merged-${config.direction}`).slice(0, 64);
    const finalFileName = `${baseTitle}${ext}`;

    // Write and verify merged file on disk BEFORE mutating database rows
    const savedFile = fileStorageService.saveProjectFile(
      projectId,
      addAsPage ? 'original_page' : 'reference_image',
      finalFileName,
      outputBuffer,
      addAsPage ? chapterId : `merged/${chapterId}`
    );

    if (!fs.existsSync(savedFile.absolutePath) || fs.statSync(savedFile.absolutePath).size <= 0) {
      fileStorageService.deleteRelativeFile(savedFile.relativePath);
      throw new AppError(
        500,
        'MERGE_OUTPUT_VERIFICATION_FAILED',
        'Merged output image could not be verified on disk. Original files were left untouched.'
      );
    }

    let result: {
      mergeRecord: PageMergeRecord;
      asset: ProjectAssetEntity;
      createdPageId: string | null;
    };

    try {
      result = withTransaction((db) => {
        const now = new Date().toISOString();
        const asset: ProjectAssetEntity = assetRepository.create(
          {
            id: crypto.randomUUID(),
            project_id: projectId,
            chapter_id: chapterId,
            asset_type: addAsPage ? 'original_page' : 'reference_image',
            file_name: finalFileName,
            relative_path: savedFile.relativePath,
            mime_type: mimeType,
            size_bytes: savedFile.sizeBytes,
            checksum_sha256: savedFile.checksumSha256,
            metadata_json: JSON.stringify({
              generatedBy: 'page_merge',
              direction: config.direction,
              sourcePageIds: config.pageIds,
            }),
            created_at: now,
          },
          db
        );

        let createdPageId: string | null = null;

        if (addAsPage) {
          const nextPageNum = pageRepository.getNextPageNumber(chapterId, db);
          createdPageId = crypto.randomUUID();
          pageRepository.create(
            {
              id: createdPageId,
              chapter_id: chapterId,
              page_number: nextPageNum,
              original_asset_id: asset.id,
              edited_asset_id: null,
              width: layout.finalWidth,
              height: layout.finalHeight,
              status: 'pending',
              created_at: now,
              updated_at: now,
            },
            db
          );
          if (mergePlacement !== 'append_end') {
            pageRepository.placePagesInSequence(
              chapterId,
              [createdPageId],
              mergePlacement,
              config.pageIds,
              db
            );
          }
        }

        const mergeRecord = phase6Repository.createMerge(
          {
            id: crypto.randomUUID(),
            project_id: projectId,
            chapter_id: chapterId,
            direction: config.direction,
            config,
            output_asset_id: asset.id,
            output_page_id: createdPageId,
            width: layout.finalWidth,
            height: layout.finalHeight,
            created_at: now,
          },
          db
        );

        chapterRepository.update(chapterId, {}, db);
        projectRepository.update(projectId, {}, db);

        return { mergeRecord, asset, createdPageId };
      });
    } catch (error) {
      fileStorageService.deleteRelativeFile(savedFile.relativePath);
      throw error;
    }

    // ONLY AFTER merged file is saved and DB commit succeeds: delete unreferenced originals if requested
    const deletedOriginalAssets: DeletedOriginalAssetsSummary = {
      requested: deleteOriginalAssets,
      deletedCount: 0,
      freedBytes: 0,
      skippedReferences: [],
    };

    if (deleteOriginalAssets && originalSourceAssetIds.size > 0) {
      for (const oldAssetId of originalSourceAssetIds) {
        if (oldAssetId === result.asset.id) continue;
        const delRes = assetReferenceAuditService.safeDeleteAssetIfUnreferenced(oldAssetId);
        if (delRes.deleted) {
          deletedOriginalAssets.deletedCount += 1;
          deletedOriginalAssets.freedBytes += delRes.freedBytes;
        } else if (delRes.reasons.length > 0) {
          deletedOriginalAssets.skippedReferences.push({
            assetId: oldAssetId,
            fileName: delRes.fileName || oldAssetId,
            reasons: delRes.reasons,
          });
        }
      }
    }

    const pages = pageRepository.findByChapterId(chapterId);
    const createdPage = result.createdPageId
      ? (pages.find((p) => p.id === result.createdPageId) ?? null)
      : null;

    return {
      merge: result.mergeRecord,
      asset: result.asset,
      page: createdPage,
      pages,
      deletedOriginalAssets,
    };
  }
}

export const imageWorkflowService = new ImageWorkflowService();
