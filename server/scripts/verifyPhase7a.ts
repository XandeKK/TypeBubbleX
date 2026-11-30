import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import sharp from 'sharp';

// Isolate all SQLite + storage + model writes in a temporary workspace
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'typebubblex-phase7a-verify-'));
process.env.TYPEBUBBLEX_DATA_DIR = tmpRoot;
process.env.NODE_ENV = 'test';

async function waitForJobTerminal<
  T extends { status: string; error_message: string | null; stage: string | null }
>(getJob: () => T, timeoutMs = 120_000): Promise<T> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const job = getJob();
    if (
      job.status === 'completed' ||
      job.status === 'detection_review' ||
      job.status === 'mask_review' ||
      job.status === 'failed' ||
      job.status === 'cancelled'
    ) {
      return job;
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Timed out waiting for cleaning job after ${timeoutMs}ms.`);
}

async function createSyntheticMangaPage(width: number, height: number): Promise<Buffer> {
  // White canvas with a black-bordered oval speech bubble containing bold dark Japanese-like strokes,
  // plus a textured halftone/striped illustrated region at the bottom (to test flat-fill safety & non-bubble preservation).
  const svg = `
  <svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
    <rect width="100%" height="100%" fill="#e6e6e6"/>
    <!-- Illustrated background panel with crisp diagonal lines & color gradient -->
    <defs>
      <linearGradient id="bgGrad" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="#3a506b"/>
        <stop offset="50%" stop-color="#5bc0be"/>
        <stop offset="100%" stop-color="#1c2541"/>
      </linearGradient>
      <pattern id="stripes" width="16" height="16" patternUnits="userSpaceOnUse" patternTransform="rotate(35)">
        <rect width="8" height="16" fill="#0b132b" opacity="0.45"/>
      </pattern>
    </defs>
    <rect x="40" y="40" width="${width - 80}" height="${height - 80}" fill="url(#bgGrad)" stroke="#111111" stroke-width="6"/>
    <rect x="40" y="${Math.round(height * 0.55)}" width="${width - 80}" height="${Math.round(height * 0.4)}" fill="url(#stripes)"/>

    <!-- Speech Bubble 1 (top half) -->
    <ellipse cx="${Math.round(width * 0.5)}" cy="${Math.round(height * 0.25)}" rx="${Math.round(width * 0.28)}" ry="${Math.round(height * 0.13)}" fill="#ffffff" stroke="#111111" stroke-width="6"/>
    <!-- Bold dark text inside speech bubble -->
    <text x="${Math.round(width * 0.5)}" y="${Math.round(height * 0.23)}" text-anchor="middle" font-family="sans-serif" font-weight="900" font-size="42" fill="#111111">HELLO</text>
    <text x="${Math.round(width * 0.5)}" y="${Math.round(height * 0.28)}" text-anchor="middle" font-family="sans-serif" font-weight="900" font-size="42" fill="#111111">WORLD!</text>

    <!-- Free text over patterned illustrated region (bottom half) -->
    <text x="${Math.round(width * 0.5)}" y="${Math.round(height * 0.78)}" text-anchor="middle" font-family="sans-serif" font-weight="900" font-size="54" fill="#ffffff" stroke="#111111" stroke-width="3">BOOM!!</text>
  </svg>`;

  return sharp(Buffer.from(svg)).png().toBuffer();
}

async function createTallWebtoonStrip(width: number, height: number): Promise<Buffer> {
  const svg = `
  <svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
    <rect width="100%" height="100%" fill="#d8dde6"/>
    <ellipse cx="400" cy="340" rx="220" ry="140" fill="#ffffff" stroke="#111" stroke-width="6"/>
    <text x="400" y="355" text-anchor="middle" font-family="sans-serif" font-weight="900" font-size="44" fill="#111">TOP PANEL</text>

    <ellipse cx="400" cy="1400" rx="220" ry="140" fill="#ffffff" stroke="#111" stroke-width="6"/>
    <text x="400" y="1415" text-anchor="middle" font-family="sans-serif" font-weight="900" font-size="44" fill="#111">MID PANEL</text>

    <ellipse cx="400" cy="2420" rx="220" ry="140" fill="#ffffff" stroke="#111" stroke-width="6"/>
    <text x="400" y="2435" text-anchor="middle" font-family="sans-serif" font-weight="900" font-size="44" fill="#111">END PANEL</text>
  </svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}

async function main() {
  const results: string[] = [];
  const logPass = (name: string, detail?: string) => {
    const line = `PASS: ${name}${detail ? ` — ${detail}` : ''}`;
    results.push(line);
    console.log(line);
  };

  try {
    // Dynamic imports AFTER setting TYPEBUBBLEX_DATA_DIR
    const { runMigrations } = await import('../db/migrator.ts');
    const { getDatabase, closeDatabase } = await import('../db/connection.ts');
    const { fileStorageService } = await import('../services/fileStorageService.ts');
    const { projectService } = await import('../services/projectService.ts');
    const { chapterService } = await import('../services/chapterService.ts');
    const { assetRepository } = await import('../repositories/assetRepository.ts');
    const { cleaningRepository } = await import('../repositories/cleaningRepository.ts');
    const { editorDocumentRepository } = await import('../repositories/editorDocumentRepository.ts');
    const { editorDocumentService } = await import('../services/editorDocumentService.ts');
    const { cleaningService } = await import('../services/cleaning/cleaningService.ts');
    const { modelManager } = await import('../services/cleaning/modelManager.ts');
    const {
      assertSafeModelDownloadUrl,
      ModelDownloadService,
      resolveSafeModelFilePath,
    } = await import('../services/cleaning/modelDownloadService.ts');
    const { CLEANING_MODEL_CATALOG, findCatalogModelById } = await import(
      '../services/cleaning/modelCatalog.ts'
    );
    const { maskGenerationService } = await import(
      '../services/cleaning/maskGenerationService.ts'
    );
    const { maskEditingService } = await import('../services/cleaning/maskEditingService.ts');
    const { inpaintingService } = await import('../services/cleaning/inpaintingService.ts');
    const { onnxInferenceService } = await import(
      '../services/cleaning/onnxInferenceService.ts'
    );
    const { comicTextDetectionService } = await import(
      '../services/cleaning/comicTextDetectionService.ts'
    );
    const { backupService } = await import('../services/backupService.ts');
    const { cleaningRouter } = await import('../routes/cleaningRoutes.ts');
    const { chapterRouter } = await import('../routes/chapterRoutes.ts');
    const { errorHandler } = await import('../middleware/errorHandler.ts');
    const {
      imageToScreenPoint,
      screenToImagePoint,
      createMaskHistory,
      pushMaskHistory,
      undoMaskHistory,
      redoMaskHistory,
    } = await import('../../shared/utils/maskCoordinates.ts');

    // -------------------------------------------------------------------------
    // 1. ZERO PYTHON ARTIFACTS CHECK
    // -------------------------------------------------------------------------
    assert.equal(
      fs.existsSync(path.resolve('server/python')),
      false,
      'server/python directory must not exist'
    );
    assert.equal(
      fs.existsSync(path.resolve('server/services/cleaning/cleaningProvider.ts')),
      false,
      'legacy Python cleaningProvider.ts must not exist'
    );
    logPass('Zero Python cleaning artifacts', 'server/python and cleaningProvider.ts absent');

    // -------------------------------------------------------------------------
    // 2. DATABASE MIGRATION 012
    // -------------------------------------------------------------------------
    fileStorageService.initializeStorage();
    runMigrations();
    const db = getDatabase();
    const tables = db
      .prepare(`SELECT name FROM sqlite_master WHERE type = 'table'`)
      .all() as Array<{ name: string }>;
    const tableNames = new Set(tables.map((t) => t.name));
    assert(tableNames.has('cleaning_models'), 'cleaning_models table must exist');
    assert(tableNames.has('cleaning_detections'), 'cleaning_detections table must exist');
    assert(tableNames.has('cleaning_masks'), 'cleaning_masks table must exist');
    assert(tableNames.has('cleaning_jobs'), 'cleaning_jobs table must exist');
    assert(tableNames.has('page_clean_versions'), 'page_clean_versions table must exist');
    logPass('Migration 012 schema', 'all 5 cleaning tables initialized cleanly');

    // -------------------------------------------------------------------------
    // 3. CATALOG INTEGRITY & SSRF / PATH TRAVERSAL GUARDS
    // -------------------------------------------------------------------------
    assert.equal(CLEANING_MODEL_CATALOG.length, 6, 'Expected 6 curated ONNX models');
    for (const entry of CLEANING_MODEL_CATALOG) {
      assert.equal(entry.sha256.length, 64, `Model ${entry.id} must have 64-char SHA-256`);
      assert.doesNotThrow(() => assertSafeModelDownloadUrl(entry.downloadUrl));
    }
    assert.throws(() => assertSafeModelDownloadUrl('http://huggingface.co/foo/bar.onnx'));
    assert.throws(() => assertSafeModelDownloadUrl('https://evil.example.com/model.onnx'));
    assert.throws(() => assertSafeModelDownloadUrl('https://127.0.0.1/model.onnx'));
    assert.throws(() => assertSafeModelDownloadUrl('https://169.254.169.254/latest/meta-data/'));
    assert.throws(() => assertSafeModelDownloadUrl('https://192.168.1.5/model.onnx'));
    assert.throws(() => resolveSafeModelFilePath(tmpRoot, '../escape.onnx'));
    assert.throws(() => resolveSafeModelFilePath(tmpRoot, 'sub/dir.onnx'));
    logPass('Catalog & SSRF/path guards', 'blocks HTTP, non-HF hosts, private IPs, and path traversal');

    // -------------------------------------------------------------------------
    // 4. MODEL DOWNLOAD SERVICE (DOWNLOAD, PAUSE+RESUME, CANCEL, SHA-256 CHECK)
    // -------------------------------------------------------------------------
    const testPayload = crypto.randomBytes(512 * 1024); // 512 KB
    const testPayloadSha256 = crypto.createHash('sha256').update(testPayload).digest('hex');
    let serveDelayMs = 0;

    const dlServer = http.createServer((req, res) => {
      if (req.url === '/corrupt.onnx') {
        res.writeHead(200, { 'Content-Length': String(testPayload.length) });
        const tampered = Buffer.from(testPayload);
        tampered[0] ^= 0xff;
        res.end(tampered);
        return;
      }

      const rangeHeader = req.headers.range;
      let start = 0;
      if (rangeHeader && rangeHeader.startsWith('bytes=')) {
        const parsedStart = Number(rangeHeader.replace('bytes=', '').split('-')[0]);
        if (Number.isFinite(parsedStart) && parsedStart > 0 && parsedStart < testPayload.length) {
          start = parsedStart;
        }
      }

      const slice = testPayload.subarray(start);
      if (start > 0) {
        res.writeHead(206, {
          'Content-Length': String(slice.length),
          'Content-Range': `bytes ${start}-${testPayload.length - 1}/${testPayload.length}`,
        });
      } else {
        res.writeHead(200, { 'Content-Length': String(slice.length) });
      }

      if (serveDelayMs <= 0) {
        res.end(slice);
        return;
      }

      const chunkSize = 32 * 1024;
      let offset = 0;
      const timer = setInterval(() => {
        if (res.destroyed) {
          clearInterval(timer);
          return;
        }
        const nextEnd = Math.min(slice.length, offset + chunkSize);
        res.write(slice.subarray(offset, nextEnd));
        offset = nextEnd;
        if (offset >= slice.length) {
          clearInterval(timer);
          res.end();
        }
      }, serveDelayMs);
      req.on('close', () => clearInterval(timer));
    });

    await new Promise<void>((resolve) => dlServer.listen(0, '127.0.0.1', resolve));
    const dlPort = (dlServer.address() as { port: number }).port;
    const dlDir = path.join(tmpRoot, 'dl-test');
    const dlService = new ModelDownloadService();
    const syntheticEntry = {
      ...CLEANING_MODEL_CATALOG[0],
      id: 'test-model',
      fileName: 'test-model.onnx',
      sizeBytes: testPayload.length,
      sha256: testPayloadSha256,
    };

    try {
      // 4a. Pause + HTTP Range Resume + SHA-256 verification
      serveDelayMs = 35;
      const partPath = path.join(dlDir, 'test-model.onnx.part');
      dlService.startDownload(syntheticEntry, {
        targetDir: dlDir,
        overrideUrl: `http://127.0.0.1:${dlPort}/model.onnx`,
        allowLocalhostForTest: true,
      });
      const waitStart = Date.now();
      while (Date.now() - waitStart < 3000) {
        if (fs.existsSync(partPath) && fs.statSync(partPath).size >= 32 * 1024) break;
        await new Promise((r) => setTimeout(r, 15));
      }
      const pausedState = dlService.pauseDownload(syntheticEntry, dlDir);
      assert.equal(pausedState.status, 'paused');
      await dlService.waitForDownload(syntheticEntry.id);
      assert(fs.existsSync(partPath), '.part file must be preserved after pause');
      const partialSize = fs.statSync(partPath).size;
      assert(partialSize > 0 && partialSize < testPayload.length, 'partial size must be in (0, total)');

      serveDelayMs = 0;
      dlService.startDownload(syntheticEntry, {
        targetDir: dlDir,
        overrideUrl: `http://127.0.0.1:${dlPort}/model.onnx`,
        allowLocalhostForTest: true,
      });
      const doneState = await dlService.waitForDownload(syntheticEntry.id);
      assert.equal(doneState?.status, 'completed', `Resume should complete, got ${doneState?.status} (${doneState?.error})`);
      const finalFile = path.join(dlDir, 'test-model.onnx');
      assert(fs.existsSync(finalFile), 'final file must exist after atomic rename');
      assert(!fs.existsSync(partPath), '.part file must be removed after completion');
      assert.equal(fs.statSync(finalFile).size, testPayload.length);
      fs.unlinkSync(finalFile);

      // 4b. Cancel cleanup
      serveDelayMs = 25;
      dlService.startDownload(syntheticEntry, {
        targetDir: dlDir,
        overrideUrl: `http://127.0.0.1:${dlPort}/model.onnx`,
        allowLocalhostForTest: true,
      });
      await new Promise((r) => setTimeout(r, 70));
      const cancelState = dlService.cancelDownload(syntheticEntry, dlDir);
      assert.equal(cancelState.status, 'cancelled');
      await dlService.waitForDownload(syntheticEntry.id);
      assert(!fs.existsSync(partPath), '.part file must be deleted on cancel');

      // 4c. Corrupted SHA-256 mismatch rejection
      serveDelayMs = 0;
      dlService.startDownload(syntheticEntry, {
        targetDir: dlDir,
        overrideUrl: `http://127.0.0.1:${dlPort}/corrupt.onnx`,
        allowLocalhostForTest: true,
      });
      const corruptState = await dlService.waitForDownload(syntheticEntry.id);
      assert.equal(corruptState?.status, 'failed');
      assert(corruptState?.error?.includes('SHA-256 checksum mismatch'));
      assert(!fs.existsSync(finalFile), 'corrupted file must not be moved to final path');
      assert(!fs.existsSync(partPath), 'corrupted .part must be deleted');
      logPass(
        'ModelDownloadService lifecycle',
        `pause at ${partialSize}B -> HTTP 206 resume -> SHA-256 verified; cancel & corrupt rejection verified`
      );
    } finally {
      dlServer.close();
    }

    // -------------------------------------------------------------------------
    // 5. CREATE ISOLATED PROJECT, CHAPTER & SYNTHETIC MANGA PAGE
    // -------------------------------------------------------------------------
    const project = projectService.createProject({
      title: 'Phase 7A Verification Manga',
      format: 'manga',
      source_language: 'ja',
      target_language: 'en',
      reading_direction: 'rtl',
    });
    const chapter = chapterService.createChapter(project.id, {
      title: 'Chapter 1',
      chapter_number: 1,
    });
    const mangaPng = await createSyntheticMangaPage(800, 1200);
    const originalSha256 = crypto.createHash('sha256').update(mangaPng).digest('hex');

    const importedPages = await chapterService.importPages(project.id, chapter.id, [
      { originalname: 'page-001.png', mimetype: 'image/png', buffer: mangaPng },
    ]);
    const page = importedPages[0];
    assert.equal(page.width, 800);
    assert.equal(page.height, 1200);
    const originalAsset = assetRepository.findById(page.original_asset_id!)!;
    const originalAbsPath = fileStorageService.resolveStorageFilePath(originalAsset.relative_path);

    // Verify coordinate conversion & undo/redo history utilities
    const vp = { offsetX: 50, offsetY: 20, scale: 0.5 };
    const screenPt = imageToScreenPoint(400, 600, vp);
    assert.deepEqual(screenPt, { x: 250, y: 320 });
    const imgPt = screenToImagePoint(screenPt.x, screenPt.y, vp, 800, 1200);
    assert.deepEqual(imgPt, { x: 400, y: 600 });
    let hist = createMaskHistory<string>('v0');
    hist = pushMaskHistory(hist, 'v1');
    hist = pushMaskHistory(hist, 'v2');
    hist = undoMaskHistory(hist);
    assert.equal(hist.present, 'v1');
    hist = redoMaskHistory(hist);
    assert.equal(hist.present, 'v2');
    logPass('Project fixture & mask coordinate/history utilities', '800x1200 page created, zoom/pan mapping & undo/redo exact');

    // -------------------------------------------------------------------------
    // 6. REAL ONNX MODEL VERIFICATION (IF PRESENT IN /tmp/tbx_inspect)
    // -------------------------------------------------------------------------
    const inspectDir = '/tmp/tbx_inspect';
    const realDetectorSrc = path.join(inspectDir, 'detector-v4-s_int8.onnx');
    const realAotSrc = path.join(inspectDir, 'aot.onnx');
    const realLamaSrc = path.join(inspectDir, 'lama-manga.onnx');
    const modelsTargetDir = modelManager.getModelsDir();
    fs.mkdirSync(modelsTargetDir, { recursive: true });

    const copyAndRegisterModel = async (srcPath: string, modelId: string) => {
      const entry = findCatalogModelById(modelId)!;
      const dstPath = path.join(modelsTargetDir, entry.fileName);
      fs.copyFileSync(srcPath, dstPath);
      return modelManager.validateInstalledModel(modelId);
    };

    if (fs.existsSync(realDetectorSrc)) {
      const detStatus = await copyAndRegisterModel(
        realDetectorSrc,
        'comic-text-bubble-detector-v4-s-int8'
      );
      assert.equal(detStatus.installed, true);
      assert.equal(detStatus.sha256Verified, true);
      assert.equal(detStatus.compatibilityStatus, 'compatible');
      const detInputNames = (detStatus.onnxMetadata?.inputs ?? []).map((i) => i.name);
      assert(detInputNames.includes('images'));
      assert(detInputNames.includes('orig_target_sizes'));

      // 6a. Real Stage 1 Detection Job via CleaningService
      const detJob = cleaningService.enqueueDetectionJob(project.id, chapter.id, page.id, {
        modelId: 'comic-text-bubble-detector-v4-s-int8',
        confidenceThreshold: 0.25,
      });
      const finishedDet = await waitForJobTerminal(() =>
        cleaningService.getJob(project.id, chapter.id, page.id, detJob.id)
      );
      assert.equal(
        finishedDet.status,
        'detection_review',
        `Detection job failed: ${finishedDet.error_message}`
      );

      const stateAfterDet = cleaningService.getPageCleaningState(project.id, chapter.id, page.id);
      assert.equal(stateAfterDet.summary.status, 'detection_available');
      assert(stateAfterDet.detections.length >= 2, 'Expected bubble + text detections');

      const bubbleDets = stateAfterDet.detections.filter((d) => d.class_name === 'bubble');
      const textDets = stateAfterDet.detections.filter((d) => d.class_name !== 'bubble');
      assert(bubbleDets.length >= 1, 'Expected at least 1 speech bubble outline detection');
      assert(textDets.length >= 1, 'Expected at least 1 text detection');
      for (const b of bubbleDets) {
        assert.equal(b.included_in_mask, false, 'Speech bubble outline MUST NOT default to included_in_mask');
      }
      for (const t of textDets) {
        assert.equal(t.included_in_mask, true, 'Text detections must default to included_in_mask');
        assert(t.x >= 0 && t.y >= 0 && t.x + t.width <= 800 && t.y + t.height <= 1200);
      }

      // Verify session caching & reuse (2nd call reuses cached InferenceSession)
      const cachedBefore = onnxInferenceService.listLoadedSessions().length;
      const tallBuf = await createTallWebtoonStrip(800, 2800);
      const tallPath = path.join(tmpRoot, 'tall-webtoon.png');
      fs.writeFileSync(tallPath, tallBuf);
      const tallDet = await comicTextDetectionService.detectPage(tallPath, {
        modelId: 'comic-text-bubble-detector-v4-s-int8',
        modelPath: detStatus.filePath!,
        confidenceThreshold: 0.25,
      });
      assert(tallDet.tilesProcessed >= 2, `Tall 800x2800 strip must tile, got ${tallDet.tilesProcessed}`);
      assert(tallDet.detections.length >= 3, 'Expected detections across tall webtoon panels');
      assert.equal(
        onnxInferenceService.listLoadedSessions().length,
        cachedBefore,
        'Detector session should be reused from cache'
      );
      logPass(
        'Real ONNX Detector (detector-v4-s_int8.onnx)',
        `page: ${textDets.length} text + ${bubbleDets.length} bubble outline(s); tall 800x2800: ${tallDet.tilesProcessed} tiles, ${tallDet.detections.length} dets (${tallDet.durationMs}ms), session reused`
      );

      // 6b. Real Stage 2 Mask Generation (must exclude bubble outlines and NOT auto-run inpainting)
      const maskJob = cleaningService.enqueueMaskGenerationJob(project.id, chapter.id, page.id, {
        maskExpansionPx: 8,
        mergeNearbyPx: 6,
      });
      const finishedMask = await waitForJobTerminal(() =>
        cleaningService.getJob(project.id, chapter.id, page.id, maskJob.id)
      );
      assert.equal(finishedMask.status, 'mask_review');

      const stateAfterMask = cleaningService.getPageCleaningState(project.id, chapter.id, page.id);
      assert.equal(stateAfterMask.summary.status, 'mask_available');
      assert(stateAfterMask.active_mask !== null);
      assert.equal(stateAfterMask.active_mask.width, 800);
      assert.equal(stateAfterMask.active_mask.height, 1200);
      assert.equal(
        stateAfterMask.clean_versions.length,
        0,
        'Mask generation must NOT auto-run inpainting'
      );

      // Verify binary mask values are strictly 0 or 255 and bubble border pixel is NOT masked
      const maskAsset = assetRepository.findById(stateAfterMask.active_mask.asset_id)!;
      const maskRaw = await sharp(fileStorageService.resolveStorageFilePath(maskAsset.relative_path))
        .greyscale()
        .raw()
        .toBuffer();
      let whiteCount = 0;
      for (let i = 0; i < maskRaw.length; i++) {
        assert(maskRaw[i] === 0 || maskRaw[i] === 255, `Non-binary mask value ${maskRaw[i]}`);
        if (maskRaw[i] === 255) whiteCount++;
      }
      assert(whiteCount > 1000 && whiteCount < maskRaw.length * 0.35, `Reasonable text mask coverage (${whiteCount} px)`);
      // Bubble outline border top at (400, 144) should stay preserved (0)
      assert.equal(maskRaw[144 * 800 + 400], 0, 'Speech bubble top border outline must stay unmasked');
      logPass(
        'Stage 2 Binary Mask Generation',
        `exact 800x1200 binary PNG, ${whiteCount} text px masked, bubble outline preserved, no auto-inpaint`
      );
    } else {
      // Fallback deterministic detection seed if temporary models aren't present
      const generated = await maskGenerationService.generateMaskFromDetections({
        width: 800,
        height: 1200,
        detections: [
          {
            id: 'b1',
            class_name: 'bubble',
            confidence: 0.99,
            x: 176,
            y: 144,
            width: 448,
            height: 312,
            included_in_mask: false,
          },
          {
            id: 't1',
            class_name: 'text_bubble',
            confidence: 0.95,
            x: 295,
            y: 235,
            width: 210,
            height: 125,
            included_in_mask: true,
          },
        ],
        maskExpansionPx: 8,
        mergeNearbyPx: 6,
      });
      assert.equal(generated.excludedBubbleCount, 1);
      await cleaningService.savePageMask(project.id, chapter.id, page.id, generated.maskPngBuffer, {
        sourceType: 'provider_generated',
      });
      logPass('Stage 2 Binary Mask Generation (synthetic detections)', 'excluded bubble outline');
    }

    // -------------------------------------------------------------------------
    // 7. STAGE 3 MANUAL MASK EDITING NORMALIZATION
    // -------------------------------------------------------------------------
    // Create a clean mask covering strictly the text inside the white speech bubble (for clean AOT/LaMa/flat-fill assertions)
    // plus a second mask covering both bubble text AND patterned BOOM text (to test flat-fill variance protection!)
    const dualMaskSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="1200">
      <rect width="800" height="1200" fill="#000000"/>
      <rect x="290" y="230" width="220" height="130" fill="#ffffff"/>
      <rect x="275" y="885" width="250" height="75" fill="#ffffff"/>
    </svg>`;
    const dualMaskBuf = await sharp(Buffer.from(dualMaskSvg)).png().toBuffer();
    const savedEditedMask = await cleaningService.savePageMask(
      project.id,
      chapter.id,
      page.id,
      dualMaskBuf
    );
    assert.equal(savedEditedMask.width, 800);
    assert.equal(savedEditedMask.height, 1200);
    assert.equal(savedEditedMask.is_active, true);
    const normCheck = await maskEditingService.validateAndNormalizeMaskBuffer(dualMaskBuf, 800, 1200);
    assert(normCheck.maskedPixelCount > 40_000);
    logPass('Stage 3 Manual Mask Editing', `normalized to exact 800x1200 (${normCheck.maskedPixelCount} masked px)`);

    // Helper to assert unmasked pixels are 100% bit-for-bit identical to original
    const origRgb = await sharp(originalAbsPath).removeAlpha().raw().toBuffer();
    const maskAssetNow = assetRepository.findById(savedEditedMask.asset_id)!;
    const maskRawNow = await sharp(fileStorageService.resolveStorageFilePath(maskAssetNow.relative_path))
      .greyscale()
      .raw()
      .toBuffer();

    const verifyCleanOutput = async (cleanAssetId: string, label: string, expectBubbleBright = true) => {
      const cleanAsset = assetRepository.findById(cleanAssetId)!;
      const cleanAbsPath = fileStorageService.resolveStorageFilePath(cleanAsset.relative_path);
      const cleanMeta = await sharp(cleanAbsPath).metadata();
      assert.equal(cleanMeta.width, 800, `${label}: width must match 800`);
      assert.equal(cleanMeta.height, 1200, `${label}: height must match 1200`);

      const cleanRgb = await sharp(cleanAbsPath).removeAlpha().raw().toBuffer();
      let unmaskedMismatch = 0;
      for (let i = 0; i < maskRawNow.length; i++) {
        if (maskRawNow[i] === 0) {
          const idx = i * 3;
          if (
            cleanRgb[idx] !== origRgb[idx] ||
            cleanRgb[idx + 1] !== origRgb[idx + 1] ||
            cleanRgb[idx + 2] !== origRgb[idx + 2]
          ) {
            unmaskedMismatch++;
          }
        }
      }
      assert.equal(unmaskedMismatch, 0, `${label}: unmasked pixels must be 100% untouched`);

      if (expectBubbleBright) {
        // Measure average brightness inside the speech bubble text box (310..490, 250..340)
        let sumOrig = 0;
        let sumClean = 0;
        let count = 0;
        for (let y = 250; y < 340; y++) {
          for (let x = 310; x < 490; x++) {
            const idx = (y * 800 + x) * 3;
            sumOrig += (origRgb[idx] + origRgb[idx + 1] + origRgb[idx + 2]) / 3;
            sumClean += (cleanRgb[idx] + cleanRgb[idx + 1] + cleanRgb[idx + 2]) / 3;
            count++;
          }
        }
        const origAvg = sumOrig / count;
        const cleanAvg = sumClean / count;
        assert(
          cleanAvg > 240 && cleanAvg > origAvg + 25,
          `${label}: expected dark text (${origAvg.toFixed(1)}) inside white bubble to be cleaned to >240, got ${cleanAvg.toFixed(1)}`
        );
        return { origAvg: Number(origAvg.toFixed(1)), cleanAvg: Number(cleanAvg.toFixed(1)) };
      }
      return { origAvg: 0, cleanAvg: 0 };
    };

    // -------------------------------------------------------------------------
    // 8. STAGE 4A: FLAT-BACKGROUND FILL (WITH BORDER VARIANCE PROTECTION)
    // -------------------------------------------------------------------------
    const flatJob = cleaningService.enqueueInpaintingJob(project.id, chapter.id, page.id, {
      strategy: 'flat_background_fill',
      flatFillVarianceThreshold: 14,
    });
    const finishedFlat = await waitForJobTerminal(() =>
      cleaningService.getJob(project.id, chapter.id, page.id, flatJob.id)
    );
    assert.equal(finishedFlat.status, 'completed', `Flat fill failed: ${finishedFlat.error_message}`);
    const flatStats = await verifyCleanOutput(finishedFlat.output_asset_id!, 'flat_background_fill');
    const flatLogs = cleaningService.getJob(project.id, chapter.id, page.id, flatJob.id).logs ?? '';
    assert(
      flatLogs.includes('non-uniform'),
      `Flat fill MUST warn & skip textured BOOM region; logs: ${flatLogs}`
    );
    logPass(
      'Stage 4 Flat-Background Fill',
      `bubble text brightness ${flatStats.origAvg} -> ${flatStats.cleanAvg}, non-uniform region skipped with warning, unmasked pixels 100% untouched`
    );

    // -------------------------------------------------------------------------
    // 8B. STAGE 4B: REAL AOT INPAINTING ONNX (aot.onnx)
    // -------------------------------------------------------------------------
    if (fs.existsSync(realAotSrc)) {
      const aotStatus = await copyAndRegisterModel(realAotSrc, 'aot-inpainting-onnx');
      assert.equal(aotStatus.installed, true);
      assert.equal(aotStatus.sha256Verified, true);
      assert.equal(aotStatus.compatibilityStatus, 'compatible');

      const aotStart = Date.now();
      const aotJob = cleaningService.enqueueInpaintingJob(project.id, chapter.id, page.id, {
        strategy: 'aot_inpainting_onnx',
        modelId: 'aot-inpainting-onnx',
      });
      const finishedAot = await waitForJobTerminal(() =>
        cleaningService.getJob(project.id, chapter.id, page.id, aotJob.id)
      );
      assert.equal(finishedAot.status, 'completed', `AOT failed: ${finishedAot.error_message}`);
      const aotStats = await verifyCleanOutput(finishedAot.output_asset_id!, 'aot_inpainting_onnx');
      logPass(
        'Stage 4 Real ONNX Inpainting (aot.onnx)',
        `bubble text brightness ${aotStats.origAvg} -> ${aotStats.cleanAvg} in ${Date.now() - aotStart}ms, unmasked pixels 100% untouched`
      );
    }

    // -------------------------------------------------------------------------
    // 8C. STAGE 4C: REAL LAMA MANGA INPAINTING ONNX (lama-manga.onnx)
    // -------------------------------------------------------------------------
    if (fs.existsSync(realLamaSrc)) {
      const lamaStatus = await copyAndRegisterModel(realLamaSrc, 'lama-manga-onnx');
      assert.equal(lamaStatus.installed, true);
      assert.equal(lamaStatus.sha256Verified, true);
      assert.equal(lamaStatus.compatibilityStatus, 'compatible');

      const lamaStart = Date.now();
      const lamaJob = cleaningService.enqueueInpaintingJob(project.id, chapter.id, page.id, {
        strategy: 'lama_manga_onnx',
        modelId: 'lama-manga-onnx',
      });
      const finishedLama = await waitForJobTerminal(() =>
        cleaningService.getJob(project.id, chapter.id, page.id, lamaJob.id)
      );
      assert.equal(finishedLama.status, 'completed', `LaMa failed: ${finishedLama.error_message}`);
      const lamaStats = await verifyCleanOutput(finishedLama.output_asset_id!, 'lama_manga_onnx');
      logPass(
        'Stage 4 Real ONNX Inpainting (lama-manga.onnx)',
        `bubble text brightness ${lamaStats.origAvg} -> ${lamaStats.cleanAvg} in ${Date.now() - lamaStart}ms, tiled 512x512, unmasked pixels 100% untouched`
      );
    }

    // -------------------------------------------------------------------------
    // 9. STAGE 5 APPROVAL / REJECTION, IMMUTABILITY & EXTERNAL CLEAN IMPORT
    // -------------------------------------------------------------------------
    const stateBeforeApprove = cleaningService.getPageCleaningState(project.id, chapter.id, page.id);
    assert.equal(stateBeforeApprove.summary.status, 'clean_available');
    const latestVersion = stateBeforeApprove.clean_versions[0];
    assert(latestVersion);

    const stateApproved = cleaningService.approveCleanVersion(
      project.id,
      chapter.id,
      page.id,
      latestVersion.id
    );
    assert.equal(stateApproved.summary.status, 'clean_approved');
    assert.equal(stateApproved.summary.approved_clean_asset_id, latestVersion.asset_id);

    // Reject & verify rollback to clean_available / mask_available
    const stateRejected = cleaningService.rejectCleanVersion(
      project.id,
      chapter.id,
      page.id,
      latestVersion.id
    );
    assert.equal(stateRejected.summary.approved_clean_asset_id, null);

    // Re-approve for backup/restore test
    cleaningService.approveCleanVersion(project.id, chapter.id, page.id, latestVersion.id);

    // External clean page import (with intentional dimension mismatch warning check)
    const mismatchedCleanPng = await sharp({
      create: { width: 400, height: 600, channels: 3, background: { r: 255, g: 255, b: 255 } },
    })
      .png()
      .toBuffer();
    const extImport = await cleaningService.importExternalCleanPages(
      project.id,
      chapter.id,
      [{ originalname: 'ext-clean-1.png', mimetype: 'image/png', buffer: mismatchedCleanPng }],
      [{ fileIndex: 0, pageId: page.id, approveImmediately: false }]
    );
    assert.equal(extImport.succeeded, 1);
    assert.equal(extImport.items.length, 1);
    assert.equal(extImport.items[0].dimensionMismatch, true);
    assert(extImport.items[0].warnings.length >= 1, 'Expected dimension mismatch warning');

    // Verify original page file SHA-256 is 100% untouched
    const originalShaAfter = crypto
      .createHash('sha256')
      .update(fs.readFileSync(originalAbsPath))
      .digest('hex');
    assert.equal(originalShaAfter, originalSha256, 'Original page asset MUST NEVER be modified');
    logPass('Stage 5 Approval/Rejection & External Import', 'original SHA-256 immutable, dimension mismatch warned');

    // -------------------------------------------------------------------------
    // 9B. TYPESET EDITOR TRANSFER, STRUCTURAL LOCKING, MIGRATION & BRUSH MATH
    // -------------------------------------------------------------------------
    // (a) Fresh Typeset document on a page with an approved clean version must default to 'clean'
    //     and MUST NOT contain any base ImageLayer inside document.layers (structural lock).
    const initialEditorDoc = editorDocumentService.getOrCreateForPage(project.id, chapter.id, page.id);
    assert(initialEditorDoc.document.pageBackground, 'pageBackground must be populated');
    assert.equal(initialEditorDoc.document.pageBackground.activeVersion, 'clean');
    assert.equal(initialEditorDoc.document.pageBackground.originalAssetId, page.original_asset_id);
    assert.equal(initialEditorDoc.document.pageBackground.cleanAssetId, latestVersion.asset_id);
    assert.equal(initialEditorDoc.document.pageBackground.cleanVersionId, latestVersion.id);
    assert.equal(
      initialEditorDoc.document.layers.some((l) => l.type === 'image'),
      false,
      'Page image must NOT be stored as an editable ImageLayer in document.layers'
    );

    // (b) Save rich editable text + mask layers and verify approving/switching/rejecting preserves them 100%
    const customLayers: import('../../shared/types/editor.ts').EditorLayer[] = [
      {
        id: 'mask-1',
        type: 'mask',
        name: 'Speech Bubble Patch',
        parentId: null,
        order: 0,
        visible: true,
        locked: false,
        opacity: 1,
        x: 280,
        y: 220,
        width: 240,
        height: 150,
        rotation: 0,
        scaleX: 1,
        scaleY: 1,
        blendMode: 'normal',
        shape: 'ellipse',
        inverted: false,
        cornerRadius: 0,
        targetLayerIds: [],
      },
      {
        id: 'text-1',
        type: 'text',
        name: 'Dialogue 01',
        parentId: null,
        order: 1,
        visible: true,
        locked: false,
        opacity: 1,
        x: 310,
        y: 245,
        width: 190,
        height: 100,
        rotation: 4.5,
        scaleX: 1,
        scaleY: 1,
        blendMode: 'normal',
        text: 'Hello, clean world!',
        fontFamily: 'Inter',
        fontSize: 24,
        fontWeight: '700',
        color: '#111111',
        align: 'center',
        lineHeight: 1.2,
        letterSpacing: 0,
        wordWrap: true,
        regionMetadata: {
          regionId: 'region-abc',
          readingOrder: 1,
          regionClass: 'speech_bubble',
          correctedSourceText: 'HELLO WORLD!',
          ocrRawText: 'HELLO WORLD!',
          orientationMode: 'horizontal',
          attributionType: 'unknown_speaker',
          speakerCharacterId: null,
          speakerLabel: 'Unknown',
          importedTranslationSnapshot: 'Hello, clean world!',
          importedAt: new Date().toISOString(),
        },
      },
    ];
    editorDocumentService.saveForPage(project.id, chapter.id, page.id, {
      ...initialEditorDoc.document,
      layers: customLayers,
    });

    // Switch Original <-> Clean via setPageBackgroundVersion and assert layers are untouched byte-for-byte
    const switchedToOriginal = editorDocumentService.setPageBackgroundVersion(
      project.id,
      chapter.id,
      page.id,
      'original'
    );
    assert.equal(switchedToOriginal.document.pageBackground?.activeVersion, 'original');
    assert.deepEqual(switchedToOriginal.document.layers, customLayers);

    // Approving a clean version while an existing document is on 'original' must update background to 'clean'
    // WITHOUT touching text layers, masks, transforms, or regionMetadata!
    cleaningService.approveCleanVersion(project.id, chapter.id, page.id, latestVersion.id);
    const reloadedAfterApprove = editorDocumentService.getOrCreateForPage(
      project.id,
      chapter.id,
      page.id
    );
    assert.equal(reloadedAfterApprove.document.pageBackground?.activeVersion, 'clean');
    assert.equal(reloadedAfterApprove.document.pageBackground?.cleanAssetId, latestVersion.asset_id);
    assert.deepEqual(reloadedAfterApprove.document.layers, customLayers);

    // Rejecting the approved clean version safely falls back to 'original' while keeping all layers intact
    cleaningService.rejectCleanVersion(project.id, chapter.id, page.id, latestVersion.id);
    const reloadedAfterReject = editorDocumentService.getOrCreateForPage(
      project.id,
      chapter.id,
      page.id
    );
    assert.equal(reloadedAfterReject.document.pageBackground?.activeVersion, 'original');
    assert.equal(reloadedAfterReject.document.pageBackground?.cleanAssetId, null);
    assert.deepEqual(reloadedAfterReject.document.layers, customLayers);

    // Re-approve so clean version is active again for legacy migration, backup/restore, and API tests
    cleaningService.approveCleanVersion(project.id, chapter.id, page.id, latestVersion.id);

    // (c) Legacy base ImageLayer migration check: inject a legacy doc with an editable base ImageLayer at (0,0)
    //     and confirm getOrCreateForPage promotes it to pageBackground and preserves all user layers.
    const legacyDocPayload = {
      version: 1,
      pageId: page.id,
      width: 800,
      height: 1200,
      backgroundColor: '#000000',
      layers: [
        {
          id: 'legacy-base-img',
          type: 'image',
          name: 'Original Page',
          visible: true,
          locked: false,
          opacity: 1,
          x: 0,
          y: 0,
          width: 800,
          height: 1200,
          rotation: 0,
          scaleX: 1,
          scaleY: 1,
          assetId: page.original_asset_id!,
        },
        ...customLayers,
      ],
    };
    editorDocumentRepository.updateByPageId(page.id, {
      width: 800,
      height: 1200,
      document_json: JSON.stringify(legacyDocPayload),
      version: reloadedAfterReject.version + 1,
      updated_at: new Date().toISOString(),
    });
    const migratedDoc = editorDocumentService.getOrCreateForPage(project.id, chapter.id, page.id);
    assert.equal(migratedDoc.document.pageBackground?.activeVersion, 'clean');
    assert.equal(migratedDoc.document.pageBackground?.cleanAssetId, latestVersion.asset_id);
    assert.equal(
      migratedDoc.document.layers.some((l) => l.id === 'legacy-base-img'),
      false,
      'Legacy base page ImageLayer must be stripped out of editable layers into pageBackground'
    );
    assert.deepEqual(migratedDoc.document.layers, customLayers);

    // (d) Brush cursor zoom footprint math verification (diameter = brushSize * zoom)
    for (const [brushSize, zoom] of [
      [36, 0.25],
      [36, 0.5],
      [36, 1.0],
      [36, 2.0],
      [120, 1.5],
    ]) {
      const screenDiameter = brushSize * zoom;
      const p1 = imageToScreenPoint(100, 100, { offsetX: 40, offsetY: 20, scale: zoom });
      const p2 = imageToScreenPoint(100 + brushSize, 100, { offsetX: 40, offsetY: 20, scale: zoom });
      assert.equal(Math.abs(p2.x - p1.x - screenDiameter) < 1e-6, true);
    }
    logPass(
      'Typeset Editor Clean Transfer & Structural Background Lock',
      'approved clean active on load, zero editable base ImageLayer, layers preserved across approve/switch/reject, legacy migration & brush zoom math verified'
    );

    // -------------------------------------------------------------------------
    // 10. FAILURE ISOLATION (CORRUPTED ONNX FILE)
    // -------------------------------------------------------------------------
    const corruptModelPath = path.join(tmpRoot, 'corrupt-test.onnx');
    fs.writeFileSync(corruptModelPath, Buffer.from('not-a-valid-onnx-protobuf'));
    await assert.rejects(() =>
      onnxInferenceService.inspectModel('corrupt-test', corruptModelPath, 'cpu', false)
    );
    await assert.rejects(() =>
      inpaintingService.inpaintPage(
        originalAbsPath,
        fileStorageService.resolveStorageFilePath(maskAssetNow.relative_path),
        {
          strategy: 'aot_inpainting_onnx',
          modelId: 'corrupt-test',
          modelPath: corruptModelPath,
        }
      )
    );
    logPass('Failure isolation', 'corrupted ONNX file fails cleanly without crashing Node process');

    // -------------------------------------------------------------------------
    // 11. BACKUP & RESTORE (INCLUDING cleaning_detections + restore_as_copy)
    // -------------------------------------------------------------------------
    const backup = await backupService.createProjectArchiveBackup(project.id, 'phase7a-verify');
    const backupZipAbs = backupService.resolveArchivePath(backup.fileName);
    const validArchive = await backupService.validateBackupArchive(backupZipAbs, backup.fileName);
    assert.equal(validArchive.valid, true);
    const restored = await backupService.restoreBackupArchive({
      archivePath: backupZipAbs,
      conflictMode: 'restore_as_copy',
    });
    const restoredProject = projectService.getProjectById(restored.restoredProjectId!);
    assert.equal(restoredProject.chapters.length, 1);
    const restoredChapter = chapterService.getChapterDetail(
      restoredProject.id,
      restoredProject.chapters[0].id
    );
    assert.equal(restoredChapter.pages.length, 1);
    const restoredCleaning = cleaningService.getPageCleaningState(
      restoredProject.id,
      restoredChapter.id,
      restoredChapter.pages[0].id
    );
    assert.equal(
      restoredCleaning.detections.length,
      cleaningRepository.listDetectionsByPageId(page.id).length
    );
    assert.equal(restoredCleaning.masks.length, stateApproved.masks.length);
    assert(restoredCleaning.clean_versions.length >= 2);
    const restoredEditorDoc = editorDocumentService.getOrCreateForPage(
      restoredProject.id,
      restoredChapter.id,
      restoredChapter.pages[0].id
    );
    assert.equal(restoredEditorDoc.document.pageBackground?.activeVersion, 'clean');
    assert.equal(
      restoredEditorDoc.document.pageBackground?.originalAssetId,
      restoredChapter.pages[0].original_asset_id
    );
    assert.equal(
      restoredEditorDoc.document.pageBackground?.cleanAssetId,
      restoredCleaning.summary.approved_clean_asset_id
    );
    assert.notEqual(
      restoredEditorDoc.document.pageBackground?.cleanAssetId,
      latestVersion.asset_id,
      'Restored project copy must remap pageBackground.cleanAssetId to new project asset'
    );
    assert.equal(restoredEditorDoc.document.layers.length, customLayers.length);
    logPass(
      'Backup & Restore (restore_as_copy)',
      `preserved ${restoredCleaning.detections.length} detections, ${restoredCleaning.masks.length} masks, ${restoredCleaning.clean_versions.length} clean versions & remapped pageBackground`
    );

    // -------------------------------------------------------------------------
    // 12. EXPRESS HTTP API ROUTES SMOKE TEST
    // -------------------------------------------------------------------------
    const app = express();
    app.use(express.json());
    app.use('/api/cleaning', cleaningRouter);
    app.use('/api/projects/:projectId/chapters', chapterRouter);
    app.use(errorHandler);

    const apiServer = http.createServer(app);
    await new Promise<void>((resolve) => apiServer.listen(0, '127.0.0.1', resolve));
    const apiPort = (apiServer.address() as { port: number }).port;
    const baseUrl = `http://127.0.0.1:${apiPort}`;

    try {
      const rtResp = await fetch(`${baseUrl}/api/cleaning/runtime`);
      assert.equal(rtResp.status, 200);
      const rtJson = (await rtResp.json()) as {
        data: { engine: string; models: unknown[]; onnxRuntimeVersion: string };
      };
      assert.equal(rtJson.data.engine, 'nodejs_onnxruntime');
      assert.equal(rtJson.data.models.length, 6);

      const pageCleanResp = await fetch(
        `${baseUrl}/api/projects/${project.id}/chapters/${chapter.id}/pages/${page.id}/cleaning`
      );
      assert.equal(pageCleanResp.status, 200);
      const pageCleanJson = (await pageCleanResp.json()) as {
        data: { summary: { status: string }; masks: unknown[]; clean_versions: unknown[] };
      };
      assert.equal(pageCleanJson.data.summary.status, 'clean_approved');

      // Validate Zod error rejection on invalid strategy
      const badJobResp = await fetch(
        `${baseUrl}/api/projects/${project.id}/chapters/${chapter.id}/pages/${page.id}/cleaning/jobs/inpaint`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ strategy: 'python_panel_cleaner' }),
        }
      );
      assert.equal(badJobResp.status, 400);

      // Verify PATCH /editor/background toggles Original <-> Clean cleanly and rejects invalid versions
      const switchOrigResp = await fetch(
        `${baseUrl}/api/projects/${project.id}/chapters/${chapter.id}/pages/${page.id}/editor/background`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ activeVersion: 'original' }),
        }
      );
      assert.equal(switchOrigResp.status, 200);
      const switchOrigJson = (await switchOrigResp.json()) as {
        data: { document: { pageBackground?: { activeVersion: string }; layers: unknown[] } };
      };
      assert.equal(switchOrigJson.data.document.pageBackground?.activeVersion, 'original');
      assert.equal(switchOrigJson.data.document.layers.length, customLayers.length);

      const switchCleanResp = await fetch(
        `${baseUrl}/api/projects/${project.id}/chapters/${chapter.id}/pages/${page.id}/editor/background`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ activeVersion: 'clean' }),
        }
      );
      assert.equal(switchCleanResp.status, 200);
      const switchCleanJson = (await switchCleanResp.json()) as {
        data: { document: { pageBackground?: { activeVersion: string } } };
      };
      assert.equal(switchCleanJson.data.document.pageBackground?.activeVersion, 'clean');

      const badBgResp = await fetch(
        `${baseUrl}/api/projects/${project.id}/chapters/${chapter.id}/pages/${page.id}/editor/background`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ activeVersion: 'invalid_mode' }),
        }
      );
      assert.equal(badBgResp.status, 400);

      logPass(
        'Express Cleaning & Editor Background API smoke test',
        `GET /api/cleaning/runtime (${rtJson.data.onnxRuntimeVersion}), GET page cleaning, PATCH /editor/background & Zod validation verified`
      );
    } finally {
      apiServer.close();
    }

    // Release cached ONNX sessions & DB cleanly before exit
    await onnxInferenceService.releaseAllSessions();
    closeDatabase();

    console.log('\nALL PHASE 7A VERIFICATION CHECKS PASSED:', results.length);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('PHASE 7A VERIFICATION FAILED:', err);
  process.exit(1);
});
