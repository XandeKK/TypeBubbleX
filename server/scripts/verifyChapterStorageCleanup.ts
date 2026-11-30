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
  color: { r: number; g: number; b: number; alpha?: number }
): Promise<Buffer> {
  return sharp({
    create: {
      width,
      height,
      channels: 4,
      background: { r: color.r, g: color.g, b: color.b, alpha: color.alpha ?? 1 },
    },
  })
    .png()
    .toBuffer();
}

async function main() {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'tbx-chapter-cleanup-verify-'));
  process.env.TYPEBUBBLEX_DATA_DIR = tempRoot;

  const { closeDatabase, getDatabase } = await import('../db/connection.ts');
  const { runMigrations } = await import('../db/migrator.ts');
  const { fileStorageService } = await import('../services/fileStorageService.ts');
  const { projectService } = await import('../services/projectService.ts');
  const { chapterService } = await import('../services/chapterService.ts');
  const { editorDocumentService } = await import('../services/editorDocumentService.ts');
  const { projectStorageCleanupService } = await import(
    '../services/projectStorageCleanupService.ts'
  );
  const { assetRepository } = await import('../repositories/assetRepository.ts');
  const { env } = await import('../config/env.ts');

  const absPath = (rel: string) => fileStorageService.resolveSafePath(env.storageDir, rel);

  const createProjectAsset = (
    projectId: string,
    chapterId: string | null,
    assetType: 'original_page' | 'edited_page' | 'font' | 'reference_image' | 'export' | 'temp',
    fileName: string,
    buf: Buffer,
    subDir?: string,
    metadata: Record<string, unknown> = {}
  ) => {
    const saved = fileStorageService.saveProjectFile(projectId, assetType, fileName, buf, subDir);
    const asset = assetRepository.create({
      id: crypto.randomUUID(),
      project_id: projectId,
      chapter_id: chapterId,
      asset_type: assetType,
      file_name: fileName,
      relative_path: saved.relativePath,
      mime_type: 'image/png',
      size_bytes: saved.sizeBytes,
      checksum_sha256: saved.checksumSha256,
      metadata_json: JSON.stringify(metadata),
      created_at: new Date().toISOString(),
    });
    return { asset, relativePath: saved.relativePath, sizeBytes: saved.sizeBytes };
  };

  try {
    console.log('1. Initializing isolated storage & migrations...');
    fileStorageService.initializeStorage();
    runMigrations();
    const db = getDatabase();

    const project = projectService.createProject({
      title: 'Per-Chapter Cleanup Verification Series',
      format: 'webtoon',
      source_language: 'ja',
      target_language: 'en',
      reading_direction: 'vertical',
    });

    const otherProject = projectService.createProject({
      title: 'Unrelated Other Project',
      format: 'manga',
      source_language: 'ja',
      target_language: 'en',
      reading_direction: 'rtl',
    });

    const ch1 = chapterService.createChapter(project.id, {
      chapter_number: 1,
      title: 'Chapter One',
    });
    const ch2 = chapterService.createChapter(project.id, {
      chapter_number: 2,
      title: 'Chapter Two',
    });

    const now = new Date().toISOString();

    // Import unique original pages into Ch1 and Ch2
    const ch1OrigBuf = await makeSolidImage(400, 600, { r: 220, g: 50, b: 50 });
    const sharedOrigBuf = await makeSolidImage(400, 600, { r: 160, g: 120, b: 220 });
    const ch2OrigBuf = await makeSolidImage(400, 600, { r: 50, g: 180, b: 90 });

    const ch1Pages = await chapterService.importPages(project.id, ch1.id, [
      { originalname: 'ch1-p1.png', mimetype: 'image/png', buffer: ch1OrigBuf },
      { originalname: 'shared-page.png', mimetype: 'image/png', buffer: sharedOrigBuf },
    ]);
    const ch2Pages = await chapterService.importPages(project.id, ch2.id, [
      { originalname: 'ch2-p1.png', mimetype: 'image/png', buffer: ch2OrigBuf },
    ]);

    const ch1Page1 = ch1Pages[0];
    const ch1PageShared = ch1Pages[1];
    const ch2Page1 = ch2Pages[0];

    // Link a second page in Chapter 2 to the EXACT SAME shared asset_id as ch1PageShared
    // so we verify cross-chapter shared-file protection!
    const ch2SharedPageId = crypto.randomUUID();
    db.prepare(
      `INSERT INTO pages (
        id, chapter_id, page_number, status, original_asset_id, created_at, updated_at
      ) VALUES (?, ?, 2, 'imported', ?, ?, ?)`
    ).run(ch2SharedPageId, ch2.id, ch1PageShared.original_asset_id, now, now);

    const ch1OrigPath = ch1Page1.original_asset!.relative_path;
    const sharedOrigPath = ch1PageShared.original_asset!.relative_path;
    const ch2OrigPath = ch2Page1.original_asset!.relative_path;
    const ch1OrigSize = fs.statSync(absPath(ch1OrigPath)).size;
    const sharedOrigSize = fs.statSync(absPath(sharedOrigPath)).size;

    // Create protected assets: chapter 1 cover + character portrait
    const coverBuf = await makeSolidImage(300, 420, { r: 25, g: 35, b: 60 });
    const ch1Cover = createProjectAsset(
      project.id,
      ch1.id,
      'reference_image',
      'ch1-cover.png',
      coverBuf
    );
    db.prepare('UPDATE chapters SET cover_asset_id = ? WHERE id = ?').run(ch1Cover.asset.id, ch1.id);

    const charPortrait = createProjectAsset(
      project.id,
      null,
      'reference_image',
      'hero.png',
      coverBuf
    );
    db.prepare(
      `INSERT INTO characters (id, project_id, name, aliases, description, reference_asset_id, created_at, updated_at)
       VALUES (?, ?, 'Hero', '[]', 'Protagonist', ?, ?, ?)`
    ).run(crypto.randomUUID(), project.id, charPortrait.asset.id, now, now);

    const populateChapterArtifacts = async (
      chapterId: string,
      pageId: string,
      tag: string,
      sampleText: string,
      fontFamily: string
    ) => {
      const cleanBuf1 = await makeSolidImage(400, 600, { r: 245, g: 245, b: 245 });
      const cleanBuf2 = await makeSolidImage(400, 600, { r: 235, g: 235, b: 235 });
      const maskBuf = await makeSolidImage(200, 300, { r: 255, g: 0, b: 0 });
      const segBuf = await makeSolidImage(120, 120, { r: 0, g: 255, b: 0 });
      const cropBuf = await makeSolidImage(100, 80, { r: 200, g: 200, b: 50 });
      const tempStitchBuf = await makeSolidImage(400, 1000, { r: 80, g: 80, b: 140 });

      const cleanApproved = createProjectAsset(
        project.id,
        chapterId,
        'edited_page',
        `${tag}-clean-approved.png`,
        cleanBuf1,
        `chapters/${chapterId}/cleaning/clean`
      );
      const cleanCandidate = createProjectAsset(
        project.id,
        chapterId,
        'edited_page',
        `${tag}-clean-candidate.png`,
        cleanBuf2,
        `chapters/${chapterId}/cleaning/clean`
      );
      const cleanVer1Id = crypto.randomUUID();
      const cleanVer2Id = crypto.randomUUID();
      db.prepare(
        `INSERT INTO page_clean_versions (
          id, project_id, chapter_id, page_id, asset_id, source_type, status, is_approved, width, height, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, 'inpainting', 'approved', 1, 400, 600, ?, ?)`
      ).run(cleanVer1Id, project.id, chapterId, pageId, cleanApproved.asset.id, now, now);
      db.prepare(
        `INSERT INTO page_clean_versions (
          id, project_id, chapter_id, page_id, asset_id, source_type, status, is_approved, width, height, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, 'inpainting', 'candidate', 0, 400, 600, ?, ?)`
      ).run(cleanVer2Id, project.id, chapterId, pageId, cleanCandidate.asset.id, now, now);

      // Cleaning mask + RF-DETR segmentation detection PNG + cache row
      const maskAsset = createProjectAsset(
        project.id,
        chapterId,
        'edited_page',
        `${tag}-mask.png`,
        maskBuf,
        `chapters/${chapterId}/cleaning/masks`,
        { kind: 'cleaning_mask' }
      );
      db.prepare(
        `INSERT INTO cleaning_masks (
          id, project_id, chapter_id, page_id, asset_id, source_type, is_active, width, height, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, 'provider_generated', 1, 400, 600, ?, ?)`
      ).run(crypto.randomUUID(), project.id, chapterId, pageId, maskAsset.asset.id, now, now);

      const segSaved = fileStorageService.saveProjectFile(
        project.id,
        'edited_page',
        `${tag}-seg.png`,
        segBuf,
        `chapters/${chapterId}/cleaning/segmentation`
      );
      db.prepare(
        `INSERT INTO cleaning_detections (
          id, project_id, chapter_id, page_id, model_id, class_id, class_name, confidence,
          x, y, width, height, included_in_mask, has_mask, mask_relative_path, mask_pixel_count, created_at, updated_at
        ) VALUES (?, ?, ?, ?, 'rfdetr', 2, 'bubble', 0.96, 20, 30, 120, 80, 1, 1, ?, 9600, ?, ?)`
      ).run(crypto.randomUUID(), project.id, chapterId, pageId, segSaved.relativePath, now, now);

      db.prepare(
        `INSERT INTO rfdetr_page_cache (
          page_id, project_id, chapter_id, source_asset_id, source_checksum, model_id,
          model_sha256, model_version, confidence_threshold, iou_threshold,
          image_width, image_height, detection_count, bubble_count, created_at, updated_at
        ) VALUES (?, ?, ?, ?, 'chk', 'rfdetr', 'sha', '1.0', 0.25, 0.45, 400, 600, 1, 1, ?, ?)`
      ).run(pageId, project.id, chapterId, `${tag}-src`, now, now);

      // OCR region crop PNG + translated text_regions
      const cropSaved = fileStorageService.saveProjectFile(
        project.id,
        'temp',
        `${tag}-crop.png`,
        cropBuf,
        `chapters/${chapterId}/ocr-crops`
      );
      const regionId = crypto.randomUUID();
      db.prepare(
        `INSERT INTO text_regions (
          id, project_id, chapter_id, page_id, reading_order, region_class, origin,
          x, y, width, height, rotation, ocr_raw_text, corrected_source_text,
          translated_text, crop_asset_path, created_at, updated_at
        ) VALUES (?, ?, ?, ?, 1, 'speech_bubble', 'ai', 10, 10, 100, 80, -2, '日本語テキスト', '日本語テキスト', ?, ?, ?, ?)`
      ).run(regionId, project.id, chapterId, pageId, sampleText, cropSaved.relativePath, now, now);

      // Legacy translation record
      const legacyTransId = crypto.randomUUID();
      db.prepare(
        `INSERT INTO translations (
          id, page_id, region_index, source_text, translated_text, notes, created_at, updated_at
        ) VALUES (?, ?, 1, '原文', ?, 'Legacy note', ?, ?)`
      ).run(legacyTransId, pageId, `${sampleText} (legacy)`, now, now);

      // Temporary stitch_for_split working canvas
      const tempStitch = createProjectAsset(
        project.id,
        chapterId,
        'reference_image',
        `${tag}-stitch.png`,
        tempStitchBuf,
        `chapters/${chapterId}/temp`,
        { generatedBy: 'stitch_for_split' }
      );

      // Editor document with custom font & 4-side padding
      const editorRec = editorDocumentService.getOrCreateForPage(project.id, chapterId, pageId);
      const customDoc = structuredClone(editorRec.document);
      assert.ok(customDoc.pageBackground, 'Editor document should include pageBackground');
      customDoc.pageBackground.activeVersion = 'original';
      customDoc.layers.push({
        id: `layer-${tag}`,
        type: 'text',
        name: `Bubble ${tag}`,
        parentId: null,
        order: customDoc.layers.length,
        visible: true,
        locked: false,
        opacity: 1,
        blendMode: 'normal',
        x: 55,
        y: 72,
        width: 220,
        height: 110,
        rotation: 0,
        scaleX: 1,
        scaleY: 1,
        text: sampleText,
        fontFamily,
        fontDisplayName: fontFamily,
        fontSize: 21,
        fontWeight: '700',
        italic: true,
        color: '#111827',
        align: 'center',
        lineHeight: 1.25,
        letterSpacing: 0.4,
        paddingTop: 14,
        paddingBottom: 18,
        paddingLeft: 12,
        paddingRight: 16,
        wordWrap: true,
      });
      editorDocumentService.saveForPage(project.id, chapterId, pageId, customDoc);

      return {
        cleanApprovedPath: cleanApproved.relativePath,
        cleanCandidatePath: cleanCandidate.relativePath,
        maskPath: maskAsset.relativePath,
        segRel: segSaved.relativePath,
        cropRel: cropSaved.relativePath,
        tempStitchPath: tempStitch.relativePath,
        regionId,
        legacyTransId,
      };
    };

    const ch1Art = await populateChapterArtifacts(
      ch1.id,
      ch1Page1.id,
      'ch1',
      'Chapter 1 translated dialogue!',
      'Anime Ace 2.0'
    );
    const ch2Art = await populateChapterArtifacts(
      ch2.id,
      ch2Page1.id,
      'ch2',
      'Chapter 2 translated dialogue!',
      'Wild Words Roman'
    );

    // =========================================================================
    // TEST 1: Accurate per-chapter storage summary + shared file detection
    // =========================================================================
    console.log('2. Verifying per-chapter storage summaries and shared-file protection...');
    const ch1Summary = projectStorageCleanupService.getChapterStorageSummary(project.id, ch1.id);
    const ch2Summary = projectStorageCleanupService.getChapterStorageSummary(project.id, ch2.id);

    assert.equal(ch1Summary.scope, 'chapter');
    assert.equal(ch1Summary.chapterId, ch1.id);
    assert.equal(ch1Summary.chapterNumber, 1);
    assert.equal(ch1Summary.preservedTranslationCount, 2);
    assert.equal(ch1Summary.preservedRegionCount, 1);
    assert.equal(ch1Summary.preservedEditorDocCount, 1);

    const ch1OrigCat = ch1Summary.categories.find((c) => c.category === 'original_images')!;
    const ch1CleanCat = ch1Summary.categories.find((c) => c.category === 'clean_versions')!;
    const ch1MaskCat = ch1Summary.categories.find((c) => c.category === 'masks_and_segmentation')!;
    const ch1TempCat = ch1Summary.categories.find((c) => c.category === 'temporary_generated')!;

    assert.equal(ch1OrigCat.fileCount, 2, 'Ch1 should track 2 original files (1 unique + 1 shared)');
    assert.equal(ch1OrigCat.sharedSkippedCount, 1, 'Ch1 shared original must be marked protected');
    assert.equal(
      ch1OrigCat.estimatedFreedBytes,
      ch1OrigSize,
      'Ch1 estimatedFreedBytes should exclude the shared file referenced by Ch2'
    );
    assert.equal(
      ch1OrigCat.totalBytes,
      ch1OrigSize + sharedOrigSize,
      'Ch1 totalBytes should include all files belonging to Ch1'
    );
    assert.equal(ch1CleanCat.fileCount, 2, 'Ch1 should have 2 clean versions');
    assert.equal(ch1MaskCat.fileCount, 2, 'Ch1 should have 1 mask + 1 segmentation PNG');
    assert.equal(ch1TempCat.fileCount, 2, 'Ch1 should have 1 OCR crop + 1 temp stitch canvas');

    const ch2OrigCat = ch2Summary.categories.find((c) => c.category === 'original_images')!;
    assert.equal(ch2OrigCat.fileCount, 2, 'Ch2 tracks its own original + shared original');
    assert.equal(ch2OrigCat.sharedSkippedCount, 1, 'Ch2 also recognizes shared original as protected');

    // =========================================================================
    // TEST 2: Cross-project ownership enforcement & explicit confirmation guard
    // =========================================================================
    console.log('3. Verifying cross-project ownership enforcement and confirmation requirement...');
    assert.throws(
      () => projectStorageCleanupService.getChapterStorageSummary(otherProject.id, ch1.id),
      (err: unknown) => err instanceof AppError && err.statusCode === 404 && err.code === 'CHAPTER_NOT_FOUND'
    );
    assert.throws(
      () =>
        projectStorageCleanupService.cleanupChapterStorage(
          otherProject.id,
          ch1.id,
          ['original_images'],
          true
        ),
      (err: unknown) => err instanceof AppError && err.statusCode === 404 && err.code === 'CHAPTER_NOT_FOUND'
    );
    assert.throws(
      () =>
        projectStorageCleanupService.cleanupChapterStorage(
          project.id,
          ch1.id,
          ['original_images'],
          false
        ),
      (err: unknown) =>
        err instanceof AppError && err.statusCode === 400 && err.code === 'CLEANUP_CONFIRMATION_REQUIRED'
    );
    assert.ok(fs.existsSync(absPath(ch1OrigPath)), 'Unconfirmed cleanup must not delete any files');

    // =========================================================================
    // TEST 3: Independent per-chapter category deletion (Chapter 1 ONLY)
    // =========================================================================
    console.log('4. Testing independent category cleanup on Chapter 1 (masks_and_segmentation)...');
    const maskRes = projectStorageCleanupService.cleanupChapterStorage(
      project.id,
      ch1.id,
      ['masks_and_segmentation'],
      true
    );
    assert.equal(maskRes.scope, 'chapter');
    assert.equal(maskRes.chapterId, ch1.id);
    assert.equal(maskRes.deletedFilesCount, 2);
    assert.ok(!fs.existsSync(absPath(ch1Art.maskPath)), 'Ch1 mask deleted');
    assert.ok(!fs.existsSync(absPath(ch1Art.segRel)), 'Ch1 seg PNG deleted');
    assert.equal(
      (db.prepare('SELECT COUNT(*) as c FROM rfdetr_page_cache WHERE chapter_id = ?').get(ch1.id) as { c: number }).c,
      0,
      'Ch1 RF-DETR cache cleared'
    );
    // Chapter 1 other categories untouched
    assert.ok(fs.existsSync(absPath(ch1OrigPath)), 'Ch1 original still exists');
    assert.ok(fs.existsSync(absPath(ch1Art.cleanApprovedPath)), 'Ch1 clean still exists');
    assert.ok(fs.existsSync(absPath(ch1Art.cropRel)), 'Ch1 crop still exists');
    // Chapter 2 completely untouched
    assert.ok(fs.existsSync(absPath(ch2Art.maskPath)), 'Ch2 mask MUST remain untouched');
    assert.ok(fs.existsSync(absPath(ch2Art.segRel)), 'Ch2 seg PNG MUST remain untouched');
    assert.equal(
      (db.prepare('SELECT COUNT(*) as c FROM rfdetr_page_cache WHERE chapter_id = ?').get(ch2.id) as { c: number }).c,
      1,
      'Ch2 RF-DETR cache MUST remain untouched'
    );

    console.log('5. Testing temporary_generated cleanup on Chapter 1...');
    const tempRes = projectStorageCleanupService.cleanupChapterStorage(
      project.id,
      ch1.id,
      ['temporary_generated'],
      true
    );
    assert.equal(tempRes.deletedFilesCount, 2);
    assert.ok(!fs.existsSync(absPath(ch1Art.cropRel)), 'Ch1 OCR crop deleted');
    assert.ok(!fs.existsSync(absPath(ch1Art.tempStitchPath)), 'Ch1 temp stitch deleted');
    const ch1RegionAfterTemp = db
      .prepare('SELECT crop_asset_path, ocr_raw_text, translated_text FROM text_regions WHERE id = ?')
      .get(ch1Art.regionId) as {
      crop_asset_path: string | null;
      ocr_raw_text: string;
      translated_text: string;
    };
    assert.equal(ch1RegionAfterTemp.crop_asset_path, null);
    assert.equal(ch1RegionAfterTemp.ocr_raw_text, '日本語テキスト');
    assert.equal(ch1RegionAfterTemp.translated_text, 'Chapter 1 translated dialogue!');
    // Chapter 2 temp files untouched
    assert.ok(fs.existsSync(absPath(ch2Art.cropRel)), 'Ch2 OCR crop MUST remain untouched');
    assert.ok(fs.existsSync(absPath(ch2Art.tempStitchPath)), 'Ch2 temp stitch MUST remain untouched');

    console.log('6. Testing original_images cleanup on Chapter 1 (preserving shared asset & Ch2)...');
    const origRes = projectStorageCleanupService.cleanupChapterStorage(
      project.id,
      ch1.id,
      ['original_images'],
      true
    );
    assert.equal(origRes.deletedFilesCount, 1, 'Only unshared Ch1 original deleted');
    assert.equal(origRes.skippedSharedFilesCount, 1, 'Shared file with Ch2 safely skipped');
    assert.ok(!fs.existsSync(absPath(ch1OrigPath)), 'Unshared Ch1 original deleted from disk');
    assert.ok(fs.existsSync(absPath(sharedOrigPath)), 'Shared file MUST remain on disk for Ch2');
    assert.ok(fs.existsSync(absPath(ch2OrigPath)), 'Ch2 original MUST remain untouched');
    assert.ok(fs.existsSync(absPath(ch1Cover.relativePath)), 'Ch1 cover MUST be preserved');
    assert.ok(fs.existsSync(absPath(charPortrait.relativePath)), 'Character portrait MUST be preserved');

    // Verify Chapter 1 editor document fell back from 'original' to 'clean' and preserved 4-side padding
    const ch1DocAfterOrig = editorDocumentService.getOrCreateForPage(project.id, ch1.id, ch1Page1.id).document;
    assert.equal(ch1DocAfterOrig.pageBackground?.activeVersion, 'clean');
    const ch1TextLayers = ch1DocAfterOrig.layers.filter((l) => l.type === 'text');
    assert.equal(ch1TextLayers.length, 1);
    const ch1Layer = ch1TextLayers[0];
    if (ch1Layer.type === 'text') {
      assert.equal(ch1Layer.text, 'Chapter 1 translated dialogue!');
      assert.equal(ch1Layer.fontFamily, 'Anime Ace 2.0');
      assert.equal(ch1Layer.paddingTop, 14);
      assert.equal(ch1Layer.paddingBottom, 18);
      assert.equal(ch1Layer.paddingLeft, 12);
      assert.equal(ch1Layer.paddingRight, 16);
    }

    console.log('7. Testing clean_versions cleanup on Chapter 1...');
    const cleanRes = projectStorageCleanupService.cleanupChapterStorage(
      project.id,
      ch1.id,
      ['clean_versions'],
      true
    );
    assert.equal(cleanRes.deletedFilesCount, 2);
    assert.ok(!fs.existsSync(absPath(ch1Art.cleanApprovedPath)), 'Ch1 approved clean deleted');
    assert.ok(!fs.existsSync(absPath(ch1Art.cleanCandidatePath)), 'Ch1 candidate clean deleted');
    assert.equal(cleanRes.updatedSummary.totalOccupiedBytes, 0, 'Ch1 heavy storage now 0 B');
    assert.equal(cleanRes.updatedSummary.totalTrackedFiles, 0, 'Ch1 tracked heavy files now 0');

    // Verify Chapter 1 remains fully accessible with all translated work preserved
    const ch1DetailAfter = chapterService.getChapterDetail(project.id, ch1.id);
    assert.equal(ch1DetailAfter.pages.length, 2, 'Ch1 page records remain accessible');
    assert.equal(ch1DetailAfter.pages[0].original_asset_id, null);
    assert.equal(
      (
        db
          .prepare('SELECT COUNT(*) as c FROM page_clean_versions WHERE chapter_id = ?')
          .get(ch1.id) as { c: number }
      ).c,
      0,
      'All Ch1 clean versions removed'
    );

    const ch1LegacyAfter = db
      .prepare('SELECT translated_text FROM translations WHERE id = ?')
      .get(ch1Art.legacyTransId) as { translated_text: string };
    assert.equal(ch1LegacyAfter.translated_text, 'Chapter 1 translated dialogue! (legacy)');

    // Verify Chapter 2 is STILL 100% intact across ALL 4 categories!
    const ch2SummaryAfterCh1 = projectStorageCleanupService.getChapterStorageSummary(project.id, ch2.id);
    assert.equal(
      ch2SummaryAfterCh1.categories.find((c) => c.category === 'original_images')!.fileCount,
      2,
      'Ch2 still owns both its original and the previously-shared asset'
    );
    assert.equal(
      ch2SummaryAfterCh1.categories.find((c) => c.category === 'original_images')!.sharedSkippedCount,
      0,
      'Previously-shared asset is now exclusively referenced by Ch2'
    );
    assert.equal(
      ch2SummaryAfterCh1.categories.find((c) => c.category === 'clean_versions')!.fileCount,
      2
    );
    assert.equal(
      ch2SummaryAfterCh1.categories.find((c) => c.category === 'masks_and_segmentation')!.fileCount,
      2
    );
    assert.equal(
      ch2SummaryAfterCh1.categories.find((c) => c.category === 'temporary_generated')!.fileCount,
      2
    );
    assert.ok(fs.existsSync(absPath(ch2OrigPath)));
    assert.ok(fs.existsSync(absPath(sharedOrigPath)));
    assert.ok(fs.existsSync(absPath(ch2Art.cleanApprovedPath)));
    assert.ok(fs.existsSync(absPath(ch2Art.cleanCandidatePath)));
    assert.ok(fs.existsSync(absPath(ch2Art.maskPath)));
    assert.ok(fs.existsSync(absPath(ch2Art.segRel)));
    assert.ok(fs.existsSync(absPath(ch2Art.cropRel)));
    assert.ok(fs.existsSync(absPath(ch2Art.tempStitchPath)));

    // =========================================================================
    // TEST 4: Global Project Storage Cleanup still works seamlessly afterwards
    // =========================================================================
    console.log('8. Verifying Global Project Storage Cleanup continues to work side by side...');
    const globalSummaryBefore = projectStorageCleanupService.getProjectStorageSummary(project.id);
    assert.equal(globalSummaryBefore.totalTrackedFiles, 8, 'Global summary reflects all 8 remaining files in Ch2');

    const globalRes = projectStorageCleanupService.cleanupProjectStorage(
      project.id,
      ['original_images', 'clean_versions', 'masks_and_segmentation', 'temporary_generated'],
      true
    );
    assert.equal(globalRes.deletedFilesCount, 8, 'Global cleanup removes all 8 remaining Ch2 heavy files');
    assert.equal(globalRes.updatedSummary.totalOccupiedBytes, 0);
    assert.ok(!fs.existsSync(absPath(ch2OrigPath)));
    assert.ok(!fs.existsSync(absPath(sharedOrigPath)));
    assert.ok(!fs.existsSync(absPath(ch2Art.cleanApprovedPath)));
    assert.ok(!fs.existsSync(absPath(ch2Art.maskPath)));
    assert.ok(!fs.existsSync(absPath(ch2Art.cropRel)));

    // Verify protected assets & Chapter 2 translated work survive Global Cleanup too
    assert.ok(fs.existsSync(absPath(ch1Cover.relativePath)), 'Ch1 cover survives global cleanup');
    assert.ok(fs.existsSync(absPath(charPortrait.relativePath)), 'Character portrait survives global cleanup');

    const ch2DocAfterGlobal = editorDocumentService.getOrCreateForPage(project.id, ch2.id, ch2Page1.id).document;
    const ch2TextLayers = ch2DocAfterGlobal.layers.filter((l) => l.type === 'text');
    assert.equal(ch2TextLayers.length, 1);
    const ch2Layer = ch2TextLayers[0];
    if (ch2Layer.type === 'text') {
      assert.equal(ch2Layer.text, 'Chapter 2 translated dialogue!');
      assert.equal(ch2Layer.fontFamily, 'Wild Words Roman');
      assert.equal(ch2Layer.paddingTop, 14);
      assert.equal(ch2Layer.paddingBottom, 18);
      assert.equal(ch2Layer.paddingLeft, 12);
      assert.equal(ch2Layer.paddingRight, 16);
    }

    console.log('ALL PER-CHAPTER & GLOBAL STORAGE CLEANUP CHECKS PASSED!');
  } finally {
    closeDatabase();
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('VERIFICATION FAILED:', err);
  process.exit(1);
});
