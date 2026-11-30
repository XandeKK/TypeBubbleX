import { Router } from 'express';
import { z } from 'zod';
import {
  CHAPTER_STATUSES,
  OCR_ORIENTATION_MODES,
  PAGE_STATUSES,
  REGION_TRANSLATION_STATUSES,
  TEXT_ATTRIBUTION_TYPES,
  TEXT_REGION_CLASSES,
  TEXT_WRITING_DIRECTIONS,
} from '../../shared/constants/domain.ts';
import {
  checkPageImportDuplicates,
  cleanupChapterStorage,
  createChapter,
  createPageTranslation,
  deleteChapter,
  deleteChapterPage,
  deletePageTranslation,
  deleteRecoverableChapterAsset,
  deleteRecoverableChapterAssets,
  duplicateChapter,
  getChapterDetail,
  getChapterStorageSummary,
  importChapterPages,
  listChapters,
  listPageTranslations,
  listRecoverableChapterAssets,
  removeChapterPages,
  reorderChapterPages,
  reorderChapters,
  restoreChapterAssetAsPage,
  updateChapter,
  updatePageStatus,
  updatePageTranslation,
  uploadChapterCover,
  uploadEditedPageImage,
} from '../controllers/chapterController.ts';
import {
  getPageEditorDocument,
  savePageEditorDocument,
  setPageEditorBackground,
  uploadEditorLayerAsset,
} from '../controllers/editorController.ts';
import {
  assignTextRegionAttribution,
  cancelPageProcessingJob,
  createManualTextRegion,
  deleteTextRegion,
  detectPageBubbles,
  getPageBubbleMaskImage,
  getPageProcessingJob,
  getTextRegionCropImage,
  listPageBubbles,
  listPageProcessingJobs,
  listPageTextRegions,
  reconstructTextRegionLines,
  reorderTextRegions,
  retryPageProcessingJob,
  startDetectionJob,
  startOcrJob,
  suggestTextRegionOrder,
  syncRegionsToPixiEditor,
  updateTextRegionBounds,
  updateTextRegionSourceReview,
  updateTextRegionTranslation,
} from '../controllers/phase5Controller.ts';
import {
  createChapterSplitFromAsset,
  createChapterSplitFromUpload,
  createChapterStitchSplit,
  deleteChapterSplit,
  executeChapterSplit,
  executePageMerge,
  exportRawPageImage,
  getChapterSplit,
  listChapterMerges,
  listChapterSplits,
  previewPageMerge,
  restitchChapterSplit,
  saveRenderedPageExport,
  streamCutInspectionSlice,
  streamSplitOverviewImage,
  streamSplitSegmentPreview,
  streamSplitWorkspaceSlice,
  updateChapterSplit,
} from '../controllers/phase6Controller.ts';
import {
  approveAllCleaningDetections,
  approveCleanVersion,
  cancelCleaningJob,
  clearPageMask,
  getCleaningJob,
  getLatestBatchCleaningDetection,
  getPageCleaningState,
  importExternalCleanPages,
  rebuildPageMask,
  rejectCleanVersion,
  retryCleaningJob,
  reviewCleaningDetection,
  savePageMask,
  startBatchCleaningDetection,
  startCleaningDetectionJob,
  startInpaintingJob,
  startMaskGenerationJob,
  toggleCleaningDetectionIncluded,
} from '../controllers/phase7aController.ts';
import { uploadImageMiddleware } from '../middleware/upload.ts';
import { validateBody } from '../middleware/validateRequest.ts';

const createChapterSchema = z.object({
  chapter_number: z.number().finite().min(0, 'Chapter number must be zero or positive.'),
  title: z.string().trim().min(1, 'Chapter title is required.').max(160),
  description: z.string().max(1000).optional(),
  status: z.enum(CHAPTER_STATUSES).optional(),
  notes: z.string().max(2000).optional(),
});

const updateChapterSchema = z
  .object({
    chapter_number: z.number().finite().min(0).optional(),
    title: z.string().trim().min(1).max(160).optional(),
    description: z.string().max(1000).optional(),
    status: z.enum(CHAPTER_STATUSES).optional(),
    notes: z.string().max(2000).optional(),
    sort_order: z.number().int().min(0).optional(),
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one field must be provided for update.',
  });

const reorderSchema = z.object({
  orderedIds: z.array(z.string().min(1)).min(1),
});

const updatePageStatusSchema = z.object({
  status: z.enum(PAGE_STATUSES),
});

const createTranslationSchema = z.object({
  region_index: z.number().int().min(1).optional(),
  source_text: z.string().max(4000),
  translated_text: z.string().max(4000),
  speaker_character_id: z.string().nullable().optional(),
  font_family: z.string().max(120).nullable().optional(),
  font_size: z.number().positive().max(300).nullable().optional(),
  position_json: z.string().max(2000).optional(),
  notes: z.string().max(1000).optional(),
});

const updateTranslationSchema = createTranslationSchema.partial();

const saveEditorDocumentSchema = z.object({
  document: z.object({
    version: z.number().int().min(1),
    width: z.number().finite().min(1).max(20000),
    height: z.number().finite().min(1).max(40000),
    pageBackground: z
      .object({
        activeVersion: z.enum(['original', 'clean']),
        originalAssetId: z.string().nullable(),
        originalFileName: z.string().nullable().optional(),
        originalWidth: z.number().finite().nullable().optional(),
        originalHeight: z.number().finite().nullable().optional(),
        cleanAssetId: z.string().nullable(),
        cleanVersionId: z.string().nullable().optional(),
        cleanJobId: z.string().nullable().optional(),
        cleanFileName: z.string().nullable().optional(),
        cleanWidth: z.number().finite().nullable().optional(),
        cleanHeight: z.number().finite().nullable().optional(),
      })
      .optional(),
    layers: z.array(z.record(z.string(), z.unknown())),
    guides: z.array(
      z.object({
        id: z.string().min(1),
        orientation: z.enum(['horizontal', 'vertical']),
        position: z.number().finite(),
      })
    ),
    grid: z.object({
      enabled: z.boolean(),
      size: z.number().finite().min(4).max(512),
      snap: z.boolean(),
    }),
    viewport: z.object({
      showRulers: z.boolean(),
      showGuides: z.boolean(),
      snapToGuides: z.boolean(),
      backgroundColor: z.string().min(1),
    }),
    maskBrush: z
      .object({
        size: z.number().finite().min(1).max(500),
        opacity: z.number().finite().min(0).max(1),
      })
      .optional(),
  }),
});

const setEditorBackgroundSchema = z.object({
  activeVersion: z.enum(['original', 'clean']),
});

const createTextRegionSchema = z.object({
  origin: z.enum(['ai', 'manual']).optional(),
  region_class: z.enum(TEXT_REGION_CLASSES).optional(),
  reading_order: z.number().int().min(1).optional(),
  x: z.number().finite(),
  y: z.number().finite(),
  width: z.number().finite().min(4),
  height: z.number().finite().min(4),
  rotation: z.number().finite().min(-360).max(360).optional(),
  orientation_mode: z.enum(OCR_ORIENTATION_MODES).optional(),
  writing_direction: z.enum(TEXT_WRITING_DIRECTIONS).optional(),
  attribution_type: z.enum(TEXT_ATTRIBUTION_TYPES).optional(),
  speaker_character_id: z.string().nullable().optional(),
  attribution_label: z.string().max(160).optional(),
});

const updateTextRegionBoundsSchema = z
  .object({
    x: z.number().finite().optional(),
    y: z.number().finite().optional(),
    width: z.number().finite().min(4).optional(),
    height: z.number().finite().min(4).optional(),
    rotation: z.number().finite().min(-360).max(360).optional(),
    orientation_mode: z.enum(OCR_ORIENTATION_MODES).optional(),
    writing_direction: z.enum(TEXT_WRITING_DIRECTIONS).optional(),
    region_class: z.enum(TEXT_REGION_CLASSES).optional(),
    reading_order: z.number().int().min(1).optional(),
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one field must be provided for region update.',
  });

const reorderRegionsSchema = z.object({
  orderedRegionIds: z.array(z.string().min(1)).min(1),
});

const assignAttributionSchema = z.object({
  regionIds: z.array(z.string().min(1)).min(1),
  attribution_type: z.enum(TEXT_ATTRIBUTION_TYPES),
  speaker_character_id: z.string().nullable().optional(),
  attribution_label: z.string().max(160).optional(),
});

const updateRegionSourceSchema = z.object({
  corrected_source_text: z.string().max(8000).optional(),
  writing_direction: z.enum(TEXT_WRITING_DIRECTIONS).optional(),
  orientation_mode: z.enum(OCR_ORIENTATION_MODES).optional(),
  source_reviewed: z.boolean().optional(),
});

const reconstructLinesSchema = z.object({
  orientation_mode: z.enum(OCR_ORIENTATION_MODES).optional(),
  writing_direction: z.enum(TEXT_WRITING_DIRECTIONS).optional(),
  applyToCorrectedSource: z.boolean().optional(),
});

const updateRegionTranslationSchema = z.object({
  translated_text: z.string().max(8000).optional(),
  translation_status: z.enum(REGION_TRANSLATION_STATUSES).optional(),
  translation_notes: z.string().max(2000).optional(),
});

const startDetectionSchema = z.object({
  replaceExistingAi: z.boolean().optional(),
});

const detectBubblesSchema = z.object({
  forceRefresh: z.boolean().optional(),
});

const startOcrSchema = z.object({
  regionIds: z.array(z.string().min(1)).optional(),
  languageOverride: z.string().trim().min(1).max(16).optional(),
});

const syncEditorSchema = z.object({
  regionIds: z.array(z.string().min(1)).optional(),
});

const checkDuplicatesSchema = z.object({
  candidates: z
    .array(
      z.object({
        clientId: z.string().min(1),
        fileName: z.string().min(1),
        sizeBytes: z.number().nonnegative(),
        checksumSha256: z.string().min(1),
      })
    )
    .max(500),
});

const splitCutLineSchema = z.object({
  id: z.string().min(1),
  y: z.number().finite().min(1),
  locked: z.boolean(),
  manual: z.boolean(),
});

const sequencePlacementSchema = z.enum([
  'replace_selected',
  'insert_before',
  'insert_after',
  'append_end',
]);

const removePagesSchema = z.object({
  pageIds: z.array(z.string().min(1)).min(1),
});

const restoreAssetSchema = z.object({
  assetId: z.string().min(1),
});

const deleteRecoverableAssetsSchema = z.object({
  assetIds: z.array(z.string().min(1)).min(1).max(200),
});

const cleanupChapterStorageSchema = z.object({
  categories: z
    .array(
      z.enum([
        'original_images',
        'clean_versions',
        'masks_and_segmentation',
        'temporary_generated',
      ])
    )
    .min(1, 'Select at least one storage category to clean up.'),
  confirmPermanentDeletion: z.literal(true),
});

const createStitchSplitSchema = z.object({
  pageIds: z.array(z.string().min(1)).min(1, 'Select at least 1 chapter page.'),
  name: z.string().trim().max(140).optional(),
  spacing: z.number().finite().min(0).max(2000).optional(),
  alignment: z.enum(['left', 'center', 'right']).optional(),
  widthPolicy: z.enum(['native_max', 'fit_max', 'fit_min', 'custom']).optional(),
  customWidth: z.number().finite().min(64).max(20000).nullable().optional(),
  backgroundColor: z.string().min(1).max(32).optional(),
  target_page_height: z.number().finite().min(64).max(30000).optional(),
  final_page_height: z.number().finite().min(64).max(30000).nullable().optional(),
  adaptive_spacing: z.boolean().optional(),
});

const createSplitFromAssetSchema = z.object({
  source_asset_id: z.string().min(1),
  name: z.string().trim().max(140).optional(),
  target_page_height: z.number().finite().min(64).max(30000).optional(),
  final_page_height: z.number().finite().min(64).max(30000).nullable().optional(),
  adaptive_spacing: z.boolean().optional(),
});

const updateSplitSchema = z.object({
  name: z.string().trim().min(1).max(140).optional(),
  target_page_height: z.number().finite().min(64).max(30000).optional(),
  final_page_height: z.number().finite().min(64).max(30000).nullable().optional(),
  adaptive_spacing: z.boolean().optional(),
  cuts: z.array(splitCutLineSchema).optional(),
  segment_order: z.array(z.number().int().min(0)).optional(),
  placement_mode: sequencePlacementSchema.optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

const executeSplitSchema = z.object({
  cuts: z.array(splitCutLineSchema),
  segment_order: z.array(z.number().int().min(0)).optional(),
  target_page_height: z.number().finite().min(64).max(30000).optional(),
  final_page_height: z.number().finite().min(64).max(30000).nullable().optional(),
  adaptive_spacing: z.boolean().optional(),
  placementMode: sequencePlacementSchema.optional(),
  replacePreviousOutputs: z.boolean().optional(),
  deleteOriginalAssets: z.boolean().optional(),
});

const pageMergeConfigSchema = z.object({
  pageIds: z.array(z.string().min(1)).min(2, 'Select at least 2 pages to merge.'),
  direction: z.enum(['vertical', 'horizontal']),
  spacing: z.number().finite().min(0).max(2000),
  alignment: z.enum(['start', 'center', 'end']),
  scaling: z.enum(['none', 'fit_min', 'fit_max', 'custom']),
  customTargetSize: z.number().finite().min(32).max(20000).nullable().optional(),
  backgroundColor: z.string().min(1).max(32),
  transparentBackground: z.boolean().optional(),
  crop: z
    .object({
      x: z.number().finite().min(0),
      y: z.number().finite().min(0),
      width: z.number().finite().min(1),
      height: z.number().finite().min(1),
    })
    .nullable()
    .optional(),
  outputFormat: z.enum(['png', 'webp', 'jpeg']),
  quality: z.number().finite().min(1).max(100).optional(),
  addAsChapterPage: z.boolean().optional(),
  placementMode: sequencePlacementSchema.optional(),
  deleteOriginalAssets: z.boolean().optional(),
  fileName: z.string().trim().max(120).optional(),
});

const exportRawPageSchema = z.object({
  format: z.enum(['png', 'jpeg', 'webp']),
  quality: z.number().finite().min(1).max(100),
  targetWidth: z.number().int().min(1).max(20000).optional(),
  targetHeight: z.number().int().min(1).max(40000).optional(),
  transparentBackground: z.boolean().optional(),
  backgroundColor: z.string().max(32).optional(),
  useEditedIfAvailable: z.boolean().optional(),
});

const cleaningEnabledClassesSchema = z.object({
  text: z.boolean(),
  onomatopoeia: z.boolean(),
  bubble: z.boolean(),
  panel: z.boolean(),
});

const startCleaningDetectionSchema = z.object({
  modelId: z.string().min(1).max(128).optional(),
  confidenceThreshold: z.number().finite().min(0.05).max(0.95).optional(),
  iouThreshold: z.number().finite().min(0.1).max(0.95).optional(),
  executionProvider: z.enum(['cpu', 'cuda', 'dml', 'coreml']).optional(),
  enabledClasses: cleaningEnabledClassesSchema.optional(),
  maskExpansionPx: z.number().int().min(0).max(48).optional(),
  autoGenerateMask: z.boolean().optional(),
});

const toggleCleaningDetectionSchema = z.object({
  included_in_mask: z.boolean(),
  review_status: z.enum(['pending', 'approved', 'rejected']).optional(),
});

const reviewCleaningDetectionSchema = z.object({
  review_status: z.enum(['pending', 'approved', 'rejected']),
  included_in_mask: z.boolean().optional(),
  enabledClasses: cleaningEnabledClassesSchema.optional(),
  maskExpansionPx: z.number().int().min(0).max(48).optional(),
  mergeNearbyPx: z.number().int().min(0).max(48).optional(),
});

const startBatchCleaningDetectionSchema = z.object({
  scope: z.enum(['chapter', 'project']).optional(),
  pageIds: z.array(z.string().min(1)).max(1000).optional(),
  modelId: z.string().min(1).max(128).optional(),
  confidenceThreshold: z.number().finite().min(0.05).max(0.95).optional(),
  iouThreshold: z.number().finite().min(0.1).max(0.95).optional(),
  executionProvider: z.enum(['cpu', 'cuda', 'dml', 'coreml']).optional(),
  enabledClasses: cleaningEnabledClassesSchema.optional(),
  maskExpansionPx: z.number().int().min(0).max(15).optional(),
  skipAlreadyDetected: z.boolean().optional(),
});

const rebuildCleaningMaskSchema = z.object({
  maskExpansionPx: z.number().int().min(0).max(48).optional(),
  mergeNearbyPx: z.number().int().min(0).max(48).optional(),
  enabledClasses: cleaningEnabledClassesSchema.optional(),
  activateClassGroups: z.array(z.enum(['text', 'onomatopoeia', 'bubble', 'panel'])).max(4).optional(),
  selectedDetectionIds: z.array(z.string().min(1)).max(500).optional(),
  persistSettings: z.boolean().optional(),
});

const startMaskGenerationSchema = z.object({
  modelId: z.string().min(1).max(128).optional(),
  maskExpansionPx: z.number().int().min(0).max(48).optional(),
  mergeNearbyPx: z.number().int().min(0).max(48).optional(),
  enabledClasses: cleaningEnabledClassesSchema.optional(),
  selectedDetectionIds: z.array(z.string().min(1)).max(500).optional(),
  runDetectionIfEmpty: z.boolean().optional(),
});

const startInpaintingSchema = z.object({
  maskId: z.string().min(1).optional(),
  strategy: z.enum(['lama_manga_onnx', 'aot_inpainting_onnx', 'flat_background_fill']).optional(),
  modelId: z.string().min(1).max(128).optional(),
  executionProvider: z.enum(['cpu', 'cuda', 'dml', 'coreml']).optional(),
  tileSize: z.number().int().min(256).max(1024).optional(),
  tileOverlap: z.number().int().min(16).max(256).optional(),
  flatFillVarianceThreshold: z.number().finite().min(1).max(80).optional(),
});

export const chapterRouter = Router({ mergeParams: true });

chapterRouter.get('/', listChapters);
chapterRouter.post('/reorder', validateBody(reorderSchema), reorderChapters);
chapterRouter.get('/:chapterId', getChapterDetail);
chapterRouter.post('/', validateBody(createChapterSchema), createChapter);
chapterRouter.patch('/:chapterId', validateBody(updateChapterSchema), updateChapter);
chapterRouter.post('/:chapterId/cover', uploadImageMiddleware.single('file'), uploadChapterCover);
chapterRouter.post('/:chapterId/duplicate', duplicateChapter);
chapterRouter.delete('/:chapterId', deleteChapter);

chapterRouter.get('/:chapterId/storage/summary', getChapterStorageSummary);
chapterRouter.post(
  '/:chapterId/storage/cleanup',
  validateBody(cleanupChapterStorageSchema),
  cleanupChapterStorage
);

chapterRouter.post(
  '/:chapterId/pages/check-duplicates',
  validateBody(checkDuplicatesSchema),
  checkPageImportDuplicates
);
chapterRouter.post(
  '/:chapterId/pages/reorder',
  validateBody(reorderSchema),
  reorderChapterPages
);
chapterRouter.post(
  '/:chapterId/pages/remove',
  validateBody(removePagesSchema),
  removeChapterPages
);
chapterRouter.get('/:chapterId/pages/recoverable-assets', listRecoverableChapterAssets);
chapterRouter.post(
  '/:chapterId/pages/recoverable-assets/delete',
  validateBody(deleteRecoverableAssetsSchema),
  deleteRecoverableChapterAssets
);
chapterRouter.delete(
  '/:chapterId/pages/recoverable-assets/:assetId',
  deleteRecoverableChapterAsset
);
chapterRouter.post(
  '/:chapterId/pages/restore-asset',
  validateBody(restoreAssetSchema),
  restoreChapterAssetAsPage
);
chapterRouter.post('/:chapterId/pages/import', uploadImageMiddleware.array('files', 200), importChapterPages);
chapterRouter.post(
  '/:chapterId/pages/:pageId/edited',
  uploadImageMiddleware.single('file'),
  uploadEditedPageImage
);
chapterRouter.patch(
  '/:chapterId/pages/:pageId/status',
  validateBody(updatePageStatusSchema),
  updatePageStatus
);
chapterRouter.delete('/:chapterId/pages/:pageId', deleteChapterPage);

// Phase 6: Long Page Splitter (Stitch & Split)
chapterRouter.get('/:chapterId/splits', listChapterSplits);
chapterRouter.post(
  '/:chapterId/splits',
  validateBody(createSplitFromAssetSchema),
  createChapterSplitFromAsset
);
chapterRouter.post(
  '/:chapterId/splits/stitch',
  validateBody(createStitchSplitSchema),
  createChapterStitchSplit
);
chapterRouter.post(
  '/:chapterId/splits/:splitId/restitch',
  validateBody(createStitchSplitSchema),
  restitchChapterSplit
);
chapterRouter.post(
  '/:chapterId/splits/upload',
  uploadImageMiddleware.single('file'),
  createChapterSplitFromUpload
);
chapterRouter.get('/:chapterId/splits/:splitId', getChapterSplit);
chapterRouter.patch(
  '/:chapterId/splits/:splitId',
  validateBody(updateSplitSchema),
  updateChapterSplit
);
chapterRouter.delete('/:chapterId/splits/:splitId', deleteChapterSplit);
chapterRouter.get('/:chapterId/splits/:splitId/overview', streamSplitOverviewImage);
chapterRouter.get('/:chapterId/splits/:splitId/slice', streamSplitWorkspaceSlice);
chapterRouter.get('/:chapterId/splits/:splitId/inspect-cut', streamCutInspectionSlice);
chapterRouter.get('/:chapterId/splits/:splitId/preview-segment', streamSplitSegmentPreview);
chapterRouter.post(
  '/:chapterId/splits/:splitId/execute',
  validateBody(executeSplitSchema),
  executeChapterSplit
);

// Phase 6: Page Merging
chapterRouter.get('/:chapterId/merges', listChapterMerges);
chapterRouter.post(
  '/:chapterId/merges/preview',
  validateBody(pageMergeConfigSchema),
  previewPageMerge
);
chapterRouter.post(
  '/:chapterId/merges/execute',
  validateBody(pageMergeConfigSchema),
  executePageMerge
);

// Phase 6: Page Export
chapterRouter.post(
  '/:chapterId/pages/:pageId/export/save',
  uploadImageMiddleware.single('file'),
  saveRenderedPageExport
);
chapterRouter.post(
  '/:chapterId/pages/:pageId/export/raw',
  validateBody(exportRawPageSchema),
  exportRawPageImage
);

chapterRouter.get('/:chapterId/pages/:pageId/editor', getPageEditorDocument);
chapterRouter.put(
  '/:chapterId/pages/:pageId/editor',
  validateBody(saveEditorDocumentSchema),
  savePageEditorDocument
);
chapterRouter.patch(
  '/:chapterId/pages/:pageId/editor/background',
  validateBody(setEditorBackgroundSchema),
  setPageEditorBackground
);
chapterRouter.post(
  '/:chapterId/editor/assets',
  uploadImageMiddleware.single('file'),
  uploadEditorLayerAsset
);

chapterRouter.get('/:chapterId/pages/:pageId/translations', listPageTranslations);
chapterRouter.post(
  '/:chapterId/pages/:pageId/translations',
  validateBody(createTranslationSchema),
  createPageTranslation
);
chapterRouter.patch(
  '/:chapterId/pages/:pageId/translations/:translationId',
  validateBody(updateTranslationSchema),
  updatePageTranslation
);
chapterRouter.delete(
  '/:chapterId/pages/:pageId/translations/:translationId',
  deletePageTranslation
);

// Phase 5: Text Regions, OCR, Attribution, Manual Translation, Jobs & Editor Sync
chapterRouter.get('/:chapterId/pages/:pageId/regions', listPageTextRegions);
chapterRouter.post(
  '/:chapterId/pages/:pageId/regions',
  validateBody(createTextRegionSchema),
  createManualTextRegion
);
chapterRouter.post(
  '/:chapterId/pages/:pageId/regions/reorder',
  validateBody(reorderRegionsSchema),
  reorderTextRegions
);
chapterRouter.post('/:chapterId/pages/:pageId/regions/suggest-order', suggestTextRegionOrder);
chapterRouter.post(
  '/:chapterId/pages/:pageId/regions/attribution',
  validateBody(assignAttributionSchema),
  assignTextRegionAttribution
);
chapterRouter.post(
  '/:chapterId/pages/:pageId/regions/sync-editor',
  validateBody(syncEditorSchema),
  syncRegionsToPixiEditor
);
chapterRouter.patch(
  '/:chapterId/pages/:pageId/regions/:regionId',
  validateBody(updateTextRegionBoundsSchema),
  updateTextRegionBounds
);
chapterRouter.patch(
  '/:chapterId/pages/:pageId/regions/:regionId/source',
  validateBody(updateRegionSourceSchema),
  updateTextRegionSourceReview
);
chapterRouter.post(
  '/:chapterId/pages/:pageId/regions/:regionId/reconstruct',
  validateBody(reconstructLinesSchema),
  reconstructTextRegionLines
);
chapterRouter.patch(
  '/:chapterId/pages/:pageId/regions/:regionId/translation',
  validateBody(updateRegionTranslationSchema),
  updateTextRegionTranslation
);
chapterRouter.get('/:chapterId/pages/:pageId/regions/:regionId/crop', getTextRegionCropImage);
chapterRouter.delete('/:chapterId/pages/:pageId/regions/:regionId', deleteTextRegion);

chapterRouter.get('/:chapterId/pages/:pageId/bubbles', listPageBubbles);
chapterRouter.post(
  '/:chapterId/pages/:pageId/bubbles/detect',
  validateBody(detectBubblesSchema),
  detectPageBubbles
);
chapterRouter.get(
  '/:chapterId/pages/:pageId/bubbles/:bubbleId/mask',
  getPageBubbleMaskImage
);

chapterRouter.post(
  '/:chapterId/pages/:pageId/detect',
  validateBody(startDetectionSchema),
  startDetectionJob
);
chapterRouter.post('/:chapterId/pages/:pageId/ocr', validateBody(startOcrSchema), startOcrJob);
chapterRouter.get('/:chapterId/pages/:pageId/jobs', listPageProcessingJobs);
chapterRouter.get('/:chapterId/pages/:pageId/jobs/:jobId', getPageProcessingJob);
chapterRouter.post('/:chapterId/pages/:pageId/jobs/:jobId/cancel', cancelPageProcessingJob);
chapterRouter.post('/:chapterId/pages/:pageId/jobs/:jobId/retry', retryPageProcessingJob);

// Phase 7A: Node.js Native ONNX Cleaning (Detect -> Mask -> Edit -> Inpaint -> Approve)
chapterRouter.post(
  '/:chapterId/cleaning/batch-detect',
  validateBody(startBatchCleaningDetectionSchema),
  startBatchCleaningDetection
);
chapterRouter.get('/:chapterId/cleaning/batch-detect/latest', getLatestBatchCleaningDetection);
chapterRouter.get('/:chapterId/pages/:pageId/cleaning', getPageCleaningState);
chapterRouter.patch(
  '/:chapterId/pages/:pageId/cleaning/detections/:detectionId',
  validateBody(toggleCleaningDetectionSchema),
  toggleCleaningDetectionIncluded
);
chapterRouter.post(
  '/:chapterId/pages/:pageId/cleaning/detections/:detectionId/review',
  validateBody(reviewCleaningDetectionSchema),
  reviewCleaningDetection
);
chapterRouter.post(
  '/:chapterId/pages/:pageId/cleaning/detections/approve-all',
  approveAllCleaningDetections
);
chapterRouter.post(
  '/:chapterId/pages/:pageId/cleaning/mask',
  uploadImageMiddleware.fields([
    { name: 'file', maxCount: 1 },
    { name: 'manualDelta', maxCount: 1 },
  ]),
  savePageMask
);
chapterRouter.post(
  '/:chapterId/pages/:pageId/cleaning/mask/rebuild',
  validateBody(rebuildCleaningMaskSchema),
  rebuildPageMask
);
chapterRouter.delete('/:chapterId/pages/:pageId/cleaning/mask', clearPageMask);
chapterRouter.post(
  '/:chapterId/pages/:pageId/cleaning/jobs/detect',
  validateBody(startCleaningDetectionSchema),
  startCleaningDetectionJob
);
chapterRouter.post(
  '/:chapterId/pages/:pageId/cleaning/jobs/generate-mask',
  validateBody(startMaskGenerationSchema),
  startMaskGenerationJob
);
chapterRouter.post(
  '/:chapterId/pages/:pageId/cleaning/jobs/inpaint',
  validateBody(startInpaintingSchema),
  startInpaintingJob
);
chapterRouter.get('/:chapterId/pages/:pageId/cleaning/jobs/:jobId', getCleaningJob);
chapterRouter.post('/:chapterId/pages/:pageId/cleaning/jobs/:jobId/cancel', cancelCleaningJob);
chapterRouter.post('/:chapterId/pages/:pageId/cleaning/jobs/:jobId/retry', retryCleaningJob);
chapterRouter.post(
  '/:chapterId/pages/:pageId/cleaning/versions/:versionId/approve',
  approveCleanVersion
);
chapterRouter.post(
  '/:chapterId/pages/:pageId/cleaning/versions/:versionId/reject',
  rejectCleanVersion
);
chapterRouter.post(
  '/:chapterId/cleaning/external-import',
  uploadImageMiddleware.array('files', 200),
  importExternalCleanPages
);
