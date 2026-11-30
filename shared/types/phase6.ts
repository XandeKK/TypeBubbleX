export type SplitSourceAssetType = 'original_page' | 'reference_image';

export type SequencePlacementMode =
  | 'replace_selected'
  | 'insert_before'
  | 'insert_after'
  | 'append_end';

export type StitchAlignment = 'left' | 'center' | 'right';
export type StitchWidthPolicy = 'native_max' | 'fit_max' | 'fit_min' | 'custom';

export interface StitchConfig {
  pageIds: string[];
  spacing: number;
  alignment: StitchAlignment;
  widthPolicy: StitchWidthPolicy;
  customWidth?: number | null;
  backgroundColor: string;
}

export interface StitchSourceLayoutRef {
  page_id: string;
  asset_id: string;
  page_number: number;
  orig_width: number;
  orig_height: number;
  scaled_width: number;
  scaled_height: number;
  x_offset: number;
  y_offset: number;
}

export interface SplitCutLine {
  id: string;
  y: number;
  locked: boolean;
  manual: boolean;
}

export interface SplitSegmentPreview {
  segmentIndex: number;
  outputOrder: number;
  yStart: number;
  yEnd: number;
  width: number;
  height: number;
}

export interface SplitOutputPageRef {
  page_id: string;
  asset_id: string;
  page_number: number;
  segment_index: number;
  y_start: number;
  y_end: number;
  width: number;
  height: number;
}

export interface LongPageSplitRecord {
  id: string;
  project_id: string;
  chapter_id: string;
  operation_mode: 'stitch_and_split' | 'single_image';
  source_asset_id: string;
  source_file_name: string;
  source_page_ids: string[];
  stitch_config: StitchConfig | null;
  placement_mode: SequencePlacementMode;
  name: string;
  image_width: number;
  image_height: number;
  target_page_height: number;
  final_page_height: number | null;
  adaptive_spacing: boolean;
  cuts: SplitCutLine[];
  segment_order: number[];
  output_pages: SplitOutputPageRef[];
  status: 'draft' | 'completed';
  metadata: Record<string, unknown>;
  created_at: string;
  updated_at: string;
}

export interface CreateStitchSplitInput {
  pageIds: string[];
  name?: string;
  spacing?: number;
  alignment?: StitchAlignment;
  widthPolicy?: StitchWidthPolicy;
  customWidth?: number | null;
  backgroundColor?: string;
  target_page_height?: number;
  final_page_height?: number | null;
  adaptive_spacing?: boolean;
}

export interface CreateLongPageSplitInput {
  source_asset_id: string;
  name?: string;
  target_page_height?: number;
  final_page_height?: number | null;
  adaptive_spacing?: boolean;
}

export interface UpdateLongPageSplitInput {
  name?: string;
  target_page_height?: number;
  final_page_height?: number | null;
  adaptive_spacing?: boolean;
  cuts?: SplitCutLine[];
  segment_order?: number[];
  placement_mode?: SequencePlacementMode;
  metadata?: Record<string, unknown>;
}

export interface ExecuteLongPageSplitInput {
  cuts: SplitCutLine[];
  segment_order?: number[];
  target_page_height?: number;
  final_page_height?: number | null;
  adaptive_spacing?: boolean;
  placementMode?: SequencePlacementMode;
  replacePreviousOutputs?: boolean;
  deleteOriginalAssets?: boolean;
}

export interface DeletedOriginalAssetsSummary {
  requested: boolean;
  deletedCount: number;
  freedBytes: number;
  skippedReferences: Array<{
    assetId: string;
    fileName: string;
    reasons: string[];
  }>;
}

export type PageMergeDirection = 'vertical' | 'horizontal';
export type PageMergeAlignment = 'start' | 'center' | 'end';
export type PageMergeScalingMode = 'none' | 'fit_min' | 'fit_max' | 'custom';
export type PageMergeOutputFormat = 'png' | 'webp' | 'jpeg';

export interface PageMergeCropRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PageMergeConfig {
  pageIds: string[];
  direction: PageMergeDirection;
  spacing: number;
  alignment: PageMergeAlignment;
  scaling: PageMergeScalingMode;
  customTargetSize?: number | null;
  backgroundColor: string;
  transparentBackground?: boolean;
  crop?: PageMergeCropRect | null;
  outputFormat: PageMergeOutputFormat;
  quality?: number;
  addAsChapterPage?: boolean;
  placementMode?: SequencePlacementMode;
  deleteOriginalAssets?: boolean;
  fileName?: string;
}

export interface PageMergePreviewResult {
  width: number;
  height: number;
  uncroppedWidth: number;
  uncroppedHeight: number;
  previewDataUrl: string;
}

export interface PageMergeRecord {
  id: string;
  project_id: string;
  chapter_id: string;
  direction: PageMergeDirection;
  config: PageMergeConfig;
  output_asset_id: string | null;
  output_page_id: string | null;
  width: number;
  height: number;
  created_at: string;
}

export interface PageDuplicateCandidateInput {
  clientId: string;
  fileName: string;
  sizeBytes: number;
  checksumSha256: string;
}

export interface PageDuplicateCandidateResult {
  clientId: string;
  fileName: string;
  isDuplicateInChapter: boolean;
  matchedAssetId: string | null;
  matchedPageNumber: number | null;
  matchedFileName: string | null;
}

export type ExportImageFormat = 'png' | 'jpeg' | 'webp';
export type ExportResolutionMode = 'original' | 'custom';

export interface ChapterExportSettings {
  format: ExportImageFormat;
  resolutionMode: ExportResolutionMode;
  customWidth?: number;
  customHeight?: number;
  maintainAspectRatio: boolean;
  quality: number; // 1 - 100
  transparentBackground: boolean;
  backgroundColor: string;
  renderPipeline: 'pixi_editor' | 'raw_asset';
  outputSubfolder: string;
}

export interface ExportSavedFileResult {
  assetId: string;
  relativePath: string;
  fileName: string;
  sizeBytes: number;
  width: number;
  height: number;
}

export type BackupArchiveScope = 'project' | 'full_workspace';
export type BackupRestoreConflictMode = 'restore_as_copy' | 'overwrite';

export interface BackupArchiveRecord {
  fileName: string;
  relativePath: string;
  scope: BackupArchiveScope;
  projectId: string | null;
  projectTitle: string | null;
  sizeBytes: number;
  createdAt: string;
}

export interface BackupValidationReport {
  valid: boolean;
  archiveFileName: string;
  scope: BackupArchiveScope;
  formatVersion: string;
  createdAt: string;
  projectId: string | null;
  projectTitle: string | null;
  projectSlug: string | null;
  fileCount: number;
  checksumsVerified: number;
  checksumErrors: string[];
  databaseIntegrity: string;
  relationshipErrors: string[];
  counts: {
    projects: number;
    chapters: number;
    pages: number;
    assets: number;
    fonts: number;
    editorDocuments: number;
    textRegions: number;
    translations: number;
    longPageSplits: number;
    pageMerges: number;
    cleaningMasks?: number;
    cleanVersions?: number;
    cleaningJobs?: number;
  };
  conflict: {
    exists: boolean;
    existingProjectId: string | null;
    existingProjectTitle: string | null;
    existingSlug: string | null;
  };
  errors: string[];
}

export interface BackupArchiveRestoreResult {
  restoredScope: BackupArchiveScope;
  restoredProjectId: string | null;
  restoredProjectTitle: string | null;
  mode: BackupRestoreConflictMode | 'direct';
  safetyBackupFileName: string | null;
  assetsRestored: number;
  fontsRestored: number;
  databaseIntegrity: string;
}
