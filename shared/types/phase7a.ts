export type CleaningExecutionProvider = 'cpu' | 'cuda' | 'dml' | 'coreml';

export type CleaningModelKind = 'detector' | 'inpainter';

export type CleaningInpaintStrategy =
  | 'lama_manga_onnx'
  | 'aot_inpainting_onnx'
  | 'flat_background_fill';

export type CleaningDetectionClass =
  | 'text'
  | 'onomatopoeia'
  | 'bubble'
  | 'panel'
  | 'text_bubble'
  | 'text_free';

export type CleaningDetectorCapability = 'instance_segmentation' | 'bounding_box';

export type CleaningDetectionReviewStatus = 'pending' | 'approved' | 'rejected';

export interface CleaningSegmentationClassSelection {
  text: boolean;
  onomatopoeia: boolean;
  bubble: boolean;
  panel: boolean;
}

export const DEFAULT_CLEANING_CLASS_SELECTION: CleaningSegmentationClassSelection = {
  text: true,
  onomatopoeia: false,
  bubble: false,
  panel: false,
};

export type CleaningJobType = 'detect_text' | 'generate_mask' | 'inpaint' | 'flat_fill';

export type CleaningJobStatus =
  | 'pending'
  | 'detecting'
  | 'detection_review'
  | 'generating_mask'
  | 'mask_review'
  | 'inpainting'
  | 'completed'
  | 'failed'
  | 'cancelled';

export type CleaningMaskSourceType =
  | 'provider_generated'
  | 'manual'
  | 'edited_from_provider';

export type CleanVersionSourceType = 'inpainting' | 'external_import' | 'manual_edit';

export type CleanVersionStatus = 'candidate' | 'approved' | 'rejected';

export type PageCleaningStatus =
  | 'original_only'
  | 'detection_available'
  | 'mask_available'
  | 'inpainting_in_progress'
  | 'clean_available'
  | 'clean_approved';

export type CleaningModelValidationStatus =
  | 'unverified'
  | 'valid'
  | 'invalid'
  | 'corrupted';

export type CleaningModelDownloadStatus =
  | 'idle'
  | 'downloading'
  | 'paused'
  | 'verifying'
  | 'completed'
  | 'failed'
  | 'cancelled';

export interface CleaningProviderConfig {
  detectorModelId: string;
  inpainterModelId: string;
  inpaintStrategy: CleaningInpaintStrategy;
  executionProvider: CleaningExecutionProvider;
  maxConcurrentJobs: number;
  detectionConfidence: number;
  detectionIouThreshold: number;
  maskExpansionPx: number;
  mergeNearbyPx: number;
  enabledClasses: CleaningSegmentationClassSelection;
  tileSize: number;
  tileOverlap: number;
  flatFillVarianceThreshold: number;
}

export interface CleaningModelCatalogEntry {
  id: string;
  name: string;
  kind: CleaningModelKind;
  capability?: CleaningDetectorCapability;
  supportedClasses?: CleaningDetectionClass[];
  version: string;
  repoId: string;
  revision: string;
  fileName: string;
  downloadUrl: string;
  repoUrl: string;
  sizeBytes: number;
  sha256: string;
  license: string;
  upstreamNotice: string;
  architecture: string;
  inputSpec: string;
  recommended: boolean;
  description: string;
}

export interface CleaningModelOnnxTensorInfo {
  name: string;
  type: string;
  shape: Array<number | string>;
}

export interface CleaningModelOnnxMetadata {
  inputs: CleaningModelOnnxTensorInfo[];
  outputs: CleaningModelOnnxTensorInfo[];
  executionProvider: string;
  loadTimeMs: number;
}

export interface CleaningModelDownloadState {
  status: CleaningModelDownloadStatus;
  downloadedBytes: number;
  totalBytes: number;
  progress: number;
  speedBytesPerSec: number;
  error: string | null;
  updatedAt: string;
}

export interface CleaningModelStatusRecord extends CleaningModelCatalogEntry {
  installed: boolean;
  filePath: string | null;
  actualSizeBytes: number | null;
  sha256Verified: boolean;
  validationStatus: CleaningModelValidationStatus;
  validationError: string | null;
  compatibilityStatus: 'compatible' | 'incompatible' | 'not_installed';
  onnxMetadata: CleaningModelOnnxMetadata | null;
  downloadState: CleaningModelDownloadState;
  installedAt: string | null;
  verifiedAt: string | null;
}

export interface GpuLibraryCheck {
  name: string;
  requiredVersion: string;
  found: boolean;
  foundPaths: string[];
  inRuntimeSearchPath: boolean;
  symlinkMissing?: boolean;
  incompatibleVersionFound?: string | null;
}

export interface GpuRuntimeProbeResult {
  attempted: boolean;
  passed: boolean;
  executionProvider: CleaningExecutionProvider;
  durationMs: number | null;
  error: string | null;
  checkedAt: string;
}

export type GpuDiagnosticsStatus =
  | 'ready'
  | 'missing_ep_binaries'
  | 'missing_cuda'
  | 'missing_cudnn'
  | 'missing_cudnn_symlink'
  | 'cudnn_version_mismatch'
  | 'library_path_unconfigured'
  | 'probe_failed'
  | 'unsupported_platform';

export interface GpuRuntimeDiagnostics {
  onnxRuntimeVersion: string;
  expectedCudaVersion: string;
  expectedCudnnVersion: string;
  platform: string;
  arch: string;
  cudaAvailable: boolean;
  status: GpuDiagnosticsStatus;
  summary: string;
  gpuDetected: boolean;
  gpuName: string | null;
  driverVersion: string | null;
  cudaEpBinaryFound: boolean;
  cudaEpBinaryPath: string | null;
  sharedEpBinaryFound: boolean;
  libraries: {
    cudart: GpuLibraryCheck;
    cublas: GpuLibraryCheck;
    cublasLt: GpuLibraryCheck;
    cudnn: GpuLibraryCheck;
    cudnnUnversioned: GpuLibraryCheck;
  };
  currentLibrarySearchPaths: string[];
  discoveredLibraryDirs: string[];
  missingFromSearchPathDirs: string[];
  recommendedLdLibraryPath: string | null;
  recommendations: string[];
  probe: GpuRuntimeProbeResult | null;
  checkedAt: string;
}

export interface CleaningRuntimeOverview {
  engine: 'nodejs_onnxruntime';
  nodeVersion: string;
  onnxRuntimeVersion: string;
  platform: string;
  arch: string;
  availableExecutionProviders: CleaningExecutionProvider[];
  activeExecutionProvider: CleaningExecutionProvider;
  modelsDir: string;
  maxConcurrentJobs: number;
  activeJobs: number;
  loadedSessions: Array<{
    modelId: string;
    executionProvider: string;
    loadedAt: string;
  }>;
  memoryUsageMb: {
    rss: number;
    heapUsed: number;
    external: number;
  };
  config: CleaningProviderConfig;
  models: CleaningModelStatusRecord[];
  gpuDiagnostics?: GpuRuntimeDiagnostics;
  checkedAt: string;
}

export interface CleaningDetectionRecord {
  id: string;
  project_id: string;
  chapter_id: string;
  page_id: string;
  model_id: string;
  class_id: number;
  class_name: CleaningDetectionClass;
  confidence: number;
  x: number;
  y: number;
  width: number;
  height: number;
  tile_index: number;
  included_in_mask: boolean;
  review_status: CleaningDetectionReviewStatus;
  has_mask: boolean;
  mask_relative_path: string | null;
  mask_bbox_x: number | null;
  mask_bbox_y: number | null;
  mask_bbox_width: number | null;
  mask_bbox_height: number | null;
  mask_pixel_count: number;
  created_at: string;
  updated_at: string;
}

export interface CleaningMaskRecord {
  id: string;
  project_id: string;
  chapter_id: string;
  page_id: string;
  asset_id: string;
  base_mask_asset_id: string | null;
  manual_delta_asset_id: string | null;
  source_type: CleaningMaskSourceType;
  provider_id: string | null;
  width: number;
  height: number;
  is_active: boolean;
  metadata: Record<string, unknown>;
  created_at: string;
  updated_at: string;
}

export interface PageCleanVersionRecord {
  id: string;
  project_id: string;
  chapter_id: string;
  page_id: string;
  asset_id: string;
  file_name: string | null;
  mask_id: string | null;
  job_id: string | null;
  source_type: CleanVersionSourceType;
  provider_id: string | null;
  provider_version: string | null;
  status: CleanVersionStatus;
  is_approved: boolean;
  width: number;
  height: number;
  dimension_mismatch: boolean;
  metadata: Record<string, unknown>;
  created_at: string;
  updated_at: string;
}

export interface CleaningJobRecord {
  id: string;
  project_id: string;
  chapter_id: string;
  page_id: string;
  provider_id: string;
  provider_version: string | null;
  job_type: CleaningJobType;
  input_image_path: string;
  mask_id: string | null;
  mask_path: string | null;
  output_asset_id: string | null;
  output_image_path: string | null;
  config: Record<string, unknown>;
  status: CleaningJobStatus;
  progress: number;
  stage: string;
  error_code: string | null;
  error_message: string | null;
  logs: string;
  created_at: string;
  started_at: string | null;
  completed_at: string | null;
  updated_at: string;
}

export interface PageCleaningSummary {
  status: PageCleaningStatus;
  detections_count: number;
  text_detections_count: number;
  onomatopoeia_detections_count: number;
  bubble_detections_count: number;
  panel_detections_count: number;
  segmentation_masks_count: number;
  pending_detections_count: number;
  approved_detections_count: number;
  rejected_detections_count: number;
  active_mask_id: string | null;
  active_mask_asset_id: string | null;
  mask_count: number;
  approved_clean_version_id: string | null;
  approved_clean_asset_id: string | null;
  latest_clean_version_id: string | null;
  latest_clean_asset_id: string | null;
  clean_versions_count: number;
  active_job_id: string | null;
  active_job_status: CleaningJobStatus | null;
}

export interface PageCleaningState {
  page_id: string;
  original_asset_id: string | null;
  original_width: number | null;
  original_height: number | null;
  summary: PageCleaningSummary;
  detections: CleaningDetectionRecord[];
  active_mask: CleaningMaskRecord | null;
  masks: CleaningMaskRecord[];
  clean_versions: PageCleanVersionRecord[];
  jobs: CleaningJobRecord[];
}

export interface ExternalCleanImportMappingInput {
  fileIndex: number;
  pageId: string;
  approveImmediately?: boolean;
}

export interface ExternalCleanImportItemResult {
  fileIndex: number;
  fileName: string;
  pageId: string;
  pageNumber: number | null;
  success: boolean;
  version: PageCleanVersionRecord | null;
  dimensionMismatch: boolean;
  warnings: string[];
  error: string | null;
}

export interface ExternalCleanImportResult {
  total: number;
  succeeded: number;
  failed: number;
  items: ExternalCleanImportItemResult[];
}

export type CleaningBatchDetectionScope = 'chapter' | 'project';

export type CleaningBatchDetectionStatus =
  | 'queued'
  | 'running'
  | 'completed'
  | 'completed_with_errors'
  | 'cancelled'
  | 'failed';

export type CleaningBatchPageStatus =
  | 'pending'
  | 'running'
  | 'completed'
  | 'skipped'
  | 'failed'
  | 'cancelled';

export interface CleaningBatchPageItem {
  page_id: string;
  chapter_id: string;
  chapter_title: string;
  page_number: number;
  status: CleaningBatchPageStatus;
  detections_count: number;
  segmentation_masks_count: number;
  error_message: string | null;
  started_at: string | null;
  finished_at: string | null;
}

export interface CleaningBatchDetectionRecord {
  id: string;
  project_id: string;
  chapter_id: string | null;
  scope: CleaningBatchDetectionScope;
  status: CleaningBatchDetectionStatus;
  model_id: string;
  total_pages: number;
  completed_pages: number;
  skipped_pages: number;
  failed_pages: number;
  cancelled_pages: number;
  progress: number;
  current_page_id: string | null;
  current_page_number: number | null;
  current_chapter_title: string | null;
  cancel_requested: boolean;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
  items: CleaningBatchPageItem[];
}

