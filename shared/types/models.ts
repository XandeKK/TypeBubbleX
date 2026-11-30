import type {
  CleaningModelDownloadState,
  CleaningModelOnnxMetadata,
  CleaningModelValidationStatus,
} from './phase7a.ts';

export type AiModelCategory = 'image_cleaning' | 'ocr' | 'object_detection';

export type AiModelProvider =
  | 'cleaning_onnx'
  | 'manga_ocr_onnx'
  | 'paddle_ocr_onnx'
  | 'yolo_onnx';

export type AiModelTask =
  | 'cleaning_detector'
  | 'cleaning_inpainter'
  | 'manga_ocr'
  | 'paddle_ocr_det'
  | 'paddle_ocr_rec'
  | 'yolo_detector';

export type AiModelArtifactRole =
  | 'onnx_model'
  | 'encoder_onnx'
  | 'decoder_onnx'
  | 'vocab'
  | 'det_onnx'
  | 'rec_onnx'
  | 'dict';

export interface AiModelArtifactSpec {
  role: AiModelArtifactRole;
  label: string;
  /** Relative subdirectory inside `data/models/`, e.g. `cleaning`, `manga-ocr`, `paddleocr/det` */
  storageSubDir: string;
  /** Final safe basename stored on disk (no directory separators) */
  fileName: string;
  /** Upstream pinned commit download URL (empty string for local-only models such as YOLO) */
  downloadUrl: string;
  sizeBytes: number;
  /** Expected 64-char hex SHA-256 digest when verified from upstream */
  sha256: string;
  /** True when multiple catalog variants intentionally reuse this exact file on disk */
  sharedArtifact?: boolean;
}

export interface AiModelCatalogEntry {
  id: string;
  name: string;
  category: AiModelCategory;
  provider: AiModelProvider;
  task: AiModelTask;
  version: string;
  repoId: string;
  revision: string;
  repoUrl: string;
  license: string;
  upstreamNotice: string;
  architecture: string;
  inputSpec: string;
  description: string;
  recommended: boolean;
  /** Languages supported (for OCR models) */
  languages?: string[];
  /** Whether this model supports managed on-demand download via ModelDownloadService */
  isDownloadable: boolean;
  /** Whether this model represents a user-supplied local configuration (e.g., YOLO) */
  isLocalConfigured?: boolean;
  /** Relative path to documentation when applicable (e.g., YOLO training guide) */
  docsPath?: string;
  artifacts: AiModelArtifactSpec[];
  /** Aggregate expected size in bytes across all artifacts */
  totalSizeBytes: number;
}

export interface AiModelArtifactStatus {
  role: AiModelArtifactRole;
  label: string;
  fileName: string;
  relativeModelPath: string;
  localPath: string | null;
  installed: boolean;
  expectedSizeBytes: number;
  actualSizeBytes: number | null;
  expectedSha256: string;
  actualSha256: string | null;
  sha256Verified: boolean;
  sharedArtifact: boolean;
}

export interface AiModelValidationDetails {
  /** Per-ONNX artifact graph signatures (e.g., encoder & decoder, or single model) */
  graphs: Array<{
    role: AiModelArtifactRole;
    fileName: string;
    metadata: CleaningModelOnnxMetadata;
  }>;
  dictionaryEntries?: number;
  vocabSize?: number;
  notes?: string[];
}

export type AiModelCompatibilityStatus =
  | 'compatible'
  | 'incompatible'
  | 'not_installed'
  | 'missing_config';

export interface AiModelStatusRecord extends AiModelCatalogEntry {
  installed: boolean;
  /** True when only some files in a multi-file model bundle exist on disk */
  partiallyInstalled: boolean;
  active: boolean;
  actualSizeBytes: number | null;
  sha256Verified: boolean;
  validationStatus: CleaningModelValidationStatus;
  validationError: string | null;
  compatibilityStatus: AiModelCompatibilityStatus;
  validationDetails: AiModelValidationDetails | null;
  artifactStatuses: AiModelArtifactStatus[];
  downloadState: CleaningModelDownloadState;
  installedAt: string | null;
  verifiedAt: string | null;
  /** Configured path for locally configured models like YOLO */
  configuredPath?: string | null;
  /** Extra status summary for local-only or multi-component models */
  runtimeNote?: string | null;
}

export interface PaddleOcrComponentsSummary {
  detectionInstalled: boolean;
  activeDetectionModelId: string | null;
  activeDetectionPath: string;
  recognitionInstalled: boolean;
  activeRecognitionModelId: string | null;
  activeRecognitionPath: string;
  activeDictPath: string;
  orientationNote: string;
}

export interface UnifiedModelsOverview {
  modelsDir: string;
  onnxRuntimeAvailable: boolean;
  onnxRuntimeVersion: string;
  nodeVersion: string;
  categories: {
    image_cleaning: { total: number; installed: number };
    ocr: { total: number; installed: number };
    object_detection: { total: number; installed: number };
  };
  activeSelections: {
    cleaningDetectorModelId: string;
    cleaningInpainterModelId: string;
    ocrProviderId: string;
    mangaOcrModelId: string | null;
    paddleDetModelId: string | null;
    paddleRecModelId: string | null;
    yoloConfiguredPath: string;
    yoloVariant: string;
  };
  paddleOcrSummary: PaddleOcrComponentsSummary;
  models: AiModelStatusRecord[];
}
