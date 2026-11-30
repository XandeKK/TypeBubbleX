import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';

/**
 * Comprehensive end-to-end regression test suite for:
 * 1. Automatic RF-DETR bubble insertion in Cleaning (no manual approval step, validation, deduplication,
 *    preservation of manual & manually-edited bubbles, editability, deletion, persistence).
 * 2. Translation "Detect Text Regions" using RF-DETR class-2 speech bubble bounding boxes
 *    (text-to-bubble association, multiple texts -> 1 bubble, empty bubbles kept for OCR,
 *    outside text & SFX preserved, fallback with no bubbles, exact coordinate alignment with
 *    OCR crops & PixiJS Editor sync, Cleaning mask behavior unchanged).
 */

async function makeSyntheticRectMask(
  x: number,
  y: number,
  width: number,
  height: number
): Promise<{ x: number; y: number; width: number; height: number; data: Uint8Array; pixelCount: number }> {
  const data = new Uint8Array(width * height);
  let pixelCount = 0;
  for (let py = 0; py < height; py++) {
    for (let px = 0; px < width; px++) {
      // Filled ellipse inside bbox for realistic curved polygon extraction
      const nx = (px - width / 2) / Math.max(1, width / 2 - 2);
      const ny = (py - height / 2) / Math.max(1, height / 2 - 2);
      if (nx * nx + ny * ny <= 1) {
        data[py * width + px] = 255;
        pixelCount += 1;
      }
    }
  }
  return { x, y, width, height, data, pixelCount };
}

async function run() {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'tbx-rfdetr-bubble-fix-'));
  process.env.TYPEBUBBLEX_DATA_DIR = tempRoot;

  const { runMigrations } = await import('../db/migrator.ts');
  const { closeDatabase } = await import('../db/connection.ts');
  const { projectService } = await import('../services/projectService.ts');
  const { chapterService } = await import('../services/chapterService.ts');
  const { cleaningService } = await import('../services/cleaning/cleaningService.ts');
  const { batchDetectionManager } = await import('../services/cleaning/batchDetectionManager.ts');
  const { comicTextDetectionService } = await import('../services/cleaning/comicTextDetectionService.ts');
  const { maskGenerationService } = await import('../services/cleaning/maskGenerationService.ts');
  const { KOHARU_RFDETR_SEG_MODEL_ID } = await import('../services/cleaning/modelCatalog.ts');
  const { modelManager } = await import('../services/cleaning/modelManager.ts');
  const { rfDetrBubbleService } = await import('../services/detection/rfDetrBubbleService.ts');
  const { getDetectionProvider } = await import('../services/detection/detectionProvider.ts');
  const { processingJobService } = await import('../services/processingJobService.ts');
  const { textRegionService } = await import('../services/textRegionService.ts');
  const { editorSyncService } = await import('../services/editorSyncService.ts');
  const { assetRepository } = await import('../repositories/assetRepository.ts');
  const { fileStorageService } = await import('../services/fileStorageService.ts');
  const { settingsService } = await import('../services/settingsService.ts');
  const { DEFAULT_CLEANING_CLASS_SELECTION } = await import('../../shared/types/phase7a.ts');
  const {
    validateRfDetrDetectionBatch,
    buildTranslationRegionsFromRfDetr,
    buildBubbleRegionsFromRfDetr,
  } = await import('../../shared/utils/rfDetrRegionBuilder.ts');

  try {
    runMigrations();

    console.log('1) Unit testing shared RF-DETR validation & bubble-first Translation region builder...');
    const invalidNan = validateRfDetrDetectionBatch(
      [{ classId: 2, className: 'bubble', confidence: 0.9, x: Number.NaN, y: 10, width: 100, height: 100 }],
      1000,
      1400
    );
    assert.equal(invalidNan.valid, false, 'NaN coordinates must fail validation');

    const invalidNeg = validateRfDetrDetectionBatch(
      [{ classId: 2, className: 'bubble', confidence: 0.9, x: 10, y: 10, width: -50, height: 100 }],
      1000,
      1400
    );
    assert.equal(invalidNeg.valid, false, 'Negative dimensions must fail validation');

    const invalidConf = validateRfDetrDetectionBatch(
      [{ classId: 2, className: 'bubble', confidence: 1.5, x: 10, y: 10, width: 50, height: 50 }],
      1000,
      1400
    );
    assert.equal(invalidConf.valid, false, 'Out-of-range confidence must fail validation');

    const invalidNonArray = validateRfDetrDetectionBatch(null, 1000, 1400);
    assert.equal(invalidNonArray.valid, false, 'Non-array detection payload must fail validation');

    // Pure test with all edge cases
    const pureValid = validateRfDetrDetectionBatch(
      [
        // Bubble 1 with 1 text box
        { id: 'b1', classId: 2, className: 'bubble', confidence: 0.95, x: 100, y: 80, width: 260, height: 200 },
        { id: 't1', classId: 0, className: 'text', confidence: 0.92, x: 140, y: 120, width: 170, height: 90 },
        // Bubble 2 with 2 text boxes
        { id: 'b2', classId: 2, className: 'bubble', confidence: 0.94, x: 500, y: 100, width: 320, height: 260 },
        { id: 't2a', classId: 0, className: 'text', confidence: 0.91, x: 530, y: 130, width: 110, height: 180 },
        { id: 't2b', classId: 0, className: 'text', confidence: 0.89, x: 670, y: 140, width: 110, height: 170 },
        // Bubble 3 with NO text box inside (OCR may still read it!)
        { id: 'b3', classId: 2, className: 'bubble', confidence: 0.88, x: 120, y: 480, width: 220, height: 170 },
        // Standalone text outside all bubbles
        { id: 't_out', classId: 0, className: 'text', confidence: 0.87, x: 450, y: 520, width: 190, height: 75 },
        // Standalone onomatopoeia / SFX outside bubbles
        { id: 'sfx1', classId: 1, className: 'onomatopoeia', confidence: 0.85, x: 680, y: 820, width: 210, height: 140 },
        // Panel (class 3) - must be ignored for Translation
        { id: 'p1', classId: 3, className: 'panel', confidence: 0.99, x: 20, y: 20, width: 960, height: 1360 },
      ],
      1000,
      1400
    );
    assert.equal(pureValid.valid, true);

    const pureBuilt = buildTranslationRegionsFromRfDetr(pureValid.detections);
    assert.equal(pureBuilt.length, 5, 'Expected 3 speech bubbles + 1 outside text + 1 sfx = 5 regions');

    const b1Region = pureBuilt.find((r) => r.sourceDetectionId === 'b1');
    assert.ok(b1Region, 'Bubble 1 region missing');
    assert.equal(b1Region.regionClass, 'speech_bubble');
    assert.deepEqual(
      { x: b1Region.x, y: b1Region.y, width: b1Region.width, height: b1Region.height },
      { x: 100, y: 80, width: 260, height: 200 },
      'Speech bubble region MUST use exact class-2 bubble bbox, NOT inner text bbox'
    );
    assert.equal(b1Region.associatedTextDetections.length, 1);
    assert.equal(b1Region.associatedTextDetections[0].id, 't1');

    const b2Region = pureBuilt.find((r) => r.sourceDetectionId === 'b2');
    assert.ok(b2Region, 'Bubble 2 region missing');
    assert.equal(b2Region.regionClass, 'speech_bubble');
    assert.deepEqual(
      { x: b2Region.x, y: b2Region.y, width: b2Region.width, height: b2Region.height },
      { x: 500, y: 100, width: 320, height: 260 }
    );
    assert.equal(
      b2Region.associatedTextDetections.length,
      2,
      'Multiple text detections inside one bubble must merge into 1 bubble region with 2 associated detections'
    );

    const b3Region = pureBuilt.find((r) => r.sourceDetectionId === 'b3');
    assert.ok(b3Region, 'Bubble 3 (no detected text) must still be emitted as valid speech_bubble');
    assert.equal(b3Region.regionClass, 'speech_bubble');
    assert.equal(b3Region.associatedTextDetections.length, 0);

    const outText = pureBuilt.find((r) => r.sourceDetectionId === 't_out');
    assert.ok(outText && outText.regionClass === 'text_outside_bubble');
    assert.deepEqual(
      { x: outText.x, y: outText.y, width: outText.width, height: outText.height },
      { x: 450, y: 520, width: 190, height: 75 }
    );

    const sfxOut = pureBuilt.find((r) => r.sourceDetectionId === 'sfx1');
    assert.ok(sfxOut && sfxOut.regionClass === 'sfx');

    // Fallback when NO bubbles are detected on a page
    const noBubbleValid = validateRfDetrDetectionBatch(
      [
        { id: 't_only', classId: 0, className: 'text', confidence: 0.9, x: 50, y: 60, width: 120, height: 40 },
        { id: 'sfx_only', classId: 1, className: 'onomatopoeia', confidence: 0.85, x: 250, y: 300, width: 180, height: 90 },
      ],
      1000,
      1400
    );
    assert.equal(noBubbleValid.valid, true);
    const noBubbleBuilt = buildTranslationRegionsFromRfDetr(noBubbleValid.detections);
    assert.equal(noBubbleBuilt.length, 2, 'No-bubble fallback must preserve all text & SFX detections');
    assert.equal(noBubbleBuilt[0].regionClass, 'text_outside_bubble');
    assert.equal(noBubbleBuilt[1].regionClass, 'sfx');

    // Bubble-only builder for Cleaning auto-insertion
    const cleaningBubblesOnly = buildBubbleRegionsFromRfDetr(pureValid.detections);
    assert.equal(cleaningBubblesOnly.length, 3, 'Cleaning auto-insert builder must extract all 3 class-2 bubbles');
    console.log('   PASS: Validation, bubble-first builder, multi-text merge, empty bubble, outside text, and fallback.');

    console.log('2) Setting up isolated project, chapter, and test pages...');
    const project = projectService.createProject({
      title: 'RF-DETR Auto-Insert & Bubble BBox Verification',
      source_language: 'ja',
      target_language: 'en',
      reading_direction: 'rtl',
      format: 'manga',
    });
    const chapter = chapterService.createChapter(project.id, {
      chapter_number: 1,
      title: 'Chapter 1',
    });

    const W = 1000;
    const H = 1400;
    const pageBuf = await sharp({
      create: { width: W, height: H, channels: 3, background: { r: 245, g: 245, b: 245 } },
    })
      .png()
      .toBuffer();

    const imported = await chapterService.importPages(project.id, chapter.id, [
      { originalname: 'page-01.png', mimetype: 'image/png', buffer: pageBuf },
      { originalname: 'page-02.png', mimetype: 'image/png', buffer: pageBuf },
    ]);
    const [page1, page2] = imported;
    const page1Asset = assetRepository.findById(page1.original_asset_id!)!;

    // Build realistic raw RF-DETR detections with instance masks
    const sampleRawDetections = [
      {
        classId: 2,
        className: 'bubble' as const,
        confidence: 0.96,
        x: 100,
        y: 80,
        width: 260,
        height: 200,
        tileIndex: 0,
        instanceMask: await makeSyntheticRectMask(100, 80, 260, 200),
      },
      {
        classId: 0,
        className: 'text' as const,
        confidence: 0.93,
        x: 140,
        y: 120,
        width: 170,
        height: 90,
        tileIndex: 0,
        instanceMask: await makeSyntheticRectMask(140, 120, 170, 90),
      },
      {
        classId: 2,
        className: 'bubble' as const,
        confidence: 0.94,
        x: 500,
        y: 100,
        width: 320,
        height: 260,
        tileIndex: 0,
        instanceMask: await makeSyntheticRectMask(500, 100, 320, 260),
      },
      {
        classId: 0,
        className: 'text' as const,
        confidence: 0.91,
        x: 530,
        y: 130,
        width: 110,
        height: 180,
        tileIndex: 0,
        instanceMask: await makeSyntheticRectMask(530, 130, 110, 180),
      },
      {
        classId: 0,
        className: 'text' as const,
        confidence: 0.89,
        x: 670,
        y: 140,
        width: 110,
        height: 170,
        tileIndex: 0,
        instanceMask: await makeSyntheticRectMask(670, 140, 110, 170),
      },
      {
        classId: 2,
        className: 'bubble' as const,
        confidence: 0.88,
        x: 120,
        y: 480,
        width: 220,
        height: 170,
        tileIndex: 0,
        instanceMask: await makeSyntheticRectMask(120, 480, 220, 170),
      },
      {
        classId: 0,
        className: 'text' as const,
        confidence: 0.87,
        x: 450,
        y: 520,
        width: 190,
        height: 75,
        tileIndex: 0,
        instanceMask: await makeSyntheticRectMask(450, 520, 190, 75),
      },
      {
        classId: 1,
        className: 'onomatopoeia' as const,
        confidence: 0.85,
        x: 680,
        y: 820,
        width: 210,
        height: 140,
        tileIndex: 0,
        instanceMask: await makeSyntheticRectMask(680, 820, 210, 140),
      },
      {
        classId: 3,
        className: 'panel' as const,
        confidence: 0.99,
        x: 20,
        y: 20,
        width: 960,
        height: 1360,
        tileIndex: 0,
        instanceMask: undefined,
      },
    ];

    // Stub installed RF-DETR model status so cache validation matches Cleaning & Translation
    const cleaningCfg = settingsService.getCleaningConfig();
    const rfDetrPath = path.join(
      modelManager.getModelsDir(),
      modelManager.getModelStatus(KOHARU_RFDETR_SEG_MODEL_ID).fileName
    );
    fs.mkdirSync(path.dirname(rfDetrPath), { recursive: true });
    fs.writeFileSync(rfDetrPath, Buffer.from('mock-rfdetr-onnx-bytes-for-provider-test'));
    const origGetStatus = modelManager.getModelStatus.bind(modelManager);
    (modelManager as any).getModelStatus = (id: string) => {
      const st = origGetStatus(id);
      if (id === KOHARU_RFDETR_SEG_MODEL_ID) {
        return { ...st, installed: true, filePath: rfDetrPath, sha256: 'test-model-sha', version: 'rfdetr-seg-2xl-test' };
      }
      return st;
    };

    console.log('3) Verifying Cleaning RF-DETR detection auto-inserts bubbles WITHOUT approval step...');
    const persisted = await cleaningService.persistDetectionsWithInstanceMasks({
      projectId: project.id,
      chapterId: chapter.id,
      pageId: page1.id,
      pageNumber: page1.page_number,
      modelId: KOHARU_RFDETR_SEG_MODEL_ID,
      rawDetections: sampleRawDetections,
      cacheMeta: {
        sourceAssetId: page1Asset.id,
        sourceChecksum: page1Asset.checksum_sha256 ?? 'sha-page1',
        modelSha256: 'test-model-sha',
        modelVersion: 'rfdetr-seg-2xl-test',
        confidenceThreshold: cleaningCfg.detectionConfidence,
        iouThreshold: cleaningCfg.detectionIouThreshold,
        imageWidth: W,
        imageHeight: H,
      },
    });

    // All validated detections must be approved immediately (zero pending approval gate)
    assert.equal(persisted.length, sampleRawDetections.length);
    for (const det of persisted) {
      assert.equal(det.review_status, 'approved', 'Validated RF-DETR detections must be immediately approved');
    }
    const cleanState = cleaningService.getPageCleaningState(project.id, chapter.id, page1.id);
    assert.equal(cleanState.summary.pending_detections_count, 0, 'Must have 0 pending detections requiring approval');
    assert.equal(cleanState.summary.approved_detections_count, sampleRawDetections.length);

    // Generated RF-DETR speech bubbles MUST be auto-inserted into text_regions immediately
    const autoRegions = textRegionService.listRegionsByPage(project.id, chapter.id, page1.id);
    assert.equal(autoRegions.length, 3, 'All 3 class-2 RF-DETR speech bubbles must be auto-inserted immediately');
    for (const reg of autoRegions) {
      assert.equal(reg.origin, 'ai');
      assert.equal(reg.region_class, 'speech_bubble');
      assert.equal(reg.detection_provider, 'rfdetr_seg_2xl');
      assert.equal(reg.manually_edited, false);
      assert.ok(reg.segmentation && reg.segmentation.length >= 6, 'Bubble polygon metadata preserved');
      assert.ok(reg.crop_asset_path, 'Crop asset generated for auto-inserted bubble');
    }

    const autoB1 = autoRegions.find((r) => r.x === 100 && r.y === 80);
    const autoB2 = autoRegions.find((r) => r.x === 500 && r.y === 100);
    const autoB3 = autoRegions.find((r) => r.x === 120 && r.y === 480);
    assert.ok(autoB1 && autoB1.width === 260 && autoB1.height === 200);
    assert.equal(autoB1.associated_text_detections?.length, 1);
    assert.ok(autoB2 && autoB2.width === 320 && autoB2.height === 260);
    assert.equal(autoB2.associated_text_detections?.length, 2);
    assert.ok(autoB3 && autoB3.width === 220 && autoB3.height === 170);
    assert.equal(autoB3.associated_text_detections ?? null, null);
    console.log('   PASS: All 3 RF-DETR bubbles automatically inserted & persisted without approval.');

    console.log('4) Verifying malformed/partial RF-DETR detection results are rejected and never inserted...');
    await assert.rejects(
      () =>
        cleaningService.persistDetectionsWithInstanceMasks({
          projectId: project.id,
          chapterId: chapter.id,
          pageId: page1.id,
          pageNumber: page1.page_number,
          modelId: KOHARU_RFDETR_SEG_MODEL_ID,
          rawDetections: [
            sampleRawDetections[0],
            {
              classId: 2,
              className: 'bubble',
              confidence: 0.9,
              x: Number.NaN,
              y: 100,
              width: 100,
              height: 100,
              tileIndex: 0,
            },
          ],
        }),
      (err: any) => err?.code === 'INVALID_DETECTION_RESULTS'
    );
    // Existing valid regions & detections must remain completely untouched after failed validation
    assert.equal(textRegionService.listRegionsByPage(project.id, chapter.id, page1.id).length, 3);
    console.log('   PASS: Malformed inference rejected cleanly without partial insertion.');

    console.log('5) Verifying idempotency / zero duplicates on repeated detection runs...');
    // Re-run with slightly jittered coordinates (+2px) to simulate a fresh inference pass
    const jitteredRaw = sampleRawDetections.map((d) => ({
      ...d,
      x: d.x + 2,
      y: d.y + 1,
    }));
    await cleaningService.persistDetectionsWithInstanceMasks({
      projectId: project.id,
      chapterId: chapter.id,
      pageId: page1.id,
      pageNumber: page1.page_number,
      modelId: KOHARU_RFDETR_SEG_MODEL_ID,
      rawDetections: jitteredRaw,
      cacheMeta: {
        sourceAssetId: page1Asset.id,
        sourceChecksum: page1Asset.checksum_sha256 ?? 'sha-page1',
        modelSha256: 'test-model-sha',
        modelVersion: 'rfdetr-seg-2xl-test',
        confidenceThreshold: cleaningCfg.detectionConfidence,
        iouThreshold: cleaningCfg.detectionIouThreshold,
        imageWidth: W,
        imageHeight: H,
      },
    });
    const afterRerun = textRegionService.listRegionsByPage(project.id, chapter.id, page1.id);
    assert.equal(afterRerun.length, 3, 'Re-running RF-DETR MUST NOT create duplicate bubbles');
    console.log('   PASS: Zero duplicate bubbles created on re-run.');

    console.log('6) Verifying manual bubble creation, editing, deletion, and preservation on re-detection...');
    // Create a manual bubble
    const manualRegion = await textRegionService.createManualRegion(project.id, chapter.id, page1.id, {
      origin: 'manual',
      region_class: 'narration_box',
      x: 50,
      y: 950,
      width: 240,
      height: 130,
    });
    assert.equal(manualRegion.origin, 'manual');
    assert.equal(manualRegion.manually_edited, true);

    // Manually edit auto-inserted Bubble 1 (resize + move + class change)
    const editedB1 = await textRegionService.updateBoundsAndClass(
      project.id,
      chapter.id,
      page1.id,
      autoB1.id,
      {
        x: 95,
        y: 75,
        width: 280,
        height: 215,
        region_class: 'thought_bubble',
      }
    );
    assert.equal(editedB1.manually_edited, true);
    assert.equal(editedB1.region_class, 'thought_bubble');
    assert.equal(editedB1.width, 280);

    // Delete auto-inserted Bubble 3
    textRegionService.deleteRegion(project.id, chapter.id, page1.id, autoB3.id);
    assert.equal(textRegionService.listRegionsByPage(project.id, chapter.id, page1.id).length, 3); // editedB1, autoB2, manualRegion

    // Refresh via GET bubbles (read-only) must NOT resurrect deleted Bubble 3 or duplicate anything
    const getBubblesCheck = await rfDetrBubbleService.getPageBubbles(project.id, chapter.id, page1.id);
    assert.equal(getBubblesCheck.bubbles.length, 3);
    assert.equal(
      textRegionService.listRegionsByPage(project.id, chapter.id, page1.id).length,
      3,
      'Read-only bubble refresh must NOT resurrect deleted regions or create duplicates'
    );

    // Re-run RF-DETR detection in Cleaning: manual region & manually edited Bubble 1 must remain UNCHANGED!
    await cleaningService.persistDetectionsWithInstanceMasks({
      projectId: project.id,
      chapterId: chapter.id,
      pageId: page1.id,
      pageNumber: page1.page_number,
      modelId: KOHARU_RFDETR_SEG_MODEL_ID,
      rawDetections: sampleRawDetections,
      cacheMeta: {
        sourceAssetId: page1Asset.id,
        sourceChecksum: page1Asset.checksum_sha256 ?? 'sha-page1',
        modelSha256: 'test-model-sha',
        modelVersion: 'rfdetr-seg-2xl-test',
        confidenceThreshold: cleaningCfg.detectionConfidence,
        iouThreshold: cleaningCfg.detectionIouThreshold,
        imageWidth: W,
        imageHeight: H,
      },
    });
    const afterManualPreserve = textRegionService.listRegionsByPage(project.id, chapter.id, page1.id);
    const preservedManual = afterManualPreserve.find((r) => r.id === manualRegion.id);
    const preservedEditedB1 = afterManualPreserve.find((r) => r.id === editedB1.id);
    assert.ok(preservedManual, 'Manually created region must survive RF-DETR re-run');
    assert.equal(preservedManual.x, 50);
    assert.equal(preservedManual.region_class, 'narration_box');
    assert.ok(preservedEditedB1, 'Manually edited generated bubble must survive RF-DETR re-run');
    assert.equal(preservedEditedB1.x, 95, 'Manually edited bubble x must not be overwritten');
    assert.equal(preservedEditedB1.width, 280, 'Manually edited bubble width must not be overwritten');
    assert.equal(preservedEditedB1.region_class, 'thought_bubble', 'Manually edited class must not be overwritten');
    // Total = editedB1 + autoB2 + newly re-detected B3 + manualRegion = 4 (ZERO duplicates!)
    assert.equal(afterManualPreserve.length, 4, 'Expected 4 regions (no duplicate for edited B1 or existing B2)');
    console.log('   PASS: Manual creation, manual edits, editability, deletion, and re-run preservation verified.');

    console.log('7) Verifying Cleaning Batch Detection also auto-inserts bubbles without approval...');
    const batchRes = batchDetectionManager.startBatch({
      projectId: project.id,
      chapterId: chapter.id,
      scope: 'chapter',
      skipAlreadyDetected: false,
      maskExpansionPx: 3,
      customDetectorRunner: async ({ pageId }) => ({
        width: W,
        height: H,
        tilesProcessed: 1,
        capability: 'instance_segmentation',
        executionProvider: 'cpu',
        durationMs: 10,
        detections: pageId === page2.id ? sampleRawDetections : sampleRawDetections,
      }),
    });
    for (let i = 0; i < 60; i++) {
      const cur = batchDetectionManager.getBatch(batchRes.id);
      if (cur && ['completed', 'failed', 'cancelled'].includes(cur.status)) break;
      await new Promise((r) => setTimeout(r, 30));
    }
    const finalBatch = batchDetectionManager.getBatch(batchRes.id)!;
    assert.equal(finalBatch.status, 'completed', `Batch failed: ${JSON.stringify(finalBatch)}`);
    const page2Regions = textRegionService.listRegionsByPage(project.id, chapter.id, page2.id);
    assert.equal(page2Regions.length, 3, 'Batch RF-DETR detection must auto-insert all 3 bubbles on page 2');
    console.log('   PASS: Batch Cleaning detection auto-inserted bubbles on page 2 cleanly.');

    console.log('8) Verifying Image Cleaning segmentation mask generation remains completely unchanged...');
    const page2Dets = cleaningService.getPageCleaningState(project.id, chapter.id, page2.id).detections;
    const generatedMask = await maskGenerationService.generateMaskFromDetections({
      width: W,
      height: H,
      detections: page2Dets,
      maskExpansionPx: 3,
      mergeNearbyPx: 0,
      enabledClasses: DEFAULT_CLEANING_CLASS_SELECTION, // text=true, onomatopoeia=false, bubble=false, panel=false
      resolveInstanceMaskPath: (rel) => fileStorageService.resolveStorageFilePath(rel),
    });
    const decodedMask = await sharp(generatedMask.maskPngBuffer).greyscale().raw().toBuffer();
    assert.equal(generatedMask.excludedBubbleCount, 3, 'All 3 class-2 bubbles must remain excluded from Cleaning mask by default');
    // Pixel inside text box (140+85=225, 120+45=165) must be masked (255)
    assert.equal(decodedMask[165 * W + 225], 255, 'Text mask pixel must be covered');
    // Pixel inside bubble 3 (empty bubble, no text: 120+110=230, 480+85=565) must NOT be masked when bubble toggle is OFF
    assert.equal(
      decodedMask[565 * W + 230],
      0,
      'Bubble segmentation mask must remain OFF by default in Image Cleaning'
    );
    console.log('   PASS: Image Cleaning segmentation mask & class-selection behavior unchanged.');

    console.log('9) Verifying Translation "Detect Text Regions" uses class-2 bubble bboxes via BOTH paths...');
    const origDetectPage = comicTextDetectionService.detectPage.bind(comicTextDetectionService);
    (comicTextDetectionService as any).detectPage = async () => ({
      width: W,
      height: H,
      tilesProcessed: 1,
      capability: 'instance_segmentation',
      executionProvider: 'cpu',
      durationMs: 12,
      detections: sampleRawDetections,
    });

    // Path A: Direct RfDetrSegDetectionProvider.detect
    const rfProvider = getDetectionProvider('rfdetr_seg_2xl');
    const page2Asset = assetRepository.findById(page2.original_asset_id!)!;
    const page2Abs = fileStorageService.resolveStorageFilePath(page2Asset.relative_path);
    const providerResult = await rfProvider.detect(page2Abs, settingsService.getDetectionConfig());
    assert.equal(providerResult.candidates.length, 5, 'Provider must return 3 speech_bubble + 1 outside text + 1 sfx');
    assert.equal(providerResult.candidates.filter((c) => c.regionClass === 'speech_bubble').length, 3);
    assert.equal(providerResult.candidates.filter((c) => c.regionClass === 'text_outside_bubble').length, 1);
    assert.equal(providerResult.candidates.filter((c) => c.regionClass === 'sfx').length, 1);

    // Path B: processingJobService.enqueueDetectionJob (Translation "Detect Text Regions")
    const detJob = processingJobService.enqueueDetectionJob(project.id, chapter.id, page2.id, {
      replaceExistingAi: true,
    });
    for (let i = 0; i < 60; i++) {
      const cur = processingJobService.getJobById(page2.id, detJob.id);
      if (cur.status === 'completed' || cur.status === 'failed') break;
      await new Promise((r) => setTimeout(r, 30));
    }
    const finalDetJob = processingJobService.getJobById(page2.id, detJob.id);
    assert.equal(finalDetJob.status, 'completed', `Translation Detect Text Regions failed: ${finalDetJob.error_message}`);

    const txRegions = textRegionService.listRegionsByPage(project.id, chapter.id, page2.id);
    assert.equal(txRegions.length, 5, 'Expected 5 Translation regions: 3 speech bubbles + 1 outside text + 1 sfx');

    const txB1 = txRegions.find((r) => r.region_class === 'speech_bubble' && r.x === 100 && r.y === 80);
    const txB2 = txRegions.find((r) => r.region_class === 'speech_bubble' && r.x === 500 && r.y === 100);
    const txB3 = txRegions.find((r) => r.region_class === 'speech_bubble' && r.x === 120 && r.y === 480);
    const txOut = txRegions.find((r) => r.region_class === 'text_outside_bubble');
    const txSfx = txRegions.find((r) => r.region_class === 'sfx');

    assert.ok(txB1 && txB1.width === 260 && txB1.height === 200, 'Bubble 1 must have exact full bubble bbox');
    assert.equal(txB1.associated_text_detections?.length, 1, 'Bubble 1 must preserve 1 associated text detection');
    assert.ok(txB2 && txB2.width === 320 && txB2.height === 260, 'Bubble 2 must have exact full bubble bbox');
    assert.equal(txB2.associated_text_detections?.length, 2, 'Bubble 2 must merge 2 text detections into 1 region');
    assert.ok(txB3 && txB3.width === 220 && txB3.height === 170, 'Empty Bubble 3 must exist as valid speech_bubble');
    assert.ok(txOut && txOut.x === 450 && txOut.y === 520 && txOut.width === 190 && txOut.height === 75);
    assert.ok(txSfx && txSfx.x === 680 && txSfx.y === 820 && txSfx.width === 210 && txSfx.height === 140);

    // Ensure crop generation works on empty bubble too (OCR readiness)
    const emptyBubbleCrop = await textRegionService.getRegionCropBuffer(project.id, chapter.id, page2.id, txB3.id);
    const emptyCropMeta = await sharp(emptyBubbleCrop).metadata();
    assert.ok((emptyCropMeta.width ?? 0) >= 220, `Crop width (${emptyCropMeta.width}) must cover full speech bubble width (220)`);
    assert.ok((emptyCropMeta.height ?? 0) >= 170, `Crop height (${emptyCropMeta.height}) must cover full speech bubble height (170)`);

    console.log('10) Verifying OCR application, manual correction preservation, and PixiJS Editor sync alignment...');
    // Apply OCR to Bubble 1 and empty Bubble 3
    textRegionService.applyOcrResult(
      txB1.id,
      { rawText: 'こんにちは', confidence: 0.97, providerId: 'manga_ocr', language: 'ja' },
      { cropAssetPath: txB1.crop_asset_path!, cropChecksum: txB1.crop_checksum ?? 'chk1' }
    );
    textRegionService.applyOcrResult(
      txB3.id,
      { rawText: 'えっ！？', confidence: 0.92, providerId: 'manga_ocr', language: 'ja' },
      { cropAssetPath: txB3.crop_asset_path!, cropChecksum: txB3.crop_checksum ?? 'chk3' }
    );

    // Manual source edit & translation on Bubble 1
    textRegionService.updateSourceReview(project.id, chapter.id, page2.id, txB1.id, {
      corrected_source_text: 'こんにちは！',
      source_reviewed: true,
    });
    textRegionService.updateManualTranslation(project.id, chapter.id, page2.id, txB1.id, {
      translated_text: 'Hello there!',
      translation_status: 'approved',
    });

    // Re-running OCR must preserve manual source correction
    const afterReOcr = textRegionService.applyOcrResult(
      txB1.id,
      { rawText: 'こんにちは_new', confidence: 0.95, providerId: 'manga_ocr', language: 'ja' },
      { cropAssetPath: txB1.crop_asset_path!, cropChecksum: txB1.crop_checksum ?? 'chk1b' }
    )!;
    assert.equal(afterReOcr.corrected_source_text, 'こんにちは！', 'Re-OCR must preserve manual source correction');

    // Sync to Editor and verify exact bubble bounding box alignment on TextLayer
    const syncRes = editorSyncService.syncRegionsToEditor(project.id, chapter.id, page2.id);
    assert.equal(syncRes.createdLayerCount, 1);
    const { editorDocumentService } = await import('../services/editorDocumentService.ts');
    const docRecord = editorDocumentService.getOrCreateForPage(project.id, chapter.id, page2.id);
    const syncedLayer = docRecord.document.layers.find((l) => l.type === 'text');
    assert.ok(syncedLayer, 'Synced text layer must exist in Editor document');
    assert.equal(syncedLayer.x, 100, 'Synced editor layer x must match full bubble x');
    assert.equal(syncedLayer.y, 80, 'Synced editor layer y must match full bubble y');
    assert.equal(syncedLayer.width, 260, 'Synced editor layer width must match full bubble width');
    assert.equal(syncedLayer.height, 200, 'Synced editor layer height must match full bubble height');

    // Re-running Translation Detect Text Regions with replaceExistingAi=true must NOT overwrite Bubble 1 (manually edited/translated/synced) and must NOT duplicate!
    const detJob2 = processingJobService.enqueueDetectionJob(project.id, chapter.id, page2.id, {
      replaceExistingAi: true,
    });
    for (let i = 0; i < 60; i++) {
      const cur = processingJobService.getJobById(page2.id, detJob2.id);
      if (cur.status === 'completed' || cur.status === 'failed') break;
      await new Promise((r) => setTimeout(r, 30));
    }
    const txRegionsAfterRerun = textRegionService.listRegionsByPage(project.id, chapter.id, page2.id);
    assert.equal(txRegionsAfterRerun.length, 5, 'Re-running Translation detection must preserve 5 unique regions with zero duplicates');
    const keptB1 = txRegionsAfterRerun.find((r) => r.id === txB1.id);
    assert.ok(keptB1, 'Edited/translated Bubble 1 must be preserved across replaceExistingAi re-detection');
    assert.equal(keptB1.translated_text, 'Hello there!');

    // Restore stubs
    (modelManager as any).getModelStatus = origGetStatus;
    (comicTextDetectionService as any).detectPage = origDetectPage;

    console.log('ALL RF-DETR BUBBLE AUTO-INSERTION & TRANSLATION REGION TESTS PASSED!');
  } finally {
    closeDatabase();
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
}

run().catch((err) => {
  console.error('Verification failed:', err);
  process.exit(1);
});
