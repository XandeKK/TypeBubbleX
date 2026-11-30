import type { NextFunction, Request, Response } from 'express';
import type {
  ExportImageFormat,
  PageMergeConfig,
  SplitCutLine,
} from '../../shared/types/phase6.ts';
import { AppError } from '../middleware/errorHandler.ts';
import { exportService } from '../services/exportService.ts';
import { imageWorkflowService } from '../services/imageWorkflowService.ts';
import { sendSuccess } from '../utils/apiResponse.ts';

function parseBoolParam(val: unknown): boolean {
  return val === true || val === 'true' || val === '1';
}

function parseOptionalNumber(val: unknown): number | undefined {
  if (val === undefined || val === null || val === '') return undefined;
  const num = Number(val);
  return Number.isFinite(num) ? num : undefined;
}

// =============================================================================
// LONG PAGE SPLITTER
// =============================================================================

export function listChapterSplits(req: Request, res: Response): void {
  const splits = imageWorkflowService.listSplits(
    String(req.params.projectId),
    String(req.params.chapterId)
  );
  sendSuccess(res, splits);
}

export function getChapterSplit(req: Request, res: Response): void {
  const split = imageWorkflowService.getSplit(
    String(req.params.projectId),
    String(req.params.chapterId),
    String(req.params.splitId)
  );
  sendSuccess(res, split);
}

export async function createChapterSplitFromAsset(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const split = await imageWorkflowService.createSplitFromAsset(
      String(req.params.projectId),
      String(req.params.chapterId),
      req.body
    );
    sendSuccess(res, split, 201);
  } catch (err) {
    next(err);
  }
}

export async function createChapterStitchSplit(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const split = await imageWorkflowService.stitchPagesAndCreateSplit(
      String(req.params.projectId),
      String(req.params.chapterId),
      req.body
    );
    sendSuccess(res, split, 201);
  } catch (err) {
    next(err);
  }
}

export async function restitchChapterSplit(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const split = await imageWorkflowService.restitchSplit(
      String(req.params.projectId),
      String(req.params.chapterId),
      String(req.params.splitId),
      req.body
    );
    sendSuccess(res, split);
  } catch (err) {
    next(err);
  }
}

export async function createChapterSplitFromUpload(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    if (!req.file) {
      throw new AppError(400, 'MISSING_FILE', 'A long image file is required for splitting.');
    }
    const targetH = parseOptionalNumber(req.body?.target_page_height);
    const finalHRaw = req.body?.final_page_height;
    const finalH =
      finalHRaw === undefined || finalHRaw === null || finalHRaw === '' || finalHRaw === 'null'
        ? null
        : Number(finalHRaw);
    const split = await imageWorkflowService.createSplitFromUpload(
      String(req.params.projectId),
      String(req.params.chapterId),
      req.file,
      {
        name: typeof req.body?.name === 'string' ? req.body.name : undefined,
        target_page_height: targetH,
        final_page_height: Number.isFinite(finalH as number) ? (finalH as number) : null,
        adaptive_spacing:
          req.body?.adaptive_spacing !== undefined
            ? parseBoolParam(req.body.adaptive_spacing)
            : true,
      }
    );
    sendSuccess(res, split, 201);
  } catch (err) {
    next(err);
  }
}

export function updateChapterSplit(req: Request, res: Response): void {
  const split = imageWorkflowService.updateSplit(
    String(req.params.projectId),
    String(req.params.chapterId),
    String(req.params.splitId),
    req.body
  );
  sendSuccess(res, split);
}

export function deleteChapterSplit(req: Request, res: Response): void {
  const result = imageWorkflowService.deleteSplit(
    String(req.params.projectId),
    String(req.params.chapterId),
    String(req.params.splitId)
  );
  sendSuccess(res, result);
}

export async function streamSplitOverviewImage(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const maxWidth = parseOptionalNumber(req.query.maxWidth) ?? 200;
    const { buffer, mimeType } = await imageWorkflowService.getSplitOverviewImage(
      String(req.params.projectId),
      String(req.params.chapterId),
      String(req.params.splitId),
      maxWidth
    );
    res.setHeader('Content-Type', mimeType);
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.send(buffer);
  } catch (err) {
    next(err);
  }
}

export async function streamSplitWorkspaceSlice(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const top = parseOptionalNumber(req.query.top) ?? 0;
    const height = parseOptionalNumber(req.query.height) ?? 1200;
    const maxWidth = parseOptionalNumber(req.query.maxWidth);
    const result = await imageWorkflowService.getSplitWorkspaceSlice(
      String(req.params.projectId),
      String(req.params.chapterId),
      String(req.params.splitId),
      { top, height, maxWidth }
    );
    res.setHeader('Content-Type', result.mimeType);
    res.setHeader('X-Slice-Top', String(result.top));
    res.setHeader('X-Slice-Height', String(result.height));
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.send(result.buffer);
  } catch (err) {
    next(err);
  }
}

export async function streamCutInspectionSlice(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const y = parseOptionalNumber(req.query.y);
    if (y === undefined) {
      throw new AppError(400, 'MISSING_CUT_Y', 'Query parameter y is required.');
    }
    const radius = parseOptionalNumber(req.query.radius);
    const maxWidth = parseOptionalNumber(req.query.maxWidth);
    const result = await imageWorkflowService.getCutInspectionSlice(
      String(req.params.projectId),
      String(req.params.chapterId),
      String(req.params.splitId),
      { y, radius, maxWidth }
    );
    res.setHeader('Content-Type', result.mimeType);
    res.setHeader('X-Extract-Top', String(result.extractTop));
    res.setHeader('X-Extract-Height', String(result.extractHeight));
    res.setHeader('X-Cut-Y', String(result.cutY));
    res.setHeader('Cache-Control', 'no-store');
    res.send(result.buffer);
  } catch (err) {
    next(err);
  }
}

export async function streamSplitSegmentPreview(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const yStart = parseOptionalNumber(req.query.yStart) ?? 0;
    const yEnd = parseOptionalNumber(req.query.yEnd) ?? 1000;
    const maxWidth = parseOptionalNumber(req.query.maxWidth);
    const result = await imageWorkflowService.getSplitSegmentPreview(
      String(req.params.projectId),
      String(req.params.chapterId),
      String(req.params.splitId),
      { yStart, yEnd, maxWidth }
    );
    res.setHeader('Content-Type', result.mimeType);
    res.setHeader('Cache-Control', 'no-store');
    res.send(result.buffer);
  } catch (err) {
    next(err);
  }
}

export async function executeChapterSplit(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const cuts = (req.body.cuts ?? []) as SplitCutLine[];
    const result = await imageWorkflowService.executeSplit(
      String(req.params.projectId),
      String(req.params.chapterId),
      String(req.params.splitId),
      {
        cuts,
        segment_order: req.body.segment_order,
        target_page_height: req.body.target_page_height,
        final_page_height: req.body.final_page_height,
        adaptive_spacing: req.body.adaptive_spacing,
        placementMode: req.body.placementMode,
        replacePreviousOutputs: req.body.replacePreviousOutputs,
        deleteOriginalAssets: req.body.deleteOriginalAssets,
      }
    );
    sendSuccess(res, result, 201);
  } catch (err) {
    next(err);
  }
}

// =============================================================================
// PAGE MERGING
// =============================================================================

export function listChapterMerges(req: Request, res: Response): void {
  const merges = imageWorkflowService.listMerges(
    String(req.params.projectId),
    String(req.params.chapterId)
  );
  sendSuccess(res, merges);
}

export async function previewPageMerge(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const preview = await imageWorkflowService.previewMerge(
      String(req.params.projectId),
      String(req.params.chapterId),
      req.body as PageMergeConfig
    );
    sendSuccess(res, preview);
  } catch (err) {
    next(err);
  }
}

export async function executePageMerge(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const result = await imageWorkflowService.executeMerge(
      String(req.params.projectId),
      String(req.params.chapterId),
      req.body as PageMergeConfig
    );
    sendSuccess(res, result, 201);
  } catch (err) {
    next(err);
  }
}

// =============================================================================
// EXPORT
// =============================================================================

export async function saveRenderedPageExport(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    if (!req.file) {
      throw new AppError(400, 'MISSING_FILE', 'Rendered export image file is required.');
    }
    const format = req.body?.format as ExportImageFormat | undefined;
    const outputSubfolder =
      typeof req.body?.outputSubfolder === 'string' ? req.body.outputSubfolder : undefined;
    const saved = await exportService.saveRenderedPageExport({
      projectId: String(req.params.projectId),
      chapterId: String(req.params.chapterId),
      pageId: String(req.params.pageId),
      file: req.file,
      outputSubfolder,
      format,
    });
    sendSuccess(res, saved, 201);
  } catch (err) {
    next(err);
  }
}

export async function exportRawPageImage(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const rendered = await exportService.renderRawPageAsset({
      projectId: String(req.params.projectId),
      chapterId: String(req.params.chapterId),
      pageId: String(req.params.pageId),
      format: req.body.format as ExportImageFormat,
      quality: Number(req.body.quality ?? 95),
      targetWidth: req.body.targetWidth,
      targetHeight: req.body.targetHeight,
      transparentBackground: req.body.transparentBackground,
      backgroundColor: req.body.backgroundColor,
      useEditedIfAvailable: req.body.useEditedIfAvailable ?? true,
    });
    res.setHeader('Content-Type', rendered.mimeType);
    res.setHeader('Content-Disposition', `attachment; filename="${rendered.fileName}"`);
    res.setHeader('X-Export-Width', String(rendered.width));
    res.setHeader('X-Export-Height', String(rendered.height));
    res.setHeader('X-Export-Filename', rendered.fileName);
    res.send(rendered.buffer);
  } catch (err) {
    next(err);
  }
}
