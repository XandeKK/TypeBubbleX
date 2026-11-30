import { TEXT_REGION_CLASSES } from '../../shared/constants/domain.ts';
import type { ApplicationSettingEntity } from '../../shared/types/database.ts';
import type { CustomGradientPreset } from '../../shared/types/editor.ts';
import type {
  DetectionProviderConfig,
  OcrProviderConfig,
} from '../../shared/types/phase5.ts';
import {
  DEFAULT_CLEANING_CLASS_SELECTION,
  type CleaningProviderConfig,
} from '../../shared/types/phase7a.ts';
import type { ApplicationSettingsMap } from '../../shared/types/storage.ts';
import { normalizeMaskOverlayColor } from '../../shared/utils/maskVisualization.ts';
import { withTransaction } from '../db/connection.ts';
import { settingsRepository } from '../repositories/settingsRepository.ts';
import { KOHARU_RFDETR_SEG_MODEL_ID } from './cleaning/modelCatalog.ts';

export const DEFAULT_DETECTION_CONFIG: DetectionProviderConfig = {
  providerId: 'rfdetr_seg_2xl',
  modelVariant: 'yolo26',
  modelPath: '',
  confidenceThreshold: 0.35,
  iouThreshold: 0.45,
  inputSize: 640,
  executionProvider: 'cpu',
  classes: [...TEXT_REGION_CLASSES],
  classMapping: {
    0: 'speech_bubble',
    1: 'thought_bubble',
    2: 'narration_box',
    3: 'sfx',
    4: 'general_text',
    5: 'text_outside_bubble',
    6: 'unknown_text',
  },
};

export const DEFAULT_OCR_CONFIG: OcrProviderConfig = {
  providerId: 'manga_ocr_onnx',
  mangaOcrEncoderPath: '',
  mangaOcrDecoderPath: '',
  mangaOcrVocabPath: '',
  paddleDetModelPath: '',
  paddleRecModelPath: '',
  paddleDictPath: '',
  executionProvider: 'cpu',
  preprocess: {
    grayscale: false,
    contrastBoost: 1.15,
    paddingPx: 12,
    upscaleSmallCrops: true,
    preserveVerticalOrientation: true,
  },
};


export const DEFAULT_CLEANING_CONFIG: CleaningProviderConfig = {
  detectorModelId: KOHARU_RFDETR_SEG_MODEL_ID,
  inpainterModelId: 'lama-manga-onnx',
  inpaintStrategy: 'lama_manga_onnx',
  executionProvider: 'cpu',
  maxConcurrentJobs: 1,
  detectionConfidence: 0.25,
  detectionIouThreshold: 0.45,
  maskExpansionPx: 8,
  mergeNearbyPx: 6,
  enabledClasses: { ...DEFAULT_CLEANING_CLASS_SELECTION },
  tileSize: 512,
  tileOverlap: 64,
  flatFillVarianceThreshold: 14,
};

function parseJsonSetting<T>(raw: string | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') {
      return { ...fallback, ...parsed };
    }
    return fallback;
  } catch {
    return fallback;
  }
}

export class SettingsService {
  public listRawSettings(): ApplicationSettingEntity[] {
    return settingsRepository.findAll();
  }

  public getSettingsMap(): ApplicationSettingsMap {
    const rows = settingsRepository.findAll();
    const record = new Map(rows.map((row) => [row.key, row]));

    const density = record.get('workspace_density')?.value;
    const workManagerViewMode = record.get('work_manager_view_mode')?.value;
    const chaptersViewMode = record.get('chapters_view_mode')?.value;
    const charactersViewMode = record.get('characters_view_mode')?.value;
    const locationsViewMode = record.get('locations_view_mode')?.value;
    const cleaningMaskColor = normalizeMaskOverlayColor(record.get('cleaning_mask_color')?.value);
    let customPresets: CustomGradientPreset[] = [];
    const rawPresets = record.get('custom_gradient_presets')?.value;
    if (rawPresets) {
      try {
        const parsed = JSON.parse(rawPresets);
        if (Array.isArray(parsed)) {
          customPresets = parsed as CustomGradientPreset[];
        }
      } catch {
        customPresets = [];
      }
    }

    const parsedDetection = parseJsonSetting<DetectionProviderConfig>(
      record.get('detection_config')?.value,
      DEFAULT_DETECTION_CONFIG
    );
    const parsedOcrRaw = parseJsonSetting<OcrProviderConfig>(
      record.get('ocr_config')?.value,
      DEFAULT_OCR_CONFIG
    );
    const parsedOcr: OcrProviderConfig = {
      ...parsedOcrRaw,
      preprocess: {
        ...DEFAULT_OCR_CONFIG.preprocess,
        ...(parsedOcrRaw.preprocess ?? {}),
      },
    };

    const parsedCleaningRaw = parseJsonSetting<CleaningProviderConfig>(
      record.get('cleaning_config')?.value,
      DEFAULT_CLEANING_CONFIG
    );
    const parsedCleaning: CleaningProviderConfig = {
      ...parsedCleaningRaw,
      enabledClasses: {
        ...DEFAULT_CLEANING_CLASS_SELECTION,
        ...(parsedCleaningRaw.enabledClasses ?? {}),
      },
    };

    return {
      default_source_language: record.get('default_source_language')?.value ?? 'ja',
      default_target_language: record.get('default_target_language')?.value ?? 'en',
      default_reading_direction: record.get('default_reading_direction')?.value ?? 'rtl',
      default_export_format: record.get('default_export_format')?.value ?? 'png',
      auto_backup_on_startup: record.get('auto_backup_on_startup')?.value === 'true',
      workspace_density: density === 'comfortable' ? 'comfortable' : 'compact',
      work_manager_view_mode: workManagerViewMode === 'list' ? 'list' : 'grid',
      chapters_view_mode: chaptersViewMode === 'list' ? 'list' : 'grid',
      characters_view_mode: charactersViewMode === 'list' ? 'list' : 'grid',
      locations_view_mode: locationsViewMode === 'list' ? 'list' : 'grid',
      cleaning_mask_color: cleaningMaskColor,
      custom_gradient_presets: customPresets,
      detection_config: parsedDetection,
      ocr_config: parsedOcr,
      cleaning_config: parsedCleaning,
    };
  }

  public getDetectionConfig(): DetectionProviderConfig {
    return this.getSettingsMap().detection_config ?? DEFAULT_DETECTION_CONFIG;
  }

  public getOcrConfig(): OcrProviderConfig {
    return this.getSettingsMap().ocr_config ?? DEFAULT_OCR_CONFIG;
  }

  public getCleaningConfig(): CleaningProviderConfig {
    return this.getSettingsMap().cleaning_config ?? DEFAULT_CLEANING_CONFIG;
  }

  public updateSettings(patch: Partial<ApplicationSettingsMap>): ApplicationSettingsMap {
    withTransaction((db) => {
      if (patch.default_source_language !== undefined) {
        settingsRepository.upsert('default_source_language', patch.default_source_language, 'string', '', db);
      }
      if (patch.default_target_language !== undefined) {
        settingsRepository.upsert('default_target_language', patch.default_target_language, 'string', '', db);
      }
      if (patch.default_reading_direction !== undefined) {
        settingsRepository.upsert('default_reading_direction', patch.default_reading_direction, 'string', '', db);
      }
      if (patch.default_export_format !== undefined) {
        settingsRepository.upsert('default_export_format', patch.default_export_format, 'string', '', db);
      }
      if (patch.auto_backup_on_startup !== undefined) {
        settingsRepository.upsert(
          'auto_backup_on_startup',
          patch.auto_backup_on_startup ? 'true' : 'false',
          'boolean',
          '',
          db
        );
      }
      if (patch.workspace_density !== undefined) {
        settingsRepository.upsert('workspace_density', patch.workspace_density, 'string', '', db);
      }
      if (patch.work_manager_view_mode !== undefined) {
        settingsRepository.upsert(
          'work_manager_view_mode',
          patch.work_manager_view_mode,
          'string',
          'Preferred Work Manager display mode (grid or list)',
          db
        );
      }
      if (patch.chapters_view_mode !== undefined) {
        settingsRepository.upsert(
          'chapters_view_mode',
          patch.chapters_view_mode,
          'string',
          'Preferred Chapters section display mode (grid or list)',
          db
        );
      }
      if (patch.characters_view_mode !== undefined) {
        settingsRepository.upsert(
          'characters_view_mode',
          patch.characters_view_mode,
          'string',
          'Preferred Characters section display mode (grid or list)',
          db
        );
      }
      if (patch.locations_view_mode !== undefined) {
        settingsRepository.upsert(
          'locations_view_mode',
          patch.locations_view_mode,
          'string',
          'Preferred Locations section display mode (grid or list)',
          db
        );
      }
      if (patch.cleaning_mask_color !== undefined) {
        settingsRepository.upsert(
          'cleaning_mask_color',
          normalizeMaskOverlayColor(patch.cleaning_mask_color),
          'string',
          'Preferred Image Cleaning mask overlay visualization color (hex)',
          db
        );
      }
      if (patch.custom_gradient_presets !== undefined) {
        settingsRepository.upsert(
          'custom_gradient_presets',
          JSON.stringify(patch.custom_gradient_presets),
          'json',
          'Saved custom text and outline gradient presets',
          db
        );
      }
      if (patch.detection_config !== undefined) {
        const mergedDetection: DetectionProviderConfig = {
          ...this.getDetectionConfig(),
          ...patch.detection_config,
        };
        settingsRepository.upsert(
          'detection_config',
          JSON.stringify(mergedDetection),
          'json',
          'Phase 5 AI text region detection model and inference configuration',
          db
        );
      }
      if (patch.ocr_config !== undefined) {
        const currentOcr = this.getOcrConfig();
        const mergedOcr: OcrProviderConfig = {
          ...currentOcr,
          ...patch.ocr_config,
          preprocess: {
            ...currentOcr.preprocess,
            ...(patch.ocr_config.preprocess ?? {}),
          },
        };
        settingsRepository.upsert(
          'ocr_config',
          JSON.stringify(mergedOcr),
          'json',
          'Phase 5 OCR provider configuration (Manga OCR / PaddleOCR ONNX)',
          db
        );
      }
      if (patch.cleaning_config !== undefined) {
        const currentCleaning = this.getCleaningConfig();
        const mergedCleaning: CleaningProviderConfig = {
          ...currentCleaning,
          ...patch.cleaning_config,
          enabledClasses: {
            ...DEFAULT_CLEANING_CLASS_SELECTION,
            ...(currentCleaning.enabledClasses ?? {}),
            ...(patch.cleaning_config.enabledClasses ?? {}),
          },
        };
        settingsRepository.upsert(
          'cleaning_config',
          JSON.stringify(mergedCleaning),
          'json',
          'Phase 7A balloon cleaning and inpainting provider configuration',
          db
        );
      }
    });

    return this.getSettingsMap();
  }
}

export const settingsService = new SettingsService();
