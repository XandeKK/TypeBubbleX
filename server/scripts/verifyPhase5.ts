import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { buildReferenceMatcherIndex, matchTextReferences } from '../../shared/utils/referenceMatcher.ts';

// Minimal Protobuf encoder to synthesize a genuine ONNX ModelProto with a Constant node
// producing YOLO26-format detection tensor [1, 2, 6] so onnxruntime-node runs real session inference.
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
  const shapeDims = Buffer.concat(dims.map((d) => fieldBytes(1, fieldVarint(1, d)))); // TensorShapeProto.dim -> Dimension.dim_value
  const tensorType = Buffer.concat([fieldVarint(1, elemType), fieldBytes(2, shapeDims)]); // TypeProto.Tensor
  return fieldBytes(1, tensorType); // TypeProto.tensor_type
}

function makeValueInfo(name: string, elemType: number, dims: number[]): Buffer {
  return Buffer.concat([fieldBytes(1, name), fieldBytes(2, makeTypeTensor(elemType, dims))]);
}

function buildMinimalYolo26OnnxModel(detections: number[][]): Buffer {
  const flat = new Float32Array(detections.length * 6);
  detections.forEach((det, idx) => {
    for (let j = 0; j < 6; j++) flat[idx * 6 + j] = det[j];
  });
  const rawBytes = Buffer.from(flat.buffer, flat.byteOffset, flat.byteLength);

  // TensorProto: dims(1), data_type(2)=1(FLOAT), name(8), raw_data(9)
  const tensorProto = Buffer.concat([
    fieldVarint(1, 1),
    fieldVarint(1, detections.length),
    fieldVarint(1, 6),
    fieldVarint(2, 1), // FLOAT
    fieldBytes(8, 'const_det'),
    fieldBytes(9, rawBytes),
  ]);

  // AttributeProto: name(1)="value", t(5)=tensorProto, type(20)=4(TENSOR)
  const attrProto = Buffer.concat([
    fieldBytes(1, 'value'),
    fieldBytes(5, tensorProto),
    fieldVarint(20, 4),
  ]);

  // NodeProto: output(2)="output0", name(3)="const_node", op_type(4)="Constant", attribute(5)
  const nodeProto = Buffer.concat([
    fieldBytes(2, 'output0'),
    fieldBytes(3, 'const_node'),
    fieldBytes(4, 'Constant'),
    fieldBytes(5, attrProto),
  ]);

  const inputVI = makeValueInfo('images', 1, [1, 3, 128, 128]);
  const outputVI = makeValueInfo('output0', 1, [1, detections.length, 6]);

  // GraphProto: node(1), name(2), input(11), output(12)
  const graphProto = Buffer.concat([
    fieldBytes(1, nodeProto),
    fieldBytes(2, 'yolo26_test_graph'),
    fieldBytes(11, inputVI),
    fieldBytes(12, outputVI),
  ]);

  // OperatorSetIdProto: domain(1)="", version(2)=13
  const opsetProto = Buffer.concat([fieldBytes(1, ''), fieldVarint(2, 13)]);

  // ModelProto: ir_version(1)=8, opset_import(8), graph(7)
  return Buffer.concat([
    fieldVarint(1, 8),
    fieldBytes(8, opsetProto),
    fieldBytes(7, graphProto),
  ]);
}

async function main() {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'tbx-phase5-test-'));
  process.env.TYPEBUBBLEX_DATA_DIR = tempRoot;

  const { closeDatabase, getDatabase } = await import('../db/connection.ts');
  const { runMigrations } = await import('../db/migrator.ts');
  const { fileStorageService } = await import('../services/fileStorageService.ts');
  const { settingsService } = await import('../services/settingsService.ts');
  const { projectService } = await import('../services/projectService.ts');
  const { chapterService } = await import('../services/chapterService.ts');
  const { characterService } = await import('../services/characterService.ts');
  const { locationService } = await import('../services/locationService.ts');
  const { glossaryService } = await import('../services/glossaryService.ts');
  const { textRegionService } = await import('../services/textRegionService.ts');
  const { processingJobService } = await import('../services/processingJobService.ts');
  const { editorSyncService } = await import('../services/editorSyncService.ts');
  const { editorDocumentService } = await import('../services/editorDocumentService.ts');
  const { getDetectionProvider } = await import('../services/detection/detectionProvider.ts');
  const { getOcrProvider, cropAndPreprocessRegion } = await import('../services/ocr/ocrProvider.ts');

  try {
    console.log('1. Testing storage & migrations (Phases 1-5 preserved)...');
    fileStorageService.initializeStorage();
    getDatabase();
    const mig = runMigrations();
    assert.ok(mig.totalApplied >= 5, `Expected >=5 migrations, got ${mig.totalApplied}`);

    const proj = projectService.createProject({
      title: 'Chronicles of Blade',
      source_language: 'ja',
      target_language: 'en',
      reading_direction: 'rtl',
      format: 'manga',
    });
    const chap = chapterService.createChapter(proj.id, {
      chapter_number: 1,
      title: 'Awakening',
    });

    // Create synthetic 800x1200 PNG page
    const samplePagePng = await sharp({
      create: {
        width: 800,
        height: 1200,
        channels: 3,
        background: { r: 245, g: 245, b: 245 },
      },
    })
      .png()
      .toBuffer();

    const importedPages = await chapterService.importPages(proj.id, chap.id, [
      {
        originalname: 'page-001.png',
        mimetype: 'image/png',
        buffer: samplePagePng,
      },
    ]);
    assert.equal(importedPages.length, 1);
    const page = importedPages[0];
    assert.ok(page.original_asset_id, 'Expected original_asset_id on imported page');

    console.log('2. Testing Detection & OCR honest unavailability errors...');
    const initialStatus = processingJobService.getProvidersStatus();
    assert.equal(initialStatus.detection.available, false);
    assert.equal(initialStatus.ocr.available, false);

    assert.throws(
      () => processingJobService.enqueueDetectionJob(proj.id, chap.id, page.id),
      (err: any) => err?.code === 'DETECTION_MODEL_UNAVAILABLE'
    );

    console.log('3. Testing REAL ONNX Runtime YOLO26 detection inference + outer_bbox pairing...');
    const modelPath = path.join(tempRoot, 'models', 'test-yolo26.onnx');
    fs.mkdirSync(path.dirname(modelPath), { recursive: true });
    // Input size = 128. 800x1200 scaled to 128 -> scale = 128/1200 = 0.106667, resizedW=85, padX=21, padY=0
    // Box 0: inner text box (class 0 = speech_bubble) inside Box 1: outer bubble (class 7 = outer_bubble)
    const onnxBytes = buildMinimalYolo26OnnxModel([
      [50, 20, 80, 50, 0.94, 0], // inner text
      [42, 12, 88, 60, 0.91, 7], // outer bubble container
    ]);
    fs.writeFileSync(modelPath, onnxBytes);

    settingsService.updateSettings({
      detection_config: {
        ...settingsService.getDetectionConfig(),
        providerId: 'yolo_onnx',
        modelVariant: 'yolo26',
        modelPath,
        inputSize: 128,
        confidenceThreshold: 0.35,
        classMapping: {
          ...settingsService.getDetectionConfig().classMapping,
          7: 'outer_bubble',
        },
      },
    });

    const pageImgPath = textRegionService.getPageImageFilePath(proj.id, chap.id, page.id)!;
    const detProvider = getDetectionProvider('yolo_onnx');
    const detRes = await detProvider.detect(pageImgPath, settingsService.getDetectionConfig());
    assert.equal(detRes.candidates.length, 1, 'Expected 1 text candidate paired with outer_bubble');
    assert.equal(detRes.candidates[0].regionClass, 'speech_bubble');
    assert.ok(detRes.candidates[0].outerBbox !== null, 'Expected outer_bbox paired');
    assert.ok(
      detRes.candidates[0].outerBbox!.width > detRes.candidates[0].width,
      'Outer bubble should enclose inner text region'
    );

    console.log('4. Testing Background Detection Job & Crop generation...');
    const detJob = processingJobService.enqueueDetectionJob(proj.id, chap.id, page.id, {
      replaceExistingAi: true,
    });
    for (let i = 0; i < 40; i++) {
      const current = processingJobService.getJobById(page.id, detJob.id);
      if (current.status === 'completed' || current.status === 'failed') break;
      await new Promise((r) => setTimeout(r, 50));
    }
    const finalDetJob = processingJobService.getJobById(page.id, detJob.id);
    assert.equal(finalDetJob.status, 'completed', `Job failed: ${finalDetJob.error_message}`);
    let regions = textRegionService.listRegionsByPage(proj.id, chap.id, page.id);
    assert.equal(regions.length, 1);
    assert.equal(regions[0].origin, 'ai');
    assert.ok(regions[0].crop_asset_path, 'Crop file should be saved on filesystem');

    console.log('5. Testing Manual Region creation, bounds editing, and Reading Order...');
    const manualRegion = await textRegionService.createManualRegion(proj.id, chap.id, page.id, {
      origin: 'manual',
      region_class: 'narration_box',
      x: 40,
      y: 250,
      width: 220,
      height: 150,
    });
    assert.equal(manualRegion.origin, 'manual');
    assert.equal(manualRegion.reading_order, 2);

    // Suggest RTL reading order (rightmost top region first)
    const suggested = textRegionService.suggestReadingOrder(proj.id, chap.id, page.id);
    assert.equal(suggested.length, 2);
    assert.equal(suggested[0].id, regions[0].id, 'Rightmost bubble should be #1 in RTL');
    assert.equal(suggested[1].id, manualRegion.id, 'Left narration box should be #2 in RTL');

    console.log('6. Testing Sharp OCR Crop Preprocessing & Re-OCR non-overwrite safety...');
    const cropPrep = await cropAndPreprocessRegion(
      pageImgPath,
      { x: manualRegion.x, y: manualRegion.y, width: manualRegion.width, height: manualRegion.height },
      'auto',
      settingsService.getOcrConfig().preprocess
    );
    assert.ok(cropPrep.cropPngBuffer.length > 50);

    // Missing OCR model still throws honest error
    assert.equal(
      getOcrProvider('manga_ocr_onnx').checkAvailability(settingsService.getOcrConfig()).available,
      false
    );
    assert.equal(
      getOcrProvider('paddle_ocr_onnx').checkAvailability(settingsService.getOcrConfig()).available,
      false
    );
    assert.throws(
      () => processingJobService.enqueueOcrJob(proj.id, chap.id, page.id),
      (err: any) => err?.code === 'OCR_MODEL_UNAVAILABLE'
    );

    // Simulate OCR output applied, then user corrects & writes manual translation, then re-OCR runs
    textRegionService.applyOcrResult(
      manualRegion.id,
      { rawText: '黒剣の都市アーク\n急げ、アルト！', confidence: 0.91, providerId: 'manga_ocr_onnx', language: 'ja' },
      { cropAssetPath: manualRegion.crop_asset_path!, cropChecksum: manualRegion.crop_checksum! }
    );
    let refreshed = textRegionService.listRegionsByPage(proj.id, chap.id, page.id).find((r) => r.id === manualRegion.id)!;
    assert.equal(refreshed.ocr_raw_text, '黒剣の都市アーク\n急げ、アルト！');
    assert.equal(refreshed.ocr_reconstructed_text, '黒剣の都市アーク急げ、アルト！');
    assert.equal(refreshed.corrected_source_text, '黒剣の都市アーク急げ、アルト！');

    textRegionService.updateSourceReview(proj.id, chap.id, page.id, manualRegion.id, {
      corrected_source_text: '黒剣の都市アークへ急げ、アルト！',
      source_reviewed: true,
    });
    textRegionService.updateManualTranslation(proj.id, chap.id, page.id, manualRegion.id, {
      translated_text: 'Hurry to the Black Blade City of Ark,\nAlto!',
      translation_status: 'reviewed',
    });

    // Re-OCR must update ocr_raw_text ONLY and NEVER overwrite corrected_source_text or translated_text
    textRegionService.applyOcrResult(
      manualRegion.id,
      { rawText: 'DIFFERENT_RAW_OCR', confidence: 0.88, providerId: 'paddle_ocr_onnx', language: 'ja' },
      { cropAssetPath: manualRegion.crop_asset_path!, cropChecksum: manualRegion.crop_checksum! }
    );
    refreshed = textRegionService.listRegionsByPage(proj.id, chap.id, page.id).find((r) => r.id === manualRegion.id)!;
    assert.equal(refreshed.ocr_raw_text, 'DIFFERENT_RAW_OCR');
    assert.equal(refreshed.corrected_source_text, '黒剣の都市アークへ急げ、アルト！');
    assert.equal(refreshed.translated_text, 'Hurry to the Black Blade City of Ark,\nAlto!');

    // Editing corrected source AFTER manual translation sets source_modified_after_translation=true without deleting translation
    const modifiedAfter = textRegionService.updateSourceReview(
      proj.id,
      chap.id,
      page.id,
      manualRegion.id,
      { corrected_source_text: '黒剣の都市アークへ急げ、アルト!!' }
    );
    assert.equal(modifiedAfter.source_modified_after_translation, true);
    assert.equal(modifiedAfter.translated_text, 'Hurry to the Black Blade City of Ark,\nAlto!');

    console.log('7. Testing Speaker Attribution & Project References Live Highlighting...');
    const charAlto = characterService.createCharacter(proj.id, {
      name: 'Alto',
      original_name: 'アルト',
      aliases: 'Art, アルト殿',
    });
    const locArk = locationService.createLocation(proj.id, {
      name: 'Ark',
      original_name: 'アーク',
      alternative_names: '黒剣の都市アーク',
    });
    const glossSword = glossaryService.createEntry(proj.id, {
      source_term: '黒剣',
      translated_term: 'Black Blade',
      category: 'Weapons',
    });
    const glossStart = glossaryService.createEntry(proj.id, {
      source_term: 'art',
      translated_term: 'Sacred Art',
      category: 'General',
      case_sensitive: false,
    });

    const bulkAttributed = textRegionService.assignAttribution(
      proj.id,
      chap.id,
      page.id,
      [regions[0].id, manualRegion.id],
      { attribution_type: 'character', speaker_character_id: charAlto.id }
    );
    assert.equal(bulkAttributed.length, 2);
    assert.equal(bulkAttributed[0].speaker_character_id, charAlto.id);

    const index = buildReferenceMatcherIndex({
      glossary: [glossSword, glossStart],
      characters: [charAlto],
      locations: [locArk],
    });
    const matchRes = matchTextReferences(
      '黒剣の都市アークへ急げ、アルト！ Start the art, (Art)!',
      index
    );
    // Word boundary check: 'art' must NOT match inside 'Start', MUST match standalone 'art' and '(Art)'
    const startOffset = '黒剣の都市アークへ急げ、アルト！ Start the art, (Art)!'.indexOf('Start');
    assert.equal(
      matchRes.matches.some((m) => m.start >= startOffset && m.end <= startOffset + 5),
      false,
      'Must not match inside Start'
    );
    const glossaryArtMatches = matchRes.matches.filter(
      (m) => m.category === 'glossary' && m.matchedTerm.toLowerCase() === 'art'
    );
    assert.equal(glossaryArtMatches.length, 2, 'Latin word-boundary check failed');
    // Longest match overlap resolution: '黒剣の都市アーク' (Location) wins over shorter '黒剣' while retaining overlap!
    const citySeg = matchRes.segments.find((s) => s.text === '黒剣の都市アーク');
    assert.ok(citySeg && citySeg.primaryMatch?.category === 'location');
    assert.ok(
      citySeg!.overlappingMatches.some((m) => m.category === 'glossary' && m.matchedTerm === '黒剣'),
      'Overlapping glossary match should remain inspectable'
    );
    assert.ok(matchRes.matches.some((m) => m.category === 'character' && m.matchedTerm === 'アルト'));

    // Performance benchmark: 500 matches on 2KB text
    const t0 = performance.now();
    const bigText = '黒剣の都市アークへ急げ、アルト！ '.repeat(100);
    for (let k = 0; k < 50; k++) {
      matchTextReferences(bigText, index);
    }
    const elapsedMs = performance.now() - t0;
    assert.ok(elapsedMs < 500, `Live reference matcher too slow: ${elapsedMs.toFixed(1)}ms`);

    console.log('8. Testing PixiJS Editor Import & Duplicate-Free Sync preserving formatting...');
    const sync1 = editorSyncService.syncRegionsToEditor(proj.id, chap.id, page.id, [manualRegion.id]);
    assert.equal(sync1.createdLayerCount, 1);
    assert.equal(sync1.updatedLayerCount, 0);

    // Customize layer fontFamily, color & x position in editor_documents
    const doc1 = editorDocumentService.getOrCreateForPage(proj.id, chap.id, page.id);
    const importedLayer = doc1.document.layers.find(
      (l) => l.type === 'text' && l.regionMetadata?.regionId === manualRegion.id
    ) as any;
    assert.ok(importedLayer, 'Imported TextLayer should exist');
    assert.equal(importedLayer.text, 'Hurry to the Black Blade City of Ark,\nAlto!');
    assert.equal(importedLayer.x, manualRegion.x);
    assert.equal(importedLayer.regionMetadata.speakerLabel, 'Alto');

    importedLayer.fontFamily = 'Comic Neue';
    importedLayer.color = '#FF0066';
    importedLayer.x = 123;
    editorDocumentService.saveForPage(proj.id, chap.id, page.id, doc1.document);

    // Update manual translation and sync again -> NO duplicate layer, preserves custom style & position!
    textRegionService.updateManualTranslation(proj.id, chap.id, page.id, manualRegion.id, {
      translated_text: 'Rush to Ark, City of the Black Blade,\nAlto!',
    });
    const sync2 = editorSyncService.syncRegionsToEditor(proj.id, chap.id, page.id, [manualRegion.id]);
    assert.equal(sync2.createdLayerCount, 0);
    assert.equal(sync2.updatedLayerCount, 1);

    const doc2 = editorDocumentService.getOrCreateForPage(proj.id, chap.id, page.id);
    const matchingLayers = doc2.document.layers.filter(
      (l) => l.type === 'text' && l.regionMetadata?.regionId === manualRegion.id
    ) as any[];
    assert.equal(matchingLayers.length, 1, 'Re-sync must never create duplicate layers');
    assert.equal(matchingLayers[0].text, 'Rush to Ark, City of the Black Blade,\nAlto!');
    assert.equal(matchingLayers[0].fontFamily, 'Comic Neue');
    assert.equal(matchingLayers[0].color, '#FF0066');
    assert.equal(matchingLayers[0].x, 123);

    console.log('ALL PHASE 5 VERIFICATION CHECKS PASSED!');
  } finally {
    closeDatabase();
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
