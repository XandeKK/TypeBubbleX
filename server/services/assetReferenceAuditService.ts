import fs from 'node:fs';
import type Database from 'better-sqlite3';
import { env } from '../config/env.ts';
import { getDatabase } from '../db/connection.ts';
import { assetRepository } from '../repositories/assetRepository.ts';
import { fileStorageService } from './fileStorageService.ts';

export interface AssetReferenceAuditOptions {
  ignoreSplitIds?: string[];
  ignorePageIds?: string[];
  ignoreCleanVersionIds?: string[];
  ignoreMaskIds?: string[];
  ignoreJobIds?: string[];
  ignoreEditorBackground?: boolean;
  db?: Database.Database;
}

export interface SafeDeleteAssetResult {
  deleted: boolean;
  assetId: string;
  fileName: string;
  freedBytes: number;
  fileDeleted: boolean;
  sharedPathKept: boolean;
  reasons: string[];
  error?: string;
}

export function normalizeStorageRelativePath(relPath: string): string {
  return relPath
    .replace(/\\/g, '/')
    .replace(/^\.\/+/, '')
    .replace(/\/+/g, '/')
    .trim();
}

export class AssetReferenceAuditService {
  private getDb(db?: Database.Database): Database.Database {
    return db ?? getDatabase();
  }

  public getStorageFileMetrics(relativePath: string | null | undefined): {
    exists: boolean;
    sizeBytes: number;
  } {
    if (!relativePath || !relativePath.trim()) {
      return { exists: false, sizeBytes: 0 };
    }
    try {
      const abs = fileStorageService.resolveSafePath(env.storageDir, relativePath);
      if (!fs.existsSync(abs)) {
        return { exists: false, sizeBytes: 0 };
      }
      const stat = fs.statSync(abs);
      if (!stat.isFile()) {
        return { exists: false, sizeBytes: 0 };
      }
      return { exists: true, sizeBytes: stat.size };
    } catch {
      return { exists: false, sizeBytes: 0 };
    }
  }

  /**
   * Scans every table in SQLite that can reference a project_assets.id (including JSON layers
   * inside editor_documents) and returns human-readable descriptions for every active reference.
   */
  public findAssetReferences(
    assetId: string,
    options: AssetReferenceAuditOptions = {}
  ): string[] {
    const conn = this.getDb(options.db);
    const reasons: string[] = [];
    const ignorePageSet = new Set(options.ignorePageIds ?? []);
    const ignoreSplitSet = new Set(options.ignoreSplitIds ?? []);
    const ignoreCleanSet = new Set(options.ignoreCleanVersionIds ?? []);
    const ignoreMaskSet = new Set(options.ignoreMaskIds ?? []);
    const ignoreJobSet = new Set(options.ignoreJobIds ?? []);

    // 1. Project covers
    const projectCovers = conn
      .prepare('SELECT id, title FROM projects WHERE cover_asset_id = ?')
      .all(assetId) as Array<{ id: string; title: string }>;
    for (const row of projectCovers) {
      reasons.push(`Project cover image for "${row.title}"`);
    }

    // 2. Chapter covers
    const chapterCovers = conn
      .prepare('SELECT id, chapter_number, title FROM chapters WHERE cover_asset_id = ?')
      .all(assetId) as Array<{ id: string; chapter_number: string; title: string }>;
    for (const row of chapterCovers) {
      reasons.push(`Chapter cover image for Ch. ${row.chapter_number} "${row.title}"`);
    }

    // 3. Active pages (original or edited)
    const pages = conn
      .prepare(
        `
        SELECT p.id, p.page_number, p.original_asset_id, p.edited_asset_id,
               c.chapter_number, c.title AS chapter_title
        FROM pages p
        LEFT JOIN chapters c ON c.id = p.chapter_id
        WHERE p.original_asset_id = ? OR p.edited_asset_id = ?
      `
      )
      .all(assetId, assetId) as Array<{
      id: string;
      page_number: number;
      original_asset_id: string | null;
      edited_asset_id: string | null;
      chapter_number: string | null;
      chapter_title: string | null;
    }>;
    for (const row of pages) {
      if (ignorePageSet.has(row.id)) continue;
      const roles: string[] = [];
      if (row.original_asset_id === assetId) roles.push('original');
      if (row.edited_asset_id === assetId) roles.push('edited');
      const chapterLabel = row.chapter_number
        ? `Ch. ${row.chapter_number}${row.chapter_title ? ` (${row.chapter_title})` : ''}`
        : 'chapter';
      reasons.push(`Active page #${row.page_number} (${roles.join('/')}) in ${chapterLabel}`);
    }

    // 4. Characters
    const characters = conn
      .prepare('SELECT id, name FROM characters WHERE reference_asset_id = ?')
      .all(assetId) as Array<{ id: string; name: string }>;
    for (const row of characters) {
      reasons.push(`Character reference portrait for "${row.name}"`);
    }

    // 5. Locations
    const locations = conn
      .prepare('SELECT id, name FROM locations WHERE reference_asset_id = ?')
      .all(assetId) as Array<{ id: string; name: string }>;
    for (const row of locations) {
      reasons.push(`Location reference image for "${row.name}"`);
    }

    // 6. Clean versions
    const cleanVersions = conn
      .prepare(
        `
        SELECT v.id, v.status, p.page_number, c.chapter_number
        FROM page_clean_versions v
        LEFT JOIN pages p ON p.id = v.page_id
        LEFT JOIN chapters c ON c.id = v.chapter_id
        WHERE v.asset_id = ?
      `
      )
      .all(assetId) as Array<{
      id: string;
      status: string;
      page_number: number | null;
      chapter_number: string | null;
    }>;
    for (const row of cleanVersions) {
      if (ignoreCleanSet.has(row.id)) continue;
      const loc = row.page_number
        ? `Ch. ${row.chapter_number ?? '?'} · Page #${row.page_number}`
        : 'a page';
      reasons.push(`Clean version (${row.status}) on ${loc}`);
    }

    // 7. Cleaning masks
    const masks = conn
      .prepare(
        `
        SELECT m.id, p.page_number, c.chapter_number
        FROM cleaning_masks m
        LEFT JOIN pages p ON p.id = m.page_id
        LEFT JOIN chapters c ON c.id = m.chapter_id
        WHERE m.asset_id = ? OR m.base_mask_asset_id = ? OR m.manual_delta_asset_id = ?
      `
      )
      .all(assetId, assetId, assetId) as Array<{
      id: string;
      page_number: number | null;
      chapter_number: string | null;
    }>;
    for (const row of masks) {
      if (ignoreMaskSet.has(row.id)) continue;
      const loc = row.page_number
        ? `Ch. ${row.chapter_number ?? '?'} · Page #${row.page_number}`
        : 'a page';
      reasons.push(`Cleaning mask on ${loc}`);
    }

    // 8. Cleaning jobs
    const jobs = conn
      .prepare(
        `
        SELECT j.id, p.page_number
        FROM cleaning_jobs j
        LEFT JOIN pages p ON p.id = j.page_id
        WHERE j.output_asset_id = ?
      `
      )
      .all(assetId) as Array<{ id: string; page_number: number | null }>;
    for (const row of jobs) {
      if (ignoreJobSet.has(row.id)) continue;
      reasons.push(`Cleaning job output on ${row.page_number ? `Page #${row.page_number}` : 'a page'}`);
    }

    // 9. Long page splits
    const splits = conn
      .prepare('SELECT id, name, status FROM long_page_splits WHERE source_asset_id = ?')
      .all(assetId) as Array<{ id: string; name: string; status: string }>;
    for (const row of splits) {
      if (ignoreSplitSet.has(row.id)) continue;
      reasons.push(`Stitch & Split record "${row.name}" (${row.status})`);
    }

    // 10. Editor documents (image layers & asset-backed text patterns)
    const candidateDocs = conn
      .prepare(
        `
        SELECT d.page_id, d.document_json, p.page_number, c.chapter_number
        FROM editor_documents d
        LEFT JOIN pages p ON p.id = d.page_id
        LEFT JOIN chapters c ON c.id = d.chapter_id
        WHERE d.document_json LIKE ?
      `
      )
      .all(`%${assetId}%`) as Array<{
      page_id: string;
      document_json: string;
      page_number: number | null;
      chapter_number: string | null;
    }>;

    for (const docRow of candidateDocs) {
      if (ignorePageSet.has(docRow.page_id)) continue;
      try {
        const parsed = JSON.parse(docRow.document_json) as {
          layers?: Array<{
            type?: string;
            name?: string;
            assetId?: string;
            pattern?: { sourceType?: string; assetId?: string };
          }>;
        };
        const layers = Array.isArray(parsed.layers) ? parsed.layers : [];
        let matchedLayer = false;
        for (const layer of layers) {
          if (layer.type === 'image' && layer.assetId === assetId) {
            matchedLayer = true;
            break;
          }
          if (
            layer.type === 'text' &&
            layer.pattern?.sourceType === 'asset' &&
            layer.pattern.assetId === assetId
          ) {
            matchedLayer = true;
            break;
          }
        }
        if (matchedLayer) {
          const loc = docRow.page_number
            ? `Ch. ${docRow.chapter_number ?? '?'} · Page #${docRow.page_number}`
            : `page ${docRow.page_id}`;
          reasons.push(`Image or pattern layer in Typeset Editor (${loc})`);
        }
      } catch {
        // Ignore malformed JSON
      }
    }

    return reasons;
  }

  /**
   * Verifies whether any other DB record (including other projects) points to the same
   * physical relative_path on disk. Prevents deleting a shared file out from under another record.
   */
  public isRelativePathReferencedElsewhere(
    relativePath: string,
    excludingAssetIds: Set<string>,
    options: {
      excludingDetectionIds?: Set<string>;
      excludingRegionIds?: Set<string>;
      db?: Database.Database;
    } = {}
  ): { referenced: boolean; reasons: string[] } {
    const conn = this.getDb(options.db);
    const targetNorm = normalizeStorageRelativePath(relativePath);
    if (!targetNorm) {
      return { referenced: false, reasons: [] };
    }

    const reasons: string[] = [];

    // 1. Other project_assets rows sharing the same physical path
    const assetRows = conn
      .prepare('SELECT id, project_id, file_name, relative_path FROM project_assets')
      .all() as Array<{
      id: string;
      project_id: string;
      file_name: string;
      relative_path: string;
    }>;
    for (const row of assetRows) {
      if (excludingAssetIds.has(row.id)) continue;
      if (normalizeStorageRelativePath(row.relative_path) === targetNorm) {
        reasons.push(`Shared file referenced by asset "${row.file_name}" (project ${row.project_id})`);
      }
    }

    // 2. cleaning_detections.mask_relative_path
    const exclDet = options.excludingDetectionIds ?? new Set<string>();
    const detRows = conn
      .prepare(
        'SELECT id, page_id, mask_relative_path FROM cleaning_detections WHERE mask_relative_path IS NOT NULL'
      )
      .all() as Array<{ id: string; page_id: string; mask_relative_path: string }>;
    for (const row of detRows) {
      if (exclDet.has(row.id)) continue;
      if (normalizeStorageRelativePath(row.mask_relative_path) === targetNorm) {
        reasons.push(`Shared file referenced by detection mask on page ${row.page_id}`);
      }
    }

    // 3. text_regions.crop_asset_path
    const exclReg = options.excludingRegionIds ?? new Set<string>();
    const regRows = conn
      .prepare(
        'SELECT id, page_id, crop_asset_path FROM text_regions WHERE crop_asset_path IS NOT NULL'
      )
      .all() as Array<{ id: string; page_id: string; crop_asset_path: string }>;
    for (const row of regRows) {
      if (exclReg.has(row.id)) continue;
      if (normalizeStorageRelativePath(row.crop_asset_path) === targetNorm) {
        reasons.push(`Shared file referenced by OCR region crop on page ${row.page_id}`);
      }
    }

    // 4. fonts.relative_path
    const fontRows = conn
      .prepare('SELECT id, display_name, relative_path FROM fonts')
      .all() as Array<{ id: string; display_name: string; relative_path: string }>;
    for (const row of fontRows) {
      if (normalizeStorageRelativePath(row.relative_path) === targetNorm) {
        reasons.push(`Shared file referenced by installed font "${row.display_name}"`);
      }
    }

    return {
      referenced: reasons.length > 0,
      reasons,
    };
  }

  /**
   * Safely deletes a single storage-relative file, enforcing path confinement within env.storageDir.
   */
  public safeUnlinkStorageRelativePath(relativePath: string): {
    deleted: boolean;
    freedBytes: number;
    error?: string;
  } {
    try {
      const abs = fileStorageService.resolveSafePath(env.storageDir, relativePath);
      if (!fs.existsSync(abs)) {
        return { deleted: false, freedBytes: 0 };
      }
      const stat = fs.statSync(abs);
      if (!stat.isFile()) {
        return { deleted: false, freedBytes: 0 };
      }
      const sizeBytes = stat.size;
      fs.rmSync(abs, { force: true });
      return { deleted: true, freedBytes: sizeBytes };
    } catch (error) {
      return {
        deleted: false,
        freedBytes: 0,
        error: error instanceof Error ? error.message : 'Failed to delete file from disk',
      };
    }
  }

  /**
   * Safely deletes a project_assets record and its physical file ONLY IF it has zero active
   * references across all tables, and unlinks the file on disk ONLY IF no other DB record shares
   * the exact same relative_path.
   */
  public safeDeleteAssetIfUnreferenced(
    assetId: string,
    options: AssetReferenceAuditOptions = {}
  ): SafeDeleteAssetResult {
    const conn = this.getDb(options.db);
    const asset = assetRepository.findById(assetId, conn);
    if (!asset) {
      return {
        deleted: false,
        assetId,
        fileName: '',
        freedBytes: 0,
        fileDeleted: false,
        sharedPathKept: false,
        reasons: ['Asset record no longer exists'],
      };
    }

    const reasons = this.findAssetReferences(assetId, { ...options, db: conn });
    if (reasons.length > 0) {
      return {
        deleted: false,
        assetId: asset.id,
        fileName: asset.file_name,
        freedBytes: 0,
        fileDeleted: false,
        sharedPathKept: false,
        reasons,
      };
    }

    // Clear non-blocking historical references that use ON DELETE SET NULL
    conn.prepare('UPDATE page_merges SET output_asset_id = NULL WHERE output_asset_id = ?').run(asset.id);
    conn.prepare('DELETE FROM rfdetr_page_cache WHERE source_asset_id = ?').run(asset.id);

    // Delete asset row from database
    assetRepository.delete(asset.id, conn);

    // Only unlink physical file if no other record still references the same relative_path
    const pathCheck = this.isRelativePathReferencedElsewhere(
      asset.relative_path,
      new Set([asset.id]),
      { db: conn }
    );

    if (pathCheck.referenced) {
      return {
        deleted: true,
        assetId: asset.id,
        fileName: asset.file_name,
        freedBytes: 0,
        fileDeleted: false,
        sharedPathKept: true,
        reasons: pathCheck.reasons,
      };
    }

    const unlink = this.safeUnlinkStorageRelativePath(asset.relative_path);
    return {
      deleted: true,
      assetId: asset.id,
      fileName: asset.file_name,
      freedBytes: unlink.freedBytes,
      fileDeleted: unlink.deleted,
      sharedPathKept: false,
      reasons: [],
      error: unlink.error,
    };
  }
}

export const assetReferenceAuditService = new AssetReferenceAuditService();
