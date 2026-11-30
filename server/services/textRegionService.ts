import crypto from 'node:crypto';
import fs from 'node:fs';
import type {
  OcrOrientationMode,
  TextRegionClass,
  TextWritingDirection,
} from '../../shared/constants/domain.ts';
import type {
  AssociatedTextDetection,
  CreateTextRegionInput,
  OcrLineBox,
  OuterBoundingBox,
  TextRegionRecord,
  UpdateTextRegionAttributionInput,
  UpdateTextRegionBoundsInput,
  UpdateTextRegionSourceReviewInput,
  UpdateTextRegionTranslationInput,
} from '../../shared/types/phase5.ts';
import { isDuplicateRegionBox } from '../../shared/utils/rfDetrRegionBuilder.ts';
import { reconstructOcrLines } from '../../shared/utils/ocrLineReconstruction.ts';
import {
  clampRegionGeometry,
  normalizeRotationDegrees,
} from '../../shared/utils/regionGeometry.ts';
import { withTransaction } from '../db/connection.ts';
import { AppError } from '../middleware/errorHandler.ts';
import { assetRepository } from '../repositories/assetRepository.ts';
import { chapterRepository } from '../repositories/chapterRepository.ts';
import { characterRepository } from '../repositories/characterRepository.ts';
import { pageRepository } from '../repositories/pageRepository.ts';
import { projectRepository } from '../repositories/projectRepository.ts';
import { textRegionRepository } from '../repositories/textRegionRepository.ts';
import { fileStorageService } from './fileStorageService.ts';
import { cropAndPreprocessRegion } from './ocr/ocrProvider.ts';
import { settingsService } from './settingsService.ts';

function resolveDefaultOrientationMode(
  writingDirection?: TextWritingDirection,
  rotation = 0
): OcrOrientationMode {
  if (Math.abs(normalizeRotationDegrees(rotation)) > 0.05) {
    return 'free';
  }
  if (writingDirection === 'vertical_rtl' || writingDirection === 'vertical_ltr') {
    return 'vertical';
  }
  return 'horizontal';
}

export class TextRegionService {
  private assertPageOwnership(projectId: string, chapterId: string, pageId: string) {
    const project = projectRepository.findById(projectId);
    if (!project) {
      throw new AppError(404, 'PROJECT_NOT_FOUND', `Project '${projectId}' was not found.`);
    }
    const chapter = chapterRepository.findById(chapterId);
    if (!chapter || chapter.project_id !== projectId) {
      throw new AppError(404, 'CHAPTER_NOT_FOUND', `Chapter '${chapterId}' was not found.`);
    }
    const page = pageRepository.findById(pageId);
    if (!page || page.chapter_id !== chapterId) {
      throw new AppError(404, 'PAGE_NOT_FOUND', `Page '${pageId}' was not found.`);
    }
    return { project, chapter, page };
  }

  public getPageImageFilePath(projectId: string, chapterId: string, pageId: string): string | null {
    const { page } = this.assertPageOwnership(projectId, chapterId, pageId);
    if (!page.original_asset_id) return null;
    const asset = assetRepository.findById(page.original_asset_id);
    if (!asset) return null;
    const resolved = fileStorageService.resolveStorageFilePath(asset.relative_path);
    return fs.existsSync(resolved) ? resolved : null;
  }

  public listRegionsByPage(
    projectId: string,
    chapterId: string,
    pageId: string
  ): TextRegionRecord[] {
    this.assertPageOwnership(projectId, chapterId, pageId);
    return textRegionRepository.findByPageId(pageId);
  }

  public async generateAndSaveCropForRegion(
    region: TextRegionRecord,
    sourceImagePath: string
  ): Promise<{ cropAssetPath: string; cropChecksum: string }> {
    const ocrConfig = settingsService.getOcrConfig();
    const cropped = await cropAndPreprocessRegion(
      sourceImagePath,
      {
        x: region.x,
        y: region.y,
        width: region.width,
        height: region.height,
        rotation: region.rotation,
      },
      region.writing_direction,
      ocrConfig.preprocess,
      region.orientation_mode
    );

    const saved = fileStorageService.saveRegionCropFile(
      region.project_id,
      region.chapter_id,
      region.page_id,
      region.id,
      cropped.cropPngBuffer
    );

    textRegionRepository.update(region.id, {
      crop_asset_path: saved.relativePath,
      crop_checksum: saved.checksumSha256,
    });

    return {
      cropAssetPath: saved.relativePath,
      cropChecksum: saved.checksumSha256,
    };
  }

  public async createManualRegion(
    projectId: string,
    chapterId: string,
    pageId: string,
    input: CreateTextRegionInput
  ): Promise<TextRegionRecord> {
    const { project, page } = this.assertPageOwnership(projectId, chapterId, pageId);
    if (input.speaker_character_id) {
      const char = characterRepository.findById(input.speaker_character_id);
      if (!char || char.project_id !== projectId) {
        throw new AppError(400, 'INVALID_CHARACTER', 'Selected speaker character does not belong to this project.');
      }
    }

    const rotation = normalizeRotationDegrees(input.rotation ?? 0);
    const bounds = clampRegionGeometry(
      { x: input.x, y: input.y, width: input.width, height: input.height, rotation },
      page.width,
      page.height
    );
    const writingDirection = input.writing_direction ?? 'auto';
    const orientationMode =
      input.orientation_mode ?? resolveDefaultOrientationMode(writingDirection, bounds.rotation);
    const now = new Date().toISOString();

    const created = withTransaction((db) => {
      const nextOrder =
        input.reading_order !== undefined
          ? Math.max(1, Math.round(input.reading_order))
          : textRegionRepository.getNextReadingOrder(pageId, db);

      const record: TextRegionRecord = {
        id: crypto.randomUUID(),
        project_id: projectId,
        chapter_id: chapterId,
        page_id: pageId,
        origin: input.origin ?? 'manual',
        region_class: input.region_class ?? 'speech_bubble',
        reading_order: nextOrder,
        x: bounds.x,
        y: bounds.y,
        width: bounds.width,
        height: bounds.height,
        rotation: bounds.rotation,
        orientation_mode: orientationMode,
        outer_bbox: null,
        segmentation: null,
        associated_text_detections: null,
        manually_edited: (input.origin ?? 'manual') === 'manual',
        source_detection_id: null,
        detection_confidence: null,
        detection_provider: null,
        detection_model_version: null,
        crop_asset_path: null,
        crop_checksum: null,
        ocr_raw_text: '',
        ocr_reconstructed_text: '',
        ocr_line_boxes: null,
        ocr_confidence: null,
        ocr_provider: null,
        ocr_language: project.source_language,
        ocr_processed_at: null,
        corrected_source_text: '',
        writing_direction: writingDirection,
        source_reviewed: false,
        source_modified_after_translation: false,
        attribution_type: input.attribution_type ?? 'unknown_speaker',
        speaker_character_id: input.speaker_character_id ?? null,
        attribution_label: input.attribution_label ?? '',
        translated_text: '',
        translation_status: 'pending',
        translation_notes: '',
        translation_updated_at: null,
        editor_layer_id: null,
        last_imported_at: null,
        imported_translation_snapshot: null,
        created_at: now,
        updated_at: now,
      };
      return textRegionRepository.create(record, db);
    });

    const imagePath = this.getPageImageFilePath(projectId, chapterId, pageId);
    if (imagePath) {
      await this.generateAndSaveCropForRegion(created, imagePath);
    }
    return textRegionRepository.findById(created.id)!;
  }

  private isProtectedUserRegion(region: TextRegionRecord): boolean {
    return (
      region.origin === 'manual' ||
      Boolean(region.manually_edited) ||
      region.source_reviewed ||
      region.corrected_source_text.trim().length > 0 ||
      region.translated_text.trim().length > 0 ||
      region.editor_layer_id !== null
    );
  }

  public async createAiDetectedRegions(
    projectId: string,
    chapterId: string,
    pageId: string,
    detections: Array<{
      region_class: TextRegionClass;
      x: number;
      y: number;
      width: number;
      height: number;
      outer_bbox: OuterBoundingBox | null;
      segmentation: Array<{ x: number; y: number }> | null;
      associated_text_detections?: AssociatedTextDetection[] | null;
      source_detection_id?: string | null;
      detection_confidence: number;
      detection_provider: string;
      detection_model_version: string;
    }>,
    options?: { replaceExistingAi?: boolean }
  ): Promise<TextRegionRecord[]> {
    const { project, page } = this.assertPageOwnership(projectId, chapterId, pageId);

    const existingAll = textRegionRepository.findByPageId(pageId);
    if (options?.replaceExistingAi) {
      for (const item of existingAll) {
        if (!this.isProtectedUserRegion(item) && item.crop_asset_path) {
          fileStorageService.deleteRelativeFile(item.crop_asset_path);
        }
      }
    }

    const sortedDetections = this.sortRegionsByReadingDirection(detections, project.reading_direction);
    const now = new Date().toISOString();

    const createdList = withTransaction((db) => {
      if (options?.replaceExistingAi) {
        textRegionRepository.deleteUneditedAiRegionsByPageId(pageId, db);
      }

      // Deduplicate against all surviving regions (manual, manually edited, or preserved AI)
      const activeExisting = textRegionRepository.findByPageId(pageId, db);
      let nextOrder = textRegionRepository.getNextReadingOrder(pageId, db);
      const inserted: TextRegionRecord[] = [];

      for (const det of sortedDetections) {
        if (
          !Number.isFinite(det.x) ||
          !Number.isFinite(det.y) ||
          !Number.isFinite(det.width) ||
          !Number.isFinite(det.height) ||
          det.width <= 0 ||
          det.height <= 0
        ) {
          continue;
        }

        const bounds = clampRegionGeometry({ ...det, rotation: 0 }, page.width, page.height);
        const candidateBox = {
          x: bounds.x,
          y: bounds.y,
          width: bounds.width,
          height: bounds.height,
          sourceDetectionId: det.source_detection_id ?? null,
        };

        const duplicateExisting = activeExisting.find((ex) =>
          isDuplicateRegionBox(candidateBox, ex)
        );
        if (duplicateExisting) {
          // Never overwrite manually created or manually edited regions.
          // For an unmodified AI region, refresh its metadata in place without creating duplicates.
          if (!this.isProtectedUserRegion(duplicateExisting)) {
            const refreshed = textRegionRepository.update(
              duplicateExisting.id,
              {
                outer_bbox: det.outer_bbox ?? duplicateExisting.outer_bbox,
                segmentation: det.segmentation ?? duplicateExisting.segmentation,
                associated_text_detections:
                  det.associated_text_detections ?? duplicateExisting.associated_text_detections ?? null,
                source_detection_id:
                  det.source_detection_id ?? duplicateExisting.source_detection_id ?? null,
                detection_confidence: det.detection_confidence,
                detection_provider: det.detection_provider,
                detection_model_version: det.detection_model_version,
              },
              db
            );
            if (refreshed) {
              const idx = activeExisting.findIndex((r) => r.id === refreshed.id);
              if (idx >= 0) activeExisting[idx] = refreshed;
            }
          }
          continue;
        }

        const writingDir: TextWritingDirection =
          project.reading_direction === 'vertical' ? 'vertical_rtl' : 'auto';
        const rec = textRegionRepository.create(
          {
            id: crypto.randomUUID(),
            project_id: projectId,
            chapter_id: chapterId,
            page_id: pageId,
            origin: 'ai',
            region_class: det.region_class,
            reading_order: nextOrder++,
            x: bounds.x,
            y: bounds.y,
            width: bounds.width,
            height: bounds.height,
            rotation: 0,
            orientation_mode: project.reading_direction === 'vertical' ? 'vertical' : 'horizontal',
            outer_bbox: det.outer_bbox,
            segmentation: det.segmentation,
            associated_text_detections: det.associated_text_detections ?? null,
            manually_edited: false,
            source_detection_id: det.source_detection_id ?? null,
            detection_confidence: det.detection_confidence,
            detection_provider: det.detection_provider,
            detection_model_version: det.detection_model_version,
            crop_asset_path: null,
            crop_checksum: null,
            ocr_raw_text: '',
            ocr_reconstructed_text: '',
            ocr_line_boxes: null,
            ocr_confidence: null,
            ocr_provider: null,
            ocr_language: project.source_language,
            ocr_processed_at: null,
            corrected_source_text: '',
            writing_direction: writingDir,
            source_reviewed: false,
            source_modified_after_translation: false,
            attribution_type: det.region_class === 'sfx' ? 'sfx' : 'unknown_speaker',
            speaker_character_id: null,
            attribution_label: '',
            translated_text: '',
            translation_status: 'pending',
            translation_notes: '',
            translation_updated_at: null,
            editor_layer_id: null,
            last_imported_at: null,
            imported_translation_snapshot: null,
            created_at: now,
            updated_at: now,
          },
          db
        );
        inserted.push(rec);
        activeExisting.push(rec);
      }
      return inserted;
    });

    const imagePath = this.getPageImageFilePath(projectId, chapterId, pageId);
    if (imagePath) {
      for (const region of createdList) {
        await this.generateAndSaveCropForRegion(region, imagePath);
      }
    }

    return textRegionRepository.findByPageId(pageId);
  }

  /**
   * Automatically inserts validated RF-DETR speech bubble detections into the page's
   * region collection without requiring a manual approval step.
   *
   * Safeguards:
   * - Validates every candidate's geometry before insertion.
   * - Never overwrites manually created or manually edited bubbles/regions.
   * - Deduplicates against existing regions so re-running or refreshing never creates duplicates.
   * - Leaves inserted bubbles fully editable and removable by the user.
   */
  public async autoInsertDetectedBubbles(
    projectId: string,
    chapterId: string,
    pageId: string,
    candidates: Array<{
      region_class: TextRegionClass;
      x: number;
      y: number;
      width: number;
      height: number;
      outer_bbox: OuterBoundingBox | null;
      segmentation: Array<{ x: number; y: number }> | null;
      associated_text_detections?: AssociatedTextDetection[] | null;
      source_detection_id?: string | null;
      detection_confidence: number;
      detection_provider: string;
      detection_model_version: string;
    }>
  ): Promise<{
    insertedCount: number;
    skippedCount: number;
    updatedCount: number;
    regions: TextRegionRecord[];
  }> {
    if (candidates.length === 0) {
      return {
        insertedCount: 0,
        skippedCount: 0,
        updatedCount: 0,
        regions: textRegionRepository.findByPageId(pageId),
      };
    }

    const { project, page } = this.assertPageOwnership(projectId, chapterId, pageId);
    const sorted = this.sortRegionsByReadingDirection(candidates, project.reading_direction);
    const now = new Date().toISOString();

    let skippedCount = 0;
    let updatedCount = 0;

    const createdList = withTransaction((db) => {
      const activeExisting = textRegionRepository.findByPageId(pageId, db);
      let nextOrder = textRegionRepository.getNextReadingOrder(pageId, db);
      const inserted: TextRegionRecord[] = [];

      for (const det of sorted) {
        if (
          !Number.isFinite(det.x) ||
          !Number.isFinite(det.y) ||
          !Number.isFinite(det.width) ||
          !Number.isFinite(det.height) ||
          det.width <= 0 ||
          det.height <= 0
        ) {
          skippedCount += 1;
          continue;
        }

        const bounds = clampRegionGeometry({ ...det, rotation: 0 }, page.width, page.height);
        const candidateBox = {
          x: bounds.x,
          y: bounds.y,
          width: bounds.width,
          height: bounds.height,
          sourceDetectionId: det.source_detection_id ?? null,
        };

        const match = activeExisting.find((ex) => isDuplicateRegionBox(candidateBox, ex));
        if (match) {
          if (this.isProtectedUserRegion(match)) {
            skippedCount += 1;
            continue;
          }
          // Refresh metadata on matching unmodified AI bubble without duplicating it
          const refreshed = textRegionRepository.update(
            match.id,
            {
              outer_bbox: det.outer_bbox ?? match.outer_bbox,
              segmentation: det.segmentation ?? match.segmentation,
              associated_text_detections:
                det.associated_text_detections ?? match.associated_text_detections ?? null,
              source_detection_id: det.source_detection_id ?? match.source_detection_id ?? null,
              detection_confidence: det.detection_confidence,
              detection_provider: det.detection_provider,
              detection_model_version: det.detection_model_version,
            },
            db
          );
          if (refreshed) {
            const idx = activeExisting.findIndex((r) => r.id === refreshed.id);
            if (idx >= 0) activeExisting[idx] = refreshed;
            updatedCount += 1;
          } else {
            skippedCount += 1;
          }
          continue;
        }

        const writingDir: TextWritingDirection =
          project.reading_direction === 'vertical' ? 'vertical_rtl' : 'auto';
        const rec = textRegionRepository.create(
          {
            id: crypto.randomUUID(),
            project_id: projectId,
            chapter_id: chapterId,
            page_id: pageId,
            origin: 'ai',
            region_class: det.region_class,
            reading_order: nextOrder++,
            x: bounds.x,
            y: bounds.y,
            width: bounds.width,
            height: bounds.height,
            rotation: 0,
            orientation_mode: project.reading_direction === 'vertical' ? 'vertical' : 'horizontal',
            outer_bbox: det.outer_bbox,
            segmentation: det.segmentation,
            associated_text_detections: det.associated_text_detections ?? null,
            manually_edited: false,
            source_detection_id: det.source_detection_id ?? null,
            detection_confidence: det.detection_confidence,
            detection_provider: det.detection_provider,
            detection_model_version: det.detection_model_version,
            crop_asset_path: null,
            crop_checksum: null,
            ocr_raw_text: '',
            ocr_reconstructed_text: '',
            ocr_line_boxes: null,
            ocr_confidence: null,
            ocr_provider: null,
            ocr_language: project.source_language,
            ocr_processed_at: null,
            corrected_source_text: '',
            writing_direction: writingDir,
            source_reviewed: false,
            source_modified_after_translation: false,
            attribution_type: det.region_class === 'sfx' ? 'sfx' : 'unknown_speaker',
            speaker_character_id: null,
            attribution_label: '',
            translated_text: '',
            translation_status: 'pending',
            translation_notes: '',
            translation_updated_at: null,
            editor_layer_id: null,
            last_imported_at: null,
            imported_translation_snapshot: null,
            created_at: now,
            updated_at: now,
          },
          db
        );
        inserted.push(rec);
        activeExisting.push(rec);
      }
      return inserted;
    });

    const imagePath = this.getPageImageFilePath(projectId, chapterId, pageId);
    if (imagePath) {
      for (const region of createdList) {
        await this.generateAndSaveCropForRegion(region, imagePath);
      }
    }

    return {
      insertedCount: createdList.length,
      skippedCount,
      updatedCount,
      regions: textRegionRepository.findByPageId(pageId),
    };
  }

  public async updateBoundsAndClass(
    projectId: string,
    chapterId: string,
    pageId: string,
    regionId: string,
    input: UpdateTextRegionBoundsInput
  ): Promise<TextRegionRecord> {
    const { page } = this.assertPageOwnership(projectId, chapterId, pageId);
    const existing = textRegionRepository.findById(regionId);
    if (!existing || existing.page_id !== pageId) {
      throw new AppError(404, 'TEXT_REGION_NOT_FOUND', `Text region '${regionId}' was not found.`);
    }

    const geometryChanged =
      input.x !== undefined ||
      input.y !== undefined ||
      input.width !== undefined ||
      input.height !== undefined ||
      input.rotation !== undefined ||
      input.orientation_mode !== undefined ||
      input.writing_direction !== undefined;

    const nextRotation = normalizeRotationDegrees(input.rotation ?? existing.rotation);
    const clamped = clampRegionGeometry(
      {
        x: input.x ?? existing.x,
        y: input.y ?? existing.y,
        width: input.width ?? existing.width,
        height: input.height ?? existing.height,
        rotation: nextRotation,
      },
      page.width,
      page.height
    );

    const nextOrientationMode = input.orientation_mode ?? existing.orientation_mode;
    const nextWritingDirection = input.writing_direction ?? existing.writing_direction;
    const orientationChanged =
      nextOrientationMode !== existing.orientation_mode ||
      nextWritingDirection !== existing.writing_direction;

    const nextReconstructed =
      orientationChanged && existing.ocr_raw_text.trim().length > 0
        ? reconstructOcrLines({
            rawText: existing.ocr_raw_text,
            lineBoxes: existing.ocr_line_boxes,
            orientationMode: nextOrientationMode,
            writingDirection: nextWritingDirection,
          })
        : existing.ocr_reconstructed_text;

    const updated = textRegionRepository.update(regionId, {
      x: clamped.x,
      y: clamped.y,
      width: clamped.width,
      height: clamped.height,
      rotation: clamped.rotation,
      orientation_mode: nextOrientationMode,
      writing_direction: nextWritingDirection,
      ocr_reconstructed_text: nextReconstructed,
      region_class: input.region_class ?? existing.region_class,
      reading_order:
        input.reading_order !== undefined
          ? Math.max(1, Math.round(input.reading_order))
          : existing.reading_order,
      manually_edited: true,
    });

    if (!updated) {
      throw new AppError(404, 'TEXT_REGION_NOT_FOUND', `Text region '${regionId}' was not found.`);
    }

    if (geometryChanged) {
      const imagePath = this.getPageImageFilePath(projectId, chapterId, pageId);
      if (imagePath) {
        await this.generateAndSaveCropForRegion(updated, imagePath);
      }
    }

    return textRegionRepository.findById(regionId)!;
  }

  public deleteRegion(projectId: string, chapterId: string, pageId: string, regionId: string): void {
    this.assertPageOwnership(projectId, chapterId, pageId);
    const existing = textRegionRepository.findById(regionId);
    if (!existing || existing.page_id !== pageId) {
      throw new AppError(404, 'TEXT_REGION_NOT_FOUND', `Text region '${regionId}' was not found.`);
    }
    if (existing.crop_asset_path) {
      fileStorageService.deleteRelativeFile(existing.crop_asset_path);
    }
    textRegionRepository.delete(regionId);
  }

  public reorderRegions(
    projectId: string,
    chapterId: string,
    pageId: string,
    orderedRegionIds: string[]
  ): TextRegionRecord[] {
    this.assertPageOwnership(projectId, chapterId, pageId);
    return withTransaction((db) => {
      const existing = textRegionRepository.findByPageId(pageId, db);
      const existingIds = new Set(existing.map((r) => r.id));
      const cleanOrdered = orderedRegionIds.filter((id) => existingIds.has(id));
      for (const r of existing) {
        if (!cleanOrdered.includes(r.id)) {
          cleanOrdered.push(r.id);
        }
      }
      return textRegionRepository.updateReadingOrders(pageId, cleanOrdered, db);
    });
  }

  private sortRegionsByReadingDirection<T extends { x: number; y: number; width: number; height: number }>(
    regions: T[],
    readingDirection: string
  ): T[] {
    if (regions.length <= 1) return [...regions];
    const items = [...regions];

    if (readingDirection === 'vertical') {
      // Manga vertical columns: top-to-bottom within right-to-left column strips
      return items.sort((a, b) => {
        const ax = a.x + a.width / 2;
        const bx = b.x + b.width / 2;
        const ay = a.y + a.height / 2;
        const by = b.y + b.height / 2;
        const colThreshold = Math.max(a.width, b.width, 80) * 0.75;
        if (Math.abs(ax - bx) > colThreshold) {
          return bx - ax;
        }
        return ay - by;
      });
    }

    if (readingDirection === 'rtl') {
      // Manga RTL: top-to-bottom row bands, right-to-left inside row bands
      return items.sort((a, b) => {
        const ay = a.y + a.height / 2;
        const by = b.y + b.height / 2;
        const rowThreshold = Math.max(a.height, b.height, 80) * 0.65;
        if (Math.abs(ay - by) > rowThreshold) {
          return ay - by;
        }
        const ax = a.x + a.width / 2;
        const bx = b.x + b.width / 2;
        return bx - ax;
      });
    }

    // LTR: top-to-bottom row bands, left-to-right inside row bands
    return items.sort((a, b) => {
      const ay = a.y + a.height / 2;
      const by = b.y + b.height / 2;
      const rowThreshold = Math.max(a.height, b.height, 80) * 0.65;
      if (Math.abs(ay - by) > rowThreshold) {
        return ay - by;
      }
      const ax = a.x + a.width / 2;
      const bx = b.x + b.width / 2;
      return ax - bx;
    });
  }

  public suggestReadingOrder(
    projectId: string,
    chapterId: string,
    pageId: string
  ): TextRegionRecord[] {
    const { project } = this.assertPageOwnership(projectId, chapterId, pageId);
    const regions = textRegionRepository.findByPageId(pageId);
    const sorted = this.sortRegionsByReadingDirection(regions, project.reading_direction);
    return this.reorderRegions(
      projectId,
      chapterId,
      pageId,
      sorted.map((r) => r.id)
    );
  }

  public assignAttribution(
    projectId: string,
    chapterId: string,
    pageId: string,
    regionIds: string[],
    input: UpdateTextRegionAttributionInput
  ): TextRegionRecord[] {
    this.assertPageOwnership(projectId, chapterId, pageId);
    if (regionIds.length === 0) {
      throw new AppError(400, 'NO_REGIONS_SELECTED', 'At least one text region must be selected.');
    }

    let resolvedLabel = input.attribution_label?.trim() ?? '';
    let speakerCharacterId: string | null = null;

    if (input.attribution_type === 'character') {
      if (input.speaker_character_id) {
        const character = characterRepository.findById(input.speaker_character_id);
        if (!character || character.project_id !== projectId) {
          throw new AppError(
            400,
            'INVALID_CHARACTER',
            'Speaker character was not found in this project.'
          );
        }
        speakerCharacterId = character.id;
        if (!resolvedLabel) {
          resolvedLabel = character.name;
        }
      }
    }

    return withTransaction((db) => {
      const updated: TextRegionRecord[] = [];
      for (const regionId of regionIds) {
        const existing = textRegionRepository.findById(regionId, db);
        if (!existing || existing.page_id !== pageId) continue;
        const saved = textRegionRepository.update(
          regionId,
          {
            attribution_type: input.attribution_type,
            speaker_character_id: speakerCharacterId,
            attribution_label: resolvedLabel,
            manually_edited: true,
          },
          db
        );
        if (saved) updated.push(saved);
      }
      return updated;
    });
  }

  public updateSourceReview(
    projectId: string,
    chapterId: string,
    pageId: string,
    regionId: string,
    input: UpdateTextRegionSourceReviewInput
  ): TextRegionRecord {
    this.assertPageOwnership(projectId, chapterId, pageId);
    const existing = textRegionRepository.findById(regionId);
    if (!existing || existing.page_id !== pageId) {
      throw new AppError(404, 'TEXT_REGION_NOT_FOUND', `Text region '${regionId}' was not found.`);
    }

    const nextCorrected =
      input.corrected_source_text !== undefined
        ? input.corrected_source_text
        : existing.corrected_source_text;
    const nextOrientation = input.orientation_mode ?? existing.orientation_mode;
    const nextWritingDirection = input.writing_direction ?? existing.writing_direction;

    const orientationChanged =
      nextOrientation !== existing.orientation_mode ||
      nextWritingDirection !== existing.writing_direction;

    const nextReconstructed =
      orientationChanged && existing.ocr_raw_text.trim().length > 0
        ? reconstructOcrLines({
            rawText: existing.ocr_raw_text,
            lineBoxes: existing.ocr_line_boxes,
            orientationMode: nextOrientation,
            writingDirection: nextWritingDirection,
          })
        : existing.ocr_reconstructed_text;

    const sourceChanged = nextCorrected !== existing.corrected_source_text;
    const hasExistingTranslation = existing.translated_text.trim().length > 0;

    const updated = textRegionRepository.update(regionId, {
      corrected_source_text: nextCorrected,
      writing_direction: nextWritingDirection,
      orientation_mode: nextOrientation,
      ocr_reconstructed_text: nextReconstructed,
      source_reviewed: input.source_reviewed ?? existing.source_reviewed,
      source_modified_after_translation:
        sourceChanged && hasExistingTranslation
          ? true
          : existing.source_modified_after_translation,
      manually_edited: true,
    });

    if (!updated) {
      throw new AppError(404, 'TEXT_REGION_NOT_FOUND', `Text region '${regionId}' was not found.`);
    }
    return updated;
  }

  public reconstructRegionLines(
    projectId: string,
    chapterId: string,
    pageId: string,
    regionId: string,
    options?: {
      orientation_mode?: OcrOrientationMode;
      writing_direction?: TextWritingDirection;
      applyToCorrectedSource?: boolean;
    }
  ): TextRegionRecord {
    this.assertPageOwnership(projectId, chapterId, pageId);
    const existing = textRegionRepository.findById(regionId);
    if (!existing || existing.page_id !== pageId) {
      throw new AppError(404, 'TEXT_REGION_NOT_FOUND', `Text region '${regionId}' was not found.`);
    }

    const orientationMode = options?.orientation_mode ?? existing.orientation_mode;
    const writingDirection = options?.writing_direction ?? existing.writing_direction;
    const reconstructed = reconstructOcrLines({
      rawText: existing.ocr_raw_text,
      lineBoxes: existing.ocr_line_boxes,
      orientationMode,
      writingDirection,
    });

    const applyToCorrected = Boolean(options?.applyToCorrectedSource);
    const nextCorrected = applyToCorrected ? reconstructed : existing.corrected_source_text;
    const sourceChanged = nextCorrected !== existing.corrected_source_text;
    const hasExistingTranslation = existing.translated_text.trim().length > 0;

    const updated = textRegionRepository.update(regionId, {
      orientation_mode: orientationMode,
      writing_direction: writingDirection,
      ocr_reconstructed_text: reconstructed,
      corrected_source_text: nextCorrected,
      source_modified_after_translation:
        sourceChanged && hasExistingTranslation
          ? true
          : existing.source_modified_after_translation,
    });

    if (!updated) {
      throw new AppError(404, 'TEXT_REGION_NOT_FOUND', `Text region '${regionId}' was not found.`);
    }
    return updated;
  }

  public updateManualTranslation(
    projectId: string,
    chapterId: string,
    pageId: string,
    regionId: string,
    input: UpdateTextRegionTranslationInput
  ): TextRegionRecord {
    this.assertPageOwnership(projectId, chapterId, pageId);
    const existing = textRegionRepository.findById(regionId);
    if (!existing || existing.page_id !== pageId) {
      throw new AppError(404, 'TEXT_REGION_NOT_FOUND', `Text region '${regionId}' was not found.`);
    }

    const nextText =
      input.translated_text !== undefined ? input.translated_text : existing.translated_text;

    let nextStatus = input.translation_status ?? existing.translation_status;
    if (input.translation_status === undefined && input.translated_text !== undefined) {
      if (nextText.trim().length > 0 && existing.translation_status === 'pending') {
        nextStatus = 'in_progress';
      } else if (nextText.trim().length === 0) {
        nextStatus = 'pending';
      }
    }

    const updated = textRegionRepository.update(regionId, {
      translated_text: nextText,
      translation_status: nextStatus,
      translation_notes: input.translation_notes ?? existing.translation_notes,
      translation_updated_at: new Date().toISOString(),
      source_modified_after_translation:
        input.translated_text !== undefined ? false : existing.source_modified_after_translation,
      manually_edited: true,
    });

    if (!updated) {
      throw new AppError(404, 'TEXT_REGION_NOT_FOUND', `Text region '${regionId}' was not found.`);
    }
    return updated;
  }

  public applyOcrResult(
    regionId: string,
    ocrResult: {
      rawText: string;
      confidence: number | null;
      providerId: string;
      language: string;
      lineBoxes?: OcrLineBox[];
    },
    cropInfo: {
      cropAssetPath: string;
      cropChecksum: string;
    }
  ): TextRegionRecord | null {
    const existing = textRegionRepository.findById(regionId);
    if (!existing) return null;

    const reconstructed = reconstructOcrLines({
      rawText: ocrResult.rawText,
      lineBoxes: ocrResult.lineBoxes ?? null,
      orientationMode: existing.orientation_mode,
      writingDirection: existing.writing_direction,
    });

    // Critical safety rule: re-OCR updates raw/reconstructed OCR without overwriting manual edits
    const canSeedCorrected =
      existing.corrected_source_text.trim().length === 0 ||
      existing.corrected_source_text === existing.ocr_raw_text ||
      existing.corrected_source_text === existing.ocr_reconstructed_text;

    const nextCorrected = canSeedCorrected
      ? reconstructed || ocrResult.rawText
      : existing.corrected_source_text;

    return textRegionRepository.update(regionId, {
      crop_asset_path: cropInfo.cropAssetPath,
      crop_checksum: cropInfo.cropChecksum,
      ocr_raw_text: ocrResult.rawText,
      ocr_reconstructed_text: reconstructed,
      ocr_line_boxes: ocrResult.lineBoxes ?? null,
      ocr_confidence: ocrResult.confidence,
      ocr_provider: ocrResult.providerId,
      ocr_language: ocrResult.language,
      ocr_processed_at: new Date().toISOString(),
      corrected_source_text: nextCorrected,
    });
  }

  public async getRegionCropBuffer(
    projectId: string,
    chapterId: string,
    pageId: string,
    regionId: string
  ): Promise<Buffer> {
    this.assertPageOwnership(projectId, chapterId, pageId);
    const region = textRegionRepository.findById(regionId);
    if (!region || region.page_id !== pageId) {
      throw new AppError(404, 'TEXT_REGION_NOT_FOUND', `Text region '${regionId}' was not found.`);
    }

    if (region.crop_asset_path) {
      const abs = fileStorageService.resolveStorageFilePath(region.crop_asset_path);
      if (fs.existsSync(abs)) {
        return fs.readFileSync(abs);
      }
    }

    const imagePath = this.getPageImageFilePath(projectId, chapterId, pageId);
    if (!imagePath) {
      throw new AppError(404, 'PAGE_IMAGE_MISSING', 'Source page image is not available.');
    }

    const saved = await this.generateAndSaveCropForRegion(region, imagePath);
    return fileStorageService.readStorageFileBuffer(saved.cropAssetPath);
  }
}

export const textRegionService = new TextRegionService();
