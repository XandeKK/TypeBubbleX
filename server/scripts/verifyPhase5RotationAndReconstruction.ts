import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { reconstructOcrLines } from '../../shared/utils/ocrLineReconstruction.ts';
import {
  getRegionCenter,
  mapCropRectToPagePolygonAndBbox,
  normalizeRotationDegrees,
  resizeRotatedRegion,
  rotatePoint2D,
} from '../../shared/utils/regionGeometry.ts';
import { RegionTransformHistory } from '../../shared/utils/regionTransformHistory.ts';

async function readRgbPixel(pngBuffer: Buffer, x: number, y: number): Promise<[number, number, number]> {
  const { data, info } = await sharp(pngBuffer)
    .toColorspace('srgb')
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const px = Math.max(0, Math.min(info.width - 1, Math.round(x)));
  const py = Math.max(0, Math.min(info.height - 1, Math.round(y)));
  const idx = (py * info.width + px) * info.channels;
  return [data[idx], data[idx + 1], data[idx + 2]];
}

async function main() {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'tbx-rot-recon-test-'));
  process.env.TYPEBUBBLEX_DATA_DIR = tempRoot;

  const { closeDatabase, getDatabase } = await import('../db/connection.ts');
  const { runMigrations } = await import('../db/migrator.ts');
  const { fileStorageService } = await import('../services/fileStorageService.ts');
  const { projectService } = await import('../services/projectService.ts');
  const { chapterService } = await import('../services/chapterService.ts');
  const { textRegionService } = await import('../services/textRegionService.ts');
  const { editorSyncService } = await import('../services/editorSyncService.ts');
  const { editorDocumentService } = await import('../services/editorDocumentService.ts');
  const { cropAndPreprocessRegion } = await import('../services/ocr/ocrProvider.ts');

  try {
    console.log('1. Verifying SQLite Migration 006 schema & columns...');
    fileStorageService.initializeStorage();
    const db = getDatabase();
    const mig = runMigrations();
    assert.ok(mig.totalApplied >= 6, `Expected >=6 migrations, got ${mig.totalApplied}`);
    const cols = db.prepare('PRAGMA table_info(text_regions)').all() as Array<{ name: string }>;
    const colNames = new Set(cols.map((c) => c.name));
    assert.ok(colNames.has('rotation'), 'text_regions.rotation column missing');
    assert.ok(colNames.has('orientation_mode'), 'text_regions.orientation_mode column missing');
    assert.ok(
      colNames.has('ocr_reconstructed_text'),
      'text_regions.ocr_reconstructed_text column missing'
    );
    assert.ok(colNames.has('ocr_line_boxes_json'), 'text_regions.ocr_line_boxes_json column missing');

    console.log('2. Verifying Sharp inverse rotation & centered crop at 30°, 45°, 90°, -30°...');
    const testAngles = [30, 45, 90, -30];
    for (const angle of testAngles) {
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="600">
        <rect width="600" height="600" fill="#ffffff"/>
        <g transform="rotate(${angle} 300 300)">
          <rect x="260" y="294" width="80" height="12" fill="#ff0000"/>
        </g>
      </svg>`;
      const pagePath = path.join(tempRoot, `rot-test-${angle}.png`);
      await sharp(Buffer.from(svg)).png().toFile(pagePath);

      const cropped = await cropAndPreprocessRegion(
        pagePath,
        { x: 230, y: 270, width: 140, height: 60, rotation: angle },
        'auto',
        {
          grayscale: false,
          contrastBoost: 1,
          paddingPx: 4,
          upscaleSmallCrops: false,
          preserveVerticalOrientation: true,
        },
        'free'
      );

      // Rotated crops must get >=10px effective padding so edges never clip
      assert.ok(cropped.effectivePaddingPx >= 10, `Expected >=10px padding for angle ${angle}`);
      assert.equal(cropped.cropWidth, 140 + 2 * cropped.effectivePaddingPx);
      assert.equal(cropped.cropHeight, 60 + 2 * cropped.effectivePaddingPx);

      const cy = Math.round(cropped.cropHeight / 2);
      const cx = Math.round(cropped.cropWidth / 2);
      const leftPx = await readRgbPixel(cropped.cropPngBuffer, cx - 30, cy);
      const rightPx = await readRgbPixel(cropped.cropPngBuffer, cx + 30, cy);
      const abovePx = await readRgbPixel(cropped.cropPngBuffer, cx, cy - 18);

      assert.ok(
        leftPx[0] > 180 && leftPx[1] < 80,
        `Angle ${angle}°: left bar point (${cx - 30},${cy}) should straighten to red, got [${leftPx}]`
      );
      assert.ok(
        rightPx[0] > 180 && rightPx[1] < 80,
        `Angle ${angle}°: right bar point (${cx + 30},${cy}) should straighten to red, got [${rightPx}]`
      );
      assert.ok(
        abovePx[0] > 220 && abovePx[1] > 220 && abovePx[2] > 220,
        `Angle ${angle}°: pixel above bar should remain white, got [${abovePx}]`
      );
    }

    console.log('3. Verifying rotated crop near page edge does not clip or fail...');
    const edgePagePath = path.join(tempRoot, 'edge-page.png');
    await sharp({
      create: { width: 400, height: 400, channels: 3, background: { r: 255, g: 255, b: 255 } },
    })
      .png()
      .toFile(edgePagePath);

    const edgeCrop = await cropAndPreprocessRegion(
      edgePagePath,
      { x: 5, y: 5, width: 120, height: 40, rotation: 45 },
      'auto',
      {
        grayscale: false,
        contrastBoost: 1,
        paddingPx: 8,
        upscaleSmallCrops: false,
        preserveVerticalOrientation: true,
      },
      'free'
    );
    assert.equal(edgeCrop.cropWidth, 140);
    assert.equal(edgeCrop.cropHeight, 60);

    console.log('4. Verifying crop-to-page inverse coordinate mapping (with upscaling)...');
    const cropSize = { width: 160, height: 80 };
    const cropOrigin = { originCenterX: 300, originCenterY: 300, rotation: 30 };
    // Upscaled 2x box centered in crop -> unscaled centered rect [40, 20, 80, 40] -> page center (300, 300)
    const mapped = mapCropRectToPagePolygonAndBbox(
      { x: 80, y: 40, width: 160, height: 80 },
      cropSize,
      2,
      cropOrigin
    );
    assert.equal(mapped.cropBox.x, 40);
    assert.equal(mapped.cropBox.y, 20);
    assert.equal(mapped.cropBox.width, 80);
    assert.equal(mapped.cropBox.height, 40);
    // Page polygon centroid must equal (300, 300)
    const avgX = mapped.pagePolygon.reduce((s, p) => s + p.x, 0) / 4;
    const avgY = mapped.pagePolygon.reduce((s, p) => s + p.y, 0) / 4;
    assert.ok(Math.abs(avgX - 300) < 0.05 && Math.abs(avgY - 300) < 0.05);
    // Forward-then-inverse corner check
    const expectedTL = rotatePoint2D({ x: 260, y: 280 }, { x: 300, y: 300 }, 30);
    assert.ok(
      Math.abs(mapped.pagePolygon[0].x - expectedTL.x) < 0.05 &&
        Math.abs(mapped.pagePolygon[0].y - expectedTL.y) < 0.05
    );

    console.log('5. Verifying drift-free rotated resize & angle normalization...');
    const origRot = { x: 100, y: 200, width: 120, height: 60, rotation: 35 };
    const origCenter = getRegionCenter(origRot);
    const origLeftEdgeMid = rotatePoint2D({ x: 100, y: 230 }, origCenter, 35);
    // Drag along rotated local +X axis by +30px
    const startDrag = rotatePoint2D({ x: 220, y: 230 }, origCenter, 35);
    const endDrag = rotatePoint2D({ x: 250, y: 230 }, origCenter, 35);
    const resized = resizeRotatedRegion(origRot, 'e', startDrag, endDrag, {
      pageWidth: 1000,
      pageHeight: 1000,
    });
    assert.ok(Math.abs(resized.width - 150) < 0.1, `Expected width ~150, got ${resized.width}`);
    assert.ok(Math.abs(resized.height - 60) < 0.1, `Expected height ~60, got ${resized.height}`);
    const newCenter = getRegionCenter(resized);
    const newLeftEdgeMid = rotatePoint2D(
      { x: resized.x, y: resized.y + resized.height / 2 },
      newCenter,
      resized.rotation
    );
    assert.ok(
      Math.hypot(newLeftEdgeMid.x - origLeftEdgeMid.x, newLeftEdgeMid.y - origLeftEdgeMid.y) < 0.25,
      'Opposite (west) edge should stay pinned during east-handle resize on rotated box'
    );
    assert.equal(normalizeRotationDegrees(360), 0);
    assert.equal(normalizeRotationDegrees(270), -90);

    console.log('6. Verifying within-region OCR line reconstruction (H/V/RTL/paragraphs)...');
    const dummyPoly = [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 10, y: 10 },
      { x: 0, y: 10 },
    ];
    // Horizontal LTR with 2 sentences separated by a large paragraph gap
    const horizRebuilt = reconstructOcrLines({
      rawText: '',
      orientationMode: 'horizontal',
      writingDirection: 'horizontal_ltr',
      lineBoxes: [
        { text: 'Second paragraph', confidence: 0.9, cropBox: { x: 10, y: 120, width: 120, height: 20 }, pagePolygon: dummyPoly, pageBbox: { x: 10, y: 120, width: 120, height: 20 } },
        { text: 'into one line.', confidence: 0.9, cropBox: { x: 10, y: 34, width: 110, height: 20 }, pagePolygon: dummyPoly, pageBbox: { x: 10, y: 34, width: 110, height: 20 } },
        { text: 'This sentence is split', confidence: 0.9, cropBox: { x: 10, y: 10, width: 140, height: 20 }, pagePolygon: dummyPoly, pageBbox: { x: 10, y: 10, width: 140, height: 20 } },
        { text: 'continues here.', confidence: 0.9, cropBox: { x: 10, y: 144, width: 110, height: 20 }, pagePolygon: dummyPoly, pageBbox: { x: 10, y: 144, width: 110, height: 20 } },
      ],
    });
    assert.equal(
      horizRebuilt,
      'This sentence is split into one line.\n\nSecond paragraph continues here.'
    );

    // Vertical RTL Japanese manga bubble columns (right column first -> left column)
    const vertRebuilt = reconstructOcrLines({
      rawText: '',
      orientationMode: 'vertical',
      writingDirection: 'vertical_rtl',
      lineBoxes: [
        { text: '城へ向かおう！', confidence: 0.95, cropBox: { x: 30, y: 15, width: 24, height: 110 }, pagePolygon: dummyPoly, pageBbox: { x: 30, y: 15, width: 24, height: 110 } },
        { text: '黒剣の都市アークの', confidence: 0.96, cropBox: { x: 70, y: 10, width: 24, height: 120 }, pagePolygon: dummyPoly, pageBbox: { x: 70, y: 10, width: 24, height: 120 } },
      ],
    });
    assert.equal(vertRebuilt, '黒剣の都市アークの城へ向かおう！');

    // Horizontal RTL ordering
    const rtlRebuilt = reconstructOcrLines({
      rawText: '',
      orientationMode: 'horizontal',
      writingDirection: 'horizontal_rtl',
      lineBoxes: [
        { text: 'World', confidence: 0.9, cropBox: { x: 10, y: 10, width: 60, height: 20 }, pagePolygon: dummyPoly, pageBbox: { x: 10, y: 10, width: 60, height: 20 } },
        { text: 'Hello', confidence: 0.9, cropBox: { x: 90, y: 10, width: 60, height: 20 }, pagePolygon: dummyPoly, pageBbox: { x: 90, y: 10, width: 60, height: 20 } },
      ],
    });
    assert.equal(rtlRebuilt, 'Hello World');

    console.log('7. Verifying SQLite persistence, undo/redo history, and PixiJS rotated import...');
    const proj = projectService.createProject({
      title: 'Rotated Manga Test',
      source_language: 'ja',
      target_language: 'en',
      reading_direction: 'rtl',
      format: 'manga',
    });
    const chap = chapterService.createChapter(proj.id, {
      chapter_number: 1,
      title: 'Slanted Bubble',
    });
    const pageBuf = await fs.promises.readFile(edgePagePath);
    const [page] = await chapterService.importPages(proj.id, chap.id, [
      { originalname: 'p1.png', mimetype: 'image/png', buffer: pageBuf },
    ]);

    const r1 = await textRegionService.createManualRegion(proj.id, chap.id, page.id, {
      origin: 'manual',
      region_class: 'sfx',
      x: 120,
      y: 140,
      width: 140,
      height: 55,
      rotation: -30,
      orientation_mode: 'free',
    });
    assert.equal(r1.rotation, -30);
    assert.equal(r1.orientation_mode, 'free');

    // Undo / Redo history check
    const history = new RegionTransformHistory();
    const snap0 = {
      x: r1.x,
      y: r1.y,
      width: r1.width,
      height: r1.height,
      rotation: r1.rotation,
      orientation_mode: r1.orientation_mode,
      writing_direction: r1.writing_direction,
    };
    const r1Moved = await textRegionService.updateBoundsAndClass(proj.id, chap.id, page.id, r1.id, {
      rotation: 45,
    });
    assert.equal(r1Moved.rotation, 45);
    history.push({
      regionId: r1.id,
      label: 'Rotate 45°',
      before: snap0,
      after: { ...snap0, rotation: 45 },
    });
    const undoStep = history.undo()!;
    const r1Undone = await textRegionService.updateBoundsAndClass(
      proj.id,
      chap.id,
      page.id,
      r1.id,
      undoStep.before
    );
    assert.equal(r1Undone.rotation, -30);
    const redoStep = history.redo()!;
    const r1Redone = await textRegionService.updateBoundsAndClass(
      proj.id,
      chap.id,
      page.id,
      r1.id,
      redoStep.after
    );
    assert.equal(r1Redone.rotation, 45);

    // Apply multi-line OCR output & verify reconstruction without auto-translation
    textRegionService.applyOcrResult(
      r1.id,
      {
        rawText: 'Line one\nline two',
        confidence: 0.92,
        providerId: 'paddle_ocr_onnx',
        language: 'en',
        lineBoxes: [
          {
            text: 'Line one',
            confidence: 0.92,
            ...mapCropRectToPagePolygonAndBbox(
              { x: 10, y: 10, width: 100, height: 20 },
              { width: 160, height: 75 },
              1,
              { originCenterX: 190, originCenterY: 167.5, rotation: 45 }
            ),
          },
          {
            text: 'line two',
            confidence: 0.91,
            ...mapCropRectToPagePolygonAndBbox(
              { x: 10, y: 34, width: 95, height: 20 },
              { width: 160, height: 75 },
              1,
              { originCenterX: 190, originCenterY: 167.5, rotation: 45 }
            ),
          },
        ],
      },
      { cropAssetPath: r1Redone.crop_asset_path!, cropChecksum: r1Redone.crop_checksum! }
    );

    const afterOcr = textRegionService
      .listRegionsByPage(proj.id, chap.id, page.id)
      .find((x) => x.id === r1.id)!;
    assert.equal(afterOcr.ocr_raw_text, 'Line one\nline two');
    assert.equal(afterOcr.ocr_reconstructed_text, 'Line one line two');
    assert.equal(afterOcr.corrected_source_text, 'Line one line two');
    assert.equal(afterOcr.translated_text, '');

    // Manual translation & PixiJS sync preserves rotation, orientation & reconstructed metadata
    textRegionService.updateManualTranslation(proj.id, chap.id, page.id, r1.id, {
      translated_text: 'KABOOM!',
      translation_status: 'reviewed',
    });
    const syncRes = editorSyncService.syncRegionsToEditor(proj.id, chap.id, page.id, [r1.id]);
    assert.equal(syncRes.createdLayerCount, 1);

    const doc = editorDocumentService.getOrCreateForPage(proj.id, chap.id, page.id);
    const layer = doc.document.layers.find(
      (l) => l.type === 'text' && l.regionMetadata?.regionId === r1.id
    ) as any;
    assert.ok(layer);
    assert.equal(layer.rotation, 45);
    assert.equal(layer.text, 'KABOOM!');
    assert.equal(layer.regionMetadata.rotation, 45);
    assert.equal(layer.regionMetadata.orientationMode, 'free');
    assert.equal(layer.regionMetadata.ocrReconstructedText, 'Line one line two');

    // Second sync must update without creating duplicates
    textRegionService.updateManualTranslation(proj.id, chap.id, page.id, r1.id, {
      translated_text: 'BOOM!',
    });
    const syncRes2 = editorSyncService.syncRegionsToEditor(proj.id, chap.id, page.id, [r1.id]);
    assert.equal(syncRes2.createdLayerCount, 0);
    assert.equal(syncRes2.updatedLayerCount, 1);

    console.log('ALL PHASE 5 ROTATION & LINE RECONSTRUCTION VERIFICATION CHECKS PASSED!');
  } finally {
    closeDatabase();
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
