import crypto from 'node:crypto';
import type Database from 'better-sqlite3';
import type { PageEntity, ProjectAssetEntity } from '../../shared/types/database.ts';
import type {
  EditorDocumentData,
  EditorDocumentEntity,
  EditorDocumentRecord,
  EditorLayer,
  EditorPageBackground,
  ImageLayer,
  PageBackgroundVersion,
} from '../../shared/types/editor.ts';
import type { PageCleanVersionRecord } from '../../shared/types/phase7a.ts';
import { withTransaction } from '../db/connection.ts';
import { AppError } from '../middleware/errorHandler.ts';
import { assetRepository } from '../repositories/assetRepository.ts';
import { chapterRepository } from '../repositories/chapterRepository.ts';
import { cleaningRepository } from '../repositories/cleaningRepository.ts';
import { editorDocumentRepository } from '../repositories/editorDocumentRepository.ts';
import { pageRepository } from '../repositories/pageRepository.ts';
import { projectRepository } from '../repositories/projectRepository.ts';
import { assetService } from './assetService.ts';
import { fileStorageService } from './fileStorageService.ts';

function buildPageBackground(
  page: PageEntity,
  originalAsset: ProjectAssetEntity | null,
  approvedClean: PageCleanVersionRecord | null,
  cleanAsset: ProjectAssetEntity | null,
  requestedActiveVersion?: PageBackgroundVersion | null
): EditorPageBackground {
  const hasApprovedClean = Boolean(approvedClean && cleanAsset);
  const hasOriginal = Boolean(originalAsset);
  let activeVersion: PageBackgroundVersion;
  if (requestedActiveVersion === 'clean') {
    activeVersion = hasApprovedClean ? 'clean' : 'original';
  } else if (requestedActiveVersion === 'original') {
    activeVersion = hasOriginal ? 'original' : hasApprovedClean ? 'clean' : 'original';
  } else {
    activeVersion = hasApprovedClean ? 'clean' : 'original';
  }

  return {
    activeVersion,
    originalAssetId: originalAsset?.id ?? page.original_asset_id ?? null,
    originalFileName: originalAsset?.file_name ?? null,
    originalWidth: page.width ?? null,
    originalHeight: page.height ?? null,
    cleanAssetId: hasApprovedClean ? approvedClean!.asset_id : null,
    cleanVersionId: hasApprovedClean ? approvedClean!.id : null,
    cleanJobId: hasApprovedClean ? approvedClean!.job_id : null,
    cleanFileName: hasApprovedClean ? cleanAsset!.file_name : null,
    cleanWidth: hasApprovedClean ? approvedClean!.width : null,
    cleanHeight: hasApprovedClean ? approvedClean!.height : null,
  };
}

function createDefaultDocument(
  width: number,
  height: number,
  pageBackground: EditorPageBackground
): EditorDocumentData {
  return {
    version: 1,
    width,
    height,
    pageBackground,
    layers: [],
    guides: [],
    grid: {
      enabled: false,
      size: 32,
      snap: false,
    },
    viewport: {
      showRulers: true,
      showGuides: true,
      snapToGuides: true,
      backgroundColor: '#0B0D11',
    },
  };
}

/**
 * Non-destructively promotes legacy base page ImageLayers (stored inside doc.layers in older
 * documents) into the structurally locked document.pageBackground model, and reconciles
 * original + approved clean asset references from SQLite without ever resetting editable layers.
 */
function reconcileDocumentPageBackground(
  doc: EditorDocumentData,
  page: PageEntity,
  db: Database.Database,
  options?: {
    overrideActiveVersion?: PageBackgroundVersion;
  }
): { document: EditorDocumentData; changed: boolean } {
  const originalAsset = page.original_asset_id
    ? assetRepository.findById(page.original_asset_id, db)
    : null;
  const approvedClean = cleaningRepository.findApprovedCleanVersionByPageId(page.id, db);
  const cleanAsset = approvedClean ? assetRepository.findById(approvedClean.asset_id, db) : null;
  const allCleanVersions = cleaningRepository.listCleanVersionsByPageId(page.id, db);
  const knownCleanAssetIds = new Set(allCleanVersions.map((v) => v.asset_id));

  let layers: EditorLayer[] = Array.isArray(doc.layers) ? [...doc.layers] : [];
  let changed = false;
  let inferredActiveVersion: PageBackgroundVersion | null = doc.pageBackground?.activeVersion ?? null;

  // Promote any legacy top-level base page ImageLayer matching the page's original or clean assets
  // so it can never be selected, moved, resized, rotated, or deleted as an ordinary layer.
  const rootImages = layers
    .filter((l): l is ImageLayer => l.type === 'image' && !l.parentId)
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));

  if (rootImages.length > 0) {
    const candidate = rootImages[0];
    const matchesOriginal =
      Boolean(page.original_asset_id) && candidate.assetId === page.original_asset_id;
    const matchesClean = knownCleanAssetIds.has(candidate.assetId);
    const isBasePlacement =
      Math.abs(candidate.x) <= 2 &&
      Math.abs(candidate.y) <= 2 &&
      Math.abs(candidate.rotation) <= 0.1;

    if ((matchesOriginal || matchesClean) && (isBasePlacement || !doc.pageBackground)) {
      if (!inferredActiveVersion) {
        if (matchesClean && approvedClean) {
          inferredActiveVersion = 'clean';
        } else if (approvedClean) {
          // Legacy doc still pointed at original before clean was approved; prefer approved clean
          inferredActiveVersion = 'clean';
        } else {
          inferredActiveVersion = 'original';
        }
      }
      layers = layers.filter((l) => l.id !== candidate.id);
      changed = true;
    }
  }

  const nextActiveVersion =
    options?.overrideActiveVersion ??
    inferredActiveVersion ??
    (approvedClean && cleanAsset ? 'clean' : 'original');

  const nextBackground = buildPageBackground(
    page,
    originalAsset,
    approvedClean,
    cleanAsset,
    nextActiveVersion
  );

  const prevBg = doc.pageBackground;
  if (
    !prevBg ||
    prevBg.activeVersion !== nextBackground.activeVersion ||
    prevBg.originalAssetId !== nextBackground.originalAssetId ||
    prevBg.originalFileName !== nextBackground.originalFileName ||
    prevBg.originalWidth !== nextBackground.originalWidth ||
    prevBg.originalHeight !== nextBackground.originalHeight ||
    prevBg.cleanAssetId !== nextBackground.cleanAssetId ||
    prevBg.cleanVersionId !== nextBackground.cleanVersionId ||
    prevBg.cleanJobId !== nextBackground.cleanJobId ||
    prevBg.cleanFileName !== nextBackground.cleanFileName ||
    prevBg.cleanWidth !== nextBackground.cleanWidth ||
    prevBg.cleanHeight !== nextBackground.cleanHeight
  ) {
    changed = true;
  }

  return {
    document: {
      ...doc,
      pageBackground: nextBackground,
      layers,
    },
    changed,
  };
}

function toRecord(entity: EditorDocumentEntity): EditorDocumentRecord {
  let parsed: EditorDocumentData;
  try {
    parsed = JSON.parse(entity.document_json) as EditorDocumentData;
  } catch {
    parsed = createDefaultDocument(entity.width, entity.height, {
      activeVersion: 'original',
      originalAssetId: null,
      cleanAssetId: null,
    });
  }
  return {
    id: entity.id,
    project_id: entity.project_id,
    chapter_id: entity.chapter_id,
    page_id: entity.page_id,
    version: entity.version,
    document: parsed,
    created_at: entity.created_at,
    updated_at: entity.updated_at,
  };
}

export class EditorDocumentService {
  public getOrCreateForPage(
    projectId: string,
    chapterId: string,
    pageId: string
  ): EditorDocumentRecord {
    return withTransaction((db) => {
      const chapter = chapterRepository.findById(chapterId, db);
      if (!chapter || chapter.project_id !== projectId) {
        throw new AppError(404, 'CHAPTER_NOT_FOUND', `Chapter '${chapterId}' was not found.`);
      }

      const page = pageRepository.findById(pageId, db);
      if (!page || page.chapter_id !== chapterId) {
        throw new AppError(404, 'PAGE_NOT_FOUND', `Page '${pageId}' was not found.`);
      }

      const existing = editorDocumentRepository.findByPageId(pageId, db);
      if (existing) {
        const record = toRecord(existing);
        const reconciled = reconcileDocumentPageBackground(record.document, page, db);
        if (reconciled.changed) {
          const now = new Date().toISOString();
          const updated = editorDocumentRepository.updateByPageId(
            pageId,
            {
              width: existing.width,
              height: existing.height,
              document_json: JSON.stringify(reconciled.document),
              version: existing.version,
              updated_at: now,
            },
            db
          );
          return toRecord(updated ?? existing);
        }
        return record;
      }

      const originalAsset = page.original_asset_id
        ? assetRepository.findById(page.original_asset_id, db)
        : null;
      const approvedClean = cleaningRepository.findApprovedCleanVersionByPageId(page.id, db);
      const cleanAsset = approvedClean ? assetRepository.findById(approvedClean.asset_id, db) : null;
      const pageBackground = buildPageBackground(page, originalAsset, approvedClean, cleanAsset);

      const width =
        page.width && page.width > 0
          ? page.width
          : approvedClean?.width && approvedClean.width > 0
            ? approvedClean.width
            : 1200;
      const height =
        page.height && page.height > 0
          ? page.height
          : approvedClean?.height && approvedClean.height > 0
            ? approvedClean.height
            : 1800;

      const defaultDoc = createDefaultDocument(width, height, pageBackground);
      const now = new Date().toISOString();

      const entity = editorDocumentRepository.create(
        {
          id: crypto.randomUUID(),
          project_id: projectId,
          chapter_id: chapterId,
          page_id: pageId,
          width: defaultDoc.width,
          height: defaultDoc.height,
          document_json: JSON.stringify(defaultDoc),
          version: 1,
          created_at: now,
          updated_at: now,
        },
        db
      );

      return toRecord(entity);
    });
  }

  public saveForPage(
    projectId: string,
    chapterId: string,
    pageId: string,
    document: EditorDocumentData
  ): EditorDocumentRecord {
    return withTransaction((db) => {
      const chapter = chapterRepository.findById(chapterId, db);
      if (!chapter || chapter.project_id !== projectId) {
        throw new AppError(404, 'CHAPTER_NOT_FOUND', `Chapter '${chapterId}' was not found.`);
      }

      const page = pageRepository.findById(pageId, db);
      if (!page || page.chapter_id !== chapterId) {
        throw new AppError(404, 'PAGE_NOT_FOUND', `Page '${pageId}' was not found.`);
      }

      const existing = editorDocumentRepository.findByPageId(pageId, db);
      const now = new Date().toISOString();
      const width = Math.max(1, Math.round(document.width));
      const height = Math.max(1, Math.round(document.height));

      // Preserve existing activeVersion if the client didn't explicitly supply pageBackground
      let existingActiveVersion: PageBackgroundVersion | undefined;
      if (existing) {
        try {
          const prevParsed = JSON.parse(existing.document_json) as EditorDocumentData;
          existingActiveVersion = prevParsed.pageBackground?.activeVersion;
        } catch {
          // Ignore malformed legacy JSON
        }
      }

      const reconciled = reconcileDocumentPageBackground(
        {
          ...document,
          width,
          height,
        },
        page,
        db,
        {
          overrideActiveVersion:
            document.pageBackground?.activeVersion ?? existingActiveVersion,
        }
      );

      const normalizedDoc: EditorDocumentData = {
        ...reconciled.document,
        width,
        height,
      };
      const serialized = JSON.stringify(normalizedDoc);

      let saved: EditorDocumentEntity | null = null;
      if (!existing) {
        saved = editorDocumentRepository.create(
          {
            id: crypto.randomUUID(),
            project_id: projectId,
            chapter_id: chapterId,
            page_id: pageId,
            width,
            height,
            document_json: serialized,
            version: 1,
            created_at: now,
            updated_at: now,
          },
          db
        );
      } else {
        saved = editorDocumentRepository.updateByPageId(
          pageId,
          {
            width,
            height,
            document_json: serialized,
            version: existing.version + 1,
            updated_at: now,
          },
          db
        );
      }

      pageRepository.update(pageId, { width, height }, db);
      chapterRepository.update(chapterId, {}, db);
      projectRepository.update(projectId, {}, db);

      return toRecord(saved!);
    });
  }

  /**
   * Switches ONLY the active page background version ('original' | 'clean') for a page's editor
   * document without modifying any editable text layers, masks, transforms, or OCR metadata.
   */
  public setPageBackgroundVersion(
    projectId: string,
    chapterId: string,
    pageId: string,
    activeVersion: PageBackgroundVersion
  ): EditorDocumentRecord {
    return withTransaction((db) => {
      const chapter = chapterRepository.findById(chapterId, db);
      if (!chapter || chapter.project_id !== projectId) {
        throw new AppError(404, 'CHAPTER_NOT_FOUND', `Chapter '${chapterId}' was not found.`);
      }

      const page = pageRepository.findById(pageId, db);
      if (!page || page.chapter_id !== chapterId) {
        throw new AppError(404, 'PAGE_NOT_FOUND', `Page '${pageId}' was not found.`);
      }

      const approvedClean = cleaningRepository.findApprovedCleanVersionByPageId(pageId, db);
      if (activeVersion === 'clean' && !approvedClean) {
        throw new AppError(
          409,
          'NO_APPROVED_CLEAN_VERSION',
          'This page does not have an approved clean version to activate.'
        );
      }

      const existing = editorDocumentRepository.findByPageId(pageId, db);
      const now = new Date().toISOString();

      if (!existing) {
        const originalAsset = page.original_asset_id
          ? assetRepository.findById(page.original_asset_id, db)
          : null;
        const cleanAsset = approvedClean
          ? assetRepository.findById(approvedClean.asset_id, db)
          : null;
        const width = page.width && page.width > 0 ? page.width : 1200;
        const height = page.height && page.height > 0 ? page.height : 1800;
        const bg = buildPageBackground(page, originalAsset, approvedClean, cleanAsset, activeVersion);
        const createdDoc = createDefaultDocument(width, height, bg);
        const entity = editorDocumentRepository.create(
          {
            id: crypto.randomUUID(),
            project_id: projectId,
            chapter_id: chapterId,
            page_id: pageId,
            width,
            height,
            document_json: JSON.stringify(createdDoc),
            version: 1,
            created_at: now,
            updated_at: now,
          },
          db
        );
        return toRecord(entity);
      }

      const parsed = toRecord(existing).document;
      const reconciled = reconcileDocumentPageBackground(parsed, page, db, {
        overrideActiveVersion: activeVersion,
      });

      const updated = editorDocumentRepository.updateByPageId(
        pageId,
        {
          width: existing.width,
          height: existing.height,
          document_json: JSON.stringify(reconciled.document),
          version: existing.version + 1,
          updated_at: now,
        },
        db
      );

      return toRecord(updated ?? existing);
    });
  }

  /**
   * Called automatically when a clean version is approved or rejected so the page's Typeset
   * Editor document immediately reflects the approved clean background (or falls back to original)
   * without resetting or altering any existing editable layers, masks, or OCR metadata.
   */
  public syncCleaningStateToEditorDocument(
    projectId: string,
    chapterId: string,
    pageId: string,
    preferredActiveVersion?: PageBackgroundVersion,
    db?: Database.Database
  ): void {
    const run = (conn: Database.Database) => {
      const page = pageRepository.findById(pageId, conn);
      if (!page || page.chapter_id !== chapterId) return;

      const existing = editorDocumentRepository.findByPageId(pageId, conn);
      const now = new Date().toISOString();

      if (!existing) {
        // Materialize the document immediately when a clean version is approved so the clean
        // background association is persisted right away in editor_documents as well.
        if (preferredActiveVersion !== 'clean') return;
        const originalAsset = page.original_asset_id
          ? assetRepository.findById(page.original_asset_id, conn)
          : null;
        const approvedClean = cleaningRepository.findApprovedCleanVersionByPageId(pageId, conn);
        const cleanAsset = approvedClean
          ? assetRepository.findById(approvedClean.asset_id, conn)
          : null;
        const width =
          page.width && page.width > 0
            ? page.width
            : approvedClean?.width && approvedClean.width > 0
              ? approvedClean.width
              : 1200;
        const height =
          page.height && page.height > 0
            ? page.height
            : approvedClean?.height && approvedClean.height > 0
              ? approvedClean.height
              : 1800;
        const bg = buildPageBackground(page, originalAsset, approvedClean, cleanAsset, 'clean');
        const createdDoc = createDefaultDocument(width, height, bg);
        editorDocumentRepository.create(
          {
            id: crypto.randomUUID(),
            project_id: projectId,
            chapter_id: chapterId,
            page_id: pageId,
            width,
            height,
            document_json: JSON.stringify(createdDoc),
            version: 1,
            created_at: now,
            updated_at: now,
          },
          conn
        );
        return;
      }

      const parsed = toRecord(existing).document;
      const reconciled = reconcileDocumentPageBackground(parsed, page, conn, {
        overrideActiveVersion: preferredActiveVersion,
      });
      if (!reconciled.changed) return;

      editorDocumentRepository.updateByPageId(
        pageId,
        {
          width: existing.width,
          height: existing.height,
          document_json: JSON.stringify(reconciled.document),
          version: existing.version + 1,
          updated_at: now,
        },
        conn
      );
    };

    if (db) {
      run(db);
    } else {
      withTransaction(run);
    }
  }

  public uploadEditorAsset(
    projectId: string,
    chapterId: string,
    file: { originalname: string; mimetype: string; buffer: Buffer }
  ): ProjectAssetEntity {
    const allowedMime = new Set(['image/png', 'image/jpeg', 'image/jpg', 'image/webp']);
    if (!allowedMime.has(file.mimetype.toLowerCase())) {
      throw new AppError(
        400,
        'UNSUPPORTED_IMAGE_TYPE',
        'Image editor imports support PNG, JPG, JPEG, and WebP formats.'
      );
    }

    return withTransaction((db) => {
      const chapter = chapterRepository.findById(chapterId, db);
      if (!chapter || chapter.project_id !== projectId) {
        throw new AppError(404, 'CHAPTER_NOT_FOUND', `Chapter '${chapterId}' was not found.`);
      }

      const asset = assetService.saveImageAsset(
        {
          projectId,
          chapterId,
          assetType: 'reference_image',
          originalName: file.originalname,
          mimeType: file.mimetype,
          buffer: file.buffer,
          subFolder: `editor-layers/${chapterId}`,
        },
        db
      );

      chapterRepository.update(chapterId, {}, db);
      projectRepository.update(projectId, {}, db);
      return asset;
    });
  }

  public cloneDocumentForDuplicatedPage(
    sourcePageId: string,
    destProjectId: string,
    destChapterId: string,
    destPageId: string,
    assetIdMap: Map<string, string>,
    db: Database.Database
  ): void {
    const srcDoc = editorDocumentRepository.findByPageId(sourcePageId, db);
    if (!srcDoc) return;

    let parsed: EditorDocumentData;
    try {
      parsed = JSON.parse(srcDoc.document_json) as EditorDocumentData;
    } catch {
      return;
    }

    const now = new Date().toISOString();
    const cloneAndMapAsset = (assetId: string): string | undefined => {
      let mappedId = assetIdMap.get(assetId);
      if (!mappedId) {
        const srcAsset = assetRepository.findById(assetId, db);
        if (srcAsset) {
          const copied = fileStorageService.copyAssetFile(
            srcAsset.relative_path,
            destProjectId,
            srcAsset.asset_type,
            srcAsset.file_name
          );
          if (copied) {
            const newAssetId = crypto.randomUUID();
            assetRepository.create(
              {
                id: newAssetId,
                project_id: destProjectId,
                chapter_id: destChapterId,
                asset_type: srcAsset.asset_type,
                file_name: srcAsset.file_name,
                relative_path: copied.relativePath,
                mime_type: srcAsset.mime_type,
                size_bytes: copied.sizeBytes,
                checksum_sha256: copied.checksumSha256,
                metadata_json: srcAsset.metadata_json,
                created_at: now,
              },
              db
            );
            assetIdMap.set(assetId, newAssetId);
            mappedId = newAssetId;
          }
        }
      }
      return mappedId;
    };

    const remappedLayers = parsed.layers.map((layer) => {
      if (layer.type === 'image') {
        const mappedId = cloneAndMapAsset(layer.assetId);
        return mappedId ? { ...layer, assetId: mappedId } : layer;
      }
      if (layer.type === 'text' && layer.pattern?.sourceType === 'asset' && layer.pattern.assetId) {
        const mappedId = cloneAndMapAsset(layer.pattern.assetId);
        return mappedId ? { ...layer, pattern: { ...layer.pattern, assetId: mappedId } } : layer;
      }
      return layer;
    });

    const remappedBackground: EditorPageBackground | undefined = parsed.pageBackground
      ? {
          ...parsed.pageBackground,
          originalAssetId: parsed.pageBackground.originalAssetId
            ? cloneAndMapAsset(parsed.pageBackground.originalAssetId) ??
              parsed.pageBackground.originalAssetId
            : null,
          cleanAssetId: parsed.pageBackground.cleanAssetId
            ? cloneAndMapAsset(parsed.pageBackground.cleanAssetId) ??
              parsed.pageBackground.cleanAssetId
            : null,
          cleanVersionId: null,
          cleanJobId: null,
        }
      : undefined;

    editorDocumentRepository.create(
      {
        id: crypto.randomUUID(),
        project_id: destProjectId,
        chapter_id: destChapterId,
        page_id: destPageId,
        width: srcDoc.width,
        height: srcDoc.height,
        document_json: JSON.stringify({
          ...parsed,
          pageBackground: remappedBackground,
          layers: remappedLayers,
        }),
        version: 1,
        created_at: now,
        updated_at: now,
      },
      db
    );
  }
}

export const editorDocumentService = new EditorDocumentService();
