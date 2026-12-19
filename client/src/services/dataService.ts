import type {
  OcrOrientationMode,
  PageStatus,
  TextWritingDirection,
} from '../../../shared/constants/domain.ts';
import type { HealthStatus } from '../../../shared/types/api.ts';
import type {
  CharacterEntity,
  GlossaryCategoryEntity,
  GlossaryEntryEntity,
  LocationEntity,
  ProjectAssetEntity,
  TranslationEntity,
} from '../../../shared/types/database.ts';
import type {
  EditorDocumentRecord,
  PageBackgroundVersion,
  SaveEditorDocumentInput,
} from '../../../shared/types/editor.ts';
import type {
  BulkDeleteFontsResult,
  FontCategoryEntity,
  FontEntity,
  FontImportReport,
  FontListPayload,
  FontPagePayload,
  FontPageQuery,
  FontUsageReport,
  UpdateFontInput,
} from '../../../shared/types/font.ts';
import type { ImportFontsOptions } from '../api/fontsApi.ts';
import type {
  ChapterDetail,
  ChapterSummary,
  CreateChapterInput,
  CreateCharacterInput,
  CreateGlossaryInput,
  CreateLocationInput,
  CreateProjectInput,
  CreateTranslationInput,
  DashboardSummary,
  GlossaryDuplicateCheckResult,
  GlossaryImportResult,
  PageDetail,
  ProjectDetail,
  ProjectSummary,
  UpdateChapterInput,
  UpdateCharacterInput,
  UpdateGlossaryInput,
  UpdateLocationInput,
  UpdateProjectInput,
  UpdateTranslationInput,
} from '../../../shared/types/project.ts';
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
import type {
  BackupArchiveRecord,
  BackupArchiveRestoreResult,
  BackupRestoreConflictMode,
  BackupValidationReport,
  CreateLongPageSplitInput,
  CreateStitchSplitInput,
  DeletedOriginalAssetsSummary,
  ExecuteLongPageSplitInput,
  ExportImageFormat,
  ExportSavedFileResult,
  LongPageSplitRecord,
  PageDuplicateCandidateInput,
  PageDuplicateCandidateResult,
  PageMergeConfig,
  PageMergePreviewResult,
  PageMergeRecord,
  UpdateLongPageSplitInput,
} from '../../../shared/types/phase6.ts';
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
import type {
  AiModelStatusRecord,
  UnifiedModelsOverview,
} from '../../../shared/types/models.ts';
import type {
  ApplicationSettingsMap,
  BackupRecord,
  ChapterStorageCleanupResult,
  ChapterStorageSummary,
  DeleteRecoverableAssetsResult,
  ProjectStorageCleanupCategory,
  ProjectStorageCleanupResult,
  ProjectStorageSummary,
  RecoverableAssetItem,
  StorageOverview,
} from '../../../shared/types/storage.ts';
import type { GlossaryListPayload } from '../api/glossaryApi.ts';
import type { SettingsPayload } from '../api/settingsApi.ts';

/**
 * Transport-agnostic data service contract for TypeBubbleX.
 * Implemented over HTTP in web/sidecar mode, and replaceable by Tauri 2 invoke() commands
 * without modifying React UI components.
 */
export interface IDataService {
  dashboard: {
    getSummary: () => Promise<DashboardSummary>;
  };
  projects: {
    list: () => Promise<ProjectSummary[]>;
    getById: (id: string) => Promise<ProjectDetail>;
    getStorageSummary: (id: string) => Promise<ProjectStorageSummary>;
    cleanupStorage: (
      id: string,
      categories: ProjectStorageCleanupCategory[],
      confirmPermanentDeletion: true
    ) => Promise<ProjectStorageCleanupResult>;
    create: (input: CreateProjectInput) => Promise<ProjectDetail>;
    update: (id: string, input: UpdateProjectInput) => Promise<ProjectDetail>;
    uploadCover: (id: string, file: File) => Promise<ProjectDetail>;
    duplicate: (id: string, title?: string) => Promise<ProjectDetail>;
    delete: (id: string) => Promise<{ deletedId: string }>;
  };
  chapters: {
    listByProject: (projectId: string) => Promise<ChapterSummary[]>;
    getDetail: (projectId: string, chapterId: string) => Promise<ChapterDetail>;
    create: (projectId: string, input: CreateChapterInput) => Promise<ChapterSummary>;
    update: (projectId: string, chapterId: string, input: UpdateChapterInput) => Promise<ChapterSummary>;
    uploadCover: (projectId: string, chapterId: string, file: File) => Promise<ChapterSummary>;
    reorder: (projectId: string, orderedIds: string[]) => Promise<ChapterSummary[]>;
    duplicate: (projectId: string, chapterId: string) => Promise<ChapterSummary>;
    delete: (projectId: string, chapterId: string) => Promise<{ deletedId: string }>;
    getStorageSummary: (projectId: string, chapterId: string) => Promise<ChapterStorageSummary>;
    cleanupStorage: (
      projectId: string,
      chapterId: string,
      categories: ProjectStorageCleanupCategory[],
      confirmPermanentDeletion: boolean
    ) => Promise<ChapterStorageCleanupResult>;
    checkImportDuplicates: (
      projectId: string,
      chapterId: string,
      candidates: PageDuplicateCandidateInput[]
    ) => Promise<PageDuplicateCandidateResult[]>;
    reorderPages: (
      projectId: string,
      chapterId: string,
      orderedIds: string[]
    ) => Promise<PageDetail[]>;
    importPages: (
      projectId: string,
      chapterId: string,
      files: File[],
      options?: { preserveOrder?: boolean }
    ) => Promise<PageDetail[]>;
    uploadEditedPage: (
      projectId: string,
      chapterId: string,
      pageId: string,
      file: File
    ) => Promise<PageDetail[]>;
    updatePageStatus: (
      projectId: string,
      chapterId: string,
      pageId: string,
      status: PageStatus
    ) => Promise<PageDetail[]>;
    deletePage: (projectId: string, chapterId: string, pageId: string) => Promise<PageDetail[]>;
    removePages: (projectId: string, chapterId: string, pageIds: string[]) => Promise<PageDetail[]>;
    listRecoverableAssets: (projectId: string, chapterId: string) => Promise<RecoverableAssetItem[]>;
    deleteRecoverableAsset: (
      projectId: string,
      chapterId: string,
      assetId: string
    ) => Promise<DeleteRecoverableAssetsResult>;
    deleteRecoverableAssets: (
      projectId: string,
      chapterId: string,
      assetIds: string[]
    ) => Promise<DeleteRecoverableAssetsResult>;
    restoreAssetAsPage: (
      projectId: string,
      chapterId: string,
      assetId: string
    ) => Promise<PageDetail[]>;
    getEditorDocument: (
      projectId: string,
      chapterId: string,
      pageId: string
    ) => Promise<EditorDocumentRecord>;
    saveEditorDocument: (
      projectId: string,
      chapterId: string,
      pageId: string,
      input: SaveEditorDocumentInput
    ) => Promise<EditorDocumentRecord>;
    setEditorBackground: (
      projectId: string,
      chapterId: string,
      pageId: string,
      activeVersion: PageBackgroundVersion
    ) => Promise<EditorDocumentRecord>;
    uploadEditorAsset: (
      projectId: string,
      chapterId: string,
      file: File
    ) => Promise<ProjectAssetEntity>;
    listTranslations: (
      projectId: string,
      chapterId: string,
      pageId: string
    ) => Promise<TranslationEntity[]>;
    createTranslation: (
      projectId: string,
      chapterId: string,
      pageId: string,
      input: CreateTranslationInput
    ) => Promise<TranslationEntity>;
    updateTranslation: (
      projectId: string,
      chapterId: string,
      pageId: string,
      translationId: string,
      input: UpdateTranslationInput
    ) => Promise<TranslationEntity>;
    deleteTranslation: (
      projectId: string,
      chapterId: string,
      pageId: string,
      translationId: string
    ) => Promise<{ deletedId: string }>;
  };
  characters: {
    listByProject: (projectId: string) => Promise<CharacterEntity[]>;
    create: (projectId: string, input: CreateCharacterInput) => Promise<CharacterEntity>;
    update: (
      projectId: string,
      characterId: string,
      input: UpdateCharacterInput
    ) => Promise<CharacterEntity>;
    uploadImage: (projectId: string, characterId: string, file: File) => Promise<CharacterEntity>;
    delete: (projectId: string, characterId: string) => Promise<{ deletedId: string }>;
  };
  locations: {
    listByProject: (projectId: string) => Promise<LocationEntity[]>;
    create: (projectId: string, input: CreateLocationInput) => Promise<LocationEntity>;
    update: (
      projectId: string,
      locationId: string,
      input: UpdateLocationInput
    ) => Promise<LocationEntity>;
    uploadImage: (projectId: string, locationId: string, file: File) => Promise<LocationEntity>;
    delete: (projectId: string, locationId: string) => Promise<{ deletedId: string }>;
  };
  glossary: {
    listByProject: (projectId: string) => Promise<GlossaryListPayload>;
    checkDuplicates: (
      projectId: string,
      term: string,
      excludeId?: string
    ) => Promise<GlossaryDuplicateCheckResult>;
    create: (projectId: string, input: CreateGlossaryInput) => Promise<GlossaryEntryEntity>;
    update: (
      projectId: string,
      entryId: string,
      input: UpdateGlossaryInput
    ) => Promise<GlossaryEntryEntity>;
    delete: (projectId: string, entryId: string) => Promise<{ deletedId: string }>;
    createCategory: (projectId: string, name: string) => Promise<GlossaryCategoryEntity>;
    deleteCategory: (projectId: string, categoryId: string) => Promise<{ deletedId: string }>;
    importEntries: (
      projectId: string,
      entries: Array<Partial<CreateGlossaryInput>>,
      mode: 'skip' | 'overwrite'
    ) => Promise<GlossaryImportResult>;
  };
  storage: {
    getOverview: () => Promise<StorageOverview>;
    createBackup: (label?: string) => Promise<BackupRecord>;
    restoreBackup: (
      fileName: string
    ) => Promise<{ restoredFrom: string; safetyBackup: BackupRecord; integrity: string }>;
    deleteBackup: (fileName: string) => Promise<{ deletedFileName: string }>;
    clearTemp: () => Promise<{ removedCount: number }>;
    createProjectArchiveBackup: (projectId: string, label?: string) => Promise<BackupArchiveRecord>;
    createWorkspaceArchiveBackup: (label?: string) => Promise<BackupArchiveRecord>;
    getArchiveDownloadUrl: (fileName: string) => string;
    validateStoredArchive: (fileName: string) => Promise<BackupValidationReport>;
    validateUploadedArchive: (file: File) => Promise<BackupValidationReport>;
    restoreStoredArchive: (
      fileName: string,
      conflictMode?: BackupRestoreConflictMode
    ) => Promise<BackupArchiveRestoreResult>;
    restoreUploadedArchive: (
      file: File,
      conflictMode?: BackupRestoreConflictMode
    ) => Promise<BackupArchiveRestoreResult>;
    deleteArchiveBackup: (fileName: string) => Promise<{ deletedFileName: string }>;
  };
  settings: {
    get: () => Promise<SettingsPayload>;
    update: (patch: Partial<ApplicationSettingsMap>) => Promise<SettingsPayload>;
  };
  fonts: {
    list: () => Promise<FontListPayload>;
    listPage: (query?: FontPageQuery) => Promise<FontPagePayload>;
    getByIds: (fontIds: string[]) => Promise<{ fonts: FontEntity[] }>;
    importFiles: (
      files: File[],
      optionsOrCategory?: string | null | ImportFontsOptions
    ) => Promise<FontImportReport>;
    getUsage: (fontIds: string[]) => Promise<FontUsageReport>;
    bulkDelete: (fontIds: string[]) => Promise<BulkDeleteFontsResult>;
    update: (fontId: string, input: UpdateFontInput) => Promise<FontEntity>;
    delete: (fontId: string) => Promise<{ deletedId: string }>;
    createCategory: (name: string) => Promise<FontCategoryEntity>;
    deleteCategory: (categoryId: string) => Promise< { deletedId: string }>;
  };
  phase5: {
    getProvidersStatus: () => Promise<Phase5ProvidersStatus>;
    testProviders: (target?: 'detection' | 'ocr' | 'all') => Promise<{
      detection?: ProviderAvailabilityStatus;
      ocr?: ProviderAvailabilityStatus;
    }>;
    listRegions: (projectId: string, chapterId: string, pageId: string) => Promise<TextRegionRecord[]>;
    createRegion: (
      projectId: string,
      chapterId: string,
      pageId: string,
      input: CreateTextRegionInput
    ) => Promise<TextRegionRecord>;
    updateRegionBounds: (
      projectId: string,
      chapterId: string,
      pageId: string,
      regionId: string,
      input: UpdateTextRegionBoundsInput
    ) => Promise<TextRegionRecord>;
    deleteRegion: (
      projectId: string,
      chapterId: string,
      pageId: string,
      regionId: string
    ) => Promise<{ deleted: boolean }>;
    reorderRegions: (
      projectId: string,
      chapterId: string,
      pageId: string,
      orderedRegionIds: string[]
    ) => Promise<TextRegionRecord[]>;
    suggestReadingOrder: (
      projectId: string,
      chapterId: string,
      pageId: string
    ) => Promise<TextRegionRecord[]>;
    assignAttribution: (
      projectId: string,
      chapterId: string,
      pageId: string,
      regionIds: string[],
      input: UpdateTextRegionAttributionInput
    ) => Promise<TextRegionRecord[]>;
    updateSourceReview: (
      projectId: string,
      chapterId: string,
      pageId: string,
      regionId: string,
      input: UpdateTextRegionSourceReviewInput
    ) => Promise<TextRegionRecord>;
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
    ) => Promise<TextRegionRecord>;
    updateTranslation: (
      projectId: string,
      chapterId: string,
      pageId: string,
      regionId: string,
      input: UpdateTextRegionTranslationInput
    ) => Promise<TextRegionRecord>;
    getCropUrl: (
      projectId: string,
      chapterId: string,
      pageId: string,
      regionId: string,
      cacheBust?: string
    ) => string;
    listBubbles: (
      projectId: string,
      chapterId: string,
      pageId: string
    ) => Promise<PageBubblesResponse>;
    detectBubbles: (
      projectId: string,
      chapterId: string,
      pageId: string,
      forceRefresh?: boolean
    ) => Promise<PageBubblesResponse>;
    getBubbleMaskUrl: (
      projectId: string,
      chapterId: string,
      pageId: string,
      bubbleId: string,
      cacheBust?: string
    ) => string;
    startDetection: (
      projectId: string,
      chapterId: string,
      pageId: string,
      replaceExistingAi?: boolean
    ) => Promise<ProcessingJobRecord>;
    startOcr: (
      projectId: string,
      chapterId: string,
      pageId: string,
      regionIds?: string[],
      languageOverride?: string
    ) => Promise<ProcessingJobRecord>;
    listJobs: (
      projectId: string,
      chapterId: string,
      pageId: string
    ) => Promise<ProcessingJobRecord[]>;
    getJob: (
      projectId: string,
      chapterId: string,
      pageId: string,
      jobId: string
    ) => Promise<ProcessingJobRecord>;
    cancelJob: (
      projectId: string,
      chapterId: string,
      pageId: string,
      jobId: string
    ) => Promise<ProcessingJobRecord>;
    retryJob: (
      projectId: string,
      chapterId: string,
      pageId: string,
      jobId: string
    ) => Promise<ProcessingJobRecord>;
    syncToEditor: (
      projectId: string,
      chapterId: string,
      pageId: string,
      regionIds?: string[]
    ) => Promise<EditorSyncResult>;
  };
  phase6: {
    listSplits: (projectId: string, chapterId: string) => Promise<LongPageSplitRecord[]>;
    getSplit: (projectId: string, chapterId: string, splitId: string) => Promise<LongPageSplitRecord>;
    createSplitFromAsset: (
      projectId: string,
      chapterId: string,
      input: CreateLongPageSplitInput
    ) => Promise<LongPageSplitRecord>;
    createStitchSplit: (
      projectId: string,
      chapterId: string,
      input: CreateStitchSplitInput
    ) => Promise<LongPageSplitRecord>;
    restitchSplit: (
      projectId: string,
      chapterId: string,
      splitId: string,
      input: CreateStitchSplitInput
    ) => Promise<LongPageSplitRecord>;
    createSplitFromUpload: (
      projectId: string,
      chapterId: string,
      file: File,
      options?: {
        name?: string;
        target_page_height?: number;
        final_page_height?: number | null;
        adaptive_spacing?: boolean;
      }
    ) => Promise<LongPageSplitRecord>;
    updateSplit: (
      projectId: string,
      chapterId: string,
      splitId: string,
      input: UpdateLongPageSplitInput
    ) => Promise<LongPageSplitRecord>;
    deleteSplit: (
      projectId: string,
      chapterId: string,
      splitId: string
    ) => Promise<{ deletedId: string }>;
    getSplitOverviewUrl: (
      projectId: string,
      chapterId: string,
      splitId: string,
      maxWidth?: number
    ) => string;
    getSplitSliceUrl: (
      projectId: string,
      chapterId: string,
      splitId: string,
      top: number,
      height: number,
      maxWidth?: number
    ) => string;
    getCutInspectionUrl: (
      projectId: string,
      chapterId: string,
      splitId: string,
      y: number,
      radius?: number,
      maxWidth?: number
    ) => string;
    getSegmentPreviewUrl: (
      projectId: string,
      chapterId: string,
      splitId: string,
      yStart: number,
      yEnd: number,
      maxWidth?: number
    ) => string;
    executeSplit: (
      projectId: string,
      chapterId: string,
      splitId: string,
      input: ExecuteLongPageSplitInput
    ) => Promise<{
      split: LongPageSplitRecord;
      createdPages: PageDetail[];
      allChapterPages: PageDetail[];
      deletedOriginalAssets?: DeletedOriginalAssetsSummary;
    }>;
    listMerges: (projectId: string, chapterId: string) => Promise<PageMergeRecord[]>;
    previewMerge: (
      projectId: string,
      chapterId: string,
      config: PageMergeConfig
    ) => Promise<PageMergePreviewResult>;
    executeMerge: (
      projectId: string,
      chapterId: string,
      config: PageMergeConfig
    ) => Promise<{
      merge: PageMergeRecord;
      asset: ProjectAssetEntity;
      page: PageDetail | null;
      pages: PageDetail[];
      deletedOriginalAssets?: DeletedOriginalAssetsSummary;
    }>;
    saveRenderedPageExport: (
      projectId: string,
      chapterId: string,
      pageId: string,
      file: File,
      options: { format: ExportImageFormat; outputSubfolder?: string }
    ) => Promise<ExportSavedFileResult>;
    exportRawPageBlob: (
      projectId: string,
      chapterId: string,
      pageId: string,
      options: {
        format: ExportImageFormat;
        quality: number;
        targetWidth?: number;
        targetHeight?: number;
        transparentBackground?: boolean;
        backgroundColor?: string;
        useEditedIfAvailable?: boolean;
      }
    ) => Promise<{ blob: Blob; fileName: string; width: number; height: number }>;
  };
  phase7a: {
    getRuntimeOverview: () => Promise<CleaningRuntimeOverview>;
    testRuntime: (
      configOverride?: Partial<CleaningProviderConfig>
    ) => Promise<CleaningRuntimeOverview>;
    listModels: () => Promise<CleaningModelStatusRecord[]>;
    startModelDownload: (modelId: string) => Promise<CleaningModelStatusRecord>;
    pauseModelDownload: (modelId: string) => Promise<CleaningModelStatusRecord>;
    cancelModelDownload: (modelId: string) => Promise<CleaningModelStatusRecord>;
    validateModel: (modelId: string) => Promise<CleaningModelStatusRecord>;
    removeModel: (modelId: string) => Promise<CleaningModelStatusRecord>;
    getPageCleaningState: (
      projectId: string,
      chapterId: string,
      pageId: string
    ) => Promise<PageCleaningState>;
    toggleDetectionIncluded: (
      projectId: string,
      chapterId: string,
      pageId: string,
      detectionId: string,
      includedInMask: boolean,
      reviewStatus?: CleaningDetectionReviewStatus
    ) => Promise<CleaningDetectionRecord>;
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
    ) => Promise<{ detection: CleaningDetectionRecord; state: PageCleaningState }>;
    approveAllDetections: (
      projectId: string,
      chapterId: string,
      pageId: string
    ) => Promise<{ approvedCount: number; state: PageCleaningState }>;
    savePageMask: (
      projectId: string,
      chapterId: string,
      pageId: string,
      file: Blob | File,
      sourceType?: CleaningMaskSourceType,
      manualDeltaFile?: Blob | File | null
    ) => Promise<CleaningMaskRecord>;
    clearPageMask: (
      projectId: string,
      chapterId: string,
      pageId: string
    ) => Promise<PageCleaningState>;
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
    ) => Promise<{
      state: PageCleaningState;
      usedSegmentationMaskCount: number;
      usedBoxFallbackCount: number;
      includedCount: number;
      warnings: string[];
    }>;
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
    ) => Promise<CleaningJobRecord>;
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
    ) => Promise<CleaningJobRecord>;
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
    ) => Promise<CleaningJobRecord>;
    getCleaningJob: (
      projectId: string,
      chapterId: string,
      pageId: string,
      jobId: string
    ) => Promise<CleaningJobRecord>;
    cancelCleaningJob: (
      projectId: string,
      chapterId: string,
      pageId: string,
      jobId: string
    ) => Promise<CleaningJobRecord>;
    retryCleaningJob: (
      projectId: string,
      chapterId: string,
      pageId: string,
      jobId: string
    ) => Promise<CleaningJobRecord>;
    approveCleanVersion: (
      projectId: string,
      chapterId: string,
      pageId: string,
      versionId: string
    ) => Promise<PageCleaningState>;
    rejectCleanVersion: (
      projectId: string,
      chapterId: string,
      pageId: string,
      versionId: string
    ) => Promise<PageCleaningState>;
    importExternalCleanPages: (
      projectId: string,
      chapterId: string,
      files: File[],
      mappings: ExternalCleanImportMappingInput[]
    ) => Promise<ExternalCleanImportResult>;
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
    ) => Promise<CleaningBatchDetectionRecord>;
    getLatestBatchDetection: (
      projectId: string,
      chapterId: string
    ) => Promise<CleaningBatchDetectionRecord | null>;
    getBatchDetection: (batchId: string) => Promise<CleaningBatchDetectionRecord>;
    cancelBatchDetection: (batchId: string) => Promise<CleaningBatchDetectionRecord>;
    retryFailedBatchDetection: (batchId: string) => Promise<CleaningBatchDetectionRecord>;
  };
  models: {
    getOverview: () => Promise<UnifiedModelsOverview>;
    getModel: (modelId: string) => Promise<AiModelStatusRecord>;
    startDownload: (modelId: string) => Promise<AiModelStatusRecord>;
    pauseDownload: (modelId: string) => Promise<AiModelStatusRecord>;
    cancelDownload: (modelId: string) => Promise<AiModelStatusRecord>;
    validateModel: (modelId: string) => Promise<AiModelStatusRecord>;
    activateModel: (modelId: string) => Promise<UnifiedModelsOverview>;
    removeModel: (modelId: string) => Promise<AiModelStatusRecord>;
  };
  system: {
    getHealth: () => Promise<HealthStatus>;
  };
  getAssetUrl: (assetId: string | null | undefined) => string | null;
  getFontUrl: (fontId: string | null | undefined) => string | null;
}
