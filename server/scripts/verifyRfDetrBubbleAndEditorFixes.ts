import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import {
  computeCursorCenteredWheelZoom,
  shouldPromotePointerToPan,
} from '../../shared/utils/viewportInteractions.ts';

// ---------------------------------------------------------------------------
// Minimal Protobuf ONNX ModelProto synthesizer matching the EXACT verified
// Koharu RF-DETR Seg 2XL ONNX tensor contract:
//   input:  [1, 3, 64, 64]
//   dets:   [1, 4, 4]     (cx, cy, w, h normalized [0,1])
//   labels: [1, 4, 5]     (logits: 0=text, 1=onomatopoeia, 2=bubble, 3=panel, 4=no-obj)
//   masks:  [1, 4, 16, 16] (per-query spatial mask logits)
// ---------------------------------------------------------------------------
function encodeVarint(n: number): number[] {
  const out: number[] = [];
  let val = n >>> 0;
  while (val >= 0x80) {
    out.push((val & 0x7f) | 0x80);
    val >>>= 7;
  }
  out.push(val);
  return out;
}

function encodeVarint64(n: number): number[] {
  const out: number[] = [];
  let val = BigInt(n);
  while (val >= 0x80n) {
    out.push(Number(val & 0x7fn) | 0x80);
    val >>= 7n;
  }
  out.push(Number(val));
  return out;
}

function fieldVarint(fieldNum: number, value: number): Buffer {
  return Buffer.from([...encodeVarint((fieldNum << 3) | 0), ...encodeVarint64(value)]);
}

function fieldBytes(fieldNum: number, data: Buffer | string): Buffer {
  const buf = typeof data === 'string' ? Buffer.from(data, 'utf8') : data;
  return Buffer.from([...encodeVarint((fieldNum << 3) | 2), ...encodeVarint(buf.length), ...buf]);
}

function makeTypeTensor(elemType: number, dims: number[]): Buffer {
  const shapeDims = Buffer.concat(dims.map((d) => fieldBytes(1, fieldVarint(1, d))));
  const tensorType = Buffer.concat([fieldVarint(1, elemType), fieldBytes(2, shapeDims)]);
  return fieldBytes(1, tensorType);
}

function makeValueInfo(name: string, elemType: number, dims: number[]): Buffer {
  return Buffer.concat([fieldBytes(1, name), fieldBytes(2, makeTypeTensor(elemType, dims))]);
}

function makeConstNode(
  outputName: string,
  nodeName: string,
  dims: number[],
  values: Float32Array
): Buffer {
  const rawBytes = Buffer.from(values.buffer, values.byteOffset, values.byteLength);
  const tensorProto = Buffer.concat([
    ...dims.map((d) => fieldVarint(1, d)),
    fieldVarint(2, 1), // FLOAT
    fieldBytes(8, `${nodeName}_tensor`),
    fieldBytes(9, rawBytes),
  ]);
  const attrProto = Buffer.concat([
    fieldBytes(1, 'value'),
    fieldBytes(5, tensorProto),
    fieldVarint(20, 4), // TENSOR
  ]);
  return Buffer.concat([
    fieldBytes(2, outputName),
    fieldBytes(3, nodeName),
    fieldBytes(4, 'Constant'),
    fieldBytes(5, attrProto),
  ]);
}

function buildCompactRfDetrSegOnnx(): Buffer {
  const numQueries = 4;
  const maskH = 16;
  const maskW = 16;

  // Query 0: text inside bubble (cx=0.35, cy=0.35, w=0.22, h=0.20)
  // Query 1: onomatopoeia outside bubble (cx=0.76, cy=0.76, w=0.20, h=0.18)
  // Query 2: bubble enclosing Query 0 (cx=0.35, cy=0.35, w=0.38, h=0.36)
  // Query 3: panel (cx=0.50, cy=0.50, w=0.92, h=0.92)
  const dets = new Float32Array([
    0.35, 0.35, 0.22, 0.20,
    0.76, 0.76, 0.20, 0.18,
    0.35, 0.35, 0.38, 0.36,
    0.50, 0.50, 0.92, 0.92,
  ]);

  const labels = new Float32Array([
    3.5, -4, -4, -4, -4, // class 0 = text (~0.97)
    -4, 3.0, -4, -4, -4, // class 1 = onomatopoeia (~0.95)
    -4, -4, 3.8, -4, -4, // class 2 = bubble (~0.98)
    -4, -4, -4, 3.2, -4, // class 3 = panel (~0.96)
  ]);

  const masks = new Float32Array(numQueries * maskH * maskW).fill(-6.0);
  const paintEllipse = (qIdx: number, cx: number, cy: number, rx: number, ry: number) => {
    const base = qIdx * maskH * maskW;
    for (let y = 0; y < maskH; y++) {
      for (let x = 0; x < maskW; x++) {
        const dx = (x + 0.5 - cx) / rx;
        const dy = (y + 0.5 - cy) / ry;
        if (dx * dx + dy * dy <= 1.0) {
          masks[base + y * maskW + x] = 6.0;
        }
      }
    }
  };
  paintEllipse(0, 5.6, 5.6, 1.8, 1.6); // text inside bubble
  paintEllipse(1, 12.2, 12.2, 1.8, 1.6); // sfx
  paintEllipse(2, 5.6, 5.6, 3.0, 2.8); // elliptical speech bubble mask!
  paintEllipse(3, 8.0, 8.0, 7.2, 7.2); // panel

  const graphProto = Buffer.concat([
    fieldBytes(1, makeConstNode('dets', 'const_dets', [1, numQueries, 4], dets)),
    fieldBytes(1, makeConstNode('labels', 'const_labels', [1, numQueries, 5], labels)),
    fieldBytes(1, makeConstNode('masks', 'const_masks', [1, numQueries, maskH, maskW], masks)),
    fieldBytes(2, 'rfdetr_seg_2xl_bubble_test'),
    fieldBytes(11, makeValueInfo('input', 1, [1, 3, 64, 64])),
    fieldBytes(12, makeValueInfo('dets', 1, [1, numQueries, 4])),
    fieldBytes(12, makeValueInfo('labels', 1, [1, numQueries, 5])),
    fieldBytes(12, makeValueInfo('masks', 1, [1, numQueries, maskH, maskW])),
  ]);

  const opsetProto = Buffer.concat([fieldBytes(1, ''), fieldVarint(2, 13)]);
  return Buffer.concat([
    fieldVarint(1, 8),
    fieldBytes(8, opsetProto),
    fieldBytes(7, graphProto),
  ]);
}

async function main() {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'tbx-rfdetr-bubble-verify-'));
  process.env.TYPEBUBBLEX_DATA_DIR = tempRoot;

  const { closeDatabase, getDatabase } = await import('../db/connection.ts');
  const { runMigrations } = await import('../db/migrator.ts');
  const { fileStorageService } = await import('../services/fileStorageService.ts');
  const { settingsService } = await import('../services/settingsService.ts');
  const { projectService } = await import('../services/projectService.ts');
  const { chapterService } = await import('../services/chapterService.ts');
  const { assetRepository } = await import('../repositories/assetRepository.ts');
  const { pageRepository } = await import('../repositories/pageRepository.ts');
  const { cleaningRepository } = await import('../repositories/cleaningRepository.ts');
  const { cleaningService } = await import('../services/cleaning/cleaningService.ts');
  const { comicTextDetectionService } = await import(
    '../services/cleaning/comicTextDetectionService.ts'
  );
  const { KOHARU_RFDETR_SEG_MODEL_ID } = await import('../services/cleaning/modelCatalog.ts');
  const { modelManager } = await import('../services/cleaning/modelManager.ts');
  const { unifiedModelManager } = await import('../services/models/unifiedModelManager.ts');
  const { getDetectionProvider } = await import('../services/detection/detectionProvider.ts');
  const { rfDetrBubbleService } = await import('../services/detection/rfDetrBubbleService.ts');
  const { processingJobService } = await import('../services/processingJobService.ts');
  const { textRegionService } = await import('../services/textRegionService.ts');

  try {
    console.log('1. Verifying Migration 015 & RF-DETR default Translation/OCR provider...');
    fileStorageService.initializeStorage();
    getDatabase();
    const mig = runMigrations();
    assert.ok(mig.totalApplied >= 14, `Expected >=14 migrations, got ${mig.totalApplied}`);
    assert.equal(
      settingsService.getDetectionConfig().providerId,
      'rfdetr_seg_2xl',
      'Default Translation/OCR detection provider must be rfdetr_seg_2xl'
    );

    const proj = projectService.createProject({
      title: 'RF-DETR Bubble Integration Test',
      source_language: 'ja',
      target_language: 'en',
      reading_direction: 'rtl',
      format: 'manga',
    });
    const chap = chapterService.createChapter(proj.id, {
      chapter_number: 1,
      title: 'Chapter 1',
    });

    const pagePngA = await sharp({
      create: { width: 640, height: 640, channels: 3, background: { r: 248, g: 248, b: 248 } },
    })
      .png()
      .toBuffer();

    const imported = await chapterService.importPages(proj.id, chap.id, [
      { originalname: 'page-01.png', mimetype: 'image/png', buffer: pagePngA },
    ]);
    const page = imported[0];

    console.log('2. Verifying missing-model behavior (NO YOLO fallback, NO auto-download)...');
    const missingBubbles = await rfDetrBubbleService.getPageBubbles(proj.id, chap.id, page.id);
    assert.equal(missingBubbles.model_installed, false);
    assert.equal(missingBubbles.cache_valid, false);
    assert.equal(missingBubbles.bubbles.length, 0);
    assert.ok(
      missingBubbles.model_reason?.includes('Model Manager'),
      'Missing model message must direct user to Model Manager'
    );

    await assert.rejects(
      () => rfDetrBubbleService.detectPageBubbles(proj.id, chap.id, page.id),
      (err: any) => err?.code === 'RF_DETR_MODEL_NOT_INSTALLED' && err?.statusCode === 422
    );

    // Even if a fake YOLO weights file is configured in settings, default provider is rfdetr_seg_2xl and MUST NOT silently fall back to YOLO!
    const fakeYoloPath = path.join(tempRoot, 'fake-yolo.onnx');
    fs.writeFileSync(fakeYoloPath, Buffer.from('not-used'));
    settingsService.updateSettings({
      detection_config: {
        ...settingsService.getDetectionConfig(),
        modelPath: fakeYoloPath,
      },
    });
    assert.throws(
      () => processingJobService.enqueueDetectionJob(proj.id, chap.id, page.id),
      (err: any) => err?.code === 'DETECTION_MODEL_UNAVAILABLE'
    );

    console.log('3. Installing RF-DETR Seg 2XL contract ONNX model & running bubble detection...');
    const rfDetrStatusBefore = modelManager.getModelStatus(KOHARU_RFDETR_SEG_MODEL_ID);
    const rfDetrPath = path.join(modelManager.getModelsDir(), rfDetrStatusBefore.fileName);
    fs.mkdirSync(path.dirname(rfDetrPath), { recursive: true });
    fs.writeFileSync(rfDetrPath, buildCompactRfDetrSegOnnx());
    const validatedStatus = await modelManager.validateInstalledModel(KOHARU_RFDETR_SEG_MODEL_ID);
    assert.equal(validatedStatus.installed, true);

    let detectPageCalls = 0;
    const origDetectPage = comicTextDetectionService.detectPage.bind(comicTextDetectionService);
    (comicTextDetectionService as any).detectPage = async (...args: any[]) => {
      detectPageCalls += 1;
      return origDetectPage(...(args as [string, any]));
    };

    const bubbleRes1 = await rfDetrBubbleService.detectPageBubbles(proj.id, chap.id, page.id);
    assert.equal(detectPageCalls, 1, 'Expected 1 shared RF-DETR inference call');
    assert.equal(bubbleRes1.cache_hit, false);
    assert.equal(bubbleRes1.model_installed, true);
    assert.equal(bubbleRes1.bubbles.length, 1, 'Expected exactly 1 class-2 bubble detection');

    const b = bubbleRes1.bubbles[0];
    assert.equal(b.class_id, 2, 'Bubble class_id must be 2');
    assert.equal(b.class_name, 'bubble');
    assert.ok(b.confidence > 0.9, `Expected high bubble confidence, got ${b.confidence}`);
    assert.equal(b.has_mask, true, 'Bubble must preserve segmentation mask');
    assert.ok(b.mask_pixel_count > 100, `Expected substantial mask pixels, got ${b.mask_pixel_count}`);
    assert.ok(
      b.mask_polygon && b.mask_polygon.length >= 6,
      `Expected curved contour polygon (>=6 pts), got ${b.mask_polygon?.length}`
    );

    // Verify contour polygon points lie inside original image coordinates
    for (const pt of b.mask_polygon!) {
      assert.ok(pt.x >= 0 && pt.x <= 640 && pt.y >= 0 && pt.y <= 640, 'Polygon out of image bounds');
    }

    // Verify binary mask PNG endpoint buffer
    const maskStream = rfDetrBubbleService.getBubbleMaskBuffer(proj.id, chap.id, page.id, b.id);
    assert.equal(maskStream.mimeType, 'image/png');
    const maskMeta = await sharp(maskStream.buffer).metadata();
    assert.equal(maskMeta.width, b.mask_bbox_width);
    assert.equal(maskMeta.height, b.mask_bbox_height);
    const maskShaBefore = crypto.createHash('sha256').update(maskStream.buffer).digest('hex');

    console.log('4. Verifying safe cache reuse across Translation/OCR AND Image Cleaning...');
    const bubbleRes2 = await rfDetrBubbleService.detectPageBubbles(proj.id, chap.id, page.id);
    assert.equal(bubbleRes2.cache_hit, true, 'Second bubble detection must hit cache');
    assert.equal(detectPageCalls, 1, 'Cache hit must NOT invoke ONNX inference again');
    assert.equal(bubbleRes2.bubbles[0].id, b.id);

    // Image Cleaning rebuilds mask from the EXACT cached detections without re-running ONNX
    // and without mutating the bubble's original unexpanded mask PNG!
    const rebuildRes = await cleaningService.rebuildMaskFromCachedDetections(
      proj.id,
      chap.id,
      page.id,
      { maskExpansionPx: 8, enabledClasses: { text: true, onomatopoeia: true, bubble: true, panel: false } }
    );
    assert.ok(rebuildRes.usedSegmentationMaskCount >= 2);
    assert.equal(detectPageCalls, 1, 'Image Cleaning rebuild must NOT re-run ONNX');
    const maskStreamAfter = rfDetrBubbleService.getBubbleMaskBuffer(proj.id, chap.id, page.id, b.id);
    const maskShaAfter = crypto.createHash('sha256').update(maskStreamAfter.buffer).digest('hex');
    assert.equal(
      maskShaAfter,
      maskShaBefore,
      'Image Cleaning expansion MUST NOT mutate cached bubble mask file'
    );

    console.log('5. Verifying Phase 5 Detection Job uses RF-DETR cache, preserves outer_bbox + segmentation, zero auto-translations...');
    const detJob = processingJobService.enqueueDetectionJob(proj.id, chap.id, page.id, {
      replaceExistingAi: true,
    });
    for (let i = 0; i < 40; i++) {
      const cur = processingJobService.getJobById(page.id, detJob.id);
      if (cur.status === 'completed' || cur.status === 'failed') break;
      await new Promise((r) => setTimeout(r, 50));
    }
    const finalDetJob = processingJobService.getJobById(page.id, detJob.id);
    assert.equal(finalDetJob.status, 'completed', `Job failed: ${finalDetJob.error_message}`);
    assert.equal(finalDetJob.provider_id, 'rfdetr_seg_2xl');
    assert.equal(detectPageCalls, 1, 'Phase 5 Detection Job must reuse valid RF-DETR cache!');

    const regions = textRegionService.listRegionsByPage(proj.id, chap.id, page.id);
    assert.equal(regions.length, 2, 'Expected 2 text regions (1 speech_bubble + 1 sfx)');
    const speechRegion = regions.find((r) => r.region_class === 'speech_bubble');
    assert.ok(speechRegion, 'Expected speech_bubble region inside class-2 bubble');
    assert.equal(speechRegion!.detection_provider, 'rfdetr_seg_2xl');
    assert.ok(speechRegion!.outer_bbox !== null, 'Expected enclosing class-2 bubble outer_bbox');
    assert.ok(
      speechRegion!.segmentation && speechRegion!.segmentation.length >= 6,
      'Expected bubble segmentation contour polygon attached to region'
    );
    for (const r of regions) {
      assert.equal(r.translated_text, '', 'MUST NOT auto-generate translations');
      assert.equal(r.translation_status, 'pending');
    }

    // Bubble list now reports the associated OCR text region ID non-destructively!
    const linkedBubbles = await rfDetrBubbleService.getPageBubbles(proj.id, chap.id, page.id);
    assert.ok(
      linkedBubbles.bubbles[0].associated_region_ids.includes(speechRegion!.id),
      'Bubble must non-destructively report associated OCR text region ID'
    );

    console.log('6. Verifying cache invalidation when source page image changes...');
    const pagePngB = await sharp({
      create: { width: 640, height: 640, channels: 3, background: { r: 210, g: 220, b: 230 } },
    })
      .png()
      .toBuffer();
    const savedNewImg = fileStorageService.saveProjectFile(
      proj.id,
      'original_page',
      'page-01-v2.png',
      pagePngB
    );
    const newAsset = assetRepository.create({
      id: crypto.randomUUID(),
      project_id: proj.id,
      chapter_id: chap.id,
      asset_type: 'original_page',
      file_name: 'page-01-v2.png',
      relative_path: savedNewImg.relativePath,
      mime_type: 'image/png',
      size_bytes: savedNewImg.sizeBytes,
      checksum_sha256: savedNewImg.checksumSha256,
      metadata_json: JSON.stringify({ width: 640, height: 640 }),
      created_at: new Date().toISOString(),
    });
    getDatabase()
      .prepare('UPDATE pages SET original_asset_id = ?, updated_at = ? WHERE id = ?')
      .run(newAsset.id, new Date().toISOString(), page.id);

    const invalidated = await rfDetrBubbleService.getPageBubbles(proj.id, chap.id, page.id);
    assert.equal(
      invalidated.cache_valid,
      false,
      'Cache MUST be invalidated when page original image changes'
    );
    assert.equal(invalidated.bubbles.length, 0);

    const refreshed = await rfDetrBubbleService.detectPageBubbles(proj.id, chap.id, page.id);
    assert.equal(refreshed.cache_hit, false);
    assert.equal(detectPageCalls, 2, 'Invalidated cache must trigger fresh RF-DETR inference');
    assert.equal(refreshed.bubbles.length, 1);

    console.log('7. Verifying existing YOLO architecture, Model Manager, and Training Docs are preserved...');
    assert.equal(getDetectionProvider('yolo_onnx').id, 'yolo_onnx');
    assert.equal(getDetectionProvider('custom_yolo_onnx').id, 'custom_yolo_onnx');
    const unifiedModels = unifiedModelManager.listModelStatuses();
    assert.ok(
      unifiedModels.some((m) => m.id === 'yolo-configured-local'),
      'YOLO entry must remain intact in Unified Model Manager'
    );
    assert.ok(
      fs.existsSync(path.resolve('docs/YOLO_CUSTOM_TRAINING_GUIDE.md')),
      'YOLO training documentation must remain intact'
    );

    console.log('8. Verifying Cleaning Editor wheel zoom math, drag-threshold panning, and DOM listener contract...');
    // Cursor-centered zoom in
    const zoomIn = computeCursorCenteredWheelZoom({
      currentZoom: 1,
      currentPan: { x: 40, y: 20 },
      cursorX: 240,
      cursorY: 180,
      deltaY: -100,
    });
    assert.ok(zoomIn.zoom > 1.0 && zoomIn.zoom <= 4);
    assert.ok(Math.abs(zoomIn.pan.x + zoomIn.imageX * zoomIn.zoom - 240) < 1e-6);
    assert.ok(Math.abs(zoomIn.pan.y + zoomIn.imageY * zoomIn.zoom - 180) < 1e-6);

    // Min/max bounds respected
    const clampedMin = computeCursorCenteredWheelZoom({
      currentZoom: 0.08,
      currentPan: { x: 0, y: 0 },
      cursorX: 100,
      cursorY: 100,
      deltaY: 500,
    });
    assert.equal(clampedMin.zoom, 0.08);
    const clampedMax = computeCursorCenteredWheelZoom({
      currentZoom: 4,
      currentPan: { x: 0, y: 0 },
      cursorX: 100,
      cursorY: 100,
      deltaY: -500,
    });
    assert.equal(clampedMax.zoom, 4);

    // Drag-threshold pan promotion
    assert.equal(shouldPromotePointerToPan(100, 100, 102, 103, 5), false);
    assert.equal(shouldPromotePointerToPan(100, 100, 106, 100, 5), true);

    // Static contract check on CleaningWorkspaceView.tsx
    const cleaningSrc = fs.readFileSync(
      path.resolve('client/src/components/chapters/CleaningWorkspaceView.tsx'),
      'utf8'
    );
    assert.ok(
      cleaningSrc.includes("addEventListener('wheel', handleNativeWheel, { passive: false })"),
      'Single-pane viewport must bind non-passive native wheel listener'
    );
    assert.ok(
      cleaningSrc.includes("addEventListener('wheel', leftHandler, { passive: false })") &&
        cleaningSrc.includes("addEventListener('wheel', rightHandler, { passive: false })"),
      'Side-by-side comparison panes must bind non-passive native wheel listeners'
    );
    assert.ok(
      cleaningSrc.includes("removeEventListener('wheel', handleNativeWheel)") &&
        cleaningSrc.includes("removeEventListener('wheel', leftHandler)") &&
        cleaningSrc.includes("removeEventListener('wheel', rightHandler)"),
      'All native wheel listeners must be cleaned up on unmount/view change'
    );
    assert.ok(
      !cleaningSrc.includes('onWheel={'),
      'Passive React onWheel props must be removed from CleaningWorkspaceView'
    );
    assert.ok(
      cleaningSrc.includes("mode: 'pending_detection_click'") &&
        cleaningSrc.includes('handleDetectionOverlayPointerDown'),
      'Detection overlays must support drag-through panning without blocking viewport movement'
    );

    // Also verify cleaningRepository cache record exists and matches
    const finalCache = cleaningRepository.getRfDetrPageCache(page.id);
    assert.ok(finalCache && finalCache.source_asset_id === newAsset.id && finalCache.bubble_count === 1);

    console.log('\nALL RF-DETR BUBBLE INTEGRATION & CLEANING EDITOR INTERACTION CHECKS PASSED!');
  } finally {
    closeDatabase();
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('VERIFICATION FAILED:', err);
  process.exit(1);
});
