import crypto from 'node:crypto';
import sharp from 'sharp';
import type { PageStatus } from '../../shared/constants/domain.ts';
import type { ChapterEntity, ProjectAssetEntity, TranslationEntity } from '../../shared/types/database.ts';
import type {
  PageDuplicateCandidateInput,
  PageDuplicateCandidateResult,
} from '../../shared/types/phase6.ts';
import type {
  ChapterDetail,
  ChapterSummary,
  CreateChapterInput,
  CreateTranslationInput,
  PageDetail,
  UpdateChapterInput,
  UpdateTranslationInput,
} from '../../shared/types/project.ts';
import type {
  DeleteRecoverableAssetsResult,
  RecoverableAssetItem,
} from '../../shared/types/storage.ts';
import { env } from '../config/env.ts';
import { withTransaction } from '../db/connection.ts';
import { AppError } from '../middleware/errorHandler.ts';
import { assetRepository } from '../repositories/assetRepository.ts';
import { chapterRepository } from '../repositories/chapterRepository.ts';
import { pageRepository } from '../repositories/pageRepository.ts';
import { projectRepository } from '../repositories/projectRepository.ts';
import { assetReferenceAuditService } from './assetReferenceAuditService.ts';
import { assetService } from './assetService.ts';
import { editorDocumentService } from './editorDocumentService.ts';
import { fileStorageService } from './fileStorageService.ts';

export class ChapterService {
  public listByProject(projectId: string): ChapterSummary[] {
    const project = projectRepository.findById(projectId);
    if (!project) {
      throw new AppError(404, 'PROJECT_NOT_FOUND', `Project with id '${projectId}' was not found.`);
    }
    return chapterRepository.findByProjectId(projectId);
  }

  public getChapterDetail(projectId: string, chapterId: string): ChapterDetail {
    const chapter = chapterRepository.findById(chapterId);
    if (!chapter || chapter.project_id !== projectId) {
      throw new AppError(404, 'CHAPTER_NOT_FOUND', `Chapter '${chapterId}' was not found.`);
    }
    const pages = pageRepository.findByChapterId(chapterId);
    return {
      ...chapter,
      pages,
    };
  }

  public createChapter(projectId: string, input: CreateChapterInput): ChapterSummary {
    return withTransaction((db) => {
      const project = projectRepository.findById(projectId, db);
      if (!project) {
        throw new AppError(404, 'PROJECT_NOT_FOUND', `Project with id '${projectId}' was not found.`);
      }

      const now = new Date().toISOString();
      const sortOrder = chapterRepository.getNextSortOrder(projectId, db);
      const entity: ChapterEntity = {
        id: crypto.randomUUID(),
        project_id: projectId,
        chapter_number: input.chapter_number,
        title: input.title.trim(),
        description: (input.description ?? '').trim(),
        cover_asset_id: null,
        sort_order: sortOrder,
        status: input.status ?? 'not_started',
        notes: (input.notes ?? '').trim(),
        created_at: now,
        updated_at: now,
      };

      const created = chapterRepository.create(entity, db);
      projectRepository.update(projectId, {}, db);
      return created;
    });
  }

  public updateChapter(
    projectId: string,
    chapterId: string,
    input: UpdateChapterInput
  ): ChapterSummary {
    return withTransaction((db) => {
      const existing = chapterRepository.findById(chapterId, db);
      if (!existing || existing.project_id !== projectId) {
        throw new AppError(
          404,
          'CHAPTER_NOT_FOUND',
          `Chapter with id '${chapterId}' was not found in project.`
        );
      }

      const updated = chapterRepository.update(
        chapterId,
        {
          ...input,
          title: input.title !== undefined ? input.title.trim() : undefined,
          description: input.description !== undefined ? input.description.trim() : undefined,
          notes: input.notes !== undefined ? input.notes.trim() : undefined,
        },
        db
      );

      if (!updated) {
        throw new AppError(404, 'CHAPTER_NOT_FOUND', `Chapter with id '${chapterId}' was not found.`);
      }

      projectRepository.update(projectId, {}, db);
      return updated;
    });
  }

  public uploadCoverImage(
    projectId: string,
    chapterId: string,
    file: { originalname: string; mimetype: string; buffer: Buffer }
  ): ChapterSummary {
    return withTransaction((db) => {
      const existing = chapterRepository.findById(chapterId, db);
      if (!existing || existing.project_id !== projectId) {
        throw new AppError(404, 'CHAPTER_NOT_FOUND', `Chapter '${chapterId}' was not found.`);
      }

      const previousCoverId = existing.cover_asset_id;
      const asset = assetService.saveImageAsset(
        {
          projectId,
          chapterId,
          assetType: 'reference_image',
          originalName: file.originalname,
          mimeType: file.mimetype,
          buffer: file.buffer,
          subFolder: 'chapter-covers',
        },
        db
      );

      const updated = chapterRepository.update(chapterId, { cover_asset_id: asset.id }, db);
      if (previousCoverId) {
        assetService.deleteAsset(previousCoverId, db);
      }
      projectRepository.update(projectId, {}, db);
      return updated!;
    });
  }

  public reorderChapters(projectId: string, orderedChapterIds: string[]): ChapterSummary[] {
    return withTransaction((db) => {
      const project = projectRepository.findById(projectId, db);
      if (!project) {
        throw new AppError(404, 'PROJECT_NOT_FOUND', `Project '${projectId}' was not found.`);
      }
      chapterRepository.reorder(projectId, orderedChapterIds, db);
      projectRepository.update(projectId, {}, db);
      return chapterRepository.findByProjectId(projectId, db);
    });
  }

  public duplicateChapter(projectId: string, chapterId: string): ChapterSummary {
    const writtenRelativePaths: string[] = [];
    try {
      return withTransaction((db) => {
        const source = chapterRepository.findById(chapterId, db);
        if (!source || source.project_id !== projectId) {
          throw new AppError(404, 'CHAPTER_NOT_FOUND', `Chapter '${chapterId}' was not found.`);
        }

      const now = new Date().toISOString();
      const newChapterId = crypto.randomUUID();
      const nextNum = chapterRepository.getNextAvailableChapterNumber(
        projectId,
        source.chapter_number + 0.1,
        db
      );
      const sortOrder = chapterRepository.getNextSortOrder(projectId, db);

      const created = chapterRepository.create(
        {
          id: newChapterId,
          project_id: projectId,
          chapter_number: nextNum,
          title: `${source.title} (Copy)`,
          description: source.description,
          cover_asset_id: null,
          sort_order: sortOrder,
          status: source.status,
          notes: source.notes,
          created_at: now,
          updated_at: now,
        },
        db
      );

      let finalChapter = created;
      if (source.cover_asset_id) {
        const srcAsset = assetRepository.findById(source.cover_asset_id, db);
        if (srcAsset) {
          const copied = fileStorageService.copyAssetFile(
            srcAsset.relative_path,
            projectId,
            srcAsset.asset_type,
            srcAsset.file_name
          );
          if (copied) {
            writtenRelativePaths.push(copied.relativePath);
            const newAsset: ProjectAssetEntity = {
              id: crypto.randomUUID(),
              project_id: projectId,
              chapter_id: newChapterId,
              asset_type: srcAsset.asset_type,
              file_name: srcAsset.file_name,
              relative_path: copied.relativePath,
              mime_type: srcAsset.mime_type,
              size_bytes: copied.sizeBytes,
              checksum_sha256: copied.checksumSha256,
              metadata_json: srcAsset.metadata_json,
              created_at: now,
            };
            assetRepository.create(newAsset, db);
            const updated = chapterRepository.update(
              newChapterId,
              { cover_asset_id: newAsset.id },
              db
            );
            if (updated) {
              finalChapter = updated;
            }
          }
        }
      }

      for (const page of pageRepository.findByChapterId(chapterId, db)) {
        const newPageId = crypto.randomUUID();
        let clonedOrigId: string | null = null;
        let clonedEditId: string | null = null;

        if (page.original_asset) {
          const copied = fileStorageService.copyAssetFile(
            page.original_asset.relative_path,
            projectId,
            'original_page',
            page.original_asset.file_name
          );
          if (copied) {
            writtenRelativePaths.push(copied.relativePath);
            const a: ProjectAssetEntity = {
              id: crypto.randomUUID(),
              project_id: projectId,
              chapter_id: newChapterId,
              asset_type: 'original_page',
              file_name: page.original_asset.file_name,
              relative_path: copied.relativePath,
              mime_type: page.original_asset.mime_type,
              size_bytes: copied.sizeBytes,
              checksum_sha256: copied.checksumSha256,
              metadata_json: '{}',
              created_at: now,
            };
            assetRepository.create(a, db);
            clonedOrigId = a.id;
          }
        }

        if (page.edited_asset) {
          const copied = fileStorageService.copyAssetFile(
            page.edited_asset.relative_path,
            projectId,
            'edited_page',
            page.edited_asset.file_name
          );
          if (copied) {
            writtenRelativePaths.push(copied.relativePath);
            const a: ProjectAssetEntity = {
              id: crypto.randomUUID(),
              project_id: projectId,
              chapter_id: newChapterId,
              asset_type: 'edited_page',
              file_name: page.edited_asset.file_name,
              relative_path: copied.relativePath,
              mime_type: page.edited_asset.mime_type,
              size_bytes: copied.sizeBytes,
              checksum_sha256: copied.checksumSha256,
              metadata_json: '{}',
              created_at: now,
            };
            assetRepository.create(a, db);
            clonedEditId = a.id;
          }
        }

        pageRepository.create(
          {
            id: newPageId,
            chapter_id: newChapterId,
            page_number: page.page_number,
            original_asset_id: clonedOrigId,
            edited_asset_id: clonedEditId,
            width: page.width,
            height: page.height,
            status: page.status,
            created_at: now,
            updated_at: now,
          },
          db
        );

        for (const tr of pageRepository.findTranslationsByPageId(page.id, db)) {
          pageRepository.createTranslation(
            {
              ...tr,
              id: crypto.randomUUID(),
              page_id: newPageId,
              created_at: now,
              updated_at: now,
            },
            db
          );
        }

        const assetMap = new Map<string, string>();
        if (page.original_asset_id && clonedOrigId) assetMap.set(page.original_asset_id, clonedOrigId);
        if (page.edited_asset_id && clonedEditId) assetMap.set(page.edited_asset_id, clonedEditId);
        editorDocumentService.cloneDocumentForDuplicatedPage(
          page.id,
          projectId,
          newChapterId,
          newPageId,
          assetMap,
          db
        );
      }

      projectRepository.update(projectId, {}, db);
      return finalChapter;
    });
    } catch (err) {
      for (const relPath of writtenRelativePaths) {
        fileStorageService.deleteRelativeFile(relPath);
      }
      throw err;
    }
  }

  public deleteChapter(projectId: string, chapterId: string): { deletedId: string } {
    return withTransaction((db) => {
      const existing = chapterRepository.findById(chapterId, db);
      if (!existing || existing.project_id !== projectId) {
        throw new AppError(
          404,
          'CHAPTER_NOT_FOUND',
          `Chapter with id '${chapterId}' was not found in project.`
        );
      }

      const pages = pageRepository.findByChapterId(chapterId, db);
      const assetIdsToDelete = new Set<string>();
      if (existing.cover_asset_id) assetIdsToDelete.add(existing.cover_asset_id);
      for (const page of pages) {
        if (page.original_asset_id) assetIdsToDelete.add(page.original_asset_id);
        if (page.edited_asset_id) assetIdsToDelete.add(page.edited_asset_id);
      }

      chapterRepository.delete(chapterId, db);
      for (const assetId of assetIdsToDelete) {
        assetService.deleteAsset(assetId, db);
      }
      projectRepository.update(projectId, {}, db);
      return { deletedId: chapterId };
    });
  }

  public async importPages(
    projectId: string,
    chapterId: string,
    files: Array<{ originalname: string; mimetype: string; buffer: Buffer }>,
    options?: { preserveOrder?: boolean }
  ): Promise<PageDetail[]> {
    if (files.length === 0) {
      throw new AppError(400, 'NO_FILES', 'No image files were uploaded.');
    }

    const orderedFiles = options?.preserveOrder
      ? [...files]
      : [...files].sort((a, b) =>
          a.originalname.localeCompare(b.originalname, undefined, { numeric: true, sensitivity: 'base' })
        );

    // Inspect image pixel dimensions from header metadata without recompressing original file bytes
    const dimensionsList = await Promise.all(
      orderedFiles.map(async (file) => {
        try {
          const meta = await sharp(file.buffer, { limitInputPixels: false }).metadata();
          return {
            width: meta.width ?? null,
            height: meta.height ?? null,
          };
        } catch {
          return { width: null, height: null };
        }
      })
    );

    const writtenRelativePaths: string[] = [];
    try {
      withTransaction((db) => {
        const chapter = chapterRepository.findById(chapterId, db);
        if (!chapter || chapter.project_id !== projectId) {
          throw new AppError(404, 'CHAPTER_NOT_FOUND', `Chapter '${chapterId}' was not found.`);
        }

        let nextPageNum = pageRepository.getNextPageNumber(chapterId, db);
        const now = new Date().toISOString();

        orderedFiles.forEach((file, idx) => {
          const asset = assetService.saveImageAsset(
            {
              projectId,
              chapterId,
              assetType: 'original_page',
              originalName: file.originalname,
              mimeType: file.mimetype,
              buffer: file.buffer,
              subFolder: chapterId,
            },
            db
          );
          writtenRelativePaths.push(asset.relative_path);

          const dims = dimensionsList[idx];
          pageRepository.create(
            {
              id: crypto.randomUUID(),
              chapter_id: chapterId,
              page_number: nextPageNum,
              original_asset_id: asset.id,
              edited_asset_id: null,
              width: dims.width,
              height: dims.height,
              status: 'pending',
              created_at: now,
              updated_at: now,
            },
            db
          );
          nextPageNum += 1;
        });

        chapterRepository.update(chapterId, {}, db);
        projectRepository.update(projectId, {}, db);
      });
    } catch (err) {
      for (const relPath of writtenRelativePaths) {
        fileStorageService.deleteRelativeFile(relPath);
      }
      throw err;
    }

    return pageRepository.findByChapterId(chapterId);
  }

  public checkImportDuplicates(
    projectId: string,
    chapterId: string,
    candidates: PageDuplicateCandidateInput[]
  ): PageDuplicateCandidateResult[] {
    const chapter = chapterRepository.findById(chapterId);
    if (!chapter || chapter.project_id !== projectId) {
      throw new AppError(404, 'CHAPTER_NOT_FOUND', `Chapter '${chapterId}' was not found.`);
    }

    const existingPages = pageRepository.findByChapterId(chapterId);
    const byChecksum = new Map<string, PageDetail>();
    const byFileNameAndSize = new Map<string, PageDetail>();

    for (const page of existingPages) {
      const asset = page.original_asset;
      if (!asset) continue;
      if (asset.checksum_sha256) {
        byChecksum.set(asset.checksum_sha256.toLowerCase(), page);
      }
      byFileNameAndSize.set(`${asset.file_name.toLowerCase()}::${asset.size_bytes}`, page);
    }

    return candidates.map((cand) => {
      const checksumMatch = cand.checksumSha256
        ? byChecksum.get(cand.checksumSha256.toLowerCase())
        : undefined;
      const nameSizeMatch = byFileNameAndSize.get(
        `${cand.fileName.toLowerCase()}::${cand.sizeBytes}`
      );
      const matched = checksumMatch ?? nameSizeMatch;
      return {
        clientId: cand.clientId,
        fileName: cand.fileName,
        isDuplicateInChapter: Boolean(matched),
        matchedAssetId: matched?.original_asset?.id ?? null,
        matchedPageNumber: matched?.page_number ?? null,
        matchedFileName: matched?.original_asset?.file_name ?? null,
      };
    });
  }

  public reorderPages(
    projectId: string,
    chapterId: string,
    orderedPageIds: string[]
  ): PageDetail[] {
    withTransaction((db) => {
      const chapter = chapterRepository.findById(chapterId, db);
      if (!chapter || chapter.project_id !== projectId) {
        throw new AppError(404, 'CHAPTER_NOT_FOUND', `Chapter '${chapterId}' was not found.`);
      }
      pageRepository.reorder(chapterId, orderedPageIds, db);
      chapterRepository.update(chapterId, {}, db);
      projectRepository.update(projectId, {}, db);
    });
    return pageRepository.findByChapterId(chapterId);
  }

  public uploadEditedPage(
    projectId: string,
    chapterId: string,
    pageId: string,
    file: { originalname: string; mimetype: string; buffer: Buffer }
  ): PageDetail[] {
    withTransaction((db) => {
      const chapter = chapterRepository.findById(chapterId, db);
      if (!chapter || chapter.project_id !== projectId) {
        throw new AppError(404, 'CHAPTER_NOT_FOUND', `Chapter '${chapterId}' was not found.`);
      }
      const page = pageRepository.findById(pageId, db);
      if (!page || page.chapter_id !== chapterId) {
        throw new AppError(404, 'PAGE_NOT_FOUND', `Page '${pageId}' was not found.`);
      }

      const previousEditedAssetId = page.edited_asset_id;
      const asset = assetService.saveImageAsset(
        {
          projectId,
          chapterId,
          assetType: 'edited_page',
          originalName: file.originalname,
          mimeType: file.mimetype,
          buffer: file.buffer,
          subFolder: chapterId,
        },
        db
      );

      pageRepository.update(pageId, { edited_asset_id: asset.id, status: 'editing' }, db);
      if (previousEditedAssetId) {
        assetService.deleteAsset(previousEditedAssetId, db);
      }
      chapterRepository.update(chapterId, {}, db);
      projectRepository.update(projectId, {}, db);
    });

    return pageRepository.findByChapterId(chapterId);
  }

  public updatePageStatus(
    projectId: string,
    chapterId: string,
    pageId: string,
    status: PageStatus
  ): PageDetail[] {
    withTransaction((db) => {
      const chapter = chapterRepository.findById(chapterId, db);
      if (!chapter || chapter.project_id !== projectId) {
        throw new AppError(404, 'CHAPTER_NOT_FOUND', `Chapter '${chapterId}' was not found.`);
      }
      const page = pageRepository.findById(pageId, db);
      if (!page || page.chapter_id !== chapterId) {
        throw new AppError(404, 'PAGE_NOT_FOUND', `Page '${pageId}' was not found.`);
      }
      pageRepository.update(pageId, { status }, db);
      chapterRepository.update(chapterId, {}, db);
      projectRepository.update(projectId, {}, db);
    });

    return pageRepository.findByChapterId(chapterId);
  }

  public deletePage(projectId: string, chapterId: string, pageId: string): PageDetail[] {
    return this.removePagesFromChapter(projectId, chapterId, [pageId]);
  }

  public removePagesFromChapter(
    projectId: string,
    chapterId: string,
    pageIds: string[]
  ): PageDetail[] {
    if (!pageIds || pageIds.length === 0) {
      throw new AppError(400, 'NO_PAGES_SELECTED', 'Select at least one page to remove from chapter.');
    }

    withTransaction((db) => {
      const chapter = chapterRepository.findById(chapterId, db);
      if (!chapter || chapter.project_id !== projectId) {
        throw new AppError(404, 'CHAPTER_NOT_FOUND', `Chapter '${chapterId}' was not found.`);
      }

      let removedAny = false;
      for (const pageId of pageIds) {
        const page = pageRepository.findById(pageId, db);
        if (page && page.chapter_id === chapterId) {
          // Remove only from active chapter sequence; never delete underlying project_assets files
          pageRepository.delete(pageId, db);
          removedAny = true;
        }
      }

      if (!removedAny) {
        throw new AppError(404, 'PAGE_NOT_FOUND', 'None of the selected pages exist in this chapter.');
      }

      const remaining = pageRepository.findByChapterId(chapterId, db);
      if (remaining.length > 0) {
        pageRepository.reorder(
          chapterId,
          remaining.map((p) => p.id),
          db
        );
      }

      chapterRepository.update(chapterId, {}, db);
      projectRepository.update(projectId, {}, db);
    });

    return pageRepository.findByChapterId(chapterId);
  }

  public listRecoverableAssets(projectId: string, chapterId: string): RecoverableAssetItem[] {
    const chapter = chapterRepository.findById(chapterId);
    if (!chapter || chapter.project_id !== projectId) {
      throw new AppError(404, 'CHAPTER_NOT_FOUND', `Chapter '${chapterId}' was not found.`);
    }

    const activePages = pageRepository.findByChapterId(chapterId);
    const activeAssetIds = new Set<string>();
    for (const p of activePages) {
      if (p.original_asset_id) activeAssetIds.add(p.original_asset_id);
      if (p.edited_asset_id) activeAssetIds.add(p.edited_asset_id);
    }

    const chapterAssets = assetRepository.findByChapterId(chapterId);
    const recoverable = chapterAssets.filter(
      (a) => a.asset_type === 'original_page' && !activeAssetIds.has(a.id)
    );

    return recoverable.map((asset) => {
      const metrics = assetReferenceAuditService.getStorageFileMetrics(asset.relative_path);
      const inUseReasons = assetReferenceAuditService.findAssetReferences(asset.id);
      return {
        ...asset,
        fileExists: metrics.exists,
        diskSizeBytes: metrics.exists ? metrics.sizeBytes : asset.size_bytes,
        canDelete: inUseReasons.length === 0,
        inUseReasons,
      };
    });
  }

  public deleteRecoverableAssets(
    projectId: string,
    chapterId: string,
    assetIds: string[],
    options?: { failOnBlocked?: boolean }
  ): DeleteRecoverableAssetsResult {
    const chapter = chapterRepository.findById(chapterId);
    if (!chapter || chapter.project_id !== projectId) {
      throw new AppError(404, 'CHAPTER_NOT_FOUND', `Chapter '${chapterId}' was not found.`);
    }

    const uniqueIds = Array.from(new Set(assetIds.filter((id) => typeof id === 'string' && id.trim())));
    if (uniqueIds.length === 0) {
      throw new AppError(400, 'NO_ASSETS_SELECTED', 'Select at least one asset to delete.');
    }

    const deletedAssetIds: string[] = [];
    let freedBytes = 0;
    const blockedAssets: Array<{ assetId: string; fileName: string; reasons: string[] }> = [];

    for (const assetId of uniqueIds) {
      const asset = assetRepository.findById(assetId);
      if (
        !asset ||
        asset.project_id !== projectId ||
        (asset.chapter_id !== null && asset.chapter_id !== chapterId)
      ) {
        if (options?.failOnBlocked) {
          throw new AppError(404, 'ASSET_NOT_FOUND', `Recoverable asset '${assetId}' was not found in this chapter.`);
        }
        blockedAssets.push({
          assetId,
          fileName: assetId,
          reasons: ['Asset was not found in this chapter.'],
        });
        continue;
      }

      if (asset.asset_type !== 'original_page') {
        const msg = `Asset "${asset.file_name}" is not a recoverable page image.`;
        if (options?.failOnBlocked) {
          throw new AppError(400, 'INVALID_RECOVERABLE_ASSET', msg);
        }
        blockedAssets.push({
          assetId: asset.id,
          fileName: asset.file_name,
          reasons: [msg],
        });
        continue;
      }

      const result = assetReferenceAuditService.safeDeleteAssetIfUnreferenced(asset.id);
      if (!result.deleted) {
        if (options?.failOnBlocked) {
          throw new AppError(
            409,
            'ASSET_IN_USE',
            `Cannot delete "${asset.file_name}" because it is currently in use: ${result.reasons.join('; ')}`
          );
        }
        blockedAssets.push({
          assetId: asset.id,
          fileName: asset.file_name,
          reasons: result.reasons,
        });
        continue;
      }

      deletedAssetIds.push(asset.id);
      freedBytes += result.freedBytes;
    }

    if (deletedAssetIds.length > 0) {
      withTransaction((db) => {
        chapterRepository.update(chapterId, {}, db);
        projectRepository.update(projectId, {}, db);
      });
    }

    const remainingAssets = this.listRecoverableAssets(projectId, chapterId);
    const remainingTotalBytes = remainingAssets.reduce(
      (sum, item) => sum + (item.fileExists ? item.diskSizeBytes : 0),
      0
    );

    return {
      deletedAssetIds,
      freedBytes,
      blockedAssets,
      remainingAssets,
      remainingTotalBytes,
    };
  }

  public async restoreAssetAsPage(
    projectId: string,
    chapterId: string,
    assetId: string
  ): Promise<PageDetail[]> {
    const asset = assetRepository.findById(assetId);
    if (!asset || asset.project_id !== projectId) {
      throw new AppError(404, 'ASSET_NOT_FOUND', `Asset '${assetId}' was not found.`);
    }

    let width: number | null = null;
    let height: number | null = null;
    try {
      const absPath = fileStorageService.resolveSafePath(
        env.storageDir,
        asset.relative_path
      );
      const meta = await sharp(absPath, { limitInputPixels: false }).metadata();
      width = meta.width ?? null;
      height = meta.height ?? null;
    } catch {
      // Optional dimensions
    }

    withTransaction((db) => {
      const chapter = chapterRepository.findById(chapterId, db);
      if (!chapter || chapter.project_id !== projectId) {
        throw new AppError(404, 'CHAPTER_NOT_FOUND', `Chapter '${chapterId}' was not found.`);
      }

      const nextPageNum = pageRepository.getNextPageNumber(chapterId, db);
      const now = new Date().toISOString();
      pageRepository.create(
        {
          id: crypto.randomUUID(),
          chapter_id: chapterId,
          page_number: nextPageNum,
          original_asset_id: asset.id,
          edited_asset_id: null,
          width,
          height,
          status: 'pending',
          created_at: now,
          updated_at: now,
        },
        db
      );

      chapterRepository.update(chapterId, {}, db);
      projectRepository.update(projectId, {}, db);
    });

    return pageRepository.findByChapterId(chapterId);
  }

  public listTranslations(projectId: string, chapterId: string, pageId: string): TranslationEntity[] {
    const chapter = chapterRepository.findById(chapterId);
    if (!chapter || chapter.project_id !== projectId) {
      throw new AppError(404, 'CHAPTER_NOT_FOUND', `Chapter '${chapterId}' was not found.`);
    }
    const page = pageRepository.findById(pageId);
    if (!page || page.chapter_id !== chapterId) {
      throw new AppError(404, 'PAGE_NOT_FOUND', `Page '${pageId}' was not found.`);
    }
    return pageRepository.findTranslationsByPageId(pageId);
  }

  public createTranslation(
    projectId: string,
    chapterId: string,
    pageId: string,
    input: CreateTranslationInput
  ): TranslationEntity {
    return withTransaction((db) => {
      const chapter = chapterRepository.findById(chapterId, db);
      if (!chapter || chapter.project_id !== projectId) {
        throw new AppError(404, 'CHAPTER_NOT_FOUND', `Chapter '${chapterId}' was not found.`);
      }
      const page = pageRepository.findById(pageId, db);
      if (!page || page.chapter_id !== chapterId) {
        throw new AppError(404, 'PAGE_NOT_FOUND', `Page '${pageId}' was not found.`);
      }

      const now = new Date().toISOString();
      const regionIndex = input.region_index ?? pageRepository.getNextRegionIndex(pageId, db);

      const entity: TranslationEntity = {
        id: crypto.randomUUID(),
        page_id: pageId,
        region_index: regionIndex,
        source_text: input.source_text.trim(),
        translated_text: input.translated_text.trim(),
        speaker_character_id: input.speaker_character_id ?? null,
        font_family: input.font_family ?? null,
        font_size: input.font_size ?? null,
        position_json: input.position_json ?? '{}',
        notes: (input.notes ?? '').trim(),
        created_at: now,
        updated_at: now,
      };

      const created = pageRepository.createTranslation(entity, db);
      if (page.status === 'pending') {
        pageRepository.update(pageId, { status: 'translating' }, db);
      }
      chapterRepository.update(chapterId, {}, db);
      projectRepository.update(projectId, {}, db);
      return created;
    });
  }

  public updateTranslation(
    projectId: string,
    chapterId: string,
    pageId: string,
    translationId: string,
    input: UpdateTranslationInput
  ): TranslationEntity {
    return withTransaction((db) => {
      const chapter = chapterRepository.findById(chapterId, db);
      if (!chapter || chapter.project_id !== projectId) {
        throw new AppError(404, 'CHAPTER_NOT_FOUND', `Chapter '${chapterId}' was not found.`);
      }
      const existing = pageRepository.findTranslationById(translationId, db);
      if (!existing || existing.page_id !== pageId) {
        throw new AppError(404, 'TRANSLATION_NOT_FOUND', `Translation '${translationId}' was not found.`);
      }

      const updated = pageRepository.updateTranslation(translationId, input, db);
      if (!updated) {
        throw new AppError(404, 'TRANSLATION_NOT_FOUND', `Translation '${translationId}' was not found.`);
      }
      chapterRepository.update(chapterId, {}, db);
      projectRepository.update(projectId, {}, db);
      return updated;
    });
  }

  public deleteTranslation(
    projectId: string,
    chapterId: string,
    pageId: string,
    translationId: string
  ): { deletedId: string } {
    return withTransaction((db) => {
      const chapter = chapterRepository.findById(chapterId, db);
      if (!chapter || chapter.project_id !== projectId) {
        throw new AppError(404, 'CHAPTER_NOT_FOUND', `Chapter '${chapterId}' was not found.`);
      }
      const existing = pageRepository.findTranslationById(translationId, db);
      if (!existing || existing.page_id !== pageId) {
        throw new AppError(404, 'TRANSLATION_NOT_FOUND', `Translation '${translationId}' was not found.`);
      }

      pageRepository.deleteTranslation(translationId, db);
      chapterRepository.update(chapterId, {}, db);
      projectRepository.update(projectId, {}, db);
      return { deletedId: translationId };
    });
  }
}

export const chapterService = new ChapterService();
