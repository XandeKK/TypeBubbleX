import type { CustomGradientPreset } from './editor.ts';
import type { BackupArchiveRecord } from './phase6.ts';
import type { DetectionProviderConfig, OcrProviderConfig } from './phase5.ts';
import type { CleaningProviderConfig } from './phase7a.ts';
import type { CollectionViewMode } from '../utils/collectionViewMode.ts';
import type { ProjectAssetEntity } from './database.ts';

export interface StorageDirectoryMetrics {
  key: string;
  label: string;
  relativePath: string;
  exists: boolean;
  fileCount: number;
  totalBytes: number;
}

export interface BackupRecord {
  fileName: string;
  relativePath: string;
  sizeBytes: number;
  createdAt: string;
}

export interface StorageOverview {
  dataRoot: string;
  databasePath: string;
  databaseSizeBytes: number;
  directories: StorageDirectoryMetrics[];
  backups: BackupRecord[];
  archiveBackups: BackupArchiveRecord[];
}

export interface RecoverableAssetItem extends ProjectAssetEntity {
  fileExists: boolean;
  diskSizeBytes: number;
  canDelete: boolean;
  inUseReasons: string[];
}

export interface DeleteRecoverableAssetsResult {
  deletedAssetIds: string[];
  freedBytes: number;
  blockedAssets: Array<{
    assetId: string;
    fileName: string;
    reasons: string[];
  }>;
  remainingAssets: RecoverableAssetItem[];
  remainingTotalBytes: number;
}

export type ProjectStorageCleanupCategory =
  | 'original_images'
  | 'clean_versions'
  | 'masks_and_segmentation'
  | 'temporary_generated';

export interface ProjectStorageCategoryStats {
  category: ProjectStorageCleanupCategory;
  label: string;
  description: string;
  fileCount: number;
  totalBytes: number;
  estimatedFreedBytes: number;
  sharedSkippedCount: number;
  sharedSkippedBytes: number;
}

export interface ProjectStorageSummary {
  projectId: string;
  projectTitle: string;
  totalTrackedFiles: number;
  totalOccupiedBytes: number;
  totalReclaimableBytes: number;
  preservedTranslationCount: number;
  preservedRegionCount: number;
  preservedEditorDocCount: number;
  categories: ProjectStorageCategoryStats[];
}

export interface ProjectStorageCleanupResult {
  projectId: string;
  categoriesProcessed: ProjectStorageCleanupCategory[];
  deletedFilesCount: number;
  freedBytes: number;
  skippedSharedFilesCount: number;
  skippedSharedReasons: string[];
  errors: string[];
  updatedSummary: ProjectStorageSummary;
}

export interface ChapterStorageSummary extends ProjectStorageSummary {
  scope: 'chapter';
  chapterId: string;
  chapterNumber: number;
  chapterTitle: string;
}

export interface ChapterStorageCleanupResult
  extends Omit<ProjectStorageCleanupResult, 'updatedSummary'> {
  scope: 'chapter';
  chapterId: string;
  updatedSummary: ChapterStorageSummary;
}

export type { CollectionViewMode };
export type WorkManagerViewMode = CollectionViewMode;

export interface ApplicationSettingsMap {
  default_source_language: string;
  default_target_language: string;
  default_reading_direction: string;
  default_export_format: string;
  auto_backup_on_startup: boolean;
  workspace_density: 'compact' | 'comfortable';
  work_manager_view_mode: WorkManagerViewMode;
  chapters_view_mode: CollectionViewMode;
  characters_view_mode: CollectionViewMode;
  locations_view_mode: CollectionViewMode;
  cleaning_mask_color: string;
  custom_gradient_presets?: CustomGradientPreset[];
  detection_config?: DetectionProviderConfig;
  ocr_config?: OcrProviderConfig;
  cleaning_config?: CleaningProviderConfig;
}
