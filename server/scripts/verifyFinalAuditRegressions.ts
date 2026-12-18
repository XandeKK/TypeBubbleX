/**
 * Final Project Audit Regression Suite
 *
 * Verifies all confirmed security, archive, error-handling, and data-integrity fixes
 * in a fully isolated temporary TYPEBUBBLEX_DATA_DIR:
 *  1. Strict CORS origin policy (blocks untrusted origins, allows loopback/same-origin) + nosniff headers
 *  2. Image upload extension/MIME validation & safe asset serving (downgrades unsafe legacy MIME types)
 *  3. Centralized errorHandler status codes (ZodError -> 400, MulterError -> 413/400) & sanitized 500s
 *  4. Relative model path traversal rejection in FileStorageService.resolveModelFilePath
 *  5. Backup archive security: rejects path traversal, Windows drive letters, and ZIP symlinks
 *  6. Project backup/restore completeness: preserves RF-DETR per-instance masks, review_status,
 *     cleaning_masks base/manual delta assets, and text_regions.source_detection_id remapping
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import JSZip from 'jszip';
import multer from 'multer';
import sharp from 'sharp';
import { z } from 'zod';

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'tbx-final-audit-'));
process.env.TYPEBUBBLEX_DATA_DIR = tmpRoot;
process.env.NODE_ENV = 'test';

function logPass(label: string, detail?: string): void {
  console.log(`PASS  ${label}${detail ? ` — ${detail}` : ''}`);
}

async function createRawZipWithEntry(
  zipPath: string,
  entryName: string,
  content: Buffer,
  options?: { unixMode?: number }
): Promise<void> {
  const zip = new JSZip();
  zip.file(entryName, content, {
    unixPermissions: options?.unixMode ?? 0o100644,
  });
  const buf = await zip.generateAsync({
    type: 'nodebuffer',
    platform: 'UNIX',
  });
  fs.writeFileSync(zipPath, buf);
}

async function main(): Promise<void> {
  const { env } = await import('../config/env.ts');
  const { runMigrations } = await import('../db/migrator.ts');
  const { closeDatabase, getDatabase } = await import('../db/connection.ts');
  const { createExpressApp, attachErrorMiddleware } = await import('../app.ts');
  const { errorHandler } = await import('../middleware/errorHandler.ts');
  const { fileStorageService } = await import('../services/fileStorageService.ts');
  const { projectService } = await import('../services/projectService.ts');
  const { chapterService } = await import('../services/chapterService.ts');
  const { assetService } = await import('../services/assetService.ts');
  const { backupService } = await import('../services/backupService.ts');

  let server: http.Server | null = null;

  try {
    fileStorageService.initializeStorage();
    runMigrations();

    // 0. App version consistency
    assert.equal(env.appVersion, '0.7.0', 'ServerConfig.appVersion must match package.json 0.7.0');
    logPass('App version synced', `env.appVersion=${env.appVersion}`);

    // Boot ephemeral Express server on random loopback port
    const app = createExpressApp();
    attachErrorMiddleware(app);
    server = http.createServer(app);
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', () => resolve()));
    const port = (server.address() as AddressInfo).port;
    const baseUrl = `http://127.0.0.1:${port}`;

    // 1. Strict CORS policy & baseline security headers
    const evilOriginRes = await fetch(`${baseUrl}/api/health`, {
      headers: { Origin: 'https://evil.example' },
    });
    assert.equal(evilOriginRes.status, 200);
    assert.equal(
      evilOriginRes.headers.get('access-control-allow-origin'),
      null,
      'Untrusted cross-origin must NOT receive Access-Control-Allow-Origin'
    );
    assert.equal(evilOriginRes.headers.get('x-content-type-options'), 'nosniff');

    const localOriginRes = await fetch(`${baseUrl}/api/health`, {
      headers: { Origin: 'http://localhost:5173' },
    });
    assert.equal(
      localOriginRes.headers.get('access-control-allow-origin'),
      'http://localhost:5173',
      'Loopback origin must be permitted for local development'
    );
    logPass('CORS & security headers', 'untrusted origin blocked, loopback allowed, nosniff set');

    // 2. Image upload MIME/extension validation & safe asset serving
    const project = projectService.createProject({
      title: 'Audit Verification Series',
      format: 'manga',
      source_language: 'ja',
      target_language: 'en',
      reading_direction: 'rtl',
    });

    // 2a. Disguised HTML with .png extension must be rejected
    const fakePngForm = new FormData();
    fakePngForm.append('file', new Blob(['<html><script>alert(1)</script></html>'], { type: 'text/html' }), 'payload.png');
    const fakePngRes = await fetch(`${baseUrl}/api/projects/${project.id}/cover`, {
      method: 'POST',
      body: fakePngForm,
    });
    assert.equal(fakePngRes.status, 400, 'text/html uploaded as .png must be rejected with 400');
    const fakePngBody = (await fakePngRes.json()) as { error?: { code?: string } };
    assert.equal(fakePngBody.error?.code, 'UNSUPPORTED_IMAGE_TYPE');

    // 2b. Disguised .html extension with image/png MIME must be rejected
    const fakeHtmlExtForm = new FormData();
    fakeHtmlExtForm.append('file', new Blob(['<svg onload=alert(1)>'], { type: 'image/png' }), 'payload.html');
    const fakeHtmlExtRes = await fetch(`${baseUrl}/api/projects/${project.id}/cover`, {
      method: 'POST',
      body: fakeHtmlExtForm,
    });
    assert.equal(fakeHtmlExtRes.status, 400, '.html uploaded as image/png must be rejected with 400');

    // 2c. Valid PNG upload succeeds and serves with image/png + nosniff
    const validPng = await sharp({
      create: { width: 64, height: 64, channels: 4, background: { r: 240, g: 240, b: 240, alpha: 1 } },
    })
      .png()
      .toBuffer();
    const validForm = new FormData();
    validForm.append('file', new Blob([new Uint8Array(validPng)], { type: 'image/png' }), 'cover.png');
    const validUploadRes = await fetch(`${baseUrl}/api/projects/${project.id}/cover`, {
      method: 'POST',
      body: validForm,
    });
    assert.equal(validUploadRes.status, 200);
    const validUploadBody = (await validUploadRes.json()) as { data?: { cover_asset_id?: string } };
    const coverAssetId = validUploadBody.data?.cover_asset_id;
    assert(coverAssetId, 'Expected cover_asset_id');

    const assetRes = await fetch(`${baseUrl}/api/assets/${coverAssetId}/file`);
    assert.equal(assetRes.status, 200);
    assert.equal(assetRes.headers.get('content-type'), 'image/png');
    assert.equal(assetRes.headers.get('x-content-type-options'), 'nosniff');

    // 2d. Legacy DB row with unsafe mime_type ('text/html') is safely downgraded when served
    const db = getDatabase();
    db.prepare('UPDATE project_assets SET mime_type = ? WHERE id = ?').run('text/html', coverAssetId);
    const legacyUnsafeAssetRes = await fetch(`${baseUrl}/api/assets/${coverAssetId}/file`);
    assert.equal(legacyUnsafeAssetRes.status, 200);
    assert.equal(legacyUnsafeAssetRes.headers.get('content-type'), 'application/octet-stream');
    assert.equal(legacyUnsafeAssetRes.headers.get('content-disposition'), 'attachment');
    assert.equal(legacyUnsafeAssetRes.headers.get('x-content-type-options'), 'nosniff');
    // Restore mime_type before backup test
    db.prepare('UPDATE project_assets SET mime_type = ? WHERE id = ?').run('image/png', coverAssetId);
    logPass('Upload MIME & safe asset serving', 'disguised HTML rejected; legacy unsafe MIME downgraded to attachment');

    // 3. Error handler: ZodError -> 400, MulterError -> 413, raw 500 sanitized
    const invokeErrorHandler = (err: unknown): { status: number; body: Record<string, any> } => {
      let status = 200;
      let body: Record<string, any> = {};
      const mockRes = {
        status(code: number) {
          status = code;
          return this;
        },
        json(payload: Record<string, any>) {
          body = payload;
          return this;
        },
      };
      errorHandler(err, {} as any, mockRes as any, (() => {}) as any);
      return { status, body };
    };

    let capturedZodErr: unknown = null;
    try {
      z.object({ count: z.number().int().positive() }).parse({ count: -5 });
    } catch (e) {
      capturedZodErr = e;
    }
    const zodResult = invokeErrorHandler(capturedZodErr);
    assert.equal(zodResult.status, 400);
    assert.equal(zodResult.body.error?.code, 'VALIDATION_ERROR');

    const multerLimitResult = invokeErrorHandler(new multer.MulterError('LIMIT_FILE_SIZE'));
    assert.equal(multerLimitResult.status, 413);
    assert.equal(multerLimitResult.body.error?.code, 'FILE_TOO_LARGE');

    const rawInternalResult = invokeErrorHandler(new Error('ENOENT: /private/secret/local/path.db'));
    assert.equal(rawInternalResult.status, 500);
    assert.equal(rawInternalResult.body.error?.code, 'INTERNAL_SERVER_ERROR');
    assert.equal(
      String(rawInternalResult.body.error?.message).includes('/private/secret'),
      false,
      '500 error message must not leak local filesystem paths'
    );
    logPass('Error handler accuracy & sanitization', 'ZodError=400, MulterError=413, 500 sanitized');

    // 4. Relative model path traversal blocked
    assert.throws(
      () => fileStorageService.resolveModelFilePath('../../etc/passwd'),
      (err: unknown) =>
        err instanceof Error && 'code' in err && (err as { code?: string }).code === 'INVALID_STORAGE_PATH',
      'Relative path traversal in resolveModelFilePath must be blocked'
    );
    const validModelRel = fileStorageService.resolveModelFilePath('cleaning/demo.onnx');
    assert(validModelRel.startsWith(env.rootDir) || validModelRel.startsWith(env.modelsDir));
    logPass('Model path traversal guard', 'relative ../ traversal rejected');

    // 5. Backup archive ZIP security (traversal, drive letter, symlink)
    const zipTmpDir = fs.mkdtempSync(path.join(tmpRoot, 'malicious-zips-'));

    const traversalZip = path.join(zipTmpDir, 'traversal.zip');
    await createRawZipWithEntry(traversalZip, '../escape.txt', Buffer.from('bad'));
    const traversalVal = await backupService.validateBackupArchive(traversalZip);
    assert.equal(traversalVal.valid, false);
    assert(traversalVal.errors.some((e) => /traversal|unsafe|invalid relative path/i.test(e)));

    const driveZip = path.join(zipTmpDir, 'drive.zip');
    await createRawZipWithEntry(driveZip, 'C:/windows/system.ini', Buffer.from('bad'));
    const driveVal = await backupService.validateBackupArchive(driveZip);
    assert.equal(driveVal.valid, false);
    assert(
      driveVal.errors.some((e) => /unsafe|absolute path|invalid/i.test(e)),
      `Expected drive-letter rejection error, got: ${JSON.stringify(driveVal.errors)}`
    );

    const symlinkZip = path.join(zipTmpDir, 'symlink.zip');
    await createRawZipWithEntry(symlinkZip, 'evil-link', Buffer.from('/etc/passwd'), {
      unixMode: 0o120777,
    });
    const symlinkVal = await backupService.validateBackupArchive(symlinkZip);
    assert.equal(symlinkVal.valid, false);
    assert(
      symlinkVal.errors.some((e) => /symbolic link/i.test(e)),
      `Expected symlink rejection error, got: ${JSON.stringify(symlinkVal.errors)}`
    );
    logPass('Backup archive ZIP hardening', 'path traversal, drive letters, and symlinks rejected');

    // 6. Project backup & restore_as_copy preserves RF-DETR instance masks, review_status & manual delta masks
    const chapter = chapterService.createChapter(project.id, {
      title: 'Chapter 1',
      chapter_number: 1,
    });
    const pages = await chapterService.importPages(project.id, chapter.id, [
      { originalname: 'p01.png', mimetype: 'image/png', buffer: validPng },
    ]);
    const page = pages[0];

    const instanceMaskPng = await sharp({
      create: { width: 24, height: 18, channels: 3, background: { r: 255, g: 255, b: 255 } },
    })
      .png()
      .toBuffer();

    const detId = 'det-rfdetr-audit-001';
    const maskRelPath = path.posix.join(
      'projects',
      project.id,
      'cleaning',
      'detection_masks',
      chapter.id,
      page.id,
      `${detId}.png`
    );
    const maskAbsPath = fileStorageService.resolveSafePath(env.storageDir, maskRelPath);
    fs.mkdirSync(path.dirname(maskAbsPath), { recursive: true });
    fs.writeFileSync(maskAbsPath, instanceMaskPng);

    const nowIso = new Date().toISOString();
    db.prepare(
      `INSERT INTO cleaning_detections (
        id, project_id, chapter_id, page_id, model_id,
        class_id, class_name, confidence, x, y, width, height,
        tile_index, included_in_mask,
        has_mask, mask_relative_path, mask_bbox_x, mask_bbox_y,
        mask_bbox_width, mask_bbox_height, mask_pixel_count, review_status,
        created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      detId,
      project.id,
      chapter.id,
      page.id,
      'koharu-rfdetr-seg-2xl-onnx',
      0,
      'text',
      0.94,
      10,
      12,
      24,
      18,
      0,
      1,
      1,
      maskRelPath,
      10,
      12,
      24,
      18,
      432,
      'verified',
      nowIso,
      nowIso
    );

    const activeMaskAsset = assetService.saveImageAsset({
      projectId: project.id,
      chapterId: chapter.id,
      assetType: 'reference_image',
      originalName: 'active_mask.png',
      mimeType: 'image/png',
      buffer: validPng,
      subFolder: 'cleaning/masks',
    });
    const baseMaskAsset = assetService.saveImageAsset({
      projectId: project.id,
      chapterId: chapter.id,
      assetType: 'reference_image',
      originalName: 'base_mask.png',
      mimeType: 'image/png',
      buffer: validPng,
      subFolder: 'cleaning/masks',
    });
    const deltaMaskAsset = assetService.saveImageAsset({
      projectId: project.id,
      chapterId: chapter.id,
      assetType: 'reference_image',
      originalName: 'delta_mask.png',
      mimeType: 'image/png',
      buffer: validPng,
      subFolder: 'cleaning/masks',
    });

    db.prepare(
      `INSERT INTO cleaning_masks (
        id, project_id, chapter_id, page_id, asset_id,
        base_mask_asset_id, manual_delta_asset_id,
        source_type, provider_id, width, height, is_active, metadata_json,
        created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      'mask-audit-001',
      project.id,
      chapter.id,
      page.id,
      activeMaskAsset.id,
      baseMaskAsset.id,
      deltaMaskAsset.id,
      'edited_from_provider',
      'koharu-rfdetr-seg-2xl-onnx',
      64,
      64,
      1,
      '{"maskExpansionPx":8}',
      nowIso,
      nowIso
    );

    db.prepare(
      `INSERT INTO text_regions (
        id, project_id, chapter_id, page_id, origin, region_class, reading_order,
        x, y, width, height, source_detection_id, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      'region-audit-001',
      project.id,
      chapter.id,
      page.id,
      'ai',
      'speech_bubble',
      1,
      10,
      12,
      24,
      18,
      detId,
      nowIso,
      nowIso
    );

    const backupRecord = await backupService.createProjectArchiveBackup(project.id, 'rfdetr-audit');
    const backupZipPath = fileStorageService.resolveSafePath(env.backupsDir, backupRecord.fileName);
    const validation = await backupService.validateBackupArchive(backupZipPath);
    assert.equal(validation.valid, true, `Backup validation failed: ${JSON.stringify(validation.errors)}`);

    const restoreResult = await backupService.restoreBackupArchive({
      archivePath: backupZipPath,
      conflictMode: 'restore_as_copy',
    });
    assert(restoreResult.restoredProjectId && restoreResult.restoredProjectId !== project.id);

    const restoredDets = db
      .prepare('SELECT * FROM cleaning_detections WHERE project_id = ?')
      .all(restoreResult.restoredProjectId) as Array<Record<string, any>>;
    assert.equal(restoredDets.length, 1);
    const restoredDet = restoredDets[0];
    assert.equal(restoredDet.has_mask, 1);
    assert.equal(restoredDet.mask_pixel_count, 432);
    assert.equal(restoredDet.mask_bbox_x, 10);
    assert.equal(restoredDet.mask_bbox_width, 24);
    assert.equal(restoredDet.review_status, 'verified');
    assert(restoredDet.mask_relative_path, 'Restored detection must retain mask_relative_path');
    assert.notEqual(restoredDet.mask_relative_path, maskRelPath, 'restore_as_copy must remap mask path');

    const restoredMaskAbs = fileStorageService.resolveSafePath(env.storageDir, restoredDet.mask_relative_path);
    assert.equal(fs.existsSync(restoredMaskAbs), true, 'Restored RF-DETR instance mask file must exist on disk');
    assert.deepEqual(fs.readFileSync(restoredMaskAbs), instanceMaskPng);

    const restoredMasks = db
      .prepare('SELECT * FROM cleaning_masks WHERE project_id = ?')
      .all(restoreResult.restoredProjectId) as Array<Record<string, any>>;
    assert.equal(restoredMasks.length, 1);
    assert(restoredMasks[0].base_mask_asset_id, 'Restored mask must preserve base_mask_asset_id');
    assert(restoredMasks[0].manual_delta_asset_id, 'Restored mask must preserve manual_delta_asset_id');
    assert.notEqual(restoredMasks[0].base_mask_asset_id, baseMaskAsset.id);
    assert.notEqual(restoredMasks[0].manual_delta_asset_id, deltaMaskAsset.id);

    const restoredRegions = db
      .prepare('SELECT * FROM text_regions WHERE project_id = ?')
      .all(restoreResult.restoredProjectId) as Array<Record<string, any>>;
    assert.equal(restoredRegions.length, 1);
    assert.equal(
      restoredRegions[0].source_detection_id,
      restoredDet.id,
      'Restored text_region.source_detection_id must remap to the restored detection ID'
    );

    logPass(
      'Project backup/restore RF-DETR & delta mask fidelity',
      'instance mask PNG, mask_bbox/pixel_count, review_status, base/delta assets, and source_detection_id preserved'
    );

    console.log('\nALL FINAL AUDIT REGRESSION CHECKS PASSED (6/6)');
  } finally {
    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
    }
    closeDatabase();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('FINAL AUDIT REGRESSION SUITE FAILED:', err);
  process.exit(1);
});
