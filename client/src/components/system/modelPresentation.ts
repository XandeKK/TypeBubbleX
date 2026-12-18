import type { AiModelArtifactStatus, AiModelStatusRecord } from '../../../../shared/types/models.ts';
import type {
  CleaningModelDownloadState,
  CleaningModelOnnxMetadata,
  CleaningModelStatusRecord,
  CleaningModelValidationStatus,
} from '../../../../shared/types/phase7a.ts';

/**
 * Normalized read-only view model shared by UnifiedModelManager and CleaningModelManager.
 * All fields derive strictly from existing backend catalog/status records without duplicating
 * model IDs, filenames, download URLs, checksums, or backend behavior.
 */
export interface ModelCardItem {
  id: string;
  name: string;
  version: string;
  description: string;
  architecture: string;
  inputSpec: string;
  license: string;
  upstreamNotice: string;
  repoId: string;
  repoUrl: string;
  recommended: boolean;
  installed: boolean;
  partiallyInstalled: boolean;
  active: boolean;
  isDownloadable: boolean;
  sizeBytes: number;
  sha256Verified: boolean;
  validationStatus: CleaningModelValidationStatus;
  validationError: string | null;
  downloadState: CleaningModelDownloadState;
  languages?: string[];
  configuredPath?: string | null;
  runtimeNote?: string | null;
  docsPath?: string;
  capability?: 'instance_segmentation' | 'bounding_box';
  supportedClasses?: string[];
  artifacts: Array<{
    label: string;
    fileName: string;
    installed: boolean;
    sizeBytes: number;
  }>;
  vocabSize?: number;
  dictionaryEntries?: number;
  graphs?: Array<{
    fileName: string;
    metadata: CleaningModelOnnxMetadata;
  }>;
  activateLabel: string;
}

export function formatModelBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${bytes} B`;
}

const DISPLAY_NAME_BY_ID: Record<string, string> = {
  'koharu-rfdetr-seg-2xl-onnx': 'Koharu RF-DETR Seg 2XL',
  'comic-text-bubble-detector-v4-s-int8': 'Comic Text & Bubble Detector v4-S',
  'comic-text-bubble-detector-int8': 'Comic Text & Bubble Detector',
  'comic-text-bubble-detector-fp32': 'Comic Text & Bubble Detector (FP32)',
  'lama-manga-onnx': 'LaMa Manga Inpainting',
  'aot-inpainting-onnx': 'AOT Manga Inpainting',
  'manga-ocr-int8': 'Manga OCR (INT8)',
  'manga-ocr-fp32': 'Manga OCR (FP32)',
  'paddleocr-det-v3-mobile': 'PaddleOCR Line Detection (v3 Mobile)',
  'paddleocr-det-v5-server': 'PaddleOCR Line Detection (v5 Server)',
  'paddleocr-rec-v5-zh-ja': 'PaddleOCR Recognition — Chinese & Japanese',
  'paddleocr-rec-v5-en': 'PaddleOCR Recognition — English',
  'paddleocr-rec-v5-ko': 'PaddleOCR Recognition — Korean',
  'paddleocr-rec-v5-latin': 'PaddleOCR Recognition — Latin / European',
  'yolo-configured-local': 'Local YOLO Detector',
};

const CONCISE_SUMMARY_BY_ID: Record<string, string> = {
  'koharu-rfdetr-seg-2xl-onnx':
    'Pixel-accurate manga segmentation with irregular masks and bounding boxes for text, SFX, bubbles, and panels.',
  'comic-text-bubble-detector-v4-s-int8':
    'Lightweight bounding-box detector for speech bubbles and text regions on CPU or low-RAM systems.',
  'comic-text-bubble-detector-int8':
    'Quantized bounding-box detector balancing higher recall on complex pages with efficient CPU inference.',
  'comic-text-bubble-detector-fp32':
    'Full-precision bounding-box detector for dense screentones or GPU-accelerated workstations.',
  'lama-manga-onnx':
    'Quality-focused manga inpainting for screentones, gradients, line art, and complex illustrated backgrounds.',
  'aot-inpainting-onnx':
    'Lightweight, fast inpainting (~3x faster on CPU than LaMa) for quick iteration and lower-RAM systems.',
  'manga-ocr-int8':
    'Recommended lightweight Japanese manga OCR package supporting vertical and horizontal text and furigana.',
  'manga-ocr-fp32':
    'Full-precision Japanese manga OCR package for maximum fidelity on noisy scans or GPU systems.',
  'paddleocr-det-v3-mobile':
    'Fast line detector for splitting multi-line speech bubbles into ordered lines before recognition.',
  'paddleocr-det-v5-server':
    'Higher-accuracy line detector for dense multi-line dialogue and low-contrast lettering.',
  'paddleocr-rec-v5-zh-ja':
    'Recognition pack for Simplified and Traditional Chinese, Japanese, and English text.',
  'paddleocr-rec-v5-en':
    'Compact English recognition pack for Western comics and English text QA.',
  'paddleocr-rec-v5-ko':
    'Korean Hangul recognition pack tailored for manhwa and webtoon chapters.',
  'paddleocr-rec-v5-latin':
    'Latin-script recognition pack with accented characters for European languages.',
  'yolo-configured-local':
    'Custom local YOLO bounding-box weights loaded from disk via Detection Settings.',
};

const CAPABILITY_LABEL_BY_ID: Record<string, string> = {
  'koharu-rfdetr-seg-2xl-onnx': 'Instance Segmentation',
  'comic-text-bubble-detector-v4-s-int8': 'Bounding Boxes',
  'comic-text-bubble-detector-int8': 'Bounding Boxes',
  'comic-text-bubble-detector-fp32': 'Bounding Boxes',
  'yolo-configured-local': 'Bounding Boxes',
  'lama-manga-onnx': 'Quality Inpainting',
  'aot-inpainting-onnx': 'Lightweight Inpainting',
  'manga-ocr-int8': 'Full Package',
  'manga-ocr-fp32': 'Full Package',
  'paddleocr-det-v3-mobile': 'Line Detection',
  'paddleocr-det-v5-server': 'Line Detection',
  'paddleocr-rec-v5-zh-ja': 'Recognition + Dict',
  'paddleocr-rec-v5-en': 'Recognition + Dict',
  'paddleocr-rec-v5-ko': 'Recognition + Dict',
  'paddleocr-rec-v5-latin': 'Recognition + Dict',
};

export function getModelDisplayName(item: Pick<ModelCardItem, 'id' | 'name'>): string {
  return DISPLAY_NAME_BY_ID[item.id] ?? item.name;
}

export function getModelShortDescription(item: Pick<ModelCardItem, 'id' | 'description'>): string {
  return CONCISE_SUMMARY_BY_ID[item.id] ?? item.description;
}

export function getModelCapabilityTag(item: Pick<ModelCardItem, 'id' | 'capability'>): string | null {
  if (CAPABILITY_LABEL_BY_ID[item.id]) return CAPABILITY_LABEL_BY_ID[item.id];
  if (item.capability === 'instance_segmentation') return 'Instance Segmentation';
  if (item.capability === 'bounding_box') return 'Bounding Boxes';
  return null;
}

export function getModelPrecisionLabel(item: Pick<ModelCardItem, 'architecture' | 'version' | 'name'>): string {
  const combined = `${item.architecture} ${item.version} ${item.name}`;
  if (/\bint8\b/i.test(combined)) return 'INT8 (Quantized)';
  if (/\bfp16\b/i.test(combined)) return 'FP16';
  if (/\bfp32\b/i.test(combined)) return 'FP32 (Full Precision)';
  if (/local-custom/i.test(item.version)) return 'Model-defined (Custom ONNX)';
  return 'FP32';
}

export function getModelInputResolution(item: Pick<ModelCardItem, 'inputSpec' | 'architecture'>): string {
  const spec = `${item.inputSpec} ${item.architecture}`;
  const fixedSquare = /\[(?:1|N),3,(\d+),(\d+)\]/i.exec(spec);
  if (fixedSquare) {
    const h = fixedSquare[1];
    const w = fixedSquare[2];
    const tiled = /tiled/i.test(spec) ? ' (tiled)' : '';
    return `${w} × ${h}${tiled}`;
  }
  const fixedHeight = /\[(?:1|N),3,(\d+),W\]/i.exec(spec);
  if (fixedHeight) {
    return `Height ${fixedHeight[1]} × dynamic width`;
  }
  if (/\[(?:1|N),3,H,W\]/i.test(spec) || /dynamic H[×x]W/i.test(spec)) {
    return 'Dynamic H × W';
  }
  return item.inputSpec;
}

function getActivateLabelForTask(task: AiModelStatusRecord['task']): string {
  switch (task) {
    case 'cleaning_detector':
      return 'Use Detector';
    case 'cleaning_inpainter':
      return 'Use Inpainter';
    case 'manga_ocr':
      return 'Use Manga OCR';
    case 'paddle_ocr_det':
      return 'Use Line Det';
    case 'paddle_ocr_rec':
      return 'Use Recognition';
    default:
      return 'Set Active';
  }
}

export function toModelCardItemFromUnified(
  model: AiModelStatusRecord,
  options?: { overrideActive?: boolean }
): ModelCardItem {
  const capability: 'instance_segmentation' | 'bounding_box' | undefined =
    model.id === 'koharu-rfdetr-seg-2xl-onnx'
      ? 'instance_segmentation'
      : model.task === 'cleaning_detector' || model.task === 'yolo_detector'
        ? 'bounding_box'
        : undefined;

  return {
    id: model.id,
    name: model.name,
    version: model.version,
    description: model.description,
    architecture: model.architecture,
    inputSpec: model.inputSpec,
    license: model.license,
    upstreamNotice: model.upstreamNotice,
    repoId: model.repoId,
    repoUrl: model.repoUrl,
    recommended: model.recommended,
    installed: model.installed,
    partiallyInstalled: model.partiallyInstalled,
    active: options?.overrideActive !== undefined ? options.overrideActive : model.active,
    isDownloadable: model.isDownloadable,
    sizeBytes: model.actualSizeBytes ?? model.totalSizeBytes,
    sha256Verified: model.sha256Verified,
    validationStatus: model.validationStatus,
    validationError: model.validationError,
    downloadState: model.downloadState,
    languages: model.languages,
    configuredPath: model.configuredPath,
    runtimeNote: model.runtimeNote,
    docsPath: model.docsPath,
    capability,
    artifacts: model.artifactStatuses.map((a: AiModelArtifactStatus) => ({
      label: a.label,
      fileName: a.fileName,
      installed: a.installed,
      sizeBytes: a.actualSizeBytes ?? a.expectedSizeBytes,
    })),
    vocabSize: model.validationDetails?.vocabSize,
    dictionaryEntries: model.validationDetails?.dictionaryEntries,
    graphs: model.validationDetails?.graphs?.map((g) => ({
      fileName: g.fileName,
      metadata: g.metadata,
    })),
    activateLabel: getActivateLabelForTask(model.task),
  };
}

export function toModelCardItemFromCleaning(
  model: CleaningModelStatusRecord,
  isActive: boolean
): ModelCardItem {
  return {
    id: model.id,
    name: model.name,
    version: model.version,
    description: model.description,
    architecture: model.architecture,
    inputSpec: model.inputSpec,
    license: model.license,
    upstreamNotice: model.upstreamNotice,
    repoId: model.repoId,
    repoUrl: model.repoUrl,
    recommended: model.recommended,
    installed: model.installed,
    partiallyInstalled: false,
    active: isActive,
    isDownloadable: true,
    sizeBytes: model.actualSizeBytes ?? model.sizeBytes,
    sha256Verified: model.sha256Verified,
    validationStatus: model.validationStatus,
    validationError: model.validationError,
    downloadState: model.downloadState,
    capability: model.capability,
    supportedClasses: model.supportedClasses,
    artifacts: [
      {
        label: model.kind === 'detector' ? 'Detector ONNX' : 'Inpainter ONNX',
        fileName: model.fileName,
        installed: model.installed,
        sizeBytes: model.actualSizeBytes ?? model.sizeBytes,
      },
    ],
    graphs: model.onnxMetadata
      ? [{ fileName: model.fileName, metadata: model.onnxMetadata }]
      : undefined,
    activateLabel: model.kind === 'detector' ? 'Use Detector' : 'Use Inpainter',
  };
}
