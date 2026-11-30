import type {
  CleaningBatchDetectionRecord,
  CleaningBatchDetectionScope,
  CleaningDetectionRecord,
  CleaningDetectionReviewStatus,
  CleaningExecutionProvider,
  CleaningInpaintStrategy,
  CleaningJobRecord,
  CleaningMaskRecord,
  CleaningMaskSourceType,
  CleaningModelStatusRecord,
  CleaningProviderConfig,
  CleaningRuntimeOverview,
  CleaningSegmentationClassSelection,
  ExternalCleanImportMappingInput,
  ExternalCleanImportResult,
  PageCleaningState,
} from '../../../shared/types/phase7a.ts';
import { httpClient } from './httpClient.ts';

export const phase7aApi = {
  getRuntimeOverview: (): Promise<CleaningRuntimeOverview> =>
    httpClient.get<CleaningRuntimeOverview>('/cleaning/runtime'),

  testRuntime: (
    configOverride?: Partial<CleaningProviderConfig>
  ): Promise<CleaningRuntimeOverview> =>
    httpClient.post<CleaningRuntimeOverview>('/cleaning/runtime/test', configOverride ?? {}),

  listModels: (): Promise<CleaningModelStatusRecord[]> =>
    httpClient.get<CleaningModelStatusRecord[]>('/cleaning/models'),

  startModelDownload: (modelId: string): Promise<CleaningModelStatusRecord> =>
    httpClient.post<CleaningModelStatusRecord>(
      `/cleaning/models/${encodeURIComponent(modelId)}/download`,
      {}
    ),

  pauseModelDownload: (modelId: string): Promise<CleaningModelStatusRecord> =>
    httpClient.post<CleaningModelStatusRecord>(
      `/cleaning/models/${encodeURIComponent(modelId)}/pause`,
      {}
    ),

  cancelModelDownload: (modelId: string): Promise<CleaningModelStatusRecord> =>
    httpClient.post<CleaningModelStatusRecord>(
      `/cleaning/models/${encodeURIComponent(modelId)}/cancel`,
      {}
    ),

  validateModel: (modelId: string): Promise<CleaningModelStatusRecord> =>
    httpClient.post<CleaningModelStatusRecord>(
      `/cleaning/models/${encodeURIComponent(modelId)}/validate`,
      {}
    ),

  removeModel: (modelId: string): Promise<CleaningModelStatusRecord> =>
    httpClient.delete<CleaningModelStatusRecord>(
      `/cleaning/models/${encodeURIComponent(modelId)}`
    ),

  getPageCleaningState: (
    projectId: string,
    chapterId: string,
    pageId: string
  ): Promise<PageCleaningState> =>
    httpClient.get<PageCleaningState>(
      `/projects/${encodeURIComponent(projectId)}/chapters/${encodeURIComponent(chapterId)}/pages/${encodeURIComponent(pageId)}/cleaning`
    ),

  toggleDetectionIncluded: (
    projectId: string,
    chapterId: string,
    pageId: string,
    detectionId: string,
    includedInMask: boolean,
    reviewStatus?: CleaningDetectionReviewStatus
  ): Promise<CleaningDetectionRecord> =>
    httpClient.patch<CleaningDetectionRecord>(
      `/projects/${encodeURIComponent(projectId)}/chapters/${encodeURIComponent(chapterId)}/pages/${encodeURIComponent(pageId)}/cleaning/detections/${encodeURIComponent(detectionId)}`,
      reviewStatus !== undefined
        ? { included_in_mask: includedInMask, review_status: reviewStatus }
        : { included_in_mask: includedInMask }
    ),

  reviewDetection: (
    projectId: string,
    chapterId: string,
    pageId: string,
    detectionId: string,
    options: {
      review_status: CleaningDetectionReviewStatus;
      included_in_mask?: boolean;
      enabledClasses?: CleaningSegmentationClassSelection;
      maskExpansionPx?: number;
      mergeNearbyPx?: number;
    }
  ): Promise<{ detection: CleaningDetectionRecord; state: PageCleaningState }> =>
    httpClient.post<{ detection: CleaningDetectionRecord; state: PageCleaningState }>(
      `/projects/${encodeURIComponent(projectId)}/chapters/${encodeURIComponent(chapterId)}/pages/${encodeURIComponent(pageId)}/cleaning/detections/${encodeURIComponent(detectionId)}/review`,
      options
    ),

  approveAllDetections: (
    projectId: string,
    chapterId: string,
    pageId: string
  ): Promise<{ approvedCount: number; state: PageCleaningState }> =>
    httpClient.post<{ approvedCount: number; state: PageCleaningState }>(
      `/projects/${encodeURIComponent(projectId)}/chapters/${encodeURIComponent(chapterId)}/pages/${encodeURIComponent(pageId)}/cleaning/detections/approve-all`,
      {}
    ),

  savePageMask: (
    projectId: string,
    chapterId: string,
    pageId: string,
    file: Blob | File,
    sourceType?: CleaningMaskSourceType,
    manualDeltaFile?: Blob | File | null
  ): Promise<CleaningMaskRecord> => {
    const formData = new FormData();
    formData.append('file', file, file instanceof File ? file.name : 'cleaning-mask.png');
    if (manualDeltaFile) {
      formData.append(
        'manualDelta',
        manualDeltaFile,
        manualDeltaFile instanceof File ? manualDeltaFile.name : 'cleaning-manual-delta.png'
      );
    }
    if (sourceType) {
      formData.append('sourceType', sourceType);
    }
    return httpClient.postForm<CleaningMaskRecord>(
      `/projects/${encodeURIComponent(projectId)}/chapters/${encodeURIComponent(chapterId)}/pages/${encodeURIComponent(pageId)}/cleaning/mask`,
      formData
    );
  },

  clearPageMask: (
    projectId: string,
    chapterId: string,
    pageId: string
  ): Promise<PageCleaningState> =>
    httpClient.delete<PageCleaningState>(
      `/projects/${encodeURIComponent(projectId)}/chapters/${encodeURIComponent(chapterId)}/pages/${encodeURIComponent(pageId)}/cleaning/mask`
    ),

  rebuildPageMask: (
    projectId: string,
    chapterId: string,
    pageId: string,
    options?: {
      maskExpansionPx?: number;
      mergeNearbyPx?: number;
      enabledClasses?: CleaningSegmentationClassSelection;
      activateClassGroups?: Array<keyof CleaningSegmentationClassSelection>;
      selectedDetectionIds?: string[];
      persistSettings?: boolean;
    }
  ): Promise<{
    state: PageCleaningState;
    usedSegmentationMaskCount: number;
    usedBoxFallbackCount: number;
    includedCount: number;
    warnings: string[];
  }> =>
    httpClient.post(
      `/projects/${encodeURIComponent(projectId)}/chapters/${encodeURIComponent(chapterId)}/pages/${encodeURIComponent(pageId)}/cleaning/mask/rebuild`,
      options ?? {}
    ),

  startDetectionJob: (
    projectId: string,
    chapterId: string,
    pageId: string,
    options?: {
      modelId?: string;
      confidenceThreshold?: number;
      iouThreshold?: number;
      executionProvider?: CleaningExecutionProvider;
      enabledClasses?: CleaningSegmentationClassSelection;
      maskExpansionPx?: number;
      autoGenerateMask?: boolean;
    }
  ): Promise<CleaningJobRecord> =>
    httpClient.post<CleaningJobRecord>(
      `/projects/${encodeURIComponent(projectId)}/chapters/${encodeURIComponent(chapterId)}/pages/${encodeURIComponent(pageId)}/cleaning/jobs/detect`,
      options ?? {}
    ),

  startMaskGenerationJob: (
    projectId: string,
    chapterId: string,
    pageId: string,
    options?: {
      modelId?: string;
      maskExpansionPx?: number;
      mergeNearbyPx?: number;
      enabledClasses?: CleaningSegmentationClassSelection;
      selectedDetectionIds?: string[];
      runDetectionIfEmpty?: boolean;
    }
  ): Promise<CleaningJobRecord> =>
    httpClient.post<CleaningJobRecord>(
      `/projects/${encodeURIComponent(projectId)}/chapters/${encodeURIComponent(chapterId)}/pages/${encodeURIComponent(pageId)}/cleaning/jobs/generate-mask`,
      options ?? {}
    ),

  startInpaintingJob: (
    projectId: string,
    chapterId: string,
    pageId: string,
    options?: {
      maskId?: string;
      strategy?: CleaningInpaintStrategy;
      modelId?: string;
      executionProvider?: CleaningExecutionProvider;
      tileSize?: number;
      tileOverlap?: number;
      flatFillVarianceThreshold?: number;
    }
  ): Promise<CleaningJobRecord> =>
    httpClient.post<CleaningJobRecord>(
      `/projects/${encodeURIComponent(projectId)}/chapters/${encodeURIComponent(chapterId)}/pages/${encodeURIComponent(pageId)}/cleaning/jobs/inpaint`,
      options ?? {}
    ),

  getCleaningJob: (
    projectId: string,
    chapterId: string,
    pageId: string,
    jobId: string
  ): Promise<CleaningJobRecord> =>
    httpClient.get<CleaningJobRecord>(
      `/projects/${encodeURIComponent(projectId)}/chapters/${encodeURIComponent(chapterId)}/pages/${encodeURIComponent(pageId)}/cleaning/jobs/${encodeURIComponent(jobId)}`
    ),

  cancelCleaningJob: (
    projectId: string,
    chapterId: string,
    pageId: string,
    jobId: string
  ): Promise<CleaningJobRecord> =>
    httpClient.post<CleaningJobRecord>(
      `/projects/${encodeURIComponent(projectId)}/chapters/${encodeURIComponent(chapterId)}/pages/${encodeURIComponent(pageId)}/cleaning/jobs/${encodeURIComponent(jobId)}/cancel`,
      {}
    ),

  retryCleaningJob: (
    projectId: string,
    chapterId: string,
    pageId: string,
    jobId: string
  ): Promise<CleaningJobRecord> =>
    httpClient.post<CleaningJobRecord>(
      `/projects/${encodeURIComponent(projectId)}/chapters/${encodeURIComponent(chapterId)}/pages/${encodeURIComponent(pageId)}/cleaning/jobs/${encodeURIComponent(jobId)}/retry`,
      {}
    ),

  approveCleanVersion: (
    projectId: string,
    chapterId: string,
    pageId: string,
    versionId: string
  ): Promise<PageCleaningState> =>
    httpClient.post<PageCleaningState>(
      `/projects/${encodeURIComponent(projectId)}/chapters/${encodeURIComponent(chapterId)}/pages/${encodeURIComponent(pageId)}/cleaning/versions/${encodeURIComponent(versionId)}/approve`,
      {}
    ),

  rejectCleanVersion: (
    projectId: string,
    chapterId: string,
    pageId: string,
    versionId: string
  ): Promise<PageCleaningState> =>
    httpClient.post<PageCleaningState>(
      `/projects/${encodeURIComponent(projectId)}/chapters/${encodeURIComponent(chapterId)}/pages/${encodeURIComponent(pageId)}/cleaning/versions/${encodeURIComponent(versionId)}/reject`,
      {}
    ),

  importExternalCleanPages: (
    projectId: string,
    chapterId: string,
    files: File[],
    mappings: ExternalCleanImportMappingInput[]
  ): Promise<ExternalCleanImportResult> => {
    const formData = new FormData();
    for (const file of files) {
      formData.append('files', file, file.name);
    }
    formData.append('mappings', JSON.stringify(mappings));
    return httpClient.postForm<ExternalCleanImportResult>(
      `/projects/${encodeURIComponent(projectId)}/chapters/${encodeURIComponent(chapterId)}/cleaning/external-import`,
      formData
    );
  },

  startBatchDetection: (
    projectId: string,
    chapterId: string,
    options?: {
      scope?: CleaningBatchDetectionScope;
      pageIds?: string[];
      modelId?: string;
      confidenceThreshold?: number;
      iouThreshold?: number;
      executionProvider?: CleaningExecutionProvider;
      enabledClasses?: CleaningSegmentationClassSelection;
      maskExpansionPx?: number;
      skipAlreadyDetected?: boolean;
    }
  ): Promise<CleaningBatchDetectionRecord> =>
    httpClient.post<CleaningBatchDetectionRecord>(
      `/projects/${encodeURIComponent(projectId)}/chapters/${encodeURIComponent(chapterId)}/cleaning/batch-detect`,
      options ?? {}
    ),

  getLatestBatchDetection: (
    projectId: string,
    chapterId: string
  ): Promise<CleaningBatchDetectionRecord | null> =>
    httpClient.get<CleaningBatchDetectionRecord | null>(
      `/projects/${encodeURIComponent(projectId)}/chapters/${encodeURIComponent(chapterId)}/cleaning/batch-detect/latest`
    ),

  getBatchDetection: (batchId: string): Promise<CleaningBatchDetectionRecord> =>
    httpClient.get<CleaningBatchDetectionRecord>(
      `/cleaning/batch-detect/${encodeURIComponent(batchId)}`
    ),

  cancelBatchDetection: (batchId: string): Promise<CleaningBatchDetectionRecord> =>
    httpClient.post<CleaningBatchDetectionRecord>(
      `/cleaning/batch-detect/${encodeURIComponent(batchId)}/cancel`,
      {}
    ),

  retryFailedBatchDetection: (batchId: string): Promise<CleaningBatchDetectionRecord> =>
    httpClient.post<CleaningBatchDetectionRecord>(
      `/cleaning/batch-detect/${encodeURIComponent(batchId)}/retry-failed`,
      {}
    ),
};
