import type Database from 'better-sqlite3';
import type { Migration } from './001_initial_schema.ts';

export const migration005Phase5DetectionOcrTranslation: Migration & {
  disableForeignKeys?: boolean;
} = {
  version: 5,
  name: '005_phase5_detection_ocr_translation',
  up: (db: Database.Database) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS text_regions (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        chapter_id TEXT NOT NULL,
        page_id TEXT NOT NULL,
        origin TEXT NOT NULL DEFAULT 'manual' CHECK (origin IN ('ai', 'manual')),
        region_class TEXT NOT NULL DEFAULT 'speech_bubble',
        reading_order INTEGER NOT NULL DEFAULT 1,
        x REAL NOT NULL,
        y REAL NOT NULL,
        width REAL NOT NULL,
        height REAL NOT NULL,
        outer_bbox_json TEXT NULL,
        segmentation_json TEXT NULL,
        detection_confidence REAL NULL,
        detection_provider TEXT NULL,
        detection_model_version TEXT NULL,
        crop_asset_path TEXT NULL,
        crop_checksum TEXT NULL,
        ocr_raw_text TEXT NOT NULL DEFAULT '',
        ocr_confidence REAL NULL,
        ocr_provider TEXT NULL,
        ocr_language TEXT NOT NULL DEFAULT '',
        ocr_processed_at TEXT NULL,
        corrected_source_text TEXT NOT NULL DEFAULT '',
        writing_direction TEXT NOT NULL DEFAULT 'auto',
        source_reviewed INTEGER NOT NULL DEFAULT 0 CHECK (source_reviewed IN (0, 1)),
        source_modified_after_translation INTEGER NOT NULL DEFAULT 0 CHECK (source_modified_after_translation IN (0, 1)),
        attribution_type TEXT NOT NULL DEFAULT 'unknown_speaker',
        speaker_character_id TEXT NULL,
        attribution_label TEXT NOT NULL DEFAULT '',
        translated_text TEXT NOT NULL DEFAULT '',
        translation_status TEXT NOT NULL DEFAULT 'pending' CHECK (translation_status IN ('pending', 'in_progress', 'reviewed', 'approved')),
        translation_notes TEXT NOT NULL DEFAULT '',
        translation_updated_at TEXT NULL,
        editor_layer_id TEXT NULL,
        last_imported_at TEXT NULL,
        imported_translation_snapshot TEXT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
        FOREIGN KEY (chapter_id) REFERENCES chapters(id) ON DELETE CASCADE,
        FOREIGN KEY (page_id) REFERENCES pages(id) ON DELETE CASCADE,
        FOREIGN KEY (speaker_character_id) REFERENCES characters(id) ON DELETE SET NULL
      );

      CREATE INDEX IF NOT EXISTS idx_text_regions_page ON text_regions(page_id, reading_order);
      CREATE INDEX IF NOT EXISTS idx_text_regions_project ON text_regions(project_id);
      CREATE INDEX IF NOT EXISTS idx_text_regions_speaker ON text_regions(speaker_character_id);
      CREATE INDEX IF NOT EXISTS idx_text_regions_editor_layer ON text_regions(editor_layer_id);

      CREATE TABLE IF NOT EXISTS processing_jobs (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        chapter_id TEXT NOT NULL,
        page_id TEXT NOT NULL,
        job_type TEXT NOT NULL CHECK (job_type IN ('detect_regions', 'ocr_batch', 'ocr_single')),
        provider_id TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('queued', 'running', 'completed', 'failed', 'cancelled')),
        stage TEXT NOT NULL DEFAULT '',
        total_items INTEGER NOT NULL DEFAULT 0,
        completed_items INTEGER NOT NULL DEFAULT 0,
        failed_items INTEGER NOT NULL DEFAULT 0,
        target_region_ids_json TEXT NOT NULL DEFAULT '[]',
        error_message TEXT NULL,
        warnings_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL,
        started_at TEXT NULL,
        completed_at TEXT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
        FOREIGN KEY (chapter_id) REFERENCES chapters(id) ON DELETE CASCADE,
        FOREIGN KEY (page_id) REFERENCES pages(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_processing_jobs_page ON processing_jobs(page_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_processing_jobs_status ON processing_jobs(status);
    `);

    const now = new Date().toISOString();
    const defaultDetectionConfig = {
      providerId: 'yolo_onnx',
      modelVariant: 'yolo26',
      modelPath: '',
      confidenceThreshold: 0.35,
      iouThreshold: 0.45,
      inputSize: 640,
      executionProvider: 'cpu',
      classes: [
        'speech_bubble',
        'thought_bubble',
        'narration_box',
        'sfx',
        'general_text',
        'text_outside_bubble',
        'unknown_text',
      ],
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

    const defaultOcrConfig = {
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

    const insertSetting = db.prepare(`
      INSERT OR IGNORE INTO application_settings (key, value, value_type, description, updated_at)
      VALUES (?, ?, 'json', ?, ?)
    `);
    insertSetting.run(
      'detection_config',
      JSON.stringify(defaultDetectionConfig),
      'Phase 5 AI text region detection model and inference configuration',
      now
    );
    insertSetting.run(
      'ocr_config',
      JSON.stringify(defaultOcrConfig),
      'Phase 5 OCR provider configuration (Manga OCR / PaddleOCR ONNX)',
      now
    );
  },
};
