import type { OcrOrientationMode, TextWritingDirection } from '../../../shared/constants/domain.ts';
import type {
  CreateTextRegionInput,
  EditorSyncResult,
  PageBubblesResponse,
  Phase5ProvidersStatus,
  ProcessingJobRecord,
  ProviderAvailabilityStatus,
  TextRegionRecord,
  UpdateTextRegionAttributionInput,
  UpdateTextRegionBoundsInput,
  UpdateTextRegionSourceReviewInput,
  UpdateTextRegionTranslationInput,
} from '../../../shared/types/phase5.ts';
import { httpClient } from './httpClient.ts';

const pageBase = (projectId: string, chapterId: string, pageId: string) =>
  `/projects/${encodeURIComponent(projectId)}/chapters/${encodeURIComponent(
    chapterId
  )}/pages/${encodeURIComponent(pageId)}`;

export const phase5Api = {
  getProvidersStatus: (): Promise<Phase5ProvidersStatus> =>
    httpClient.get<Phase5ProvidersStatus>('/ai/providers/status'),

  testProviders: (
    target: 'detection' | 'ocr' | 'all' = 'all'
  ): Promise<{
    detection?: ProviderAvailabilityStatus;
    ocr?: ProviderAvailabilityStatus;
  }> => httpClient.post('/ai/providers/test', { target }),

  listRegions: (
    projectId: string,
    chapterId: string,
    pageId: string
  ): Promise<TextRegionRecord[]> =>
    httpClient.get<TextRegionRecord[]>(`${pageBase(projectId, chapterId, pageId)}/regions`),

  createRegion: (
    projectId: string,
    chapterId: string,
    pageId: string,
    input: CreateTextRegionInput
  ): Promise<TextRegionRecord> =>
    httpClient.post<TextRegionRecord>(`${pageBase(projectId, chapterId, pageId)}/regions`, input),

  updateRegionBounds: (
    projectId: string,
    chapterId: string,
    pageId: string,
    regionId: string,
    input: UpdateTextRegionBoundsInput
  ): Promise<TextRegionRecord> =>
    httpClient.patch<TextRegionRecord>(
      `${pageBase(projectId, chapterId, pageId)}/regions/${encodeURIComponent(regionId)}`,
      input
    ),

  deleteRegion: (
    projectId: string,
    chapterId: string,
    pageId: string,
    regionId: string
  ): Promise<{ deleted: boolean }> =>
    httpClient.delete<{ deleted: boolean }>(
      `${pageBase(projectId, chapterId, pageId)}/regions/${encodeURIComponent(regionId)}`
    ),

  reorderRegions: (
    projectId: string,
    chapterId: string,
    pageId: string,
    orderedRegionIds: string[]
  ): Promise<TextRegionRecord[]> =>
    httpClient.post<TextRegionRecord[]>(
      `${pageBase(projectId, chapterId, pageId)}/regions/reorder`,
      { orderedRegionIds }
    ),

  suggestReadingOrder: (
    projectId: string,
    chapterId: string,
    pageId: string
  ): Promise<TextRegionRecord[]> =>
    httpClient.post<TextRegionRecord[]>(
      `${pageBase(projectId, chapterId, pageId)}/regions/suggest-order`
    ),

  assignAttribution: (
    projectId: string,
    chapterId: string,
    pageId: string,
    regionIds: string[],
    input: UpdateTextRegionAttributionInput
  ): Promise<TextRegionRecord[]> =>
    httpClient.post<TextRegionRecord[]>(
      `${pageBase(projectId, chapterId, pageId)}/regions/attribution`,
      { regionIds, ...input }
    ),

  updateSourceReview: (
    projectId: string,
    chapterId: string,
    pageId: string,
    regionId: string,
    input: UpdateTextRegionSourceReviewInput
  ): Promise<TextRegionRecord> =>
    httpClient.patch<TextRegionRecord>(
      `${pageBase(projectId, chapterId, pageId)}/regions/${encodeURIComponent(regionId)}/source`,
      input
    ),

  reconstructLines: (
    projectId: string,
    chapterId: string,
    pageId: string,
    regionId: string,
    input?: {
      orientation_mode?: OcrOrientationMode;
      writing_direction?: TextWritingDirection;
      applyToCorrectedSource?: boolean;
    }
  ): Promise<TextRegionRecord> =>
    httpClient.post<TextRegionRecord>(
      `${pageBase(projectId, chapterId, pageId)}/regions/${encodeURIComponent(
        regionId
      )}/reconstruct`,
      input ?? {}
    ),

  updateTranslation: (
    projectId: string,
    chapterId: string,
    pageId: string,
    regionId: string,
    input: UpdateTextRegionTranslationInput
  ): Promise<TextRegionRecord> =>
    httpClient.patch<TextRegionRecord>(
      `${pageBase(projectId, chapterId, pageId)}/regions/${encodeURIComponent(
        regionId
      )}/translation`,
      input
    ),

  getCropUrl: (
    projectId: string,
    chapterId: string,
    pageId: string,
    regionId: string,
    cacheBust?: string
  ): string => {
    const base = `/api${pageBase(projectId, chapterId, pageId)}/regions/${encodeURIComponent(
      regionId
    )}/crop`;
    return cacheBust ? `${base}?v=${encodeURIComponent(cacheBust)}` : base;
  },

  listBubbles: (
    projectId: string,
    chapterId: string,
    pageId: string
  ): Promise<PageBubblesResponse> =>
    httpClient.get<PageBubblesResponse>(`${pageBase(projectId, chapterId, pageId)}/bubbles`),

  detectBubbles: (
    projectId: string,
    chapterId: string,
    pageId: string,
    forceRefresh = false
  ): Promise<PageBubblesResponse> =>
    httpClient.post<PageBubblesResponse>(
      `${pageBase(projectId, chapterId, pageId)}/bubbles/detect`,
      { forceRefresh }
    ),

  getBubbleMaskUrl: (
    projectId: string,
    chapterId: string,
    pageId: string,
    bubbleId: string,
    cacheBust?: string
  ): string => {
    const base = `/api${pageBase(projectId, chapterId, pageId)}/bubbles/${encodeURIComponent(
      bubbleId
    )}/mask`;
    return cacheBust ? `${base}?v=${encodeURIComponent(cacheBust)}` : base;
  },

  startDetection: (
    projectId: string,
    chapterId: string,
    pageId: string,
    replaceExistingAi = false
  ): Promise<ProcessingJobRecord> =>
    httpClient.post<ProcessingJobRecord>(`${pageBase(projectId, chapterId, pageId)}/detect`, {
      replaceExistingAi,
    }),

  startOcr: (
    projectId: string,
    chapterId: string,
    pageId: string,
    regionIds?: string[],
    languageOverride?: string
  ): Promise<ProcessingJobRecord> =>
    httpClient.post<ProcessingJobRecord>(`${pageBase(projectId, chapterId, pageId)}/ocr`, {
      regionIds,
      languageOverride,
    }),

  listJobs: (
    projectId: string,
    chapterId: string,
    pageId: string
  ): Promise<ProcessingJobRecord[]> =>
    httpClient.get<ProcessingJobRecord[]>(`${pageBase(projectId, chapterId, pageId)}/jobs`),

  getJob: (
    projectId: string,
    chapterId: string,
    pageId: string,
    jobId: string
  ): Promise<ProcessingJobRecord> =>
    httpClient.get<ProcessingJobRecord>(
      `${pageBase(projectId, chapterId, pageId)}/jobs/${encodeURIComponent(jobId)}`
    ),

  cancelJob: (
    projectId: string,
    chapterId: string,
    pageId: string,
    jobId: string
  ): Promise<ProcessingJobRecord> =>
    httpClient.post<ProcessingJobRecord>(
      `${pageBase(projectId, chapterId, pageId)}/jobs/${encodeURIComponent(jobId)}/cancel`
    ),

  retryJob: (
    projectId: string,
    chapterId: string,
    pageId: string,
    jobId: string
  ): Promise<ProcessingJobRecord> =>
    httpClient.post<ProcessingJobRecord>(
      `${pageBase(projectId, chapterId, pageId)}/jobs/${encodeURIComponent(jobId)}/retry`
    ),

  syncToEditor: (
    projectId: string,
    chapterId: string,
    pageId: string,
    regionIds?: string[]
  ): Promise<EditorSyncResult> =>
    httpClient.post<EditorSyncResult>(
      `${pageBase(projectId, chapterId, pageId)}/regions/sync-editor`,
      { regionIds }
    ),
};
