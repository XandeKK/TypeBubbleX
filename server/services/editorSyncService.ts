import crypto from 'node:crypto';
import { TEXT_ATTRIBUTION_LABELS } from '../../shared/constants/domain.ts';
import type { EditorLayer, TextLayer, TextLayerRegionMetadata } from '../../shared/types/editor.ts';
import type { EditorSyncResult, TextRegionRecord } from '../../shared/types/phase5.ts';
import {
  DEFAULT_TEXT_PADDING_BOTTOM,
  DEFAULT_TEXT_PADDING_LEFT,
  DEFAULT_TEXT_PADDING_RIGHT,
  DEFAULT_TEXT_PADDING_TOP,
} from '../../shared/utils/textBoxPadding.ts';
import { withTransaction } from '../db/connection.ts';
import { AppError } from '../middleware/errorHandler.ts';
import { characterRepository } from '../repositories/characterRepository.ts';
import { textRegionRepository } from '../repositories/textRegionRepository.ts';
import { editorDocumentService } from './editorDocumentService.ts';

function resolveSpeakerLabel(
  region: TextRegionRecord,
  characterNames: Map<string, string>
): string {
  if (region.attribution_type === 'character' && region.speaker_character_id) {
    return (
      characterNames.get(region.speaker_character_id) ??
      (region.attribution_label || 'Character')
    );
  }
  if (region.attribution_label.trim()) {
    return region.attribution_label.trim();
  }
  return TEXT_ATTRIBUTION_LABELS[region.attribution_type] ?? region.attribution_type;
}

export class EditorSyncService {
  public syncRegionsToEditor(
    projectId: string,
    chapterId: string,
    pageId: string,
    regionIds?: string[]
  ): EditorSyncResult {
    const docRecord = editorDocumentService.getOrCreateForPage(projectId, chapterId, pageId);
    const allRegions = textRegionRepository.findByPageId(pageId);
    const characters = characterRepository.findByProjectId(projectId);
    const characterNames = new Map(characters.map((c) => [c.id, c.name]));

    const targetRegions =
      regionIds && regionIds.length > 0
        ? allRegions.filter((r) => regionIds.includes(r.id))
        : allRegions.filter((r) => r.translated_text.trim().length > 0);

    if (targetRegions.length === 0) {
      throw new AppError(
        400,
        'NO_TRANSLATED_REGIONS',
        'No regions with manual translation text are available to import into the PixiJS editor.'
      );
    }

    const now = new Date().toISOString();
    const layers: EditorLayer[] = [...docRecord.document.layers];
    let maxOrder = layers.reduce((max, layer) => Math.max(max, layer.order ?? 0), 0);

    let createdLayerCount = 0;
    let updatedLayerCount = 0;
    let skippedCount = 0;
    const syncedRegionIds: string[] = [];
    const regionLayerLinks: Array<{
      regionId: string;
      layerId: string;
      snapshot: string;
    }> = [];

    for (const region of targetRegions) {
      if (region.translated_text.trim().length === 0) {
        skippedCount++;
        continue;
      }

      const speakerLabel = resolveSpeakerLabel(region, characterNames);
      const metadata: TextLayerRegionMetadata = {
        regionId: region.id,
        readingOrder: region.reading_order,
        regionClass: region.region_class,
        correctedSourceText: region.corrected_source_text,
        ocrRawText: region.ocr_raw_text,
        ocrReconstructedText: region.ocr_reconstructed_text,
        orientationMode: region.orientation_mode,
        rotation: region.rotation,
        attributionType: region.attribution_type,
        speakerCharacterId: region.speaker_character_id,
        speakerLabel,
        importedTranslationSnapshot: region.translated_text,
        importedAt: now,
      };

      const existingIdx = layers.findIndex(
        (layer) =>
          layer.type === 'text' &&
          ((region.editor_layer_id && layer.id === region.editor_layer_id) ||
            layer.regionMetadata?.regionId === region.id)
      );

      if (existingIdx >= 0) {
        const existingLayer = layers[existingIdx] as TextLayer;
        const previousImportedRot = existingLayer.regionMetadata?.rotation ?? 0;
        const shouldSyncRotation =
          Math.abs(existingLayer.rotation - previousImportedRot) < 0.05;
        // Preserve manual PixiJS typography, styling, custom position, masks, curves, and effects
        const updatedLayer: TextLayer = {
          ...existingLayer,
          text: region.translated_text,
          rotation: shouldSyncRotation ? region.rotation : existingLayer.rotation,
          regionMetadata: metadata,
        };
        layers[existingIdx] = updatedLayer;
        updatedLayerCount++;
        syncedRegionIds.push(region.id);
        regionLayerLinks.push({
          regionId: region.id,
          layerId: existingLayer.id,
          snapshot: region.translated_text,
        });
      } else {
        const layerId = crypto.randomUUID();
        const estimatedFontSize = Math.max(
          16,
          Math.min(44, Math.round(Math.min(region.width, region.height) * 0.22))
        );
        const layerName = `#${region.reading_order} ${speakerLabel}`;

        const isVerticalLayer =
          region.orientation_mode === 'vertical' ||
          region.writing_direction === 'vertical_rtl' ||
          region.writing_direction === 'vertical_ltr';

        const newLayer: TextLayer = {
          id: layerId,
          name: layerName,
          type: 'text',
          parentId: null,
          order: ++maxOrder,
          visible: true,
          locked: false,
          opacity: 1,
          x: region.x,
          y: region.y,
          width: Math.max(40, region.width),
          height: Math.max(30, region.height),
          rotation: region.rotation ?? 0,
          scaleX: 1,
          scaleY: 1,
          blendMode: 'normal',
          text: region.translated_text,
          fontFamily: 'Inter',
          fontSize: estimatedFontSize,
          fontWeight: '400',
          italic: false,
          underline: false,
          color: '#111827',
          align: 'center',
          lineHeight: 1.25,
          letterSpacing: 0,
          paddingTop: DEFAULT_TEXT_PADDING_TOP,
          paddingBottom: DEFAULT_TEXT_PADDING_BOTTOM,
          paddingLeft: DEFAULT_TEXT_PADDING_LEFT,
          paddingRight: DEFAULT_TEXT_PADDING_RIGHT,
          wordWrap: true,
          orientation: isVerticalLayer ? 'vertical' : 'horizontal',
          fillMode: 'solid',
          regionMetadata: metadata,
        };

        layers.push(newLayer);
        createdLayerCount++;
        syncedRegionIds.push(region.id);
        regionLayerLinks.push({
          regionId: region.id,
          layerId,
          snapshot: region.translated_text,
        });
      }
    }

    const savedDoc = editorDocumentService.saveForPage(projectId, chapterId, pageId, {
      ...docRecord.document,
      layers,
    });

    withTransaction((db) => {
      for (const link of regionLayerLinks) {
        textRegionRepository.update(
          link.regionId,
          {
            editor_layer_id: link.layerId,
            last_imported_at: now,
            imported_translation_snapshot: link.snapshot,
          },
          db
        );
      }
    });

    return {
      page_id: pageId,
      createdLayerCount,
      updatedLayerCount,
      skippedCount,
      syncedRegionIds,
      documentVersion: savedDoc.version,
    };
  }
}

export const editorSyncService = new EditorSyncService();
