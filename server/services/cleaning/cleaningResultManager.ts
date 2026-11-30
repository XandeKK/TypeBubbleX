import crypto from 'node:crypto';
import fs from 'node:fs';
import sharp from 'sharp';
import type {
  CleanVersionSourceType,
  ExternalCleanImportItemResult,
  ExternalCleanImportMappingInput,
  ExternalCleanImportResult,
  PageCleanVersionRecord,
} from '../../../shared/types/phase7a.ts';
import { AppError } from '../../middleware/errorHandler.ts';
import { assetRepository } from '../../repositories/assetRepository.ts';
import { chapterRepository } from '../../repositories/chapterRepository.ts';
import { cleaningRepository } from '../../repositories/cleaningRepository.ts';
import { pageRepository } from '../../repositories/pageRepository.ts';
import { editorDocumentService } from '../editorDocumentService.ts';
import { fileStorageService } from '../fileStorageService.ts';

const ALLOWED_EXTERNAL_MIMES = new Set(['image/png', 'image/jpeg', 'image/jpg', 'image/webp']);
const ALLOWED_EXTERNAL_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp']);

function sanitizeFileName(raw: string): string {
  const base = raw.split(/[\\/]/).pop() ?? 'clean-page.png';
  return base.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120) || 'clean-page.png';
}

export class CleaningResultManager {
  public async storeCleanVersionFromBuffer(params: {
    projectId: string;
    chapterId: string;
    pageId: string;
    pageNumber: number;
    originalWidth: number | null;
    originalHeight: number | null;
    buffer: Buffer;
    fileName: string;
    mimeType: string;
    sourceType: CleanVersionSourceType;
    providerId: string | null;
    providerVersion: string | null;
    maskId: string | null;
    jobId: string | null;
    approveImmediately?: boolean;
    metadata?: Record<string, unknown>;
  }): Promise<PageCleanVersionRecord> {
    let width = 0;
    let height = 0;
    try {
      const meta = await sharp(params.buffer).rotate().metadata();
      width = meta.width ?? 0;
      height = meta.height ?? 0;
    } catch {
      throw new AppError(400, 'INVALID_CLEAN_IMAGE', 'Clean page image is unreadable or corrupted.');
    }

    if (width < 1 || height < 1) {
      throw new AppError(400, 'INVALID_CLEAN_IMAGE', 'Clean page image has invalid dimensions.');
    }

    const safeName = sanitizeFileName(params.fileName);
    const savedFile = fileStorageService.saveProjectFile(
      params.projectId,
      'edited_page',
      safeName,
      params.buffer,
      'cleaning/versions'
    );
    const now = new Date().toISOString();
    const saved = assetRepository.create({
      id: crypto.randomUUID(),
      project_id: params.projectId,
      chapter_id: params.chapterId,
      asset_type: 'edited_page',
      file_name: savedFile.storedFileName,
      relative_path: savedFile.relativePath,
      mime_type: params.mimeType,
      size_bytes: savedFile.sizeBytes,
      checksum_sha256: savedFile.checksumSha256,
      metadata_json: JSON.stringify({
        kind: 'clean_page_version',
        source_type: params.sourceType,
        width,
        height,
        page_id: params.pageId,
      }),
      created_at: now,
    });

    const dimensionMismatch =
      params.originalWidth !== null &&
      params.originalHeight !== null &&
      (width !== params.originalWidth || height !== params.originalHeight);

    const created = cleaningRepository.createCleanVersion({
      id: crypto.randomUUID(),
      project_id: params.projectId,
      chapter_id: params.chapterId,
      page_id: params.pageId,
      asset_id: saved.id,
      mask_id: params.maskId,
      job_id: params.jobId,
      source_type: params.sourceType,
      provider_id: params.providerId,
      provider_version: params.providerVersion,
      status: params.approveImmediately ? 'approved' : 'candidate',
      is_approved: Boolean(params.approveImmediately),
      width,
      height,
      dimension_mismatch: dimensionMismatch,
      metadata: {
        ...(params.metadata ?? {}),
        page_number: params.pageNumber,
      },
      created_at: now,
      updated_at: now,
    });

    if (params.approveImmediately) {
      editorDocumentService.syncCleaningStateToEditorDocument(
        params.projectId,
        params.chapterId,
        params.pageId,
        'clean'
      );
    }

    return created;
  }

  public approveCleanVersion(
    projectId: string,
    chapterId: string,
    pageId: string,
    versionId: string
  ): PageCleanVersionRecord {
    const version = cleaningRepository.findCleanVersionById(versionId);
    if (
      !version ||
      version.project_id !== projectId ||
      version.chapter_id !== chapterId ||
      version.page_id !== pageId
    ) {
      throw new AppError(404, 'CLEAN_VERSION_NOT_FOUND', 'Clean page version not found.');
    }

    const asset = assetRepository.findById(version.asset_id);
    if (!asset || !fs.existsSync(fileStorageService.resolveStorageFilePath(asset.relative_path))) {
      throw new AppError(
        409,
        'CLEAN_ASSET_MISSING',
        'Clean page image asset is missing on disk and cannot be approved.'
      );
    }

    const updated = cleaningRepository.approveCleanVersion(pageId, versionId);
    if (!updated) {
      throw new AppError(500, 'APPROVE_FAILED', 'Failed to approve clean page version.');
    }

    // Automatically wire the approved clean version as the active locked page background
    // in the page's Typeset Editor document without altering any editable layers.
    editorDocumentService.syncCleaningStateToEditorDocument(projectId, chapterId, pageId, 'clean');

    return updated;
  }

  public rejectCleanVersion(
    projectId: string,
    chapterId: string,
    pageId: string,
    versionId: string
  ): PageCleanVersionRecord {
    const version = cleaningRepository.findCleanVersionById(versionId);
    if (
      !version ||
      version.project_id !== projectId ||
      version.chapter_id !== chapterId ||
      version.page_id !== pageId
    ) {
      throw new AppError(404, 'CLEAN_VERSION_NOT_FOUND', 'Clean page version not found.');
    }

    const updated = cleaningRepository.rejectCleanVersion(pageId, versionId);
    if (!updated) {
      throw new AppError(500, 'REJECT_FAILED', 'Failed to reject clean page version.');
    }

    // Reconcile editor document background (falls back cleanly to original if rejected was active)
    editorDocumentService.syncCleaningStateToEditorDocument(projectId, chapterId, pageId);

    return updated;
  }

  public async importExternalCleanPages(
    projectId: string,
    chapterId: string,
    files: Array<{ originalname: string; mimetype: string; buffer: Buffer }>,
    mappings: ExternalCleanImportMappingInput[]
  ): Promise<ExternalCleanImportResult> {
    const chapter = chapterRepository.findById(chapterId);
    if (!chapter || chapter.project_id !== projectId) {
      throw new AppError(404, 'CHAPTER_NOT_FOUND', 'Chapter not found.');
    }

    const chapterPages = pageRepository.findByChapterId(chapterId);
    const pageMap = new Map(chapterPages.map((p) => [p.id, p]));
    const items: ExternalCleanImportItemResult[] = [];
    let succeeded = 0;
    let failed = 0;

    for (const mapping of mappings) {
      const file = files[mapping.fileIndex];
      const page = pageMap.get(mapping.pageId);

      if (!file) {
        failed += 1;
        items.push({
          fileIndex: mapping.fileIndex,
          fileName: `(missing #${mapping.fileIndex})`,
          pageId: mapping.pageId,
          pageNumber: page?.page_number ?? null,
          success: false,
          version: null,
          dimensionMismatch: false,
          warnings: [],
          error: 'Uploaded file missing for mapping index.',
        });
        continue;
      }

      if (!page) {
        failed += 1;
        items.push({
          fileIndex: mapping.fileIndex,
          fileName: file.originalname,
          pageId: mapping.pageId,
          pageNumber: null,
          success: false,
          version: null,
          dimensionMismatch: false,
          warnings: [],
          error: 'Associated target page does not belong to this chapter.',
        });
        continue;
      }

      const ext = file.originalname.toLowerCase().slice(file.originalname.lastIndexOf('.'));
      if (!ALLOWED_EXTERNAL_MIMES.has(file.mimetype.toLowerCase()) && !ALLOWED_EXTERNAL_EXTS.has(ext)) {
        failed += 1;
        items.push({
          fileIndex: mapping.fileIndex,
          fileName: file.originalname,
          pageId: page.id,
          pageNumber: page.page_number,
          success: false,
          version: null,
          dimensionMismatch: false,
          warnings: [],
          error: 'Unsupported image format. Use PNG, JPG, JPEG, or WebP.',
        });
        continue;
      }

      try {
        const version = await this.storeCleanVersionFromBuffer({
          projectId,
          chapterId,
          pageId: page.id,
          pageNumber: page.page_number,
          originalWidth: page.width,
          originalHeight: page.height,
          buffer: file.buffer,
          fileName: `clean-ext-p${String(page.page_number).padStart(3, '0')}-${sanitizeFileName(file.originalname)}`,
          mimeType: file.mimetype || 'image/png',
          sourceType: 'external_import',
          providerId: 'external_import',
          providerVersion: null,
          maskId: null,
          jobId: null,
          approveImmediately: Boolean(mapping.approveImmediately),
          metadata: {
            imported_file_name: file.originalname,
          },
        });

        const warnings: string[] = [];
        if (version.dimension_mismatch) {
          warnings.push(
            `Dimensions (${version.width}×${version.height}) differ from original page (${page.width ?? '?'}×${page.height ?? '?'}).`
          );
        }

        succeeded += 1;
        items.push({
          fileIndex: mapping.fileIndex,
          fileName: file.originalname,
          pageId: page.id,
          pageNumber: page.page_number,
          success: true,
          version,
          dimensionMismatch: version.dimension_mismatch,
          warnings,
          error: null,
        });
      } catch (err) {
        failed += 1;
        items.push({
          fileIndex: mapping.fileIndex,
          fileName: file.originalname,
          pageId: page.id,
          pageNumber: page.page_number,
          success: false,
          version: null,
          dimensionMismatch: false,
          warnings: [],
          error: err instanceof Error ? err.message : 'Failed to import cleaned image.',
        });
      }
    }

    return {
      total: mappings.length,
      succeeded,
      failed,
      items,
    };
  }
}

export const cleaningResultManager = new CleaningResultManager();
