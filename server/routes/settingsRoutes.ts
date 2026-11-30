import { Router } from 'express';
import { z } from 'zod';
import { READING_DIRECTIONS, TEXT_REGION_CLASSES } from '../../shared/constants/domain.ts';
import { getSettings, updateSettings } from '../controllers/settingsController.ts';
import { validateBody } from '../middleware/validateRequest.ts';

const CLASS_MAPPING_VALUES = [...TEXT_REGION_CLASSES, 'outer_bubble'] as const;

const detectionConfigSchema = z.object({
  providerId: z.enum(['rfdetr_seg_2xl', 'yolo_onnx', 'custom_yolo_onnx']),
  modelVariant: z.enum(['yolo26', 'yolo11', 'custom']),
  modelPath: z.string().max(1024),
  confidenceThreshold: z.number().finite().min(0.01).max(0.99),
  iouThreshold: z.number().finite().min(0.05).max(0.99),
  inputSize: z.number().int().min(128).max(2048),
  executionProvider: z.enum(['cpu', 'cuda', 'dml']),
  classes: z.array(z.enum(TEXT_REGION_CLASSES)).min(1),
  classMapping: z.record(z.string(), z.enum(CLASS_MAPPING_VALUES)),
});

const ocrConfigSchema = z.object({
  providerId: z.enum(['manga_ocr_onnx', 'paddle_ocr_onnx']),
  mangaOcrEncoderPath: z.string().max(1024),
  mangaOcrDecoderPath: z.string().max(1024),
  mangaOcrVocabPath: z.string().max(1024),
  paddleDetModelPath: z.string().max(1024),
  paddleRecModelPath: z.string().max(1024),
  paddleDictPath: z.string().max(1024),
  executionProvider: z.enum(['cpu', 'cuda', 'dml']),
  preprocess: z.object({
    grayscale: z.boolean(),
    contrastBoost: z.number().finite().min(0.5).max(3.0),
    paddingPx: z.number().int().min(0).max(128),
    upscaleSmallCrops: z.boolean(),
    preserveVerticalOrientation: z.boolean(),
  }),
});

const cleaningConfigSchema = z.object({
  detectorModelId: z.string().trim().min(1).max(128),
  inpainterModelId: z.string().trim().min(1).max(128),
  inpaintStrategy: z.enum(['lama_manga_onnx', 'aot_inpainting_onnx', 'flat_background_fill']),
  executionProvider: z.enum(['cpu', 'cuda', 'dml', 'coreml']),
  maxConcurrentJobs: z.number().int().min(1).max(4),
  detectionConfidence: z.number().finite().min(0.05).max(0.95),
  detectionIouThreshold: z.number().finite().min(0.1).max(0.95),
  maskExpansionPx: z.number().int().min(0).max(48),
  mergeNearbyPx: z.number().int().min(0).max(48),
  enabledClasses: z
    .object({
      text: z.boolean(),
      onomatopoeia: z.boolean(),
      bubble: z.boolean(),
      panel: z.boolean(),
    })
    .optional(),
  tileSize: z.number().int().min(256).max(1024),
  tileOverlap: z.number().int().min(16).max(256),
  flatFillVarianceThreshold: z.number().finite().min(1).max(80),
});

const updateSettingsSchema = z.object({
  default_source_language: z.string().trim().min(2).max(16).optional(),
  default_target_language: z.string().trim().min(2).max(16).optional(),
  default_reading_direction: z.enum(READING_DIRECTIONS).optional(),
  default_export_format: z.enum(['png', 'jpg', 'webp']).optional(),
  auto_backup_on_startup: z.boolean().optional(),
  workspace_density: z.enum(['compact', 'comfortable']).optional(),
  work_manager_view_mode: z.enum(['grid', 'list']).optional(),
  chapters_view_mode: z.enum(['grid', 'list']).optional(),
  characters_view_mode: z.enum(['grid', 'list']).optional(),
  locations_view_mode: z.enum(['grid', 'list']).optional(),
  cleaning_mask_color: z
    .string()
    .trim()
    .regex(/^#?(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/, 'Must be a valid hex color')
    .optional(),
  custom_gradient_presets: z.array(z.record(z.string(), z.unknown())).optional(),
  detection_config: detectionConfigSchema.optional(),
  ocr_config: ocrConfigSchema.optional(),
  cleaning_config: cleaningConfigSchema.optional(),
});

export const settingsRouter = Router();

settingsRouter.get('/', getSettings);
settingsRouter.patch('/', validateBody(updateSettingsSchema), updateSettings);
