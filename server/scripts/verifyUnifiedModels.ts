import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { attachErrorMiddleware, createExpressApp } from '../app.ts';
import { getDatabase } from '../db/connection.ts';
import { runMigrations } from '../db/migrator.ts';
import {
  assertSafeModelDownloadUrl,
  modelDownloadService,
  resolveSafeModelFilePath,
} from '../services/cleaning/modelDownloadService.ts';
import {
  findUnifiedCatalogModelById,
  YOLO_LOCAL_MODEL_ID,
} from '../services/models/unifiedModelCatalog.ts';
import { unifiedModelManager } from '../services/models/unifiedModelManager.ts';
import { MangaOcrOnnxProvider, PaddleOcrOnnxProvider } from '../services/ocr/ocrProvider.ts';
import { settingsService } from '../services/settingsService.ts';

function sha256Of(buf: Buffer): string {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

async function testBundleDownloadLifecycleWithMockServer(): Promise<void> {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tbx-unified-bundle-'));
  const fileA = Buffer.alloc(128 * 1024, 0x41); // 128 KB 'A'
  const fileB = Buffer.from('token_0\ntoken_1\ntoken_2\n', 'utf8');
  const shaA = sha256Of(fileA);
  const shaB = sha256Of(fileB);

  let rangeRequestsSeen = 0;

  const server = http.createServer((req, res) => {
    const urlPath = req.url ?? '/';
    const payload = urlPath === '/a.bin' ? fileA : urlPath === '/b.txt' ? fileB : null;
    if (!payload) {
      res.writeHead(404);
      res.end('Not found');
      return;
    }

    const rangeHeader = req.headers.range;
    if (rangeHeader && rangeHeader.startsWith('bytes=')) {
      rangeRequestsSeen++;
      const start = Number(rangeHeader.replace('bytes=', '').split('-')[0]) || 0;
      const slice = payload.subarray(start);
      res.writeHead(206, {
        'Content-Type': 'application/octet-stream',
        'Content-Length': String(slice.length),
        'Content-Range': `bytes ${start}-${payload.length - 1}/${payload.length}`,
      });
      res.end(slice);
      return;
    }

    res.writeHead(200, {
      'Content-Type': 'application/octet-stream',
      'Content-Length': String(payload.length),
    });

    // Stream fileA slowly in chunks so pause can interrupt cleanly
    if (urlPath === '/a.bin') {
      let offset = 0;
      const chunkSize = 16 * 1024;
      const sendNext = () => {
        if (res.destroyed) return;
        if (offset >= payload.length) {
          res.end();
          return;
        }
        const chunk = payload.subarray(offset, Math.min(payload.length, offset + chunkSize));
        offset += chunk.length;
        res.write(chunk);
        setTimeout(sendNext, 25);
      };
      sendNext();
      return;
    }

    res.end(payload);
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert(address && typeof address === 'object');
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    const artifacts = [
      {
        key: 'a',
        targetDir: tmpDir,
        fileName: 'a.bin',
        downloadUrl: `${baseUrl}/a.bin`,
        sizeBytes: fileA.length,
        sha256: shaA,
      },
      {
        key: 'b',
        targetDir: tmpDir,
        fileName: 'b.txt',
        downloadUrl: `${baseUrl}/b.txt`,
        sizeBytes: fileB.length,
        sha256: shaB,
      },
    ];

    // 1. Start bundle download, pause mid-stream, then resume via HTTP 206
    modelDownloadService.startBundleDownload('test-bundle-resume', artifacts, {
      allowLocalhostForTest: true,
    });
    await new Promise((r) => setTimeout(r, 70));
    const paused = modelDownloadService.pauseBundleDownload('test-bundle-resume', artifacts);
    assert.equal(paused.status, 'paused', 'Expected paused state');
    await modelDownloadService.waitForDownload('test-bundle-resume');
    assert(fs.existsSync(path.join(tmpDir, 'a.bin.part')), 'Expected .part file retained after pause');

    let completedResults: Array<{ key: string; reusedExisting: boolean }> = [];
    modelDownloadService.startBundleDownload('test-bundle-resume', artifacts, {
      allowLocalhostForTest: true,
      onCompleted: (results) => {
        completedResults = results.map((r) => ({
          key: r.key,
          reusedExisting: r.reusedExisting,
        }));
      },
    });
    const finalState = await modelDownloadService.waitForDownload('test-bundle-resume');
    assert.equal(finalState?.status, 'completed', 'Expected resumed bundle download to complete');
    assert(rangeRequestsSeen >= 1, 'Expected HTTP 206 Range request on resume');
    assert.equal(completedResults.length, 2);
    assert(fs.existsSync(path.join(tmpDir, 'a.bin')));
    assert(fs.existsSync(path.join(tmpDir, 'b.txt')));
    assert(!fs.existsSync(path.join(tmpDir, 'a.bin.part')));

    // 2. Shared artifact reuse (re-running bundle reuses verified files without duplicating)
    let reusedCount = 0;
    modelDownloadService.clearState('test-bundle-resume');
    modelDownloadService.startBundleDownload('test-bundle-reuse', artifacts, {
      allowLocalhostForTest: true,
      onCompleted: (results) => {
        reusedCount = results.filter((r) => r.reusedExisting).length;
      },
    });
    const reuseState = await modelDownloadService.waitForDownload('test-bundle-reuse');
    assert.equal(reuseState?.status, 'completed');
    assert.equal(reusedCount, 2, 'Expected both verified artifacts to be reused cleanly');

    // 3. Corrupted checksum rejection
    const corruptArtifacts = [
      {
        key: 'bad',
        targetDir: tmpDir,
        fileName: 'bad.txt',
        downloadUrl: `${baseUrl}/b.txt`,
        sizeBytes: fileB.length,
        sha256: '0'.repeat(64),
      },
    ];
    modelDownloadService.startBundleDownload('test-bundle-corrupt', corruptArtifacts, {
      allowLocalhostForTest: true,
    });
    const corruptState = await modelDownloadService.waitForDownload('test-bundle-corrupt');
    assert.equal(corruptState?.status, 'failed');
    assert(corruptState?.error?.includes('SHA-256 checksum mismatch'));
    assert(!fs.existsSync(path.join(tmpDir, 'bad.txt')));
    assert(!fs.existsSync(path.join(tmpDir, 'bad.txt.part')));

    // 4. Cancel cleanup
    const cancelArtifacts = [
      {
        key: 'cancel-a',
        targetDir: tmpDir,
        fileName: 'cancel_a.bin',
        downloadUrl: `${baseUrl}/a.bin`,
        sizeBytes: fileA.length,
        sha256: shaA,
      },
    ];
    modelDownloadService.startBundleDownload('test-bundle-cancel', cancelArtifacts, {
      allowLocalhostForTest: true,
    });
    await new Promise((r) => setTimeout(r, 50));
    const cancelled = modelDownloadService.cancelBundleDownload(
      'test-bundle-cancel',
      cancelArtifacts
    );
    assert.equal(cancelled.status, 'cancelled');
    await modelDownloadService.waitForDownload('test-bundle-cancel');
    assert(!fs.existsSync(path.join(tmpDir, 'cancel_a.bin.part')));
  } finally {
    modelDownloadService.clearState('test-bundle-resume');
    modelDownloadService.clearState('test-bundle-reuse');
    modelDownloadService.clearState('test-bundle-corrupt');
    modelDownloadService.clearState('test-bundle-cancel');
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

async function main(): Promise<void> {
  console.log('=== TypeBubbleX Unified AI Model Manager Verification ===');

  // 1. Migrations & Non-Destructive Schema Verification
  runMigrations();
  const db = getDatabase();
  const tables = db
    .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('cleaning_models', 'ai_model_registry')")
    .all() as Array<{ name: string }>;
  assert.equal(tables.length, 2, 'Expected both cleaning_models and ai_model_registry tables');
  console.log('[PASS] Migration 013 created ai_model_registry non-destructively alongside cleaning_models');

  // 2. Save original settings so we restore cleanly after tests
  const originalOcrConfig = settingsService.getOcrConfig();
  const originalDetectionConfig = settingsService.getDetectionConfig();
  const originalCleaningConfig = settingsService.getCleaningConfig();

  // 3. Overview & Catalog Structure Verification
  const overview = unifiedModelManager.getOverview();
  assert.equal(overview.categories.image_cleaning.total, 6, 'Expected 6 cleaning models (RF-DETR Seg 2XL + 3 RT-DETR-v2 + 2 LaMa)');
  assert.equal(overview.categories.ocr.total, 8, 'Expected 8 OCR entries (2 Manga OCR + 2 Paddle Det + 4 Paddle Rec)');
  assert.equal(overview.categories.object_detection.total, 1, 'Expected 1 local YOLO object detection entry');

  const yoloEntry = overview.models.find((m) => m.id === YOLO_LOCAL_MODEL_ID);
  assert(yoloEntry, 'Expected YOLO entry in unified overview');
  assert.equal(yoloEntry.isDownloadable, false, 'YOLO must NOT expose fake download');
  assert.equal(yoloEntry.docsPath, 'docs/YOLO_CUSTOM_TRAINING_GUIDE.md');
  assert(fs.existsSync(path.resolve('docs/YOLO_CUSTOM_TRAINING_GUIDE.md')), 'YOLO training guide doc must exist');
  console.log('[PASS] Unified catalog covers Image Cleaning, OCR (Manga OCR + PaddleOCR), and local YOLO');

  // 4. Security Controls (SSRF allowlist + path traversal)
  assert.throws(() => assertSafeModelDownloadUrl('http://huggingface.co/file.onnx'));
  assert.throws(() => assertSafeModelDownloadUrl('https://127.0.0.1/file.onnx'));
  assert.throws(() => assertSafeModelDownloadUrl('https://169.254.169.254/latest/meta-data/'));
  assert.throws(() => assertSafeModelDownloadUrl('https://evil.example.com/file.onnx'));
  assert.throws(() => resolveSafeModelFilePath('/tmp/models', '../escape.onnx'));
  assert.throws(() => resolveSafeModelFilePath('/tmp/models', 'nested/file.onnx'));
  console.log('[PASS] URL allowlist, SSRF blocking, and path traversal confinement verified');

  // 5. Bundle Download Lifecycle (Pause / HTTP 206 Resume / Reuse / Corrupted SHA-256 / Cancel)
  await testBundleDownloadLifecycleWithMockServer();
  console.log('[PASS] Multi-file bundle download pause, HTTP 206 resume, artifact reuse, SHA-256 rejection & cancel verified');

  // 6. Real End-to-End PaddleOCR Download -> Validation -> Activation -> LIVE ONNX INFERENCE -> Removal
  const paddleDetId = 'paddleocr-det-v3-mobile';
  const paddleRecEnId = 'paddleocr-rec-v5-en';
  const mangaInt8Id = 'manga-ocr-int8';

  try {
    console.log('... Downloading real PaddleOCR v3 Det + v5 English Rec+Dict from HuggingFace...');
    unifiedModelManager.startModelDownload(paddleDetId);
    unifiedModelManager.startModelDownload(paddleRecEnId);
    const [detDl, recDl] = await Promise.all([
      modelDownloadService.waitForDownload(paddleDetId),
      modelDownloadService.waitForDownload(paddleRecEnId),
    ]);
    assert.equal(detDl?.status, 'completed', `Paddle det download failed: ${detDl?.error}`);
    assert.equal(recDl?.status, 'completed', `Paddle rec download failed: ${recDl?.error}`);

    const detStatus = unifiedModelManager.getModelStatus(paddleDetId);
    const recStatus = unifiedModelManager.getModelStatus(paddleRecEnId);
    assert.equal(detStatus.installed, true);
    assert.equal(detStatus.sha256Verified, true);
    assert.equal(detStatus.validationStatus, 'valid');
    assert.equal(recStatus.installed, true);
    assert.equal(recStatus.sha256Verified, true);
    assert.equal(recStatus.validationStatus, 'valid');
    assert.equal(recStatus.validationDetails?.dictionaryEntries, 436);

    unifiedModelManager.activateModel(paddleDetId);
    const afterPaddleActivate = unifiedModelManager.activateModel(paddleRecEnId);
    assert.equal(afterPaddleActivate.activeSelections.ocrProviderId, 'paddle_ocr_onnx');
    assert.equal(afterPaddleActivate.activeSelections.paddleDetModelId, paddleDetId);
    assert.equal(afterPaddleActivate.activeSelections.paddleRecModelId, paddleRecEnId);

    const activePaddleCfg = settingsService.getOcrConfig();
    const paddleProvider = new PaddleOcrOnnxProvider();
    const paddleVal = await paddleProvider.validateModels(activePaddleCfg);
    assert.equal(paddleVal.available, true, `PaddleOCR validateModels failed: ${paddleVal.reason}`);

    const svgEn = `<svg width="420" height="120" xmlns="http://www.w3.org/2000/svg">
      <rect width="100%" height="100%" fill="white"/>
      <text x="35" y="78" font-family="DejaVu Sans, Arial, sans-serif" font-size="48" font-weight="bold" fill="black">HELLO WORLD</text>
    </svg>`;
    const pngEn = await sharp(Buffer.from(svgEn)).png().toBuffer();
    const paddleInf = await paddleProvider.recognizeCrop(
      pngEn,
      { isVertical: false, languageHint: 'en', writingDirection: 'horizontal_ltr', cropSize: { width: 420, height: 120 } },
      activePaddleCfg
    );
    assert(
      paddleInf.rawText.toUpperCase().includes('HELLO') &&
        paddleInf.rawText.toUpperCase().includes('WORLD'),
      `Expected PaddleOCR to recognize "HELLO WORLD", got "${paddleInf.rawText}"`
    );
    console.log(
      `[PASS] Real PaddleOCR ONNX download, SHA-256, graph+CTC validation, activation & LIVE inference ("${paddleInf.rawText}", conf=${paddleInf.confidence})`
    );

    // 7. Real End-to-End Manga OCR INT8 Download -> Validation -> Activation -> LIVE ONNX INFERENCE -> Shared Vocab Protection -> Removal
    console.log('... Downloading real Manga OCR INT8 bundle (encoder + decoder + vocab.txt) from HuggingFace...');
    unifiedModelManager.startModelDownload(mangaInt8Id);
    const mangaDl = await modelDownloadService.waitForDownload(mangaInt8Id);
    assert.equal(mangaDl?.status, 'completed', `Manga OCR download failed: ${mangaDl?.error}`);

    const mangaStatus = unifiedModelManager.getModelStatus(mangaInt8Id);
    assert.equal(mangaStatus.installed, true);
    assert.equal(mangaStatus.sha256Verified, true);
    assert.equal(mangaStatus.validationStatus, 'valid');
    assert((mangaStatus.validationDetails?.vocabSize ?? 0) > 1000, 'Expected Manga OCR vocab tokens');
    assert.equal(mangaStatus.validationDetails?.graphs.length, 2, 'Expected encoder + decoder ONNX graphs');

    const afterMangaActivate = unifiedModelManager.activateModel(mangaInt8Id);
    assert.equal(afterMangaActivate.activeSelections.ocrProviderId, 'manga_ocr_onnx');
    assert.equal(afterMangaActivate.activeSelections.mangaOcrModelId, mangaInt8Id);

    const activeMangaCfg = settingsService.getOcrConfig();
    const mangaProvider = new MangaOcrOnnxProvider();
    const mangaVal = await mangaProvider.validateModels(activeMangaCfg);
    assert.equal(mangaVal.available, true, `MangaOCR validateModels failed: ${mangaVal.reason}`);

    const svgManga = `<svg width="320" height="120" xmlns="http://www.w3.org/2000/svg">
      <rect width="100%" height="100%" fill="white"/>
      <text x="35" y="78" font-family="DejaVu Sans, sans-serif" font-size="48" font-weight="bold" fill="black">TEST 123</text>
    </svg>`;
    const pngManga = await sharp(Buffer.from(svgManga)).png().toBuffer();
    const mangaInf = await mangaProvider.recognizeCrop(
      pngManga,
      { isVertical: false, languageHint: 'ja', writingDirection: 'horizontal_ltr', cropSize: { width: 320, height: 120 } },
      activeMangaCfg
    );
    assert(mangaInf.rawText.length > 0, 'Expected non-empty Manga OCR inference output');
    console.log(
      `[PASS] Real Manga OCR INT8 ONNX download, SHA-256, graph+vocab validation, activation & LIVE inference ("${mangaInf.rawText}", conf=${mangaInf.confidence})`
    );

    // 8. Shared Artifact Protection Check (simulating FP32 variant present so removing INT8 retains shared vocab.txt)
    const fp32Entry = findUnifiedCatalogModelById('manga-ocr-fp32')!;
    const mangaDir = path.resolve(unifiedModelManager.getModelsRootDir(), 'manga-ocr');
    const simFp32Enc = path.join(mangaDir, fp32Entry.artifacts[0].fileName);
    const simFp32Dec = path.join(mangaDir, fp32Entry.artifacts[1].fileName);
    const sharedVocabPath = path.join(mangaDir, 'vocab.txt');
    fs.writeFileSync(simFp32Enc, 'stub');
    fs.writeFileSync(simFp32Dec, 'stub');

    try {
      const removedInt8 = await unifiedModelManager.removeModel(mangaInt8Id);
      assert.equal(removedInt8.installed, false);
      assert(fs.existsSync(sharedVocabPath), 'Expected shared vocab.txt preserved while another variant exists');
    } finally {
      if (fs.existsSync(simFp32Enc)) fs.unlinkSync(simFp32Enc);
      if (fs.existsSync(simFp32Dec)) fs.unlinkSync(simFp32Dec);
      if (fs.existsSync(sharedVocabPath)) fs.unlinkSync(sharedVocabPath);
    }

    // Remove test-downloaded PaddleOCR models cleanly
    const removedDet = await unifiedModelManager.removeModel(paddleDetId);
    const removedRec = await unifiedModelManager.removeModel(paddleRecEnId);
    assert.equal(removedDet.installed, false);
    assert.equal(removedRec.installed, false);
    console.log('[PASS] Safe model removal and shared-artifact protection verified');

    // 9. Verify YOLO detection_config was never altered
    assert.deepEqual(
      settingsService.getDetectionConfig(),
      originalDetectionConfig,
      'YOLO detection_config must remain completely untouched'
    );
    assert.deepEqual(
      settingsService.getCleaningConfig(),
      originalCleaningConfig,
      'Cleaning config must remain untouched'
    );
    console.log('[PASS] Existing YOLO detection_config and cleaning_config preserved untouched');

    // 10. Express HTTP API smoke test (/api/models & /api/cleaning/runtime backward-compatibility)
    const app = createExpressApp();
    attachErrorMiddleware(app);
    const apiServer = http.createServer(app);
    await new Promise<void>((resolve) => apiServer.listen(0, '127.0.0.1', resolve));
    const apiAddr = apiServer.address();
    assert(apiAddr && typeof apiAddr === 'object');
    const apiBase = `http://127.0.0.1:${apiAddr.port}/api`;

    try {
      const ovRes = await fetch(`${apiBase}/models`);
      assert.equal(ovRes.status, 200);
      const ovJson = (await ovRes.json()) as { success: boolean; data: { models: unknown[] } };
      assert.equal(ovJson.success, true);
      assert.equal(ovJson.data.models.length, 15);

      const yoloDlRes = await fetch(`${apiBase}/models/${YOLO_LOCAL_MODEL_ID}/download`, {
        method: 'POST',
      });
      assert.equal(yoloDlRes.status, 400, 'YOLO download endpoint must cleanly reject with 400');

      const rtRes = await fetch(`${apiBase}/cleaning/runtime`);
      assert.equal(rtRes.status, 200);
      const rtJson = (await rtRes.json()) as { success: boolean; data: { models: unknown[] } };
      assert.equal(rtJson.success, true);
      assert.equal(rtJson.data.models.length, 6, 'Legacy /api/cleaning/runtime must return all 6 cleaning models');
      console.log('[PASS] Express /api/models endpoints and /api/cleaning/runtime backward compatibility verified');
    } finally {
      await new Promise<void>((resolve) => apiServer.close(() => resolve()));
    }
  } finally {
    // Always restore original OCR config cleanly
    settingsService.updateSettings({ ocr_config: originalOcrConfig });
  }

  console.log('=== ALL UNIFIED AI MODEL MANAGER CHECKS PASSED ===');
}

main().catch((err) => {
  console.error('Unified Model Manager verification failed:', err);
  process.exit(1);
});
