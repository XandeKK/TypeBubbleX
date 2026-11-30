import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import JSZip from 'jszip';
import sharp from 'sharp';
import {
  addSplitCutLine,
  computeSplitSegments,
  generateAutomaticCuts,
  moveSplitCutLine,
} from '../../shared/utils/splitCuts.ts';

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
  if (format === 'jpeg') return base.jpeg({ quality: 95 }).toBuffer();
  if (format === 'webp') return base.webp({ quality: 95 }).toBuffer();
  return base.png().toBuffer();
}

async function makeTallWebtoonStrip(width: number, height: number): Promise<Buffer> {
  // Build vertical gradient/banded strip cleanly in raw RGBA so exact Y pixel boundaries can be verified
  const channels = 4;
  const raw = Buffer.alloc(width * height * channels);
  for (let y = 0; y < height; y++) {
    const band = Math.floor(y / 1000);
    const r = (band * 37 + 40) % 255;
    const g = (band * 73 + 80) % 255;
    const b = Math.min(255, Math.floor((y / height) * 255));
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * channels;
      raw[idx] = r;
      raw[idx + 1] = g;
      raw[idx + 2] = b;
      raw[idx + 3] = 255;
    }
  }
  return sharp(raw, { raw: { width, height, channels: 4 } }).png({ compressionLevel: 4 }).toBuffer();
}

async function main() {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'tbx-phase6-test-'));
  process.env.TYPEBUBBLEX_DATA_DIR = tempRoot;

  const { closeDatabase, getDatabase } = await import('../db/connection.ts');
  const { runMigrations } = await import('../db/migrator.ts');
  const { fileStorageService } = await import('../services/fileStorageService.ts');
  const { projectService } = await import('../services/projectService.ts');
  const { chapterService } = await import('../services/chapterService.ts');
  const { editorDocumentService } = await import('../services/editorDocumentService.ts');
  const { imageWorkflowService } = await import('../services/imageWorkflowService.ts');
  const { exportService } = await import('../services/exportService.ts');
  const { backupService } = await import('../services/backupService.ts');
  const { env } = await import('../config/env.ts');

  try {
    console.log('1. Initializing database & running Phase 6 migrations 009 & 010...');
    fileStorageService.initializeStorage();
    const db = getDatabase();
    const mig = runMigrations();
    assert.ok(mig.totalApplied >= 9, `Expected >=9 migrations, got ${mig.totalApplied}`);
    assert.ok(mig.appliedVersions.includes(9), 'Expected migration 009 to be applied');
    assert.ok(mig.appliedVersions.includes(10), 'Expected migration 010 to be applied');
    const tables = db
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('long_page_splits', 'page_merges')")
      .all() as Array<{ name: string }>;
    assert.equal(tables.length, 2, 'Phase 6 tables long_page_splits and page_merges must exist.');
    const splitCols = db.prepare('PRAGMA table_info(long_page_splits)').all() as Array<{ name: string }>;
    const splitColNames = new Set(splitCols.map((c) => c.name));
    assert.ok(splitColNames.has('operation_mode'));
    assert.ok(splitColNames.has('source_page_ids_json'));
    assert.ok(splitColNames.has('stitch_config_json'));
    assert.ok(splitColNames.has('placement_mode'));

    // Setup project + chapter
    const project = projectService.createProject({
      title: 'Webtoon Test Series',
      format: 'webtoon',
      source_language: 'ko',
      target_language: 'en',
      reading_direction: 'vertical',
    });
    const chapter = chapterService.createChapter(project.id, {
      chapter_number: 1,
      title: 'Episode 1',
    });

    console.log('2. Testing multi-format Image Import, natural sort, duplicates, & manual reorder...');
    const png10 = await makeSolidImage(600, 800, { r: 220, g: 30, b: 30 }, 'png');
    const jpg2 = await makeSolidImage(600, 800, { r: 30, g: 220, b: 30 }, 'jpeg');
    const webp1 = await makeSolidImage(700, 900, { r: 30, g: 30, b: 220 }, 'webp');

    const imported = await chapterService.importPages(project.id, chapter.id, [
      { originalname: 'page_10.png', mimetype: 'image/png', buffer: png10 },
      { originalname: 'page_2.jpg', mimetype: 'image/jpeg', buffer: jpg2 },
      { originalname: 'page_1.webp', mimetype: 'image/webp', buffer: webp1 },
    ]);
    assert.equal(imported.length, 3);
    assert.equal(imported[0].original_asset?.file_name, 'page_1.webp');
    assert.equal(imported[1].original_asset?.file_name, 'page_2.jpg');
    assert.equal(imported[2].original_asset?.file_name, 'page_10.png');

    // Verify zero unnecessary recompression (exact byte equality on disk)
    const p1Abs = fileStorageService.resolveSafePath(env.storageDir, imported[0].original_asset!.relative_path);
    assert.ok(fs.readFileSync(p1Abs).equals(webp1), 'Imported WebP must preserve exact original bytes');
    const p2Abs = fileStorageService.resolveSafePath(env.storageDir, imported[1].original_asset!.relative_path);
    assert.ok(fs.readFileSync(p2Abs).equals(jpg2), 'Imported JPEG must preserve exact original bytes');

    // Duplicate detection check (SHA-256)
    const jpgHash = crypto.createHash('sha256').update(jpg2).digest('hex');
    const dupCheck = chapterService.checkImportDuplicates(project.id, chapter.id, [
      { clientId: 'c1', fileName: 'renamed-copy.jpg', sizeBytes: jpg2.length, checksumSha256: jpgHash },
      { clientId: 'c2', fileName: 'unique.png', sizeBytes: 1234, checksumSha256: 'deadbeef' },
    ]);
    assert.equal(dupCheck[0].isDuplicateInChapter, true);
    assert.equal(dupCheck[0].matchedPageNumber, 2);
    assert.equal(dupCheck[1].isDuplicateInChapter, false);

    // Manual page reordering
    const reordered = chapterService.reorderPages(project.id, chapter.id, [
      imported[2].id,
      imported[0].id,
      imported[1].id,
    ]);
    assert.equal(reordered[0].id, imported[2].id);
    assert.equal(reordered[0].page_number, 1);
    assert.equal(reordered[2].page_number, 3);

    console.log('3. Testing Page Merging (horizontal & vertical, spacing, alignment, scaling, crop)...');
    const mergePreviewVert = await imageWorkflowService.previewMerge(project.id, chapter.id, {
      pageIds: [reordered[0].id, reordered[1].id], // 600x800 + 700x900
      direction: 'vertical',
      spacing: 20,
      alignment: 'center',
      scaling: 'fit_max',
      backgroundColor: '#000000',
      outputFormat: 'png',
    });
    // 600x800 scaled to width 700 -> height 933; 933 + 20 + 900 = 1853
    assert.equal(mergePreviewVert.width, 700);
    assert.equal(mergePreviewVert.height, 1853);
    assert.ok(mergePreviewVert.previewDataUrl.startsWith('data:image/png;base64,'));

    const mergeExecHoriz = await imageWorkflowService.executeMerge(project.id, chapter.id, {
      pageIds: [reordered[0].id, reordered[2].id], // 600x800 + 600x800
      direction: 'horizontal',
      spacing: 40,
      alignment: 'center',
      scaling: 'none',
      backgroundColor: '#112233',
      crop: { x: 10, y: 10, width: 1200, height: 780 },
      outputFormat: 'png',
      addAsChapterPage: true,
      fileName: 'double-spread',
    });
    assert.equal(mergeExecHoriz.merge.width, 1200);
    assert.equal(mergeExecHoriz.merge.height, 780);
    assert.equal(mergeExecHoriz.pages.length, 4);
    // Original source pages still exist untouched
    assert.ok(fs.existsSync(p1Abs) && fs.existsSync(p2Abs));

    console.log('4. Testing Long Page Splitter on 800x12000 tall webtoon strip...');
    const tallStrip = await makeTallWebtoonStrip(800, 12000);
    const splitDraft = await imageWorkflowService.createSplitFromUpload(
      project.id,
      chapter.id,
      {
        originalname: 'webtoon-ep1-long.png',
        mimetype: 'image/png',
        buffer: tallStrip,
      },
      {
        name: 'Ep1 Strip',
        target_page_height: 3500,
        final_page_height: 1500,
        adaptive_spacing: true,
      }
    );
    assert.equal(splitDraft.image_width, 800);
    assert.equal(splitDraft.image_height, 12000);
    // With height=12000, finalPageHeight=1500 -> remaining 10500 / 3500 = 3 segments + 1 final 1500 => cuts at [3500, 7000, 10500]
    assert.deepEqual(
      splitDraft.cuts.map((c) => c.y),
      [3500, 7000, 10500]
    );

    // Test adaptive spacing + locked cut protection
    const cutsWithLock = splitDraft.cuts.map((c, idx) =>
      idx === 2 ? { ...c, locked: true } : c
    );
    // Moving cut[0] from 3500 -> 3600 with target=3500 & adaptive=true updates ONLY cut[1] to 7100, leaving locked cut[2] untouched at 10500
    const afterAdaptiveMove = moveSplitCutLine(cutsWithLock, cutsWithLock[0].id, 3600, 12000, 3500, true);
    assert.deepEqual(
      afterAdaptiveMove.map((c) => c.y),
      [3600, 7100, 10500]
    );

    // Test add/remove cuts & custom segment ordering
    const { cuts: withAddedCut } = addSplitCutLine(afterAdaptiveMove, 1800, 12000);
    assert.equal(withAddedCut.length, 4);
    const updatedDraft = imageWorkflowService.updateSplit(project.id, chapter.id, splitDraft.id, {
      cuts: afterAdaptiveMove,
      segment_order: [0, 2, 1, 3],
    });
    assert.deepEqual(updatedDraft.segment_order, [0, 2, 1, 3]);

    // Test streaming preview slices (overview, band slice, cut inspection, segment preview)
    const overview = await imageWorkflowService.getSplitOverviewImage(project.id, chapter.id, splitDraft.id, 160);
    assert.ok(overview.buffer.length > 200);
    const slice = await imageWorkflowService.getSplitWorkspaceSlice(project.id, chapter.id, splitDraft.id, {
      top: 3000,
      height: 1200,
      maxWidth: 800,
    });
    assert.equal(slice.top, 3000);
    assert.equal(slice.height, 1200);
    const inspect = await imageWorkflowService.getCutInspectionSlice(project.id, chapter.id, splitDraft.id, {
      y: 3600,
      radius: 200,
    });
    assert.equal(inspect.cutY, 3600);
    assert.equal(inspect.extractTop, 3400);
    assert.equal(inspect.extractHeight, 400);

    // Execute full-res split and verify zero gaps, zero overlaps, and exact source preservation
    const splitExec = await imageWorkflowService.executeSplit(project.id, chapter.id, splitDraft.id, {
      cuts: afterAdaptiveMove,
      segment_order: [0, 1, 2, 3],
      target_page_height: 3500,
      final_page_height: 1500,
      adaptive_spacing: true,
    });
    assert.equal(splitExec.createdPages.length, 4);
    const expectedHeights = [3600, 3500, 3400, 1500];
    assert.equal(
      expectedHeights.reduce((a, b) => a + b, 0),
      12000
    );
    for (let i = 0; i < splitExec.createdPages.length; i++) {
      const created = splitExec.createdPages[i];
      const abs = fileStorageService.resolveSafePath(env.storageDir, created.original_asset!.relative_path);
      const m = await sharp(abs).metadata();
      assert.equal(m.width, 800);
      assert.equal(m.height, expectedHeights[i]);
    }
    // Original tall strip untouched on disk
    const sourceAssetRow = db
      .prepare('SELECT relative_path FROM project_assets WHERE id = ?')
      .get(splitDraft.source_asset_id) as { relative_path: string };
    const origSource = fileStorageService.resolveSafePath(env.storageDir, sourceAssetRow.relative_path);
    const sourceMeta = await sharp(origSource).metadata();
    assert.equal(sourceMeta.height, 12000);

    console.log('5. Testing Export rendering across PNG, JPEG, WebP, custom dimensions, & saving...');
    const targetSplitPage = splitExec.createdPages[0];
    const exportWebp = await exportService.renderRawPageAsset({
      projectId: project.id,
      chapterId: chapter.id,
      pageId: targetSplitPage.id,
      format: 'webp',
      quality: 85,
      targetWidth: 400,
      targetHeight: 1800,
    });
    const exportWebpMeta = await sharp(exportWebp.buffer).metadata();
    assert.equal(exportWebpMeta.format, 'webp');
    assert.equal(exportWebpMeta.width, 400);
    assert.equal(exportWebpMeta.height, 1800);

    const exportJpg = await exportService.renderRawPageAsset({
      projectId: project.id,
      chapterId: chapter.id,
      pageId: targetSplitPage.id,
      format: 'jpeg',
      quality: 90,
      backgroundColor: '#FFFFFF',
    });
    const exportJpgMeta = await sharp(exportJpg.buffer).metadata();
    assert.equal(exportJpgMeta.format, 'jpeg');
    assert.equal(exportJpgMeta.width, 800);
    assert.equal(exportJpgMeta.height, 3600);

    const savedExport = await exportService.saveRenderedPageExport({
      projectId: project.id,
      chapterId: chapter.id,
      pageId: targetSplitPage.id,
      file: { originalname: exportJpg.fileName, mimetype: 'image/jpeg', buffer: exportJpg.buffer },
      outputSubfolder: 'release-v1',
      format: 'jpeg',
    });
    assert.ok(savedExport.relativePath.includes('release-v1'));
    assert.ok(
      fs.existsSync(fileStorageService.resolveSafePath(env.storageDir, savedExport.relativePath))
    );

    // Ensure editor document exists before backup so assetId remapping is tested!
    editorDocumentService.getOrCreateForPage(project.id, chapter.id, targetSplitPage.id);

    console.log('6. Testing Complete Backup Archive (.zip), Validation, Tamper Rejection, & Conflict-Safe Restore...');
    const projectZip = await backupService.createProjectArchiveBackup(project.id, 'phase6-verify');
    const zipAbsPath = backupService.resolveArchivePath(projectZip.fileName);
    const validReport = await backupService.validateBackupArchive(zipAbsPath, projectZip.fileName);
    assert.equal(validReport.valid, true, `Expected valid backup, got errors: ${JSON.stringify(validReport)}`);
    assert.equal(validReport.databaseIntegrity, 'ok');
    assert.equal(validReport.relationshipErrors.length, 0);
    assert.equal(validReport.checksumErrors.length, 0);
    assert.equal(validReport.conflict.exists, true);
    assert.equal(validReport.counts.longPageSplits, 1);
    assert.equal(validReport.counts.pageMerges, 1);

    // Tamper test: corrupt project-data.json inside a temporary copy of the zip and ensure validation rejects it
    const tamperedZipPath = path.join(tempRoot, 'tampered.zip');
    const origZip = await JSZip.loadAsync(fs.readFileSync(zipAbsPath));
    origZip.file('project-data.json', '{"corrupted":true}');
    fs.writeFileSync(tamperedZipPath, await origZip.generateAsync({ type: 'nodebuffer' }));
    const tamperedReport = await backupService.validateBackupArchive(tamperedZipPath);
    assert.equal(tamperedReport.valid, false, 'Tampered backup archive must fail validation.');
    assert.ok(tamperedReport.checksumErrors.length > 0, 'Checksum mismatch must be reported.');
    await assert.rejects(
      () => backupService.restoreBackupArchive({ archivePath: tamperedZipPath, conflictMode: 'restore_as_copy' }),
      /failed validation/i
    );

    // Conflict safety: restoring existing project without conflictMode must fail with 409
    await assert.rejects(
      () => backupService.restoreBackupArchive({ archivePath: zipAbsPath }),
      /already exists/i
    );

    // Restore as Copy -> verify new project has remapped IDs, intact files, splits, merges, and editor docs
    const copiedRestore = await backupService.restoreBackupArchive({
      archivePath: zipAbsPath,
      conflictMode: 'restore_as_copy',
    });
    assert.equal(copiedRestore.restoredScope, 'project');
    assert.notEqual(copiedRestore.restoredProjectId, project.id);
    assert.equal(copiedRestore.databaseIntegrity, 'ok');

    const restoredProjectDetail = projectService.getProjectById(copiedRestore.restoredProjectId!);
    assert.equal(restoredProjectDetail.chapters.length, 1);
    const restoredChapId = restoredProjectDetail.chapters[0].id;
    const restoredSplits = imageWorkflowService.listSplits(copiedRestore.restoredProjectId!, restoredChapId);
    assert.equal(restoredSplits.length, 1);
    assert.notEqual(restoredSplits[0].source_asset_id, splitDraft.source_asset_id);

    const restoredChapterDetail = chapterService.getChapterDetail(copiedRestore.restoredProjectId!, restoredChapId);
    assert.equal(restoredChapterDetail.pages.length, 8);
    // Verify restored editor document references the remapped asset ID, NOT the original project's asset ID
    const restoredSplitPage = restoredChapterDetail.pages.find((p) => p.height === 3600);
    assert.ok(restoredSplitPage);
    const restoredEditorDoc = editorDocumentService.getOrCreateForPage(
      copiedRestore.restoredProjectId!,
      restoredChapId,
      restoredSplitPage.id
    );
    assert.ok(
      restoredEditorDoc.document.pageBackground,
      'Restored editor document must include structurally locked pageBackground.'
    );
    assert.equal(
      restoredEditorDoc.document.pageBackground.originalAssetId,
      restoredSplitPage.original_asset_id
    );
    assert.equal(
      restoredEditorDoc.document.layers.some((l: { type: string }) => l.type === 'image'),
      false,
      'Base page image must be stored in structurally locked pageBackground, not editable layers.'
    );

    // Full workspace archive backup + restore test
    const wsZip = await backupService.createFullArchiveBackup('full-ws');
    const wsAbs = backupService.resolveArchivePath(wsZip.fileName);
    const wsReport = await backupService.validateBackupArchive(wsAbs, wsZip.fileName);
    assert.equal(wsReport.valid, true);
    assert.equal(wsReport.scope, 'full_workspace');
    assert.equal(wsReport.counts.projects, 2);

    const wsRestore = await backupService.restoreBackupArchive({
      archivePath: wsAbs,
      conflictMode: 'overwrite',
    });
    assert.equal(wsRestore.restoredScope, 'full_workspace');
    assert.equal(wsRestore.databaseIntegrity, 'ok');

    console.log('7. Testing Two-Stage Multi-Page Stitch -> Split, Placement Modes, & Non-Destructive Asset Recovery...');
    const stitchProject = projectService.createProject({
      title: 'Stitch & Split Series',
      format: 'webtoon',
      source_language: 'ko',
      target_language: 'en',
      reading_direction: 'vertical',
    });
    const stitchChap = chapterService.createChapter(stitchProject.id, {
      chapter_number: 1,
      title: 'Stitch Episode',
    });
    const st1 = await makeSolidImage(600, 900, { r: 210, g: 50, b: 50 }, 'png');
    const st2 = await makeSolidImage(720, 1100, { r: 50, g: 210, b: 50 }, 'png');
    const st3 = await makeSolidImage(500, 1000, { r: 50, g: 50, b: 210 }, 'png');
    const stPages = await chapterService.importPages(stitchProject.id, stitchChap.id, [
      { originalname: 's1.png', mimetype: 'image/png', buffer: st1 },
      { originalname: 's2.png', mimetype: 'image/png', buffer: st2 },
      { originalname: 's3.png', mimetype: 'image/png', buffer: st3 },
    ]);
    assert.equal(stPages.length, 3);
    const stAssetIds = stPages.map((p) => p.original_asset_id!);

    // 7a. Stitch with native_max (no stretching!) + spacing + right alignment + custom order [st2, st1]
    const stitchSplit = await imageWorkflowService.stitchPagesAndCreateSplit(
      stitchProject.id,
      stitchChap.id,
      {
        pageIds: [stPages[1].id, stPages[0].id],
        spacing: 25,
        alignment: 'right',
        widthPolicy: 'native_max',
        backgroundColor: '#101010',
        target_page_height: 1000,
      }
    );
    assert.equal(stitchSplit.operation_mode, 'stitch_and_split');
    assert.deepEqual(stitchSplit.source_page_ids, [stPages[1].id, stPages[0].id]);
    // native_max keeps 720 max width and 1100 + 25 + 900 = 2025 total height
    assert.equal(stitchSplit.image_width, 720);
    assert.equal(stitchSplit.image_height, 2025);
    const stitchSources = (stitchSplit.metadata.stitchSources ?? []) as Array<{
      page_id: string;
      asset_id: string;
      orig_width: number;
      scaled_width: number;
      x_offset: number;
      y_offset: number;
    }>;
    assert.equal(stitchSources.length, 2);
    assert.equal(stitchSources[0].orig_width, 720);
    assert.equal(stitchSources[1].orig_width, 600);
    assert.equal(stitchSources[1].scaled_width, 600, 'native_max must never stretch narrower page');
    assert.equal(stitchSources[1].x_offset, 120, 'right alignment offset = 720 - 600');
    assert.equal(stitchSources[1].y_offset, 1125, 'second page starts after 1100 + 25 spacing');

    // Temporary stitched image must be reference_image (not an active chapter page and excluded from chapter page list)
    const dbActive = getDatabase();
    const stitchAssetRow = dbActive
      .prepare('SELECT asset_type, metadata_json, relative_path FROM project_assets WHERE id = ?')
      .get(stitchSplit.source_asset_id) as {
      asset_type: string;
      metadata_json: string;
      relative_path: string;
    };
    assert.equal(stitchAssetRow.asset_type, 'reference_image');
    assert.ok(JSON.parse(stitchAssetRow.metadata_json).generatedBy === 'stitch_for_split');
    assert.equal(chapterService.getChapterDetail(stitchProject.id, stitchChap.id).pages.length, 3);

    // 7b. Re-stitch with all 3 pages & fit_max -> verifies old temp asset cleanup & updated stitched height
    const restitched = await imageWorkflowService.restitchSplit(
      stitchProject.id,
      stitchChap.id,
      stitchSplit.id,
      {
        pageIds: [stPages[0].id, stPages[1].id, stPages[2].id],
        spacing: 0,
        alignment: 'center',
        widthPolicy: 'fit_max',
        target_page_height: 1500,
      }
    );
    assert.notEqual(restitched.source_asset_id, stitchSplit.source_asset_id);
    assert.equal(
      dbActive.prepare('SELECT id FROM project_assets WHERE id = ?').get(stitchSplit.source_asset_id),
      undefined,
      'Previous temporary stitched strip should be cleaned up on restitch'
    );
    assert.equal(restitched.image_width, 720);
    // Expected fit_max height: s1 (600->720 => 1080) + s2 (1100) + s3 (500->720 => 1440) = 3620
    assert.equal(restitched.image_height, 3620);

    // 7c. Execute split with placementMode='replace_selected' on [stPages[0], stPages[1]] first via restitch of 2 pages, leaving stPages[2] at end
    const twoPageStitch = await imageWorkflowService.stitchPagesAndCreateSplit(
      stitchProject.id,
      stitchChap.id,
      {
        pageIds: [stPages[0].id, stPages[1].id],
        spacing: 0,
        alignment: 'center',
        widthPolicy: 'native_max',
        target_page_height: 1000,
      }
    );
    assert.equal(twoPageStitch.image_height, 2000);
    const execStitchReplace = await imageWorkflowService.executeSplit(
      stitchProject.id,
      stitchChap.id,
      twoPageStitch.id,
      {
        cuts: generateAutomaticCuts(2000, 1000, null), // cut at 1000 -> 2 segments of 1000
        placementMode: 'replace_selected',
      }
    );
    assert.equal(execStitchReplace.createdPages.length, 2);
    // Chapter originally had 3 pages (P1, P2, P3); replacing P1 & P2 with 2 split pages leaves [New1, New2, OldP3] => total 3
    assert.equal(execStitchReplace.allChapterPages.length, 3);
    assert.equal(execStitchReplace.allChapterPages[0].id, execStitchReplace.createdPages[0].id);
    assert.equal(execStitchReplace.allChapterPages[1].id, execStitchReplace.createdPages[1].id);
    assert.equal(execStitchReplace.allChapterPages[2].id, stPages[2].id);
    assert.deepEqual(
      execStitchReplace.allChapterPages.map((p) => p.page_number),
      [1, 2, 3]
    );

    // Non-destructive check: replaced original assets s1.png and s2.png MUST still exist in project_assets & on disk & be recoverable!
    const recoverableAfterReplace = chapterService.listRecoverableAssets(stitchProject.id, stitchChap.id);
    const recoverableIds = new Set(recoverableAfterReplace.map((a) => a.id));
    assert.ok(recoverableIds.has(stAssetIds[0]), 'Original s1.png asset must remain recoverable after replace_selected');
    assert.ok(recoverableIds.has(stAssetIds[1]), 'Original s2.png asset must remain recoverable after replace_selected');
    for (const origAssetId of [stAssetIds[0], stAssetIds[1]]) {
      const aRow = dbActive
        .prepare('SELECT relative_path FROM project_assets WHERE id = ?')
        .get(origAssetId) as { relative_path: string };
      assert.ok(
        fs.existsSync(fileStorageService.resolveSafePath(env.storageDir, aRow.relative_path)),
        'Original source file on disk must never be deleted during replace_selected'
      );
    }

    // 7d. Recover one replaced asset back into chapter, remove via removePagesFromChapter, verify asset still preserved
    const afterRestore = await chapterService.restoreAssetAsPage(stitchProject.id, stitchChap.id, stAssetIds[0]);
    assert.equal(afterRestore.length, 4);
    assert.equal(afterRestore[3].original_asset_id, stAssetIds[0]);
    const afterRemove = chapterService.removePagesFromChapter(stitchProject.id, stitchChap.id, [afterRestore[3].id]);
    assert.equal(afterRemove.length, 3);
    assert.ok(
      chapterService.listRecoverableAssets(stitchProject.id, stitchChap.id).some((a) => a.id === stAssetIds[0]),
      'Removed page asset must still remain recoverable'
    );

    // 7e. Merge replace_selected also preserves original assets
    const mergeReplace = await imageWorkflowService.executeMerge(stitchProject.id, stitchChap.id, {
      pageIds: [afterRemove[0].id, afterRemove[1].id],
      direction: 'vertical',
      spacing: 0,
      alignment: 'center',
      scaling: 'none',
      backgroundColor: '#000000',
      outputFormat: 'png',
      addAsChapterPage: true,
      placementMode: 'replace_selected',
    });
    assert.equal(mergeReplace.pages.length, 2); // Replaced first 2 with 1 merged page + P3

    // 7f. Export check: exporting all chapter pages renders only the 2 active pages, not the temporary stitch image
    const exportTargets = chapterService.getChapterDetail(stitchProject.id, stitchChap.id).pages;
    assert.equal(exportTargets.length, 2);
    for (const ep of exportTargets) {
      const rendered = await exportService.renderRawPageAsset({
        projectId: stitchProject.id,
        chapterId: stitchChap.id,
        pageId: ep.id,
        format: 'png',
        quality: 100,
      });
      assert.ok(rendered.buffer.length > 100);
    }

    // 7g. Backup & restore_as_copy preserves stitch_and_split operation metadata and remaps IDs cleanly
    const stitchZip = await backupService.createProjectArchiveBackup(stitchProject.id, 'stitch-verify');
    const stitchZipAbs = backupService.resolveArchivePath(stitchZip.fileName);
    const stitchValid = await backupService.validateBackupArchive(stitchZipAbs, stitchZip.fileName);
    assert.equal(stitchValid.valid, true);
    const stitchCopied = await backupService.restoreBackupArchive({
      archivePath: stitchZipAbs,
      conflictMode: 'restore_as_copy',
    });
    const copiedChap = projectService.getProjectById(stitchCopied.restoredProjectId!).chapters[0];
    const copiedSplits = imageWorkflowService.listSplits(stitchCopied.restoredProjectId!, copiedChap.id);
    assert.equal(copiedSplits.length, 2);
    const copiedTwoSplit = copiedSplits.find((s) => s.placement_mode === 'replace_selected');
    assert.ok(copiedTwoSplit);
    assert.equal(copiedTwoSplit.operation_mode, 'stitch_and_split');
    assert.equal(copiedTwoSplit.source_page_ids.length, 2);
    assert.ok(copiedTwoSplit.stitch_config);

    console.log('✅ All Phase 6 + Stitch & Split + Asset Preservation checks passed!');
  } finally {
    closeDatabase();
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('❌ Phase 6 verification failed:', err);
  process.exit(1);
});
