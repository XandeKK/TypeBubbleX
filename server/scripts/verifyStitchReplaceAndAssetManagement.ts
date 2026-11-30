import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { AppError } from '../middleware/errorHandler.ts';

async function makeSolidImage(
  width: number,
  height: number,
  color: { r: number; g: number; b: number; alpha?: number },
  format: 'png' | 'jpeg' | 'webp' = 'png'
): Promise<Buffer> {
  const base = sharp({
    create: {
      width,
      height,
      channels: 4,
      background: { r: color.r, g: color.g, b: color.b, alpha: color.alpha ?? 1 },
    },
  });
  if (format === 'jpeg') return base.jpeg({ quality: 92 }).toBuffer();
  if (format === 'webp') return base.webp({ quality: 92 }).toBuffer();
  return base.png().toBuffer();
}

async function main() {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'tbx-asset-mgmt-verify-'));
  process.env.TYPEBUBBLEX_DATA_DIR = tempRoot;

  const { closeDatabase, getDatabase } = await import('../db/connection.ts');
  const { runMigrations } = await import('../db/migrator.ts');
  const { fileStorageService } = await import('../services/fileStorageService.ts');
  const { projectService } = await import('../services/projectService.ts');
  const { chapterService } = await import('../services/chapterService.ts');
  const { editorDocumentService } = await import('../services/editorDocumentService.ts');
  const { imageWorkflowService } = await import('../services/imageWorkflowService.ts');
  const { projectStorageCleanupService } = await import(
    '../services/projectStorageCleanupService.ts'
  );
  const { assetRepository } = await import('../repositories/assetRepository.ts');
  const { env } = await import('../config/env.ts');

  const absPath = (rel: string) => fileStorageService.resolveSafePath(env.storageDir, rel);

  try {
    console.log('1. Initializing isolated storage & migrations...');
    fileStorageService.initializeStorage();
    runMigrations();
    const db = getDatabase();

    // =========================================================================
    // SCENARIO 1: Stitch & Split — Replace Original Image (Default OFF, ON, Failure Safety)
    // =========================================================================
    console.log('2. Testing Stitch & Split — Replace Original Image (default OFF vs ON)...');
    const p1 = projectService.createProject({
      title: 'Stitch Replace Test Series',
      format: 'webtoon',
      source_language: 'ko',
      target_language: 'en',
      reading_direction: 'vertical',
    });
    const c1 = chapterService.createChapter(p1.id, {
      chapter_number: 1,
      title: 'Episode 1',
    });

    const imgA = await makeSolidImage(500, 1200, { r: 200, g: 40, b: 40 });
    const imgB = await makeSolidImage(500, 1200, { r: 40, g: 180, b: 80 });
    const imgC = await makeSolidImage(500, 1800, { r: 40, g: 80, b: 200 });

    const imported = await chapterService.importPages(p1.id, c1.id, [
      { originalname: '01.png', mimetype: 'image/png', buffer: imgA },
      { originalname: '02.png', mimetype: 'image/png', buffer: imgB },
      { originalname: '03.png', mimetype: 'image/png', buffer: imgC },
    ]);
    assert.equal(imported.length, 3);
    const origAsset1 = imported[0].original_asset!;
    const origAsset2 = imported[1].original_asset!;
    const origAsset3 = imported[2].original_asset!;

    // 1A: Default OFF (deleteOriginalAssets omitted/false) -> originals preserved & recoverable
    const draftKeep = await imageWorkflowService.stitchPagesAndCreateSplit(p1.id, c1.id, {
      pageIds: [imported[0].id, imported[1].id],
      target_page_height: 1200,
    });
    const splitKeep = await imageWorkflowService.executeSplit(p1.id, c1.id, draftKeep.id, {
      cuts: draftKeep.cuts,
      placementMode: 'replace_selected',
    });
    assert.equal(splitKeep.deletedOriginalAssets.requested, false);
    assert.equal(splitKeep.deletedOriginalAssets.deletedCount, 0);
    assert.ok(fs.existsSync(absPath(origAsset1.relative_path)), 'Original 1 must remain on disk when option OFF');
    assert.ok(fs.existsSync(absPath(origAsset2.relative_path)), 'Original 2 must remain on disk when option OFF');
    assert.ok(assetRepository.findById(origAsset1.id), 'Original 1 asset row must remain when option OFF');

    // Recoverable assets should include origAsset1 & origAsset2
    const recoverableBefore = chapterService.listRecoverableAssets(p1.id, c1.id);
    assert.ok(recoverableBefore.some((a) => a.id === origAsset1.id), 'Original 1 should be recoverable');
    assert.ok(recoverableBefore.some((a) => a.id === origAsset2.id), 'Original 2 should be recoverable');

    // 1B: Replace Original ON in stitch_and_split mode -> original pages replaced & original files permanently deleted
    const currentPagesBeforeReplace = chapterService.getChapterDetail(p1.id, c1.id).pages;
    const splitPage1 = currentPagesBeforeReplace[0];
    const splitPage2 = currentPagesBeforeReplace[1];
    const splitPage1Asset = splitPage1.original_asset!;
    const splitPage2Asset = splitPage2.original_asset!;

    const draftReplace = await imageWorkflowService.stitchPagesAndCreateSplit(p1.id, c1.id, {
      pageIds: [splitPage1.id, splitPage2.id],
      target_page_height: 800,
    });
    const splitReplace = await imageWorkflowService.executeSplit(p1.id, c1.id, draftReplace.id, {
      cuts: draftReplace.cuts,
      placementMode: 'replace_selected',
      deleteOriginalAssets: true,
    });
    assert.equal(splitReplace.deletedOriginalAssets.requested, true);
    assert.equal(splitReplace.deletedOriginalAssets.deletedCount, 2);
    assert.ok(
      splitReplace.deletedOriginalAssets.freedBytes > 0,
      'Freed bytes must be > 0 after replacing originals'
    );
    assert.ok(!fs.existsSync(absPath(splitPage1Asset.relative_path)), 'Replaced original 1 file must be deleted from disk');
    assert.ok(!fs.existsSync(absPath(splitPage2Asset.relative_path)), 'Replaced original 2 file must be deleted from disk');
    assert.equal(assetRepository.findById(splitPage1Asset.id), null, 'Replaced original 1 DB row must be deleted');
    assert.equal(assetRepository.findById(splitPage2Asset.id), null, 'Replaced original 2 DB row must be deleted');
    assert.ok(splitReplace.createdPages.length >= 2, 'Should produce replacement split pages');
    for (const outPage of splitReplace.createdPages) {
      assert.ok(outPage.original_asset, 'Replacement page must have original_asset');
      assert.ok(
        fs.existsSync(absPath(outPage.original_asset!.relative_path)),
        'New split output file must exist on disk'
      );
      assert.ok(
        fs.statSync(absPath(outPage.original_asset!.relative_path)).size > 0,
        'New split output file must be non-empty'
      );
    }

    // 1C: Replace Original ON in single_image mode -> split history survives (repointed) and original deleted
    const singleDraft = await imageWorkflowService.createSplitFromAsset(p1.id, c1.id, {
      source_asset_id: origAsset3.id,
      target_page_height: 900,
    });
    const singleReplace = await imageWorkflowService.executeSplit(p1.id, c1.id, singleDraft.id, {
      cuts: singleDraft.cuts,
      placementMode: 'replace_selected',
      deleteOriginalAssets: true,
    });
    assert.equal(singleReplace.deletedOriginalAssets.deletedCount, 1);
    assert.ok(!fs.existsSync(absPath(origAsset3.relative_path)), 'Single-image original must be deleted');
    assert.equal(assetRepository.findById(origAsset3.id), null, 'Single-image original DB row must be deleted');
    const splitHistoryRow = db
      .prepare('SELECT id, source_asset_id FROM long_page_splits WHERE id = ?')
      .get(singleReplace.split.id) as { id: string; source_asset_id: string } | undefined;
    assert.ok(splitHistoryRow, 'long_page_splits history record must survive original deletion');
    assert.equal(
      splitHistoryRow!.source_asset_id,
      singleReplace.createdPages[0].original_asset_id,
      'Split history source_asset_id must be repointed to first replacement output'
    );

    // 1D: Failure Safety — simulate an error during execution with deleteOriginalAssets: true
    console.log('3. Testing Stitch & Split failure safety (originals untouched on error)...');
    const pagesBeforeFailure = chapterService.getChapterDetail(p1.id, c1.id).pages;
    const failTarget = pagesBeforeFailure[0];
    const failTargetAsset = failTarget.original_asset!;
    const failTargetAbs = absPath(failTargetAsset.relative_path);
    const originalFileBytesBefore = fs.readFileSync(failTargetAbs);

    const failDraft = await imageWorkflowService.stitchPagesAndCreateSplit(p1.id, c1.id, {
      pageIds: [failTarget.id, pagesBeforeFailure[1].id],
      target_page_height: 600,
    });
    // Corrupt the temporary stitched strip file so Sharp fails during segment generation!
    const failDraftSourceAsset = assetRepository.findById(failDraft.source_asset_id)!;
    fs.writeFileSync(absPath(failDraftSourceAsset.relative_path), Buffer.from('not-a-valid-image'));

    await assert.rejects(
      () =>
        imageWorkflowService.executeSplit(p1.id, c1.id, failDraft.id, {
          cuts: failDraft.cuts,
          placementMode: 'replace_selected',
          deleteOriginalAssets: true,
        }),
      /image|unsupported|input/i,
      'Corrupted stitched strip must cause executeSplit to reject cleanly'
    );
    assert.ok(fs.existsSync(failTargetAbs), 'Original file must remain intact after failed split');
    assert.ok(fs.readFileSync(failTargetAbs).equals(originalFileBytesBefore), 'Original file bytes unchanged');
    assert.ok(assetRepository.findById(failTargetAsset.id), 'Original DB asset must remain intact after failed split');

    // Also test rejection when deleteOriginalAssets=true with append_end placement
    await assert.rejects(
      () =>
        imageWorkflowService.executeSplit(p1.id, c1.id, failDraft.id, {
          cuts: failDraft.cuts,
          placementMode: 'append_end',
          deleteOriginalAssets: true,
        }),
      (err: unknown) => err instanceof AppError && err.code === 'INVALID_REPLACE_ORIGINAL_PLACEMENT'
    );

    // 1E: Page Merge — Replace Original Image ON
    console.log('4. Testing Page Merge — Replace Original Image...');
    const pagesBeforeMerge = chapterService.getChapterDetail(p1.id, c1.id).pages;
    const mergeP1 = pagesBeforeMerge[0];
    const mergeP2 = pagesBeforeMerge[1];
    const mergeA1 = mergeP1.original_asset!;
    const mergeA2 = mergeP2.original_asset!;
    const mergeResult = await imageWorkflowService.executeMerge(p1.id, c1.id, {
      pageIds: [mergeP1.id, mergeP2.id],
      direction: 'vertical',
      spacing: 0,
      alignment: 'center',
      scaling: 'fit_max',
      backgroundColor: '#000000',
      transparentBackground: false,
      outputFormat: 'png',
      quality: 98,
      addAsChapterPage: true,
      placementMode: 'replace_selected',
      deleteOriginalAssets: true,
      fileName: 'merged-replace-test',
    });
    assert.equal(mergeResult.deletedOriginalAssets.deletedCount, 2);
    assert.ok(!fs.existsSync(absPath(mergeA1.relative_path)), 'Merged original 1 deleted');
    assert.ok(!fs.existsSync(absPath(mergeA2.relative_path)), 'Merged original 2 deleted');
    assert.ok(fs.existsSync(absPath(mergeResult.asset.relative_path)), 'Merged output file exists on disk');

    // =========================================================================
    // SCENARIO 2: Recover Assets — Individual & Batch Deletion + Reference Safety
    // =========================================================================
    console.log('5. Testing Recover Assets — individual deletion, batch deletion & reference audit...');
    const recoverableNow = chapterService.listRecoverableAssets(p1.id, c1.id);
    const recOrig1 = recoverableNow.find((a) => a.id === origAsset1.id);
    const recOrig2 = recoverableNow.find((a) => a.id === origAsset2.id);
    assert.ok(recOrig1 && recOrig1.canDelete && recOrig1.fileExists && recOrig1.diskSizeBytes > 0);
    assert.ok(recOrig2 && recOrig2.canDelete && recOrig2.fileExists && recOrig2.diskSizeBytes > 0);

    // Delete individual asset (origAsset1)
    const delSingle = chapterService.deleteRecoverableAssets(p1.id, c1.id, [origAsset1.id], {
      failOnBlocked: true,
    });
    assert.deepEqual(delSingle.deletedAssetIds, [origAsset1.id]);
    assert.equal(delSingle.blockedAssets.length, 0);
    assert.ok(delSingle.freedBytes > 0);
    assert.ok(!fs.existsSync(absPath(origAsset1.relative_path)), 'Deleted recoverable asset file removed from disk');
    assert.equal(assetRepository.findById(origAsset1.id), null, 'Deleted recoverable asset row removed from DB');

    // Reference safety: assign origAsset2 as project cover -> must be blocked with 409 ASSET_IN_USE!
    db.prepare('UPDATE projects SET cover_asset_id = ? WHERE id = ?').run(origAsset2.id, p1.id);
    const recoverableAfterCover = chapterService.listRecoverableAssets(p1.id, c1.id);
    const recOrig2Protected = recoverableAfterCover.find((a) => a.id === origAsset2.id);
    assert.ok(recOrig2Protected, 'origAsset2 still listed as recoverable in chapter');
    assert.equal(recOrig2Protected!.canDelete, false, 'Asset referenced as project cover must have canDelete=false');
    assert.ok(
      recOrig2Protected!.inUseReasons.some((r) => /cover/i.test(r)),
      'inUseReasons must explain project cover reference'
    );

    await assert.rejects(
      async () =>
        chapterService.deleteRecoverableAssets(p1.id, c1.id, [origAsset2.id], {
          failOnBlocked: true,
        }),
      (err: unknown) =>
        err instanceof AppError && err.statusCode === 409 && err.code === 'ASSET_IN_USE',
      'Deleting an in-use recoverable asset must fail with 409 ASSET_IN_USE'
    );
    assert.ok(fs.existsSync(absPath(origAsset2.relative_path)), 'Protected cover asset file must stay on disk');

    // Shared-file safety: clone origAsset2 relative_path into another project, unlink cover, delete origAsset2 -> DB row gone, shared physical file preserved!
    const pShared = projectService.createProject({
      title: 'Shared File Companion Project',
      format: 'manga',
      source_language: 'ja',
      target_language: 'en',
      reading_direction: 'rtl',
    });
    assetRepository.create({
      id: crypto.randomUUID(),
      project_id: pShared.id,
      chapter_id: null,
      asset_type: 'original_page',
      file_name: origAsset2.file_name,
      relative_path: `./${origAsset2.relative_path}`,
      mime_type: origAsset2.mime_type,
      size_bytes: origAsset2.size_bytes,
      checksum_sha256: origAsset2.checksum_sha256,
      metadata_json: '{}',
      created_at: new Date().toISOString(),
    });
    db.prepare('UPDATE projects SET cover_asset_id = NULL WHERE id = ?').run(p1.id);

    const delShared = chapterService.deleteRecoverableAssets(p1.id, c1.id, [origAsset2.id], {
      failOnBlocked: true,
    });
    assert.deepEqual(delShared.deletedAssetIds, [origAsset2.id]);
    assert.equal(
      delShared.freedBytes,
      0,
      'Physical file must NOT be unlinked while another project references same relative_path'
    );
    assert.ok(
      fs.existsSync(absPath(origAsset2.relative_path)),
      'Shared physical file must remain intact on disk for companion project'
    );

    // =========================================================================
    // SCENARIO 3: Project Storage Cleanup — Selective Categories, Preservation & Isolation
    // =========================================================================
    console.log('6. Setting up full project for Project Storage Cleanup verification...');
    const pClean = projectService.createProject({
      title: 'Storage Cleanup Full Project',
      format: 'manga',
      source_language: 'ja',
      target_language: 'en',
      reading_direction: 'rtl',
    });
    const cClean = chapterService.createChapter(pClean.id, {
      chapter_number: 1,
      title: 'Chapter 1',
    });

    const cleanOrigBuf1 = await makeSolidImage(800, 1200, { r: 245, g: 245, b: 245 });
    const cleanOrigBuf2 = await makeSolidImage(800, 1200, { r: 230, g: 235, b: 245 });
    const cleanPages = await chapterService.importPages(pClean.id, cClean.id, [
      { originalname: 'ch01_p01.png', mimetype: 'image/png', buffer: cleanOrigBuf1 },
      { originalname: 'ch01_p02.png', mimetype: 'image/png', buffer: cleanOrigBuf2 },
    ]);
    const cp1 = cleanPages[0];
    const cp2 = cleanPages[1];
    const cp1OrigPath = cp1.original_asset!.relative_path;
    const cp2OrigPath = cp2.original_asset!.relative_path;

    // Add protected Project Cover + Character Reference Image
    const coverBuf = await makeSolidImage(400, 600, { r: 120, g: 40, b: 180 });
    const coverSaved = fileStorageService.saveProjectFile(
      pClean.id,
      'reference_image',
      'cover.png',
      coverBuf,
      'covers'
    );
    const coverAsset = assetRepository.create({
      id: crypto.randomUUID(),
      project_id: pClean.id,
      chapter_id: null,
      asset_type: 'reference_image',
      file_name: 'cover.png',
      relative_path: coverSaved.relativePath,
      mime_type: 'image/png',
      size_bytes: coverSaved.sizeBytes,
      checksum_sha256: coverSaved.checksumSha256,
      metadata_json: '{}',
      created_at: new Date().toISOString(),
    });
    db.prepare('UPDATE projects SET cover_asset_id = ? WHERE id = ?').run(coverAsset.id, pClean.id);

    const charBuf = await makeSolidImage(300, 300, { r: 50, g: 160, b: 210 });
    const charSaved = fileStorageService.saveProjectFile(
      pClean.id,
      'reference_image',
      'hero.png',
      charBuf,
      'characters'
    );
    const charAsset = assetRepository.create({
      id: crypto.randomUUID(),
      project_id: pClean.id,
      chapter_id: null,
      asset_type: 'reference_image',
      file_name: 'hero.png',
      relative_path: charSaved.relativePath,
      mime_type: 'image/png',
      size_bytes: charSaved.sizeBytes,
      checksum_sha256: charSaved.checksumSha256,
      metadata_json: '{}',
      created_at: new Date().toISOString(),
    });
    db.prepare(
      `INSERT INTO characters (id, project_id, name, reference_asset_id, created_at, updated_at)
       VALUES (?, ?, 'Akira', ?, ?, ?)`
    ).run(
      crypto.randomUUID(),
      pClean.id,
      charAsset.id,
      new Date().toISOString(),
      new Date().toISOString()
    );

    // Add Clean Versions (1 approved, 1 candidate)
    const cleanVerBuf1 = await makeSolidImage(800, 1200, { r: 250, g: 250, b: 250 });
    const cleanVerSaved1 = fileStorageService.saveProjectFile(
      pClean.id,
      'edited_page',
      'clean-approved.png',
      cleanVerBuf1,
      `chapters/${cClean.id}/cleaning/clean`
    );
    const cleanVerAsset1 = assetRepository.create({
      id: crypto.randomUUID(),
      project_id: pClean.id,
      chapter_id: cClean.id,
      asset_type: 'edited_page',
      file_name: 'clean-approved.png',
      relative_path: cleanVerSaved1.relativePath,
      mime_type: 'image/png',
      size_bytes: cleanVerSaved1.sizeBytes,
      checksum_sha256: cleanVerSaved1.checksumSha256,
      metadata_json: '{}',
      created_at: new Date().toISOString(),
    });
    db.prepare(
      `INSERT INTO page_clean_versions (id, project_id, chapter_id, page_id, asset_id, source_type, status, is_approved, width, height, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 'inpainting', 'approved', 1, 800, 1200, ?, ?)`
    ).run(
      crypto.randomUUID(),
      pClean.id,
      cClean.id,
      cp1.id,
      cleanVerAsset1.id,
      new Date().toISOString(),
      new Date().toISOString()
    );

    const cleanVerBuf2 = await makeSolidImage(800, 1200, { r: 248, g: 248, b: 248 });
    const cleanVerSaved2 = fileStorageService.saveProjectFile(
      pClean.id,
      'edited_page',
      'clean-candidate.png',
      cleanVerBuf2,
      `chapters/${cClean.id}/cleaning/clean`
    );
    const cleanVerAsset2 = assetRepository.create({
      id: crypto.randomUUID(),
      project_id: pClean.id,
      chapter_id: cClean.id,
      asset_type: 'edited_page',
      file_name: 'clean-candidate.png',
      relative_path: cleanVerSaved2.relativePath,
      mime_type: 'image/png',
      size_bytes: cleanVerSaved2.sizeBytes,
      checksum_sha256: cleanVerSaved2.checksumSha256,
      metadata_json: '{}',
      created_at: new Date().toISOString(),
    });
    db.prepare(
      `INSERT INTO page_clean_versions (id, project_id, chapter_id, page_id, asset_id, source_type, status, is_approved, width, height, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 'inpainting', 'candidate', 0, 800, 1200, ?, ?)`
    ).run(
      crypto.randomUUID(),
      pClean.id,
      cClean.id,
      cp2.id,
      cleanVerAsset2.id,
      new Date().toISOString(),
      new Date().toISOString()
    );

    // Add Masks & Segmentation (mask asset + segmentation PNG)
    const maskBuf = await makeSolidImage(800, 1200, { r: 255, g: 255, b: 255 });
    const maskSaved = fileStorageService.saveProjectFile(
      pClean.id,
      'edited_page',
      'mask-eff.png',
      maskBuf,
      `chapters/${cClean.id}/cleaning/masks`
    );
    const maskAsset = assetRepository.create({
      id: crypto.randomUUID(),
      project_id: pClean.id,
      chapter_id: cClean.id,
      asset_type: 'edited_page',
      file_name: 'mask-eff.png',
      relative_path: maskSaved.relativePath,
      mime_type: 'image/png',
      size_bytes: maskSaved.sizeBytes,
      checksum_sha256: maskSaved.checksumSha256,
      metadata_json: JSON.stringify({ kind: 'cleaning_mask' }),
      created_at: new Date().toISOString(),
    });
    const segSaved = fileStorageService.saveProjectFile(
      pClean.id,
      'edited_page',
      'seg-01.png',
      await makeSolidImage(200, 200, { r: 255, g: 255, b: 255 }),
      `chapters/${cClean.id}/cleaning/segmentation`
    );
    db.prepare(
      `INSERT INTO cleaning_masks (id, project_id, chapter_id, page_id, asset_id, source_type, is_active, width, height, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 'provider_generated', 1, 800, 1200, ?, ?)`
    ).run(
      crypto.randomUUID(),
      pClean.id,
      cClean.id,
      cp1.id,
      maskAsset.id,
      new Date().toISOString(),
      new Date().toISOString()
    );
    db.prepare(
      `INSERT INTO cleaning_detections (id, project_id, chapter_id, page_id, model_id, class_id, class_name, confidence, x, y, width, height, included_in_mask, has_mask, mask_relative_path, mask_pixel_count, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'rfdetr', 2, 'bubble', 0.94, 100, 120, 200, 200, 1, 1, ?, 12500, ?, ?)`
    ).run(
      crypto.randomUUID(),
      pClean.id,
      cClean.id,
      cp1.id,
      segSaved.relativePath,
      new Date().toISOString(),
      new Date().toISOString()
    );

    // Add Temporary / Generated Files: OCR region crop PNG + temporary stitch_for_split canvas
    const cropSaved = fileStorageService.saveProjectFile(
      pClean.id,
      'temp',
      'region-crop-1.png',
      await makeSolidImage(240, 140, { r: 255, g: 255, b: 255 }),
      `chapters/${cClean.id}/ocr-crops`
    );
    const textRegionId = crypto.randomUUID();
    db.prepare(
      `INSERT INTO text_regions (id, project_id, chapter_id, page_id, reading_order, region_class, origin, x, y, width, height, rotation, ocr_raw_text, corrected_source_text, translated_text, crop_asset_path, created_at, updated_at)
       VALUES (?, ?, ?, ?, 1, 'speech_bubble', 'ai', 110, 140, 240, 140, -3.5, 'おはようございます', 'おはようございます', 'Good morning!', ?, ?, ?)`
    ).run(
      textRegionId,
      pClean.id,
      cClean.id,
      cp1.id,
      cropSaved.relativePath,
      new Date().toISOString(),
      new Date().toISOString()
    );

    const legacyTransId = crypto.randomUUID();
    db.prepare(
      `INSERT INTO translations (id, page_id, region_index, source_text, translated_text, notes, created_at, updated_at)
       VALUES (?, ?, 1, 'テスト', 'Preserved legacy translation', 'keep me', ?, ?)`
    ).run(legacyTransId, cp1.id, new Date().toISOString(), new Date().toISOString());

    const tempStitchSaved = fileStorageService.saveProjectFile(
      pClean.id,
      'reference_image',
      'temp-stitch.png',
      await makeSolidImage(500, 1000, { r: 90, g: 90, b: 90 }),
      `chapters/${cClean.id}/temp`
    );
    const tempStitchAsset = assetRepository.create({
      id: crypto.randomUUID(),
      project_id: pClean.id,
      chapter_id: cClean.id,
      asset_type: 'reference_image',
      file_name: 'temp-stitch.png',
      relative_path: tempStitchSaved.relativePath,
      mime_type: 'image/png',
      size_bytes: tempStitchSaved.sizeBytes,
      checksum_sha256: tempStitchSaved.checksumSha256,
      metadata_json: JSON.stringify({ generatedBy: 'stitch_for_split' }),
      created_at: new Date().toISOString(),
    });

    // Create Editor Document with custom font, styling, and 4 independent padding values!
    const editorRec = editorDocumentService.getOrCreateForPage(pClean.id, cClean.id, cp1.id);
    const customDoc = structuredClone(editorRec.document);
    customDoc.layers.push({
      id: 'layer-text-preserved-1',
      type: 'text',
      name: 'Bubble 1',
      parentId: null,
      order: customDoc.layers.length,
      visible: true,
      locked: false,
      opacity: 1,
      blendMode: 'normal',
      x: 120,
      y: 160,
      width: 240,
      height: 140,
      rotation: -3.5,
      scaleX: 1,
      scaleY: 1,
      text: 'Good morning!',
      fontFamily: 'Anime Ace',
      fontDisplayName: 'Anime Ace 2.0 BB',
      fontSize: 22,
      fontWeight: '700',
      italic: false,
      color: '#111827',
      align: 'center',
      lineHeight: 1.25,
      letterSpacing: 0.5,
      paddingTop: 12,
      paddingBottom: 18,
      paddingLeft: 24,
      paddingRight: 30,
      wordWrap: true,
    });
    editorDocumentService.saveForPage(pClean.id, cClean.id, cp1.id, customDoc);

    // Cross-project isolation check: create Project B with its own page + a shared physical file copy pointing to cp2OrigPath
    const pOther = projectService.createProject({
      title: 'Isolated Other Project',
      format: 'manga',
      source_language: 'ja',
      target_language: 'en',
      reading_direction: 'rtl',
    });
    const cOther = chapterService.createChapter(pOther.id, { chapter_number: 1, title: 'Ch 1' });
    const otherPages = await chapterService.importPages(pOther.id, cOther.id, [
      {
        originalname: 'other_p01.png',
        mimetype: 'image/png',
        buffer: await makeSolidImage(600, 800, { r: 10, g: 120, b: 90 }),
      },
    ]);
    const otherOwnPath = otherPages[0].original_asset!.relative_path;

    assetRepository.create({
      id: crypto.randomUUID(),
      project_id: pOther.id,
      chapter_id: cOther.id,
      asset_type: 'original_page',
      file_name: 'shared-copy.png',
      relative_path: `./${cp2OrigPath}`,
      mime_type: 'image/png',
      size_bytes: cp2.original_asset!.size_bytes,
      checksum_sha256: cp2.original_asset!.checksum_sha256,
      metadata_json: '{}',
      created_at: new Date().toISOString(),
    });

    // 3A: Verify pre-cleanup storage summary accuracy
    console.log('7. Verifying storage summary metrics & unconfirmed rejection...');
    const summaryBefore = projectStorageCleanupService.getProjectStorageSummary(pClean.id);
    const byCat = new Map(summaryBefore.categories.map((c) => [c.category, c]));
    assert.equal(byCat.get('original_images')!.fileCount, 2);
    assert.equal(
      byCat.get('original_images')!.sharedSkippedCount,
      1,
      'cp2 is shared with pOther so 1 file must be marked shared-protected'
    );
    assert.ok(
      byCat.get('original_images')!.estimatedFreedBytes > 0 &&
        byCat.get('original_images')!.estimatedFreedBytes < byCat.get('original_images')!.totalBytes,
      'Only unshared original bytes should be counted as reclaimable'
    );
    assert.equal(byCat.get('clean_versions')!.fileCount, 2);
    assert.equal(byCat.get('masks_and_segmentation')!.fileCount, 2, '1 cleaning mask + 1 segmentation PNG');
    assert.equal(byCat.get('temporary_generated')!.fileCount, 2, '1 OCR crop PNG + 1 temp stitch canvas');
    assert.ok(summaryBefore.totalOccupiedBytes > 0);
    assert.ok(summaryBefore.totalReclaimableBytes > 0);

    // Unconfirmed cleanup must fail with 400 and delete NOTHING
    await assert.rejects(
      async () =>
        projectStorageCleanupService.cleanupProjectStorage(
          pClean.id,
          ['masks_and_segmentation'],
          false
        ),
      (err: unknown) => err instanceof AppError && err.statusCode === 400,
      'Cleanup without explicit confirmation must be rejected'
    );
    assert.ok(fs.existsSync(absPath(maskSaved.relativePath)), 'Unconfirmed cleanup must not delete mask');

    // 3B: Selective Cleanup #1 — ONLY masks_and_segmentation
    console.log('8. Testing selective cleanup: masks_and_segmentation only...');
    const resMasks = projectStorageCleanupService.cleanupProjectStorage(
      pClean.id,
      ['masks_and_segmentation'],
      true
    );
    assert.equal(resMasks.deletedFilesCount, 2);
    assert.ok(resMasks.freedBytes > 0);
    assert.ok(!fs.existsSync(absPath(maskSaved.relativePath)), 'Mask file deleted');
    assert.ok(!fs.existsSync(absPath(segSaved.relativePath)), 'Segmentation PNG deleted');
    // Originals, clean versions, crops, temp stitch MUST still exist!
    assert.ok(fs.existsSync(absPath(cp1OrigPath)), 'Original 1 untouched');
    assert.ok(fs.existsSync(absPath(cleanVerSaved1.relativePath)), 'Clean version 1 untouched');
    assert.ok(fs.existsSync(absPath(cropSaved.relativePath)), 'OCR crop untouched');
    assert.ok(fs.existsSync(absPath(tempStitchSaved.relativePath)), 'Temp stitch untouched');

    // 3C: Selective Cleanup #2 — ONLY temporary_generated
    console.log('9. Testing selective cleanup: temporary_generated only...');
    const resTemp = projectStorageCleanupService.cleanupProjectStorage(
      pClean.id,
      ['temporary_generated'],
      true
    );
    assert.equal(resTemp.deletedFilesCount, 2);
    assert.ok(!fs.existsSync(absPath(cropSaved.relativePath)), 'OCR crop PNG deleted');
    assert.ok(!fs.existsSync(absPath(tempStitchSaved.relativePath)), 'Temp stitch PNG deleted');
    assert.equal(assetRepository.findById(tempStitchAsset.id), null);
    const regionAfterTemp = db
      .prepare('SELECT ocr_raw_text, translated_text, crop_asset_path FROM text_regions WHERE id = ?')
      .get(textRegionId) as { ocr_raw_text: string; translated_text: string; crop_asset_path: string | null };
    assert.equal(regionAfterTemp.crop_asset_path, null, 'crop_asset_path cleared cleanly');
    assert.equal(regionAfterTemp.ocr_raw_text, 'おはようございます', 'OCR text preserved');
    assert.equal(regionAfterTemp.translated_text, 'Good morning!', 'Translated text preserved');

    // 3D: Selective Cleanup #3 — ONLY original_images (leaving clean_versions intact -> editor falls back to clean!)
    console.log('10. Testing selective cleanup: original_images only (editor fallback to clean + preservation)...');
    const resOrig = projectStorageCleanupService.cleanupProjectStorage(
      pClean.id,
      ['original_images'],
      true
    );
    assert.equal(resOrig.deletedFilesCount, 1, 'Only unshared cp1 physical file deleted');
    assert.equal(resOrig.skippedSharedFilesCount, 1, 'Shared cp2 physical file protected for pOther');
    assert.ok(!fs.existsSync(absPath(cp1OrigPath)), 'Unshared original 1 deleted from disk');
    assert.ok(fs.existsSync(absPath(cp2OrigPath)), 'Shared original 2 physical file preserved on disk for pOther');
    assert.ok(fs.existsSync(absPath(cleanVerSaved1.relativePath)), 'Approved clean version still intact');

    // Editor document must now have originalAssetId = null, cleanAssetId = cleanVerAsset1.id, activeVersion = 'clean'
    const docAfterOrigCleanup = editorDocumentService.getOrCreateForPage(
      pClean.id,
      cClean.id,
      cp1.id
    ).document;
    assert.equal(docAfterOrigCleanup.pageBackground?.originalAssetId, null);
    assert.equal(docAfterOrigCleanup.pageBackground?.cleanAssetId, cleanVerAsset1.id);
    assert.equal(docAfterOrigCleanup.pageBackground?.activeVersion, 'clean');

    // 3E: Selective Cleanup #4 — clean_versions (now all 4 heavy categories cleaned!)
    console.log('11. Testing selective cleanup: clean_versions + verifying 100% metadata/text/padding preservation...');
    const resClean = projectStorageCleanupService.cleanupProjectStorage(
      pClean.id,
      ['clean_versions'],
      true
    );
    assert.equal(resClean.deletedFilesCount, 2);
    assert.ok(!fs.existsSync(absPath(cleanVerSaved1.relativePath)), 'Clean version 1 deleted');
    assert.ok(!fs.existsSync(absPath(cleanVerSaved2.relativePath)), 'Clean version 2 deleted');
    assert.equal(resClean.updatedSummary.totalOccupiedBytes, 0, 'All 4 cleanable categories should now be 0 bytes');

    // Verify ALL critical project data survived intact!
    assert.ok(fs.existsSync(absPath(coverSaved.relativePath)), 'Project cover MUST be preserved');
    assert.ok(fs.existsSync(absPath(charSaved.relativePath)), 'Character portrait MUST be preserved');
    assert.ok(fs.existsSync(absPath(otherOwnPath)), 'Other project files MUST be untouched');
    assert.ok(fs.existsSync(absPath(cp2OrigPath)), 'Other project shared file MUST be untouched');

    const finalPages = chapterService.getChapterDetail(pClean.id, cClean.id).pages;
    assert.equal(finalPages.length, 2, 'Chapter page records must be preserved');
    assert.equal(finalPages[0].original_asset_id, null);
    assert.equal(finalPages[1].original_asset_id, null);

    const finalRegion = db
      .prepare('SELECT ocr_raw_text, translated_text, x, y, width, height, rotation FROM text_regions WHERE id = ?')
      .get(textRegionId) as Record<string, unknown>;
    assert.equal(finalRegion.ocr_raw_text, 'おはようございます');
    assert.equal(finalRegion.translated_text, 'Good morning!');
    assert.equal(finalRegion.rotation, -3.5);

    const finalLegacy = db
      .prepare('SELECT source_text, translated_text, notes FROM translations WHERE id = ?')
      .get(legacyTransId) as Record<string, unknown>;
    assert.equal(finalLegacy.translated_text, 'Preserved legacy translation');

    const finalEditorDoc = editorDocumentService.getOrCreateForPage(
      pClean.id,
      cClean.id,
      cp1.id
    ).document;
    const savedTextLayer = finalEditorDoc.layers.find((l) => l.id === 'layer-text-preserved-1');
    assert.ok(savedTextLayer && savedTextLayer.type === 'text', 'Typeset text layer must be preserved');
    assert.equal(savedTextLayer.text, 'Good morning!');
    assert.equal(savedTextLayer.fontFamily, 'Anime Ace');
    assert.equal(savedTextLayer.fontDisplayName, 'Anime Ace 2.0 BB');
    assert.equal(savedTextLayer.fontSize, 22);
    assert.equal(savedTextLayer.paddingTop, 12);
    assert.equal(savedTextLayer.paddingBottom, 18);
    assert.equal(savedTextLayer.paddingLeft, 24);
    assert.equal(savedTextLayer.paddingRight, 30);
    assert.equal(finalEditorDoc.pageBackground?.originalAssetId, null);
    assert.equal(finalEditorDoc.pageBackground?.cleanAssetId, null);

    console.log('\nALL STITCH REPLACE, RECOVER ASSETS DELETE, AND PROJECT STORAGE CLEANUP CHECKS PASSED!');
  } finally {
    closeDatabase();
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('Verification failed:', err);
  process.exit(1);
});
