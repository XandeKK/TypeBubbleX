import fs from 'node:fs';
import path from 'node:path';
import type Database from 'better-sqlite3';
import type {
  ChapterStorageCleanupResult,
  ChapterStorageSummary,
  ProjectStorageCategoryStats,
  ProjectStorageCleanupCategory,
  ProjectStorageCleanupResult,
  ProjectStorageSummary,
} from '../../shared/types/storage.ts';
import { env } from '../config/env.ts';
import { getDatabase, withTransaction } from '../db/connection.ts';
import { AppError } from '../middleware/errorHandler.ts';
import { chapterRepository } from '../repositories/chapterRepository.ts';
import { projectRepository } from '../repositories/projectRepository.ts';
import {
  assetReferenceAuditService,
  normalizeStorageRelativePath,
} from './assetReferenceAuditService.ts';
import { fileStorageService } from './fileStorageService.ts';

const ALL_CATEGORIES: ProjectStorageCleanupCategory[] = [
  'original_images',
  'clean_versions',
  'masks_and_segmentation',
  'temporary_generated',
];

const CATEGORY_META: Record<
  ProjectStorageCleanupCategory,
  { label: string; description: string }
> = {
  original_images: {
    label: 'Original Page Images',
    description:
      'Imported source page images and unlinked recoverable chapter page assets. Keeps chapter/page structure, translated text, text boxes, fonts, and padding intact.',
  },
  clean_versions: {
    label: 'Clean Images & Versions',
    description:
      'Generated and imported clean page versions (approved and candidate outputs). Keeps original pages, masks, and all translated work intact.',
  },
  masks_and_segmentation: {
    label: 'Cleaning Masks & Segmentation Files',
    description:
      'Inpainting mask overlays (base & manual brush layers) and AI bubble/text segmentation mask files. Keeps clean versions, originals, and translations intact.',
  },
  temporary_generated: {
    label: 'Temporary & Generated Working Files',
    description:
      'OCR region preview crops, temporary Stitch & Split working canvases, and intermediate processing artifacts. Keeps all OCR text, translations, and page images intact.',
  },
};

interface CategoryCandidateSet {
  category: ProjectStorageCleanupCategory;
  assetIds: Set<string>;
  assetRows: Map<string, { id: string; file_name: string; relative_path: string; size_bytes: number }>;
  cleanVersionIds: Set<string>;
  maskIds: Set<string>;
  splitIdsToDelete: Set<string>;
  detectionIdsWithMasks: Set<string>;
  detectionMaskPaths: Map<string, string>; // detectionId -> relative_path
  regionIdsWithCrops: Set<string>;
  regionCropPaths: Map<string, string>; // regionId -> relative_path
  pageIdsWithOriginals: Set<string>;
}

/**
 * Collects all asset IDs across the entire project that must NEVER be deleted by storage cleanup:
 * project cover, any chapter cover, character/location portraits, and image/pattern layers embedded
 * in any editor document.
 */
function getProtectedAssetIdsInProject(projectId: string, db: Database.Database): Set<string> {
  const protectedIds = new Set<string>();

  const projectRow = db
    .prepare('SELECT cover_asset_id FROM projects WHERE id = ?')
    .get(projectId) as { cover_asset_id: string | null } | undefined;
  if (projectRow?.cover_asset_id) protectedIds.add(projectRow.cover_asset_id);

  const chapterCovers = db
    .prepare('SELECT cover_asset_id FROM chapters WHERE project_id = ? AND cover_asset_id IS NOT NULL')
    .all(projectId) as Array<{ cover_asset_id: string }>;
  for (const r of chapterCovers) protectedIds.add(r.cover_asset_id);

  const charRefs = db
    .prepare('SELECT reference_asset_id FROM characters WHERE project_id = ? AND reference_asset_id IS NOT NULL')
    .all(projectId) as Array<{ reference_asset_id: string }>;
  for (const r of charRefs) protectedIds.add(r.reference_asset_id);

  const locRefs = db
    .prepare('SELECT reference_asset_id FROM locations WHERE project_id = ? AND reference_asset_id IS NOT NULL')
    .all(projectId) as Array<{ reference_asset_id: string }>;
  for (const r of locRefs) protectedIds.add(r.reference_asset_id);

  // Protect any image asset explicitly embedded inside Typeset Editor layers or text patterns
  const editorDocs = db
    .prepare('SELECT document_json FROM editor_documents WHERE project_id = ?')
    .all(projectId) as Array<{ document_json: string }>;
  for (const row of editorDocs) {
    try {
      const parsed = JSON.parse(row.document_json) as {
        layers?: Array<{
          type?: string;
          assetId?: string;
          pattern?: { sourceType?: string; assetId?: string };
        }>;
      };
      const layers = Array.isArray(parsed.layers) ? parsed.layers : [];
      for (const layer of layers) {
        if (layer.type === 'image' && layer.assetId) {
          protectedIds.add(layer.assetId);
        }
        if (
          layer.type === 'text' &&
          layer.pattern?.sourceType === 'asset' &&
          layer.pattern.assetId
        ) {
          protectedIds.add(layer.pattern.assetId);
        }
      }
    } catch {
      // Ignore malformed JSON
    }
  }

  return protectedIds;
}

function collectCategoryCandidates(
  projectId: string,
  category: ProjectStorageCleanupCategory,
  protectedIds: Set<string>,
  db: Database.Database,
  chapterId?: string
): CategoryCandidateSet {
  const set: CategoryCandidateSet = {
    category,
    assetIds: new Set(),
    assetRows: new Map(),
    cleanVersionIds: new Set(),
    maskIds: new Set(),
    splitIdsToDelete: new Set(),
    detectionIdsWithMasks: new Set(),
    detectionMaskPaths: new Map(),
    regionIdsWithCrops: new Set(),
    regionCropPaths: new Map(),
    pageIdsWithOriginals: new Set(),
  };

  const addAssetRow = (row: {
    id: string;
    project_id?: string;
    file_name: string;
    relative_path: string;
    size_bytes: number;
  }) => {
    if (row.project_id && row.project_id !== projectId) return;
    if (protectedIds.has(row.id)) return;
    set.assetIds.add(row.id);
    set.assetRows.set(row.id, {
      id: row.id,
      file_name: row.file_name,
      relative_path: row.relative_path,
      size_bytes: row.size_bytes,
    });
  };

  if (category === 'original_images') {
    const pageRows = chapterId
      ? (db
          .prepare(
            `
            SELECT p.id AS page_id, p.original_asset_id
            FROM pages p
            INNER JOIN chapters c ON c.id = p.chapter_id
            WHERE c.project_id = ? AND p.chapter_id = ? AND p.original_asset_id IS NOT NULL
          `
          )
          .all(projectId, chapterId) as Array<{ page_id: string; original_asset_id: string }>)
      : (db
          .prepare(
            `
            SELECT p.id AS page_id, p.original_asset_id
            FROM pages p
            INNER JOIN chapters c ON c.id = p.chapter_id
            WHERE c.project_id = ? AND p.original_asset_id IS NOT NULL
          `
          )
          .all(projectId) as Array<{ page_id: string; original_asset_id: string }>);

    for (const row of pageRows) {
      set.pageIdsWithOriginals.add(row.page_id);
    }

    const originalAssets = chapterId
      ? (db
          .prepare(
            `
            SELECT id, project_id, file_name, relative_path, size_bytes
            FROM project_assets
            WHERE project_id = ?
              AND (
                (chapter_id = ? AND asset_type = 'original_page')
                OR id IN (
                  SELECT p.original_asset_id
                  FROM pages p
                  INNER JOIN chapters c ON c.id = p.chapter_id
                  WHERE c.project_id = ? AND p.chapter_id = ? AND p.original_asset_id IS NOT NULL
                )
              )
          `
          )
          .all(projectId, chapterId, projectId, chapterId) as Array<{
          id: string;
          project_id: string;
          file_name: string;
          relative_path: string;
          size_bytes: number;
        }>)
      : (db
          .prepare(
            `
            SELECT id, project_id, file_name, relative_path, size_bytes
            FROM project_assets
            WHERE project_id = ?
              AND (
                asset_type = 'original_page'
                OR id IN (
                  SELECT p.original_asset_id
                  FROM pages p
                  INNER JOIN chapters c ON c.id = p.chapter_id
                  WHERE c.project_id = ? AND p.original_asset_id IS NOT NULL
                )
              )
          `
          )
          .all(projectId, projectId) as Array<{
          id: string;
          project_id: string;
          file_name: string;
          relative_path: string;
          size_bytes: number;
        }>);

    for (const row of originalAssets) {
      addAssetRow(row);
    }
  } else if (category === 'clean_versions') {
    const cleanRows = chapterId
      ? (db
          .prepare(
            `
            SELECT v.id AS version_id, a.id, a.project_id, a.file_name, a.relative_path, a.size_bytes
            FROM page_clean_versions v
            INNER JOIN project_assets a ON a.id = v.asset_id
            WHERE v.project_id = ? AND v.chapter_id = ?
          `
          )
          .all(projectId, chapterId) as Array<{
          version_id: string;
          id: string;
          project_id: string;
          file_name: string;
          relative_path: string;
          size_bytes: number;
        }>)
      : (db
          .prepare(
            `
            SELECT v.id AS version_id, a.id, a.project_id, a.file_name, a.relative_path, a.size_bytes
            FROM page_clean_versions v
            INNER JOIN project_assets a ON a.id = v.asset_id
            WHERE v.project_id = ?
          `
          )
          .all(projectId) as Array<{
          version_id: string;
          id: string;
          project_id: string;
          file_name: string;
          relative_path: string;
          size_bytes: number;
        }>);

    for (const row of cleanRows) {
      set.cleanVersionIds.add(row.version_id);
      addAssetRow(row);
    }
  } else if (category === 'masks_and_segmentation') {
    const maskRows = chapterId
      ? (db
          .prepare(
            `
            SELECT id, asset_id, base_mask_asset_id, manual_delta_asset_id
            FROM cleaning_masks
            WHERE project_id = ? AND chapter_id = ?
          `
          )
          .all(projectId, chapterId) as Array<{
          id: string;
          asset_id: string;
          base_mask_asset_id: string | null;
          manual_delta_asset_id: string | null;
        }>)
      : (db
          .prepare(
            `
            SELECT id, asset_id, base_mask_asset_id, manual_delta_asset_id
            FROM cleaning_masks
            WHERE project_id = ?
          `
          )
          .all(projectId) as Array<{
          id: string;
          asset_id: string;
          base_mask_asset_id: string | null;
          manual_delta_asset_id: string | null;
        }>);

    const candidateMaskAssetIds = new Set<string>();
    for (const row of maskRows) {
      set.maskIds.add(row.id);
      if (row.asset_id) candidateMaskAssetIds.add(row.asset_id);
      if (row.base_mask_asset_id) candidateMaskAssetIds.add(row.base_mask_asset_id);
      if (row.manual_delta_asset_id) candidateMaskAssetIds.add(row.manual_delta_asset_id);
    }

    for (const aid of candidateMaskAssetIds) {
      const asset = db
        .prepare(
          'SELECT id, project_id, file_name, relative_path, size_bytes FROM project_assets WHERE id = ?'
        )
        .get(aid) as
        | {
            id: string;
            project_id: string;
            file_name: string;
            relative_path: string;
            size_bytes: number;
          }
        | undefined;
      if (asset) {
        addAssetRow(asset);
      }
    }

    const detectionRows = chapterId
      ? (db
          .prepare(
            `
            SELECT id, mask_relative_path
            FROM cleaning_detections
            WHERE project_id = ? AND chapter_id = ? AND mask_relative_path IS NOT NULL AND mask_relative_path != ''
          `
          )
          .all(projectId, chapterId) as Array<{ id: string; mask_relative_path: string }>)
      : (db
          .prepare(
            `
            SELECT id, mask_relative_path
            FROM cleaning_detections
            WHERE project_id = ? AND mask_relative_path IS NOT NULL AND mask_relative_path != ''
          `
          )
          .all(projectId) as Array<{ id: string; mask_relative_path: string }>);

    for (const row of detectionRows) {
      set.detectionIdsWithMasks.add(row.id);
      set.detectionMaskPaths.set(row.id, row.mask_relative_path);
    }
  } else if (category === 'temporary_generated') {
    // 1. OCR region crop previews
    const regionRows = chapterId
      ? (db
          .prepare(
            `
            SELECT id, crop_asset_path
            FROM text_regions
            WHERE project_id = ? AND chapter_id = ? AND crop_asset_path IS NOT NULL AND crop_asset_path != ''
          `
          )
          .all(projectId, chapterId) as Array<{ id: string; crop_asset_path: string }>)
      : (db
          .prepare(
            `
            SELECT id, crop_asset_path
            FROM text_regions
            WHERE project_id = ? AND crop_asset_path IS NOT NULL AND crop_asset_path != ''
          `
          )
          .all(projectId) as Array<{ id: string; crop_asset_path: string }>);

    for (const row of regionRows) {
      set.regionIdsWithCrops.add(row.id);
      set.regionCropPaths.set(row.id, row.crop_asset_path);
    }

    // 2. Temporary Stitch & Split working stitched images + explicit temp assets
    const tempAssets = chapterId
      ? (db
          .prepare(
            `
            SELECT id, project_id, asset_type, file_name, relative_path, size_bytes, metadata_json
            FROM project_assets
            WHERE project_id = ? AND chapter_id = ?
              AND (
                asset_type = 'temp'
                OR (asset_type = 'reference_image' AND metadata_json LIKE '%"generatedBy":"stitch_for_split"%')
              )
          `
          )
          .all(projectId, chapterId) as Array<{
          id: string;
          project_id: string;
          asset_type: string;
          file_name: string;
          relative_path: string;
          size_bytes: number;
          metadata_json: string;
        }>)
      : (db
          .prepare(
            `
            SELECT id, project_id, asset_type, file_name, relative_path, size_bytes, metadata_json
            FROM project_assets
            WHERE project_id = ?
              AND (
                asset_type = 'temp'
                OR (asset_type = 'reference_image' AND metadata_json LIKE '%"generatedBy":"stitch_for_split"%')
              )
          `
          )
          .all(projectId) as Array<{
          id: string;
          project_id: string;
          asset_type: string;
          file_name: string;
          relative_path: string;
          size_bytes: number;
          metadata_json: string;
        }>);

    for (const row of tempAssets) {
      addAssetRow(row);
    }

    // Track splits whose source_asset_id is one of these temporary stitched assets
    if (set.assetIds.size > 0) {
      const splits = chapterId
        ? (db
            .prepare(
              'SELECT id, source_asset_id FROM long_page_splits WHERE project_id = ? AND chapter_id = ?'
            )
            .all(projectId, chapterId) as Array<{ id: string; source_asset_id: string }>)
        : (db
            .prepare('SELECT id, source_asset_id FROM long_page_splits WHERE project_id = ?')
            .all(projectId) as Array<{ id: string; source_asset_id: string }>);
      for (const s of splits) {
        if (set.assetIds.has(s.source_asset_id)) {
          set.splitIdsToDelete.add(s.id);
        }
      }
    }
  }

  return set;
}

function pruneEmptyDirectoryUpwards(startDir: string, stopAtDir: string): void {
  const resolvedStop = path.resolve(stopAtDir);
  let current = path.resolve(startDir);
  while (current !== resolvedStop && current.startsWith(resolvedStop + path.sep)) {
    try {
      if (!fs.existsSync(current)) break;
      const entries = fs.readdirSync(current);
      if (entries.length > 0) break;
      fs.rmdirSync(current);
      current = path.dirname(current);
    } catch {
      break;
    }
  }
}

export class ProjectStorageCleanupService {
  private ensureProjectAndOptionalChapter(
    projectId: string,
    chapterId: string | undefined,
    db: Database.Database
  ) {
    const project = projectRepository.findById(projectId, db);
    if (!project) {
      throw new AppError(404, 'PROJECT_NOT_FOUND', `Project '${projectId}' was not found.`);
    }

    if (!chapterId) {
      return { project, chapter: null };
    }

    const chapter = chapterRepository.findById(chapterId, db);
    if (!chapter || chapter.project_id !== projectId) {
      throw new AppError(
        404,
        'CHAPTER_NOT_FOUND',
        `Chapter '${chapterId}' was not found in project '${projectId}'.`
      );
    }

    return { project, chapter };
  }

  private buildSummary(
    projectId: string,
    chapterId?: string
  ): ProjectStorageSummary {
    const db = getDatabase();
    const { project } = this.ensureProjectAndOptionalChapter(projectId, chapterId, db);

    const protectedIds = getProtectedAssetIdsInProject(projectId, db);
    const categories: ProjectStorageCategoryStats[] = [];

    const globalUniquePaths = new Map<string, number>();
    const globalReclaimablePaths = new Map<string, number>();

    for (const category of ALL_CATEGORIES) {
      const cand = collectCategoryCandidates(projectId, category, protectedIds, db, chapterId);
      const uniquePathBytes = new Map<string, number>();
      const sharedPathBytes = new Map<string, number>();

      // Inspect project_assets candidates
      for (const asset of cand.assetRows.values()) {
        const norm = normalizeStorageRelativePath(asset.relative_path);
        if (!norm || uniquePathBytes.has(norm)) continue;
        const metrics = assetReferenceAuditService.getStorageFileMetrics(asset.relative_path);
        if (!metrics.exists) continue;
        uniquePathBytes.set(norm, metrics.sizeBytes);

        // Check if asset itself has active references outside what this scoped category removes
        const scopedSplitIds =
          category === 'temporary_generated'
            ? Array.from(cand.splitIdsToDelete)
            : category === 'original_images'
              ? (chapterId
                  ? (db
                      .prepare(
                        'SELECT id FROM long_page_splits WHERE project_id = ? AND chapter_id = ? AND source_asset_id = ?'
                      )
                      .all(projectId, chapterId, asset.id) as Array<{ id: string }>)
                  : (db
                      .prepare(
                        'SELECT id FROM long_page_splits WHERE project_id = ? AND source_asset_id = ?'
                      )
                      .all(projectId, asset.id) as Array<{ id: string }>)
                ).map((r) => r.id)
              : [];

        const scopedJobIds =
          category === 'clean_versions'
            ? (chapterId
                ? (db
                    .prepare(
                      'SELECT id FROM cleaning_jobs WHERE project_id = ? AND chapter_id = ? AND output_asset_id = ?'
                    )
                    .all(projectId, chapterId, asset.id) as Array<{ id: string }>)
                : (db
                    .prepare(
                      'SELECT id FROM cleaning_jobs WHERE project_id = ? AND output_asset_id = ?'
                    )
                    .all(projectId, asset.id) as Array<{ id: string }>)
              ).map((r) => r.id)
            : [];

        const refsOutsideCategory = assetReferenceAuditService.findAssetReferences(asset.id, {
          ignorePageIds:
            category === 'original_images' ? Array.from(cand.pageIdsWithOriginals) : [],
          ignoreCleanVersionIds:
            category === 'clean_versions' ? Array.from(cand.cleanVersionIds) : [],
          ignoreMaskIds:
            category === 'masks_and_segmentation' ? Array.from(cand.maskIds) : [],
          ignoreSplitIds: scopedSplitIds,
          ignoreJobIds: scopedJobIds,
          db,
        });

        const pathCheck = assetReferenceAuditService.isRelativePathReferencedElsewhere(
          asset.relative_path,
          cand.assetIds,
          {
            excludingDetectionIds: cand.detectionIdsWithMasks,
            excludingRegionIds: cand.regionIdsWithCrops,
            db,
          }
        );

        if (refsOutsideCategory.length > 0 || pathCheck.referenced) {
          sharedPathBytes.set(norm, metrics.sizeBytes);
        }
      }

      // Inspect raw detection mask files
      for (const [, relPath] of cand.detectionMaskPaths.entries()) {
        const norm = normalizeStorageRelativePath(relPath);
        if (!norm || uniquePathBytes.has(norm)) continue;
        const metrics = assetReferenceAuditService.getStorageFileMetrics(relPath);
        if (!metrics.exists) continue;
        uniquePathBytes.set(norm, metrics.sizeBytes);

        const pathCheck = assetReferenceAuditService.isRelativePathReferencedElsewhere(
          relPath,
          cand.assetIds,
          {
            excludingDetectionIds: cand.detectionIdsWithMasks,
            excludingRegionIds: cand.regionIdsWithCrops,
            db,
          }
        );
        if (pathCheck.referenced) {
          sharedPathBytes.set(norm, metrics.sizeBytes);
        }
      }

      // Inspect raw OCR region crop files
      for (const [, relPath] of cand.regionCropPaths.entries()) {
        const norm = normalizeStorageRelativePath(relPath);
        if (!norm || uniquePathBytes.has(norm)) continue;
        const metrics = assetReferenceAuditService.getStorageFileMetrics(relPath);
        if (!metrics.exists) continue;
        uniquePathBytes.set(norm, metrics.sizeBytes);

        const pathCheck = assetReferenceAuditService.isRelativePathReferencedElsewhere(
          relPath,
          cand.assetIds,
          {
            excludingDetectionIds: cand.detectionIdsWithMasks,
            excludingRegionIds: cand.regionIdsWithCrops,
            db,
          }
        );
        if (pathCheck.referenced) {
          sharedPathBytes.set(norm, metrics.sizeBytes);
        }
      }

      let totalBytes = 0;
      let sharedSkippedBytes = 0;
      for (const [norm, size] of uniquePathBytes.entries()) {
        totalBytes += size;
        globalUniquePaths.set(norm, size);
        if (sharedPathBytes.has(norm)) {
          sharedSkippedBytes += size;
        } else {
          globalReclaimablePaths.set(norm, size);
        }
      }

      const estimatedFreedBytes = Math.max(0, totalBytes - sharedSkippedBytes);

      categories.push({
        category,
        label: CATEGORY_META[category].label,
        description: CATEGORY_META[category].description,
        fileCount: uniquePathBytes.size,
        totalBytes,
        estimatedFreedBytes,
        sharedSkippedCount: sharedPathBytes.size,
        sharedSkippedBytes,
      });
    }

    let totalOccupiedBytes = 0;
    for (const size of globalUniquePaths.values()) totalOccupiedBytes += size;

    let totalReclaimableBytes = 0;
    for (const size of globalReclaimablePaths.values()) totalReclaimableBytes += size;

    const regionCountRow = chapterId
      ? (db
          .prepare('SELECT COUNT(*) AS cnt FROM text_regions WHERE project_id = ? AND chapter_id = ?')
          .get(projectId, chapterId) as { cnt: number })
      : (db
          .prepare('SELECT COUNT(*) AS cnt FROM text_regions WHERE project_id = ?')
          .get(projectId) as { cnt: number });

    const translatedRegionRow = chapterId
      ? (db
          .prepare(
            `
            SELECT COUNT(*) AS cnt
            FROM text_regions
            WHERE project_id = ? AND chapter_id = ?
              AND TRIM(COALESCE(translated_text, '')) != ''
          `
          )
          .get(projectId, chapterId) as { cnt: number })
      : (db
          .prepare(
            `
            SELECT COUNT(*) AS cnt
            FROM text_regions
            WHERE project_id = ?
              AND TRIM(COALESCE(translated_text, '')) != ''
          `
          )
          .get(projectId) as { cnt: number });

    const legacyTranslationRow = chapterId
      ? (db
          .prepare(
            `
            SELECT COUNT(*) AS cnt
            FROM translations t
            INNER JOIN pages p ON p.id = t.page_id
            INNER JOIN chapters c ON c.id = p.chapter_id
            WHERE c.project_id = ? AND p.chapter_id = ?
          `
          )
          .get(projectId, chapterId) as { cnt: number })
      : (db
          .prepare(
            `
            SELECT COUNT(*) AS cnt
            FROM translations t
            INNER JOIN pages p ON p.id = t.page_id
            INNER JOIN chapters c ON c.id = p.chapter_id
            WHERE c.project_id = ?
          `
          )
          .get(projectId) as { cnt: number });

    const editorDocRow = chapterId
      ? (db
          .prepare(
            'SELECT COUNT(*) AS cnt FROM editor_documents WHERE project_id = ? AND chapter_id = ?'
          )
          .get(projectId, chapterId) as { cnt: number })
      : (db
          .prepare('SELECT COUNT(*) AS cnt FROM editor_documents WHERE project_id = ?')
          .get(projectId) as { cnt: number });

    return {
      projectId: project.id,
      projectTitle: project.title,
      totalTrackedFiles: globalUniquePaths.size,
      totalOccupiedBytes,
      totalReclaimableBytes,
      preservedTranslationCount: translatedRegionRow.cnt + legacyTranslationRow.cnt,
      preservedRegionCount: regionCountRow.cnt,
      preservedEditorDocCount: editorDocRow.cnt,
      categories,
    };
  }

  private executeScopedCleanup(
    projectId: string,
    categories: ProjectStorageCleanupCategory[],
    confirmPermanentDeletion: boolean,
    chapterId?: string
  ): Omit<ProjectStorageCleanupResult, 'updatedSummary'> {
    if (!confirmPermanentDeletion) {
      throw new AppError(
        400,
        'CLEANUP_CONFIRMATION_REQUIRED',
        'Explicit confirmation is required before permanently deleting files.'
      );
    }

    const selected = Array.from(new Set(categories)).filter((c): c is ProjectStorageCleanupCategory =>
      ALL_CATEGORIES.includes(c)
    );
    if (selected.length === 0) {
      throw new AppError(
        400,
        'NO_CLEANUP_CATEGORIES',
        'Select at least one storage category to clean up.'
      );
    }

    const dbConn = getDatabase();
    this.ensureProjectAndOptionalChapter(projectId, chapterId, dbConn);

    const selectedSet = new Set<ProjectStorageCleanupCategory>(selected);
    const candidateFilesToUnlink = new Map<string, string>(); // normalized -> raw relative_path
    const skippedSharedReasons: string[] = [];
    let skippedSharedAssetCount = 0;

    // Step 1: Perform ALL database cleanup atomically inside a single SQLite transaction.
    // Never touch text_regions text/coordinates/translations, translations table, or editor_documents layers!
    withTransaction((db) => {
      const protectedIds = getProtectedAssetIdsInProject(projectId, db);
      const collected = new Map<ProjectStorageCleanupCategory, CategoryCandidateSet>();

      for (const cat of selected) {
        collected.set(cat, collectCategoryCandidates(projectId, cat, protectedIds, db, chapterId));
      }

      const candidateAssetIdsToDelete = new Set<string>();
      const candidateAssetMap = new Map<
        string,
        { id: string; file_name: string; relative_path: string; size_bytes: number }
      >();

      // Category: original_images
      if (selectedSet.has('original_images')) {
        const cand = collected.get('original_images')!;
        const now = new Date().toISOString();
        // Unlink original_asset_id from pages while preserving every page row, dimensions, translations & editor docs
        if (chapterId) {
          db.prepare(
            `
            UPDATE pages
            SET original_asset_id = NULL, updated_at = ?
            WHERE chapter_id = ?
              AND original_asset_id IS NOT NULL
          `
          ).run(now, chapterId);
          db.prepare('DELETE FROM rfdetr_page_cache WHERE project_id = ? AND chapter_id = ?').run(
            projectId,
            chapterId
          );
        } else {
          db.prepare(
            `
            UPDATE pages
            SET original_asset_id = NULL, updated_at = ?
            WHERE chapter_id IN (SELECT id FROM chapters WHERE project_id = ?)
              AND original_asset_id IS NOT NULL
          `
          ).run(now, projectId);
          db.prepare('DELETE FROM rfdetr_page_cache WHERE project_id = ?').run(projectId);
        }

        for (const [id, row] of cand.assetRows.entries()) {
          candidateAssetIdsToDelete.add(id);
          candidateAssetMap.set(id, row);
        }
      }

      // Category: clean_versions
      if (selectedSet.has('clean_versions')) {
        const cand = collected.get('clean_versions')!;
        if (cand.assetIds.size > 0) {
          for (const aid of cand.assetIds) {
            if (chapterId) {
              db.prepare(
                'UPDATE cleaning_jobs SET output_asset_id = NULL WHERE project_id = ? AND chapter_id = ? AND output_asset_id = ?'
              ).run(projectId, chapterId, aid);
            } else {
              db.prepare(
                'UPDATE cleaning_jobs SET output_asset_id = NULL WHERE project_id = ? AND output_asset_id = ?'
              ).run(projectId, aid);
            }
          }
        }
        if (chapterId) {
          db.prepare('DELETE FROM page_clean_versions WHERE project_id = ? AND chapter_id = ?').run(
            projectId,
            chapterId
          );
        } else {
          db.prepare('DELETE FROM page_clean_versions WHERE project_id = ?').run(projectId);
        }

        for (const [id, row] of cand.assetRows.entries()) {
          candidateAssetIdsToDelete.add(id);
          candidateAssetMap.set(id, row);
        }
      }

      // Category: masks_and_segmentation
      if (selectedSet.has('masks_and_segmentation')) {
        const cand = collected.get('masks_and_segmentation')!;
        if (chapterId) {
          db.prepare(
            'UPDATE cleaning_jobs SET mask_id = NULL WHERE project_id = ? AND chapter_id = ?'
          ).run(projectId, chapterId);
          db.prepare(
            'UPDATE page_clean_versions SET mask_id = NULL WHERE project_id = ? AND chapter_id = ?'
          ).run(projectId, chapterId);
          db.prepare('DELETE FROM cleaning_masks WHERE project_id = ? AND chapter_id = ?').run(
            projectId,
            chapterId
          );
          db.prepare(
            `
            UPDATE cleaning_detections
            SET has_mask = 0,
                mask_relative_path = NULL,
                mask_bbox_x = NULL,
                mask_bbox_y = NULL,
                mask_bbox_width = NULL,
                mask_bbox_height = NULL,
                mask_pixel_count = 0
            WHERE project_id = ? AND chapter_id = ?
          `
          ).run(projectId, chapterId);
          db.prepare('DELETE FROM rfdetr_page_cache WHERE project_id = ? AND chapter_id = ?').run(
            projectId,
            chapterId
          );
        } else {
          db.prepare('UPDATE cleaning_jobs SET mask_id = NULL WHERE project_id = ?').run(projectId);
          db.prepare('UPDATE page_clean_versions SET mask_id = NULL WHERE project_id = ?').run(
            projectId
          );
          db.prepare('DELETE FROM cleaning_masks WHERE project_id = ?').run(projectId);
          db.prepare(
            `
            UPDATE cleaning_detections
            SET has_mask = 0,
                mask_relative_path = NULL,
                mask_bbox_x = NULL,
                mask_bbox_y = NULL,
                mask_bbox_width = NULL,
                mask_bbox_height = NULL,
                mask_pixel_count = 0
            WHERE project_id = ?
          `
          ).run(projectId);
          db.prepare('DELETE FROM rfdetr_page_cache WHERE project_id = ?').run(projectId);
        }

        for (const [id, row] of cand.assetRows.entries()) {
          candidateAssetIdsToDelete.add(id);
          candidateAssetMap.set(id, row);
        }
        for (const relPath of cand.detectionMaskPaths.values()) {
          const norm = normalizeStorageRelativePath(relPath);
          if (norm) candidateFilesToUnlink.set(norm, relPath);
        }
      }

      // Category: temporary_generated
      if (selectedSet.has('temporary_generated')) {
        const cand = collected.get('temporary_generated')!;
        const now = new Date().toISOString();
        // Strictly clear ONLY crop_asset_path; keep all text_regions rows, boxes, OCR text & translations!
        if (chapterId) {
          db.prepare(
            `
            UPDATE text_regions
            SET crop_asset_path = NULL, updated_at = ?
            WHERE project_id = ? AND chapter_id = ? AND crop_asset_path IS NOT NULL
          `
          ).run(now, projectId, chapterId);
          for (const splitId of cand.splitIdsToDelete) {
            db.prepare(
              'DELETE FROM long_page_splits WHERE id = ? AND project_id = ? AND chapter_id = ?'
            ).run(splitId, projectId, chapterId);
          }
        } else {
          db.prepare(
            `
            UPDATE text_regions
            SET crop_asset_path = NULL, updated_at = ?
            WHERE project_id = ? AND crop_asset_path IS NOT NULL
          `
          ).run(now, projectId);
          for (const splitId of cand.splitIdsToDelete) {
            db.prepare('DELETE FROM long_page_splits WHERE id = ? AND project_id = ?').run(
              splitId,
              projectId
            );
          }
        }

        for (const [id, row] of cand.assetRows.entries()) {
          candidateAssetIdsToDelete.add(id);
          candidateAssetMap.set(id, row);
        }
        for (const relPath of cand.regionCropPaths.values()) {
          const norm = normalizeStorageRelativePath(relPath);
          if (norm) candidateFilesToUnlink.set(norm, relPath);
        }
      }

      // Remove only project_assets rows that have ZERO remaining references across the ENTIRE database
      for (const assetId of candidateAssetIdsToDelete) {
        const asset = candidateAssetMap.get(assetId);
        if (!asset) continue;

        // Clear in-scope split history records referencing a deleted original page image
        const scopedSplitIds = (
          chapterId
            ? (db
                .prepare(
                  'SELECT id FROM long_page_splits WHERE project_id = ? AND chapter_id = ? AND source_asset_id = ?'
                )
                .all(projectId, chapterId, assetId) as Array<{ id: string }>)
            : (db
                .prepare(
                  'SELECT id FROM long_page_splits WHERE project_id = ? AND source_asset_id = ?'
                )
                .all(projectId, assetId) as Array<{ id: string }>)
        ).map((r) => r.id);

        const remainingRefs = assetReferenceAuditService.findAssetReferences(assetId, {
          ignoreSplitIds: scopedSplitIds,
          db,
        });

        if (remainingRefs.length > 0) {
          skippedSharedAssetCount += 1;
          skippedSharedReasons.push(
            `Kept "${asset.file_name}" because it is still referenced: ${remainingRefs[0]}`
          );
          if (chapterId) {
            // If this chapter no longer references the preserved shared asset, transfer
            // chapter_id ownership to another referencing chapter in the same project (or NULL)
            // so the cleaned chapter does not continue reporting it as its own storage.
            const stillReferencedInThisChapter =
              Boolean(
                db
                  .prepare(
                    `SELECT 1 FROM pages WHERE chapter_id = ? AND (original_asset_id = ? OR edited_asset_id = ?) LIMIT 1`
                  )
                  .get(chapterId, assetId, assetId)
              ) ||
              Boolean(
                db
                  .prepare(
                    `SELECT 1 FROM page_clean_versions WHERE chapter_id = ? AND asset_id = ? LIMIT 1`
                  )
                  .get(chapterId, assetId)
              ) ||
              Boolean(
                db
                  .prepare(
                    `SELECT 1 FROM cleaning_masks WHERE chapter_id = ? AND asset_id = ? LIMIT 1`
                  )
                  .get(chapterId, assetId)
              ) ||
              Boolean(
                db
                  .prepare(`SELECT 1 FROM chapters WHERE id = ? AND cover_asset_id = ? LIMIT 1`)
                  .get(chapterId, assetId)
              );

            if (!stillReferencedInThisChapter) {
              const otherChapterRef = db
                .prepare(
                  `
                  SELECT p.chapter_id AS next_chapter_id
                  FROM pages p
                  INNER JOIN chapters c ON c.id = p.chapter_id
                  WHERE c.project_id = ? AND p.chapter_id != ?
                    AND (p.original_asset_id = ? OR p.edited_asset_id = ?)
                  LIMIT 1
                `
                )
                .get(projectId, chapterId, assetId, assetId) as
                | { next_chapter_id: string }
                | undefined;

              db.prepare(
                'UPDATE project_assets SET chapter_id = ? WHERE id = ? AND chapter_id = ?'
              ).run(otherChapterRef?.next_chapter_id ?? null, assetId, chapterId);
            }
          }
          continue;
        }

        // Safe to remove historical in-scope splits & asset row
        for (const sid of scopedSplitIds) {
          if (chapterId) {
            db.prepare(
              'DELETE FROM long_page_splits WHERE id = ? AND project_id = ? AND chapter_id = ?'
            ).run(sid, projectId, chapterId);
          } else {
            db.prepare('DELETE FROM long_page_splits WHERE id = ? AND project_id = ?').run(
              sid,
              projectId
            );
          }
        }
        db.prepare('UPDATE page_merges SET output_asset_id = NULL WHERE output_asset_id = ?').run(
          assetId
        );
        db.prepare('DELETE FROM rfdetr_page_cache WHERE source_asset_id = ?').run(assetId);
        db.prepare('DELETE FROM project_assets WHERE id = ?').run(assetId);

        const norm = normalizeStorageRelativePath(asset.relative_path);
        if (norm) {
          candidateFilesToUnlink.set(norm, asset.relative_path);
        }
      }

      // Reconcile editor_documents.pageBackground cleanly while preserving 100% of layers, fonts, styling & padding
      if (selectedSet.has('original_images') || selectedSet.has('clean_versions')) {
        const docs = chapterId
          ? (db
              .prepare(
                'SELECT id, page_id, document_json FROM editor_documents WHERE project_id = ? AND chapter_id = ?'
              )
              .all(projectId, chapterId) as Array<{
              id: string;
              page_id: string;
              document_json: string;
            }>)
          : (db
              .prepare('SELECT id, page_id, document_json FROM editor_documents WHERE project_id = ?')
              .all(projectId) as Array<{
              id: string;
              page_id: string;
              document_json: string;
            }>);

        const now = new Date().toISOString();
        for (const docRow of docs) {
          try {
            const parsed = JSON.parse(docRow.document_json) as {
              pageBackground?: {
                activeVersion?: 'original' | 'clean';
                originalAssetId?: string | null;
                originalFileName?: string | null;
                cleanAssetId?: string | null;
                cleanVersionId?: string | null;
                cleanJobId?: string | null;
                cleanFileName?: string | null;
                cleanWidth?: number | null;
                cleanHeight?: number | null;
              };
            };
            if (!parsed.pageBackground) continue;
            let changed = false;

            if (selectedSet.has('original_images') && parsed.pageBackground.originalAssetId) {
              const stillExists = db
                .prepare('SELECT original_asset_id FROM pages WHERE id = ?')
                .get(docRow.page_id) as { original_asset_id: string | null } | undefined;
              if (!stillExists?.original_asset_id) {
                parsed.pageBackground.originalAssetId = null;
                parsed.pageBackground.originalFileName = null;
                if (parsed.pageBackground.cleanAssetId) {
                  parsed.pageBackground.activeVersion = 'clean';
                }
                changed = true;
              }
            }

            if (selectedSet.has('clean_versions') && parsed.pageBackground.cleanAssetId) {
              parsed.pageBackground.cleanAssetId = null;
              parsed.pageBackground.cleanVersionId = null;
              parsed.pageBackground.cleanJobId = null;
              parsed.pageBackground.cleanFileName = null;
              parsed.pageBackground.cleanWidth = null;
              parsed.pageBackground.cleanHeight = null;
              parsed.pageBackground.activeVersion = 'original';
              changed = true;
            }

            if (changed) {
              db.prepare(
                'UPDATE editor_documents SET document_json = ?, updated_at = ? WHERE id = ?'
              ).run(JSON.stringify(parsed), now, docRow.id);
            }
          } catch {
            // Never fail cleanup due to malformed JSON
          }
        }
      }

      if (chapterId) {
        chapterRepository.update(chapterId, {}, db);
      }
      projectRepository.update(projectId, {}, db);
    });

    // Step 2: ONLY AFTER SQLite commit succeeds, re-verify every candidate physical file against the
    // committed database so NO shared file (across other chapters, other projects, covers, or
    // non-selected categories) is ever deleted from disk.
    let deletedFilesCount = 0;
    let freedBytes = 0;
    let skippedSharedFilesCount = skippedSharedAssetCount;
    const errors: string[] = [];

    const projectRootAbs = fileStorageService.resolveSafePath(
      env.storageDir,
      fileStorageService.getProjectRelativeStoragePath(projectId)
    );

    for (const [, rawRelPath] of candidateFilesToUnlink.entries()) {
      const stillReferenced = assetReferenceAuditService.isRelativePathReferencedElsewhere(
        rawRelPath,
        new Set<string>()
      );

      if (stillReferenced.referenced) {
        skippedSharedFilesCount += 1;
        skippedSharedReasons.push(
          `Kept physical file "${path.posix.basename(rawRelPath)}": ${stillReferenced.reasons[0]}`
        );
        continue;
      }

      const unlink = assetReferenceAuditService.safeUnlinkStorageRelativePath(rawRelPath);
      if (unlink.error) {
        errors.push(`${rawRelPath}: ${unlink.error}`);
      } else if (unlink.deleted) {
        deletedFilesCount += 1;
        freedBytes += unlink.freedBytes;
        try {
          const absFile = fileStorageService.resolveSafePath(env.storageDir, rawRelPath);
          pruneEmptyDirectoryUpwards(path.dirname(absFile), projectRootAbs);
        } catch {
          // Optional empty-dir pruning
        }
      }
    }

    return {
      projectId,
      categoriesProcessed: selected,
      deletedFilesCount,
      freedBytes,
      skippedSharedFilesCount,
      skippedSharedReasons: Array.from(new Set(skippedSharedReasons)).slice(0, 20),
      errors,
    };
  }

  public getProjectStorageSummary(projectId: string): ProjectStorageSummary {
    return this.buildSummary(projectId);
  }

  public cleanupProjectStorage(
    projectId: string,
    categories: ProjectStorageCleanupCategory[],
    confirmPermanentDeletion: boolean
  ): ProjectStorageCleanupResult {
    const base = this.executeScopedCleanup(projectId, categories, confirmPermanentDeletion);
    const updatedSummary = this.getProjectStorageSummary(projectId);
    return {
      ...base,
      updatedSummary,
    };
  }

  public getChapterStorageSummary(projectId: string, chapterId: string): ChapterStorageSummary {
    const db = getDatabase();
    const { chapter } = this.ensureProjectAndOptionalChapter(projectId, chapterId, db);
    const summary = this.buildSummary(projectId, chapterId);
    return {
      ...summary,
      scope: 'chapter',
      chapterId: chapter!.id,
      chapterNumber: chapter!.chapter_number,
      chapterTitle: chapter!.title,
    };
  }

  public cleanupChapterStorage(
    projectId: string,
    chapterId: string,
    categories: ProjectStorageCleanupCategory[],
    confirmPermanentDeletion: boolean
  ): ChapterStorageCleanupResult {
    const base = this.executeScopedCleanup(
      projectId,
      categories,
      confirmPermanentDeletion,
      chapterId
    );
    const updatedSummary = this.getChapterStorageSummary(projectId, chapterId);
    return {
      ...base,
      scope: 'chapter',
      chapterId,
      updatedSummary,
    };
  }
}

export const projectStorageCleanupService = new ProjectStorageCleanupService();
