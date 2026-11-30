import type {
  OcrOrientationMode,
  RegionTranslationStatus,
  TextAttributionType,
  TextRegionClass,
  TextWritingDirection,
} from '../constants/domain.ts';
import type { CharacterEntity, GlossaryEntryEntity, LocationEntity } from './database.ts';

export type TextRegionOrigin = 'ai' | 'manual';

export interface OuterBoundingBox {
  x: number;
  y: number;
  width: number;
  height: number;
  confidence?: number;
}

export interface OcrLineBox {
  text: string;
  confidence: number | null;
  cropBox: {
    x: number;
    y: number;
    width: number;
    height: number;
  };
  pagePolygon: Array<{ x: number; y: number }>;
  pageBbox: {
    x: number;
    y: number;
    width: number;
    height: number;
  };
}


export interface AssociatedTextDetection {
  id?: string | null;
  class_id: number;
  class_name: string;
  x: number;
  y: number;
  width: number;
  height: number;
  confidence: number;
}

export interface TextRegionRecord {
  id: string;
  project_id: string;
  chapter_id: string;
  page_id: string;
  origin: TextRegionOrigin;
  region_class: TextRegionClass;
  reading_order: number;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  orientation_mode: OcrOrientationMode;
  outer_bbox: OuterBoundingBox | null;
  segmentation: Array<{ x: number; y: number }> | null;
  associated_text_detections?: AssociatedTextDetection[] | null;
  manually_edited?: boolean;
  source_detection_id?: string | null;
  detection_confidence: number | null;
  detection_provider: string | null;
  detection_model_version: string | null;
  crop_asset_path: string | null;
  crop_checksum: string | null;
  ocr_raw_text: string;
  ocr_reconstructed_text: string;
  ocr_line_boxes: OcrLineBox[] | null;
  ocr_confidence: number | null;
  ocr_provider: string | null;
  ocr_language: string;
  ocr_processed_at: string | null;
  corrected_source_text: string;
  writing_direction: TextWritingDirection;
  source_reviewed: boolean;
  source_modified_after_translation: boolean;
  attribution_type: TextAttributionType;
  speaker_character_id: string | null;
  attribution_label: string;
  translated_text: string;
  translation_status: RegionTranslationStatus;
  translation_notes: string;
  translation_updated_at: string | null;
  editor_layer_id: string | null;
  last_imported_at: string | null;
  imported_translation_snapshot: string | null;
  created_at: string;
  updated_at: string;
}

export interface CreateTextRegionInput {
  origin?: TextRegionOrigin;
  region_class?: TextRegionClass;
  reading_order?: number;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation?: number;
  orientation_mode?: OcrOrientationMode;
  writing_direction?: TextWritingDirection;
  attribution_type?: TextAttributionType;
  speaker_character_id?: string | null;
  attribution_label?: string;
}

export interface UpdateTextRegionBoundsInput {
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  rotation?: number;
  orientation_mode?: OcrOrientationMode;
  writing_direction?: TextWritingDirection;
  region_class?: TextRegionClass;
  reading_order?: number;
}

export interface UpdateTextRegionSourceReviewInput {
  corrected_source_text?: string;
  writing_direction?: TextWritingDirection;
  orientation_mode?: OcrOrientationMode;
  source_reviewed?: boolean;
}

export interface UpdateTextRegionAttributionInput {
  attribution_type: TextAttributionType;
  speaker_character_id?: string | null;
  attribution_label?: string;
}

export interface UpdateTextRegionTranslationInput {
  translated_text?: string;
  translation_status?: RegionTranslationStatus;
  translation_notes?: string;
}

export type DetectionProviderId = 'rfdetr_seg_2xl' | 'yolo_onnx' | 'custom_yolo_onnx';
export type YoloModelVariant = 'yolo26' | 'yolo11' | 'custom';
export type ExecutionProviderType = 'cpu' | 'cuda' | 'dml';

export interface DetectedBubbleRecord {
  id: string;
  page_id: string;
  model_id: string;
  class_id: number;
  class_name: 'bubble';
  confidence: number;
  x: number;
  y: number;
  width: number;
  height: number;
  has_mask: boolean;
  mask_relative_path: string | null;
  mask_bbox_x: number | null;
  mask_bbox_y: number | null;
  mask_bbox_width: number | null;
  mask_bbox_height: number | null;
  mask_pixel_count: number;
  /** Simplified outer contour polygon of the segmentation mask in original image pixel coordinates */
  mask_polygon: Array<{ x: number; y: number }> | null;
  /** Existing OCR TextRegionRecord IDs spatially associated with this bubble (non-destructive) */
  associated_region_ids: string[];
  created_at: string;
  updated_at: string;
}

export interface PageBubblesResponse {
  page_id: string;
  model_id: string;
  model_name: string;
  model_installed: boolean;
  model_version: string;
  model_reason: string | null;
  cache_valid: boolean;
  cache_hit: boolean;
  image_width: number;
  image_height: number;
  detected_at: string | null;
  bubbles: DetectedBubbleRecord[];
}

export interface DetectionProviderConfig {
  providerId: DetectionProviderId;
  modelVariant: YoloModelVariant;
  modelPath: string;
  confidenceThreshold: number;
  iouThreshold: number;
  inputSize: number;
  executionProvider: ExecutionProviderType;
  classes: TextRegionClass[];
  /** Maps numeric YOLO class index -> TypeBubbleX region class (or 'outer_bubble' to separate container bounds). */
  classMapping: Record<number, TextRegionClass | 'outer_bubble'>;
}

export type OcrProviderId = 'manga_ocr_onnx' | 'paddle_ocr_onnx';

export interface OcrPreprocessOptions {
  grayscale: boolean;
  contrastBoost: number;
  paddingPx: number;
  upscaleSmallCrops: boolean;
  preserveVerticalOrientation: boolean;
}

export interface OcrProviderConfig {
  providerId: OcrProviderId;
  mangaOcrEncoderPath: string;
  mangaOcrDecoderPath: string;
  mangaOcrVocabPath: string;
  paddleDetModelPath: string;
  paddleRecModelPath: string;
  paddleDictPath: string;
  executionProvider: ExecutionProviderType;
  preprocess: OcrPreprocessOptions;
}

export interface ProviderAvailabilityStatus {
  providerId: string;
  label: string;
  available: boolean;
  reason: string | null;
  missingPaths: string[];
  executionProvider: ExecutionProviderType;
  details?: Record<string, unknown>;
}

export interface Phase5ProvidersStatus {
  detection: ProviderAvailabilityStatus;
  ocr: ProviderAvailabilityStatus;
  availableDetectionProviders: ProviderAvailabilityStatus[];
  availableOcrProviders: ProviderAvailabilityStatus[];
}

export type ProcessingJobType = 'detect_regions' | 'ocr_batch' | 'ocr_single';
export type ProcessingJobStatus = 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';

export interface ProcessingJobRecord {
  id: string;
  project_id: string;
  chapter_id: string;
  page_id: string;
  job_type: ProcessingJobType;
  provider_id: string;
  status: ProcessingJobStatus;
  stage: string;
  total_items: number;
  completed_items: number;
  failed_items: number;
  target_region_ids: string[];
  error_message: string | null;
  warnings: string[];
  created_at: string;
  started_at: string | null;
  completed_at: string | null;
  updated_at: string;
}

export interface EditorSyncResult {
  page_id: string;
  createdLayerCount: number;
  updatedLayerCount: number;
  skippedCount: number;
  syncedRegionIds: string[];
  documentVersion: number;
}

export type ReferenceMatchCategory = 'glossary' | 'character' | 'location';

export interface ReferenceMatch {
  id: string;
  category: ReferenceMatchCategory;
  recordId: string;
  matchedTerm: string;
  registeredName: string;
  approvedTranslation: string | null;
  alternativeForms: string[];
  notes: string;
  description: string;
  start: number;
  end: number;
  record: GlossaryEntryEntity | CharacterEntity | LocationEntity;
}

export interface HighlightedSegment {
  text: string;
  start: number;
  end: number;
  primaryMatch: ReferenceMatch | null;
  overlappingMatches: ReferenceMatch[];
}
