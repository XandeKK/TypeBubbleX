import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import yauzl from 'yauzl';
import type { EditorDocumentData } from '../../shared/types/editor.ts';
import type {
  BulkDeleteFontsResult,
  FontCategoryEntity,
  FontConflictStrategy,
  FontEntity,
  FontImportDuplicateItem,
  FontImportIssueItem,
  FontImportReport,
  FontListPayload,
  FontUsageEntry,
  FontUsageReport,
  UpdateFontInput,
} from '../../shared/types/font.ts';
import { getDatabase, withTransaction } from '../db/connection.ts';
import { AppError } from '../middleware/errorHandler.ts';
import { fontRepository } from '../repositories/fontRepository.ts';
import { fileStorageService } from './fileStorageService.ts';
import {
  isSupportedFontExtension,
  parseAndValidateFontBuffer,
} from './fontMetadataParser.ts';

const MAX_ZIP_ENTRIES = 500;
const MAX_SINGLE_FONT_BYTES = 30 * 1024 * 1024;
const MAX_TOTAL_ZIP_UNCOMPRESSED_BYTES = 250 * 1024 * 1024;

interface UploadedFontInput {
  originalname: string;
  mimetype: string;
  buffer: Buffer;
}

interface CandidateFontBinary {
  sourceName: string;
  fileName: string;
  buffer: Buffer;
}

function isMacOsMetadataArtifact(normalizedPath: string): boolean {
  const parts = normalizedPath.split('/');
  if (parts.some((seg) => seg === '__MACOSX')) return true;
  const base = parts[parts.length - 1] ?? '';
  if (base.startsWith('._') || base === '.DS_Store' || base.toLowerCase() === 'thumbs.db') {
    return true;
  }
  return false;
}

/**
 * Validates ZIP entry paths strictly against Zip Slip / path traversal, absolute paths,
 * drive letters, and null bytes. Never writes ZIP entries directly to disk.
 */
function validateArchiveEntryPath(rawFileName: string): { safe: boolean; normalized: string; reason?: string } {
  if (!rawFileName || rawFileName.includes('\0')) {
    return { safe: false, normalized: '', reason: 'Unsafe archive path containing null byte or empty name.' };
  }
  const normalized = rawFileName.replace(/\\/g, '/');
  if (normalized.startsWith('/') || /^[a-zA-Z]:/.test(normalized)) {
    return { safe: false, normalized, reason: 'Unsafe absolute path inside archive rejected.' };
  }
  const segments = normalized.split('/').filter(Boolean);
  if (segments.some((seg) => seg === '..')) {
    return { safe: false, normalized, reason: 'Unsafe path traversal (..) inside archive rejected.' };
  }
  return { safe: true, normalized };
}

function extractFontsFromZipBuffer(
  zipName: string,
  zipBuffer: Buffer
): Promise<{
  candidates: CandidateFontBinary[];
  ignoredUnsupported: FontImportIssueItem[];
  failed: FontImportIssueItem[];
}> {
  return new Promise((resolve) => {
    const candidates: CandidateFontBinary[] = [];
    const ignoredUnsupported: FontImportIssueItem[] = [];
    const failed: FontImportIssueItem[] = [];

    yauzl.fromBuffer(zipBuffer, { lazyEntries: true, decodeStrings: true }, (openErr, zipfile) => {
      if (openErr || !zipfile) {
        failed.push({
          sourceName: zipName,
          reason: `Could not open ZIP archive '${zipName}': ${openErr?.message ?? 'invalid archive format'}.`,
        });
        resolve({ candidates, ignoredUnsupported, failed });
        return;
      }

      let entryCount = 0;
      let totalUncompressedBytes = 0;
      let settled = false;

      const finish = () => {
        if (settled) return;
        settled = true;
        try {
          zipfile.close();
        } catch {
          // Ignore close error
        }
        resolve({ candidates, ignoredUnsupported, failed });
      };

      zipfile.on('error', (err) => {
        failed.push({
          sourceName: zipName,
          reason: `ZIP extraction error in '${zipName}': ${err.message}`,
        });
        finish();
      });

      zipfile.on('end', () => {
        finish();
      });

      zipfile.on('entry', (entry: yauzl.Entry) => {
        entryCount += 1;
        if (entryCount > MAX_ZIP_ENTRIES) {
          failed.push({
            sourceName: zipName,
            reason: `Archive '${zipName}' exceeds maximum allowed entry count (${MAX_ZIP_ENTRIES}).`,
          });
          finish();
          return;
        }

        const check = validateArchiveEntryPath(entry.fileName);
        const displaySource = `${zipName}/${entry.fileName}`;

        if (!check.safe) {
          failed.push({
            sourceName: displaySource,
            reason: check.reason ?? 'Unsafe archive path rejected.',
          });
          zipfile.readEntry();
          return;
        }

        // Skip directory entries and OS metadata folders silently
        if (check.normalized.endsWith('/') || isMacOsMetadataArtifact(check.normalized)) {
          zipfile.readEntry();
          return;
        }

        // Skip symlinks (POSIX file mode 0o120000 in upper 16 bits of externalFileAttributes)
        const unixMode = (entry.externalFileAttributes >>> 16) & 0o170000;
        if (unixMode === 0o120000) {
          failed.push({
            sourceName: displaySource,
            reason: 'Symbolic link inside archive rejected for safety.',
          });
          zipfile.readEntry();
          return;
        }

        const baseName = path.posix.basename(check.normalized);
        if (!isSupportedFontExtension(baseName)) {
          ignoredUnsupported.push({
            sourceName: displaySource,
            reason: `Skipped non-font file '${baseName}'.`,
          });
          zipfile.readEntry();
          return;
        }

        if (entry.uncompressedSize > MAX_SINGLE_FONT_BYTES) {
          failed.push({
            sourceName: displaySource,
            reason: `Font file exceeds maximum allowed size (${Math.round(MAX_SINGLE_FONT_BYTES / (1024 * 1024))} MB).`,
          });
          zipfile.readEntry();
          return;
        }

        if (totalUncompressedBytes + entry.uncompressedSize > MAX_TOTAL_ZIP_UNCOMPRESSED_BYTES) {
          failed.push({
            sourceName: displaySource,
            reason: `Archive uncompressed size limit (${Math.round(MAX_TOTAL_ZIP_UNCOMPRESSED_BYTES / (1024 * 1024))} MB) exceeded.`,
          });
          finish();
          return;
        }

        zipfile.openReadStream(entry, (streamErr, readStream) => {
          if (streamErr || !readStream) {
            failed.push({
              sourceName: displaySource,
              reason: `Failed to read archive entry: ${streamErr?.message ?? 'unknown error'}.`,
            });
            zipfile.readEntry();
            return;
          }

          const chunks: Buffer[] = [];
          let byteCount = 0;
          let aborted = false;

          readStream.on('data', (chunk: Buffer) => {
            if (aborted) return;
            byteCount += chunk.length;
            totalUncompressedBytes += chunk.length;
            if (
              byteCount > MAX_SINGLE_FONT_BYTES ||
              totalUncompressedBytes > MAX_TOTAL_ZIP_UNCOMPRESSED_BYTES
            ) {
              aborted = true;
              readStream.destroy();
              failed.push({
                sourceName: displaySource,
                reason: 'Archive entry exceeded safe decompressed size limit.',
              });
              zipfile.readEntry();
              return;
            }
            chunks.push(chunk);
          });

          readStream.on('error', (err) => {
            if (aborted) return;
            aborted = true;
            failed.push({
              sourceName: displaySource,
              reason: `Decompression error: ${err.message}`,
            });
            zipfile.readEntry();
          });

          readStream.on('end', () => {
            if (aborted) return;
            candidates.push({
              sourceName: displaySource,
              fileName: baseName,
              buffer: Buffer.concat(chunks),
            });
            zipfile.readEntry();
          });
        });
      });

      zipfile.readEntry();
    });
  });
}

export class FontService {
  /**
   * Non-destructively enriches legacy font rows (imported before migration 016)
   * by inspecting their binary metadata on disk without altering id, family_name,
   * display_name, or user alias.
   */
  private enrichLegacyFontsIfNeeded(fonts: FontEntity[]): FontEntity[] {
    const needsEnrich = fonts.filter((f) => !f.content_hash);
    if (needsEnrich.length === 0) return fonts;

    let changed = false;
    withTransaction((db) => {
      for (const font of needsEnrich) {
        try {
          const abs = fileStorageService.resolveStorageFilePath(font.relative_path);
          if (!fs.existsSync(abs)) continue;
          const buffer = fs.readFileSync(abs);
          const parsed = parseAndValidateFontBuffer(font.file_name, buffer);
          fontRepository.updateFont(
            font.id,
            {
              metadata_family_name: parsed.metadataFamilyName,
              subfamily_name: parsed.subfamilyName,
              full_name: parsed.fullName,
              postscript_name: parsed.postscriptName,
              weight_value: parsed.weightValue,
              font_style: parsed.fontStyle,
              content_hash: parsed.contentHash,
              updated_at: font.updated_at,
            },
            db
          );
          changed = true;
        } catch {
          // Leave unreadable/synthetic test fixture rows untouched
        }
      }
    });

    return changed ? fontRepository.listFonts() : fonts;
  }

  public listLibrary(): FontListPayload {
    const fonts = this.enrichLegacyFontsIfNeeded(fontRepository.listFonts());
    return {
      fonts,
      categories: fontRepository.listCategories(),
    };
  }

  public async importFonts(
    files: UploadedFontInput[],
    options?: {
      categoryId?: string | null;
      conflictStrategy?: FontConflictStrategy;
    }
  ): Promise<FontImportReport> {
    if (!files || files.length === 0) {
      throw new AppError(
        400,
        'MISSING_FILE',
        'At least one font file (.ttf, .otf, .woff, .woff2) or .zip archive is required.'
      );
    }

    const categoryId = options?.categoryId || null;
    const conflictStrategy: FontConflictStrategy = options?.conflictStrategy ?? 'skip';

    if (categoryId) {
      const cat = fontRepository.findCategoryById(categoryId);
      if (!cat) {
        throw new AppError(
          404,
          'FONT_CATEGORY_NOT_FOUND',
          `Font category '${categoryId}' was not found.`
        );
      }
    }

    const candidates: CandidateFontBinary[] = [];
    const ignoredUnsupported: FontImportIssueItem[] = [];
    const failed: FontImportIssueItem[] = [];

    for (const file of files) {
      const normalizedOrig = (file.originalname || '').replace(/\\/g, '/');
      const baseName = path.posix.basename(normalizedOrig);
      const ext = path.extname(baseName).toLowerCase();

      if (isMacOsMetadataArtifact(normalizedOrig)) {
        continue;
      }

      if (ext === '.zip') {
        const extracted = await extractFontsFromZipBuffer(baseName, file.buffer);
        candidates.push(...extracted.candidates);
        ignoredUnsupported.push(...extracted.ignoredUnsupported);
        failed.push(...extracted.failed);
      } else if (isSupportedFontExtension(baseName)) {
        if (file.buffer.length > MAX_SINGLE_FONT_BYTES) {
          failed.push({
            sourceName: normalizedOrig,
            reason: `Font file exceeds maximum allowed size (${Math.round(MAX_SINGLE_FONT_BYTES / (1024 * 1024))} MB).`,
          });
        } else {
          candidates.push({
            sourceName: normalizedOrig,
            fileName: baseName,
            buffer: file.buffer,
          });
        }
      } else {
        ignoredUnsupported.push({
          sourceName: normalizedOrig,
          reason: `Unsupported file '${baseName}'. Supported formats: TTF, OTF, WOFF, WOFF2, ZIP.`,
        });
      }
    }

    const imported: FontEntity[] = [];
    const replaced: FontEntity[] = [];
    const skippedDuplicates: FontImportDuplicateItem[] = [];
    const oldFilesToCleanup: string[] = [];

    withTransaction((db) => {
      for (const candidate of candidates) {
        let parsed;
        try {
          parsed = parseAndValidateFontBuffer(candidate.fileName, candidate.buffer);
        } catch (err) {
          failed.push({
            sourceName: candidate.sourceName,
            reason: err instanceof Error ? err.message : 'Invalid or corrupted font file.',
          });
          continue;
        }

        const duplicateByHash = fontRepository.findFontByContentHash(parsed.contentHash, db);
        const duplicateByMeta =
          !duplicateByHash && parsed.extractedFromBinary
            ? fontRepository.findFontByFamilyVariantFormat(
                parsed.metadataFamilyName,
                parsed.subfamilyName,
                parsed.format,
                db
              )
            : null;
        const existingDuplicate = duplicateByHash ?? duplicateByMeta;

        if (existingDuplicate) {
          if (conflictStrategy === 'skip') {
            skippedDuplicates.push({
              sourceName: candidate.sourceName,
              reason: duplicateByHash
                ? `Identical font file already installed as '${existingDuplicate.display_name}'.`
                : `Same family/variant (${parsed.metadataFamilyName} · ${parsed.subfamilyName}) already installed.`,
              existingFontId: existingDuplicate.id,
              existingDisplayName: existingDuplicate.display_name,
            });
            continue;
          }

          if (conflictStrategy === 'replace') {
            const stored = fileStorageService.saveGlobalFontFile(
              candidate.fileName,
              candidate.buffer
            );
            const oldRelPath = existingDuplicate.relative_path;
            const updated = fontRepository.updateFont(
              existingDuplicate.id,
              {
                display_name: parsed.displayName,
                metadata_family_name: parsed.metadataFamilyName,
                subfamily_name: parsed.subfamilyName,
                full_name: parsed.fullName,
                postscript_name: parsed.postscriptName,
                weight_value: parsed.weightValue,
                font_style: parsed.fontStyle,
                content_hash: parsed.contentHash,
                file_name: candidate.fileName,
                relative_path: stored.relativePath,
                mime_type: parsed.mimeType,
                format: parsed.format,
                size_bytes: stored.sizeBytes,
                category_id: categoryId ?? existingDuplicate.category_id,
                updated_at: new Date().toISOString(),
              },
              db
            );
            if (updated) {
              replaced.push(updated);
              if (oldRelPath && oldRelPath !== stored.relativePath) {
                oldFilesToCleanup.push(oldRelPath);
              }
            }
            continue;
          }
          // conflictStrategy === 'keep_both' proceeds to create a new record safely
        }

        const stored = fileStorageService.saveGlobalFontFile(candidate.fileName, candidate.buffer);
        const now = new Date().toISOString();
        const id = crypto.randomUUID();
        // Unique CSS FontFace family token safe for Canvas2D & PixiJS rendering
        const familyName = `TBX_${id.replace(/-/g, '').slice(0, 12)}`;

        const entity = fontRepository.createFont(
          {
            id,
            family_name: familyName,
            display_name: parsed.displayName,
            alias: '',
            metadata_family_name: parsed.metadataFamilyName,
            subfamily_name: parsed.subfamilyName,
            full_name: parsed.fullName,
            postscript_name: parsed.postscriptName,
            weight_value: parsed.weightValue,
            font_style: parsed.fontStyle,
            content_hash: parsed.contentHash,
            file_name: candidate.fileName,
            relative_path: stored.relativePath,
            mime_type: parsed.mimeType,
            format: parsed.format,
            size_bytes: stored.sizeBytes,
            category_id: categoryId,
            is_favorite: 0,
            notes: '',
            created_at: now,
            updated_at: now,
          },
          db
        );
        imported.push(entity);
      }
    });

    for (const oldPath of oldFilesToCleanup) {
      try {
        fileStorageService.deleteRelativeFile(oldPath);
      } catch {
        // Non-fatal post-commit cleanup
      }
    }

    const totalScanned =
      imported.length +
      replaced.length +
      skippedDuplicates.length +
      failed.length +
      ignoredUnsupported.length;

    return {
      imported,
      replaced,
      skippedDuplicates,
      failed,
      ignoredUnsupported,
      summary: {
        totalScanned,
        importedCount: imported.length,
        replacedCount: replaced.length,
        duplicateCount: skippedDuplicates.length,
        failedCount: failed.length,
        ignoredCount: ignoredUnsupported.length,
      },
    };
  }

  public updateFont(fontId: string, input: UpdateFontInput): FontEntity {
    return withTransaction((db) => {
      const existing = fontRepository.findFontById(fontId, db);
      if (!existing) {
        throw new AppError(404, 'FONT_NOT_FOUND', `Font '${fontId}' was not found.`);
      }
      if (input.category_id) {
        const cat = fontRepository.findCategoryById(input.category_id, db);
        if (!cat) {
          throw new AppError(
            404,
            'FONT_CATEGORY_NOT_FOUND',
            `Font category '${input.category_id}' was not found.`
          );
        }
      }

      const updated = fontRepository.updateFont(
        fontId,
        {
          display_name: input.display_name?.trim(),
          alias: input.alias !== undefined ? input.alias.trim() : undefined,
          category_id: input.category_id,
          is_favorite:
            input.is_favorite !== undefined ? (input.is_favorite ? 1 : 0) : undefined,
          notes: input.notes,
          updated_at: new Date().toISOString(),
        },
        db
      );
      return updated!;
    });
  }

  public getFontsUsage(fontIds: string[]): FontUsageReport {
    const db = getDatabase();
    const uniqueIds = Array.from(new Set(fontIds.filter(Boolean)));
    const targetFonts: FontEntity[] = [];

    for (const id of uniqueIds) {
      const font = fontRepository.findFontById(id, db);
      if (font) targetFonts.push(font);
    }

    const usageByFontId: Record<string, FontUsageEntry> = {};
    const docSetsByFont = new Map<string, Set<string>>();
    const projectMapByFont = new Map<string, Map<string, string>>();

    for (const font of targetFonts) {
      usageByFontId[font.id] = {
        fontId: font.id,
        displayName: font.alias?.trim() ? `${font.alias} (${font.display_name})` : font.display_name,
        familyName: font.metadata_family_name || font.display_name,
        documentCount: 0,
        layerCount: 0,
        projectIds: [],
        projectTitles: [],
      };
      docSetsByFont.set(font.id, new Set());
      projectMapByFont.set(font.id, new Map());
    }

    if (targetFonts.length === 0) {
      return {
        usageByFontId,
        totalReferencedFonts: 0,
        totalAffectedDocuments: 0,
        totalAffectedLayers: 0,
      };
    }

    // Build fast lookup sets for each target font
    const matchers = targetFonts.map((font) => {
      const names = new Set<string>();
      names.add(font.family_name.toLowerCase());
      if (font.metadata_family_name?.trim()) names.add(font.metadata_family_name.trim().toLowerCase());
      if (font.display_name?.trim()) names.add(font.display_name.trim().toLowerCase());
      if (font.alias?.trim()) names.add(font.alias.trim().toLowerCase());
      if (font.full_name?.trim()) names.add(font.full_name.trim().toLowerCase());
      return { font, names };
    });

    const docs = db
      .prepare(
        `SELECT d.id, d.project_id, d.document_json, COALESCE(p.title, 'Unknown Work') AS project_title
         FROM editor_documents d
         LEFT JOIN projects p ON p.id = d.project_id`
      )
      .all() as Array<{
      id: string;
      project_id: string;
      document_json: string;
      project_title: string;
    }>;

    const globalAffectedDocs = new Set<string>();
    let totalAffectedLayers = 0;

    for (const row of docs) {
      let parsed: EditorDocumentData | null = null;
      try {
        parsed = JSON.parse(row.document_json) as EditorDocumentData;
      } catch {
        continue;
      }
      if (!parsed || !Array.isArray(parsed.layers)) continue;

      for (const layer of parsed.layers) {
        if (layer.type !== 'text') continue;
        const refLower = (layer.fontFamily || '').trim().toLowerCase();
        let layerMatchedAny = false;

        for (const { font, names } of matchers) {
          const matchesVariant = Boolean(layer.fontVariantId && layer.fontVariantId === font.id);
          const matchesFamily = Boolean(refLower && names.has(refLower));
          if (!matchesVariant && !matchesFamily) continue;

          layerMatchedAny = true;
          const entry = usageByFontId[font.id];
          entry.layerCount += 1;
          docSetsByFont.get(font.id)!.add(row.id);
          projectMapByFont.get(font.id)!.set(row.project_id, row.project_title);
        }

        if (layerMatchedAny) {
          globalAffectedDocs.add(row.id);
          totalAffectedLayers += 1;
        }
      }
    }

    let totalReferencedFonts = 0;
    for (const font of targetFonts) {
      const entry = usageByFontId[font.id];
      const docSet = docSetsByFont.get(font.id)!;
      const projMap = projectMapByFont.get(font.id)!;
      entry.documentCount = docSet.size;
      entry.projectIds = Array.from(projMap.keys());
      entry.projectTitles = Array.from(projMap.values());
      if (entry.layerCount > 0) {
        totalReferencedFonts += 1;
      }
    }

    return {
      usageByFontId,
      totalReferencedFonts,
      totalAffectedDocuments: globalAffectedDocs.size,
      totalAffectedLayers,
    };
  }

  public deleteFont(fontId: string): { deletedId: string } {
    const existing = fontRepository.findFontById(fontId);
    if (!existing) {
      throw new AppError(404, 'FONT_NOT_FOUND', `Font '${fontId}' was not found.`);
    }

    withTransaction((db) => {
      fontRepository.deleteFont(fontId, db);
    });
    fileStorageService.deleteRelativeFile(existing.relative_path);
    return { deletedId: fontId };
  }

  public bulkDeleteFonts(fontIds: string[]): BulkDeleteFontsResult {
    const uniqueIds = Array.from(new Set(fontIds.filter(Boolean)));
    const deletedIds: string[] = [];
    const failed: Array<{ fontId: string; reason: string }> = [];

    for (const fontId of uniqueIds) {
      try {
        const existing = fontRepository.findFontById(fontId);
        if (!existing) {
          failed.push({ fontId, reason: 'Font record no longer exists.' });
          continue;
        }

        withTransaction((db) => {
          fontRepository.deleteFont(fontId, db);
        });

        try {
          fileStorageService.deleteRelativeFile(existing.relative_path);
        } catch {
          // Record removed; missing file on disk is non-fatal
        }

        deletedIds.push(fontId);
      } catch (err) {
        failed.push({
          fontId,
          reason: err instanceof Error ? err.message : 'Failed to delete font.',
        });
      }
    }

    return { deletedIds, failed };
  }

  public getFontFile(fontId: string): { absolutePath: string; mimeType: string; fileName: string } {
    const font = fontRepository.findFontById(fontId);
    if (!font) {
      throw new AppError(404, 'FONT_NOT_FOUND', `Font '${fontId}' was not found.`);
    }
    const absolutePath = fileStorageService.resolveStorageFilePath(font.relative_path);
    if (!fs.existsSync(absolutePath)) {
      throw new AppError(
        404,
        'FONT_FILE_MISSING',
        `Font binary '${font.file_name}' is missing on disk.`
      );
    }
    return {
      absolutePath,
      mimeType: font.mime_type,
      fileName: font.file_name,
    };
  }

  public createCategory(name: string): FontCategoryEntity {
    const trimmed = name.trim();
    if (!trimmed) {
      throw new AppError(400, 'INVALID_CATEGORY', 'Category name is required.');
    }

    return withTransaction((db) => {
      const existing = fontRepository.findCategoryByName(trimmed, db);
      if (existing) {
        throw new AppError(409, 'FONT_CATEGORY_EXISTS', `Category '${trimmed}' already exists.`);
      }
      const categories = fontRepository.listCategories(db);
      return fontRepository.createCategory(
        {
          id: crypto.randomUUID(),
          name: trimmed,
          sort_order: categories.length,
          created_at: new Date().toISOString(),
        },
        db
      );
    });
  }

  public deleteCategory(categoryId: string): { deletedId: string } {
    return withTransaction((db) => {
      const existing = fontRepository.findCategoryById(categoryId, db);
      if (!existing) {
        throw new AppError(
          404,
          'FONT_CATEGORY_NOT_FOUND',
          `Font category '${categoryId}' was not found.`
        );
      }
      fontRepository.deleteCategory(categoryId, db);
      return { deletedId: categoryId };
    });
  }
}

export const fontService = new FontService();
