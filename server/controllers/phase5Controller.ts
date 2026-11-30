import type { NextFunction, Request, Response } from 'express';
import { rfDetrBubbleService } from '../services/detection/rfDetrBubbleService.ts';
import { editorSyncService } from '../services/editorSyncService.ts';
import { processingJobService } from '../services/processingJobService.ts';
import { textRegionService } from '../services/textRegionService.ts';
import { sendSuccess } from '../utils/apiResponse.ts';

function asyncRoute(
  fn: (req: Request, res: Response) => Promise<void> | void
): (req: Request, res: Response, next: NextFunction) => void {
  return (req, res, next) => {
    Promise.resolve(fn(req, res)).catch(next);
  };
}

export const getProvidersStatus = asyncRoute((_req: Request, res: Response) => {
  const status = processingJobService.getProvidersStatus();
  sendSuccess(res, status);
});

export const testProviderConfig = asyncRoute(async (req: Request, res: Response) => {
  const target = (req.body?.target as 'detection' | 'ocr' | 'all' | undefined) ?? 'all';
  const result = await processingJobService.testProviderConfiguration(target);
  sendSuccess(res, result);
});

export const listPageTextRegions = asyncRoute((req: Request, res: Response) => {
  const regions = textRegionService.listRegionsByPage(
    String(req.params.projectId),
    String(req.params.chapterId),
    String(req.params.pageId)
  );
  sendSuccess(res, regions);
});

export const createManualTextRegion = asyncRoute(async (req: Request, res: Response) => {
  const region = await textRegionService.createManualRegion(
    String(req.params.projectId),
    String(req.params.chapterId),
    String(req.params.pageId),
    req.body
  );
  sendSuccess(res, region, 201);
});

export const updateTextRegionBounds = asyncRoute(async (req: Request, res: Response) => {
  const region = await textRegionService.updateBoundsAndClass(
    String(req.params.projectId),
    String(req.params.chapterId),
    String(req.params.pageId),
    String(req.params.regionId),
    req.body
  );
  sendSuccess(res, region);
});

export const deleteTextRegion = asyncRoute((req: Request, res: Response) => {
  textRegionService.deleteRegion(
    String(req.params.projectId),
    String(req.params.chapterId),
    String(req.params.pageId),
    String(req.params.regionId)
  );
  sendSuccess(res, { deleted: true });
});

export const reorderTextRegions = asyncRoute((req: Request, res: Response) => {
  const { orderedRegionIds } = req.body as { orderedRegionIds: string[] };
  const regions = textRegionService.reorderRegions(
    String(req.params.projectId),
    String(req.params.chapterId),
    String(req.params.pageId),
    orderedRegionIds
  );
  sendSuccess(res, regions);
});

export const suggestTextRegionOrder = asyncRoute((req: Request, res: Response) => {
  const regions = textRegionService.suggestReadingOrder(
    String(req.params.projectId),
    String(req.params.chapterId),
    String(req.params.pageId)
  );
  sendSuccess(res, regions);
});

export const assignTextRegionAttribution = asyncRoute((req: Request, res: Response) => {
  const { regionIds, attribution_type, speaker_character_id, attribution_label } = req.body;
  const updated = textRegionService.assignAttribution(
    String(req.params.projectId),
    String(req.params.chapterId),
    String(req.params.pageId),
    regionIds,
    {
      attribution_type,
      speaker_character_id,
      attribution_label,
    }
  );
  sendSuccess(res, updated);
});

export const updateTextRegionSourceReview = asyncRoute((req: Request, res: Response) => {
  const updated = textRegionService.updateSourceReview(
    String(req.params.projectId),
    String(req.params.chapterId),
    String(req.params.pageId),
    String(req.params.regionId),
    req.body
  );
  sendSuccess(res, updated);
});

export const reconstructTextRegionLines = asyncRoute((req: Request, res: Response) => {
  const updated = textRegionService.reconstructRegionLines(
    String(req.params.projectId),
    String(req.params.chapterId),
    String(req.params.pageId),
    String(req.params.regionId),
    req.body
  );
  sendSuccess(res, updated);
});

export const updateTextRegionTranslation = asyncRoute((req: Request, res: Response) => {
  const updated = textRegionService.updateManualTranslation(
    String(req.params.projectId),
    String(req.params.chapterId),
    String(req.params.pageId),
    String(req.params.regionId),
    req.body
  );
  sendSuccess(res, updated);
});

export const getTextRegionCropImage = asyncRoute(async (req: Request, res: Response) => {
  const buffer = await textRegionService.getRegionCropBuffer(
    String(req.params.projectId),
    String(req.params.chapterId),
    String(req.params.pageId),
    String(req.params.regionId)
  );
  res.setHeader('Content-Type', 'image/png');
  res.setHeader('Cache-Control', 'no-store');
  res.send(buffer);
});

export const startDetectionJob = asyncRoute((req: Request, res: Response) => {
  const replaceExistingAi = Boolean(req.body?.replaceExistingAi);
  const job = processingJobService.enqueueDetectionJob(
    String(req.params.projectId),
    String(req.params.chapterId),
    String(req.params.pageId),
    { replaceExistingAi }
  );
  sendSuccess(res, job, 202);
});

export const startOcrJob = asyncRoute((req: Request, res: Response) => {
  const regionIds = Array.isArray(req.body?.regionIds)
    ? (req.body.regionIds as string[])
    : undefined;
  const languageOverride =
    typeof req.body?.languageOverride === 'string' && req.body.languageOverride.trim()
      ? req.body.languageOverride.trim()
      : undefined;
  const job = processingJobService.enqueueOcrJob(
    String(req.params.projectId),
    String(req.params.chapterId),
    String(req.params.pageId),
    regionIds,
    languageOverride
  );
  sendSuccess(res, job, 202);
});

export const listPageProcessingJobs = asyncRoute((req: Request, res: Response) => {
  const jobs = processingJobService.listJobsForPage(String(req.params.pageId));
  sendSuccess(res, jobs);
});

export const getPageProcessingJob = asyncRoute((req: Request, res: Response) => {
  const job = processingJobService.getJobById(String(req.params.pageId), String(req.params.jobId));
  sendSuccess(res, job);
});

export const cancelPageProcessingJob = asyncRoute((req: Request, res: Response) => {
  const job = processingJobService.cancelJob(String(req.params.pageId), String(req.params.jobId));
  sendSuccess(res, job);
});

export const retryPageProcessingJob = asyncRoute((req: Request, res: Response) => {
  const job = processingJobService.retryJob(
    String(req.params.projectId),
    String(req.params.chapterId),
    String(req.params.pageId),
    String(req.params.jobId)
  );
  sendSuccess(res, job, 202);
});

export const syncRegionsToPixiEditor = asyncRoute((req: Request, res: Response) => {
  const regionIds = Array.isArray(req.body?.regionIds)
    ? (req.body.regionIds as string[])
    : undefined;
  const result = editorSyncService.syncRegionsToEditor(
    String(req.params.projectId),
    String(req.params.chapterId),
    String(req.params.pageId),
    regionIds
  );
  sendSuccess(res, result);
});

export const listPageBubbles = asyncRoute(async (req: Request, res: Response) => {
  const payload = await rfDetrBubbleService.getPageBubbles(
    String(req.params.projectId),
    String(req.params.chapterId),
    String(req.params.pageId)
  );
  sendSuccess(res, payload);
});

export const detectPageBubbles = asyncRoute(async (req: Request, res: Response) => {
  const forceRefresh = Boolean(req.body?.forceRefresh);
  const payload = await rfDetrBubbleService.detectPageBubbles(
    String(req.params.projectId),
    String(req.params.chapterId),
    String(req.params.pageId),
    { forceRefresh }
  );
  sendSuccess(res, payload);
});

export const getPageBubbleMaskImage = asyncRoute((req: Request, res: Response) => {
  const { buffer, mimeType } = rfDetrBubbleService.getBubbleMaskBuffer(
    String(req.params.projectId),
    String(req.params.chapterId),
    String(req.params.pageId),
    String(req.params.bubbleId)
  );
  res.setHeader('Content-Type', mimeType);
  res.setHeader('Cache-Control', 'no-store');
  res.send(buffer);
});
