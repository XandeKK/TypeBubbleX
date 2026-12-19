import { getDatabase } from './connection.ts';
import { migration001InitialSchema, type Migration } from './migrations/001_initial_schema.ts';
import { migration002Phase2ContentManagement } from './migrations/002_phase2_content_management.ts';
import { migration003Phase3ImageEditor } from './migrations/003_phase3_image_editor.ts';
import { migration004Phase4FontsAndTypesetting } from './migrations/004_phase4_fonts_and_typesetting.ts';
import { migration005Phase5DetectionOcrTranslation } from './migrations/005_phase5_detection_ocr_translation.ts';
import { migration007Phase5RotationAndLineReconstruction } from './migrations/007_phase5_rotation_and_line_reconstruction.ts';
import { migration008RemoveOcrPostprocessing } from './migrations/008_remove_ocr_postprocessing.ts';
import { migration009Phase6ImageWorkflows } from './migrations/009_phase6_image_workflows.ts';
import { migration010Phase6StitchAndSplit } from './migrations/010_phase6_stitch_and_split.ts';
import { migration011Phase7aCleaning } from './migrations/011_phase7a_cleaning.ts';
import { migration012Phase7aNativeOnnxCleaning } from './migrations/012_phase7a_native_onnx_cleaning.ts';
import { migration013UnifiedAiModelRegistry } from './migrations/013_unified_ai_model_registry.ts';
import { migration014RfdetrInstanceSegmentation } from './migrations/014_rfdetr_instance_segmentation.ts';
import { migration015RfdetrSharedDetectionCache } from './migrations/015_rfdetr_shared_detection_cache.ts';
import { migration016FontFamilyMetadata } from './migrations/016_font_family_metadata.ts';
import { migration017CleaningWorkflowImprovements } from './migrations/017_cleaning_workflow_improvements.ts';
import { migration018RfdetrBubbleRegionsMetadata } from './migrations/018_rfdetr_bubble_regions_metadata.ts';
import { migration019DefaultCleaningMaskExpansion8px } from './migrations/019_default_cleaning_mask_expansion_8px.ts';
import { migration020FontManagerScalabilityIndexes } from './migrations/020_font_manager_scalability_indexes.ts';

type ExtendedMigration = Migration & { disableForeignKeys?: boolean };

const MIGRATIONS: ExtendedMigration[] = [
  migration001InitialSchema,
  migration002Phase2ContentManagement,
  migration003Phase3ImageEditor,
  migration004Phase4FontsAndTypesetting,
  migration005Phase5DetectionOcrTranslation,
  migration007Phase5RotationAndLineReconstruction,
  migration008RemoveOcrPostprocessing,
  migration009Phase6ImageWorkflows,
  migration010Phase6StitchAndSplit,
  migration011Phase7aCleaning,
  migration012Phase7aNativeOnnxCleaning,
  migration013UnifiedAiModelRegistry,
  migration014RfdetrInstanceSegmentation,
  migration015RfdetrSharedDetectionCache,
  migration016FontFamilyMetadata,
  migration017CleaningWorkflowImprovements,
  migration018RfdetrBubbleRegionsMetadata,
  migration019DefaultCleaningMaskExpansion8px,
  migration020FontManagerScalabilityIndexes,
];

export interface MigrationRunResult {
  appliedVersions: number[];
  totalApplied: number;
}

export function runMigrations(): MigrationRunResult {
  const db = getDatabase();

  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL
    );
  `);

  const appliedRows = db
    .prepare('SELECT version, name FROM schema_migrations ORDER BY version ASC')
    .all() as Array<{ version: number; name: string }>;

  const appliedSet = new Set(appliedRows.map((row) => row.version));
  const newlyApplied: number[] = [];

  for (const migration of MIGRATIONS) {
    if (appliedSet.has(migration.version)) {
      continue;
    }

    if (migration.disableForeignKeys) {
      db.pragma('foreign_keys = OFF');
    }

    try {
      const applyTx = db.transaction(() => {
        migration.up(db);
        db.prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)').run(
          migration.version,
          migration.name,
          new Date().toISOString()
        );
      });

      applyTx();
    } finally {
      if (migration.disableForeignKeys) {
        db.pragma('foreign_keys = ON');
      }
    }

    newlyApplied.push(migration.version);
  }

  return {
    appliedVersions: newlyApplied,
    totalApplied: appliedSet.size + newlyApplied.length,
  };
}

export function getAppliedMigrationsCount(): number {
  const db = getDatabase();
  const tableExists = db
    .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='schema_migrations'")
    .get();
  if (!tableExists) {
    return 0;
  }
  const row = db.prepare('SELECT COUNT(*) AS count FROM schema_migrations').get() as { count: number };
  return row.count;
}
