/**
 * Automated verification suite for TypeBubbleX Image Cleaning Workflow Improvements & Mask Editing Tools:
 *  1. Straight-line mask drawing (horizontal, vertical, diagonal, brush diameter, boundary clamping, zoom/pan mapping)
 *  2. Manual mask edit preservation across Mask Expansion (0 -> 3 -> 10 -> 15 -> 0 -> 3 px), non-compounding dilation,
 *     and full persistence/reload of the 4-component mask architecture
 *  3. Magic Wand selection (contiguous vs non-contiguous, tolerance, circular expansion capturing antialiasing edges,
 *     Add/Subtract into manual delta, boundary clamping)
 *  4. Batch text detection & segmentation across pages (sequential execution, per-page error isolation, retry failed,
 *     cooperative cancellation without corrupting completed pages)
 *  5. Detection approval & rejection workflow (reject excludes from active list & rebuilt mask while preserving manual
 *     edits and keeping raw detection + instance mask restorable; approve / approve-all pending tracking)
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import sharp from 'sharp';
import { DEFAULT_CLEANING_CLASS_SELECTION } from '../../shared/types/phase7a.ts';
import { screenToImagePoint } from '../../shared/utils/maskCoordinates.ts';
import {
  MANUAL_DELTA_ADD,
  MANUAL_DELTA_ERASE,
  MANUAL_DELTA_NEUTRAL,
  applySelectionToManualDelta,
  compositeCleaningMask,
  computeMagicWandSelection,
  dilateBinaryMaskCircular,
  rasterizeStraightLineSegment,
} from '../../shared/utils/maskTools.ts';
import { runMigrations } from '../db/migrator.ts';
import { assetRepository } from '../repositories/assetRepository.ts';
import { cleaningRepository } from '../repositories/cleaningRepository.ts';
import { chapterService } from '../services/chapterService.ts';
import { batchDetectionManager } from '../services/cleaning/batchDetectionManager.ts';
import { cleaningService } from '../services/cleaning/cleaningService.ts';
import { fileStorageService } from '../services/fileStorageService.ts';
import { projectService } from '../services/projectService.ts';

async function createSyntheticPagePng(width: number, height: number): Promise<Buffer> {
  const rgba = Buffer.alloc(width * height * 4, 255);
  // Paint a dark speech-bubble text block in the center
  for (let y = 50; y < 80; y++) {
    for (let x = 60; x < 110; x++) {
      const idx = (y * width + x) * 4;
      rgba[idx] = 20;
      rgba[idx + 1] = 20;
      rgba[idx + 2] = 20;
      rgba[idx + 3] = 255;
    }
  }
  return sharp(rgba, { raw: { width, height, channels: 4 } }).png().toBuffer();
}

async function encodeGrayscalePng(
  data: Uint8Array,
  width: number,
  height: number
): Promise<Buffer> {
  return sharp(Buffer.from(data), {
    raw: { width, height, channels: 1 },
  })
    .png()
    .toBuffer();
}

async function decodeGrayscalePng(absPath: string): Promise<{
  data: Uint8Array;
  width: number;
  height: number;
}> {
  const { data, info } = await sharp(absPath)
    .toColourspace('b-w')
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  return {
    data: new Uint8Array(data.buffer, data.byteOffset, data.byteLength),
    width: info.width,
    height: info.height,
  };
}

function makeInstanceMaskRect(
  x: number,
  y: number,
  width: number,
  height: number
): { x: number; y: number; width: number; height: number; data: Uint8Array; pixelCount: number } {
  const data = new Uint8Array(width * height);
  data.fill(255);
  return { x, y, width, height, data, pixelCount: width * height };
}

async function verifyStraightLineTool(): Promise<void> {
  console.log('1) Verifying Straight-Line mask drawing & coordinate mapping...');
  const W = 120;
  const H = 100;

  // Horizontal stroke (radius 5 -> brush diameter 10)
  const delta = new Uint8Array(W * H);
  const effective = new Uint8Array(W * H);
  const paintedH = rasterizeStraightLineSegment(delta, effective, W, H, 20, 30, 80, 30, 10, 'add');
  assert.ok(paintedH.modifiedPixels > 0, 'Horizontal straight line should paint pixels');
  assert.equal(delta[30 * W + 50], MANUAL_DELTA_ADD, 'Midpoint on horizontal line must be painted');
  assert.equal(effective[30 * W + 50], 255, 'Effective mask midpoint must be 255');
  assert.equal(delta[34 * W + 50], MANUAL_DELTA_ADD, 'Point within radius (4.5px) must be painted');
  assert.equal(delta[37 * W + 50], MANUAL_DELTA_NEUTRAL, 'Point outside radius (7px) must remain untouched');
  assert.equal(delta[30 * W + 12], MANUAL_DELTA_NEUTRAL, 'Point before start cap must remain untouched');

  // Vertical stroke in erase mode crossing the horizontal stroke
  const paintedV = rasterizeStraightLineSegment(delta, effective, W, H, 50, 10, 50, 70, 8, 'erase');
  assert.ok(paintedV.modifiedPixels > 0, 'Vertical straight line should paint pixels');
  assert.equal(delta[30 * W + 50], MANUAL_DELTA_ERASE, 'Erase line must overwrite intersection with 128');
  assert.equal(effective[30 * W + 50], 0, 'Effective mask intersection must be 0 after erase');
  assert.equal(delta[30 * W + 70], MANUAL_DELTA_ADD, 'Unintersected horizontal segment must remain 255');

  // Diagonal stroke extending past image boundaries (boundary clamping test)
  const diag = new Uint8Array(W * H);
  const paintedD = rasterizeStraightLineSegment(
    diag,
    null,
    W,
    H,
    -20,
    -20,
    140,
    140,
    6,
    'add'
  );
  assert.ok(paintedD.modifiedPixels > 0, 'Out-of-bounds diagonal stroke should clamp cleanly inside image bounds');
  assert.equal(diag[0 * W + 0], MANUAL_DELTA_ADD, 'Clamped top-left corner along diagonal should be painted');
  assert.equal(diag[0 * W + (W - 1)], MANUAL_DELTA_NEUTRAL, 'Top-right corner far from diagonal must be neutral');

  // Verify screenToImagePoint coordinate mapping under zoom & pan
  for (const [zoom, panX, panY] of [
    [0.25, 40, 20],
    [1.0, -15, 30],
    [2.5, 100, -50],
  ] as const) {
    const imgPt = screenToImagePoint(
      panX + 50 * zoom,
      panY + 30 * zoom,
      { offsetX: panX, offsetY: panY, scale: zoom },
      W,
      H
    );
    assert.ok(Math.abs(imgPt.x - 50) < 1e-6, `Expected x=50 at zoom ${zoom}, got ${imgPt.x}`);
    assert.ok(Math.abs(imgPt.y - 30) < 1e-6, `Expected y=30 at zoom ${zoom}, got ${imgPt.y}`);
  }
  console.log('   PASS: Straight-line rasterizer, Add/Erase modes, boundary clamping, and zoom/pan transforms verified.');
}

async function verifyMagicWandTool(): Promise<void> {
  console.log('2) Verifying Magic Wand selection (tolerance, contiguous, expand, add/subtract)...');
  const W = 120;
  const H = 80;
  const rgba = new Uint8ClampedArray(W * H * 4);
  // White bubble background
  rgba.fill(255);

  const setPx = (x: number, y: number, r: number, g: number, b: number) => {
    const idx = (y * W + x) * 4;
    rgba[idx] = r;
    rgba[idx + 1] = g;
    rgba[idx + 2] = b;
    rgba[idx + 3] = 255;
  };

  // Character A core (20..29, 20..29) = dark (15,15,15) + 1px antialiased halo (95,95,95)
  for (let y = 19; y <= 30; y++) {
    for (let x = 19; x <= 30; x++) {
      const isCore = x >= 20 && x <= 29 && y >= 20 && y <= 29;
      if (isCore) setPx(x, y, 15, 15, 15);
      else setPx(x, y, 95, 95, 95);
    }
  }

  // Character B core (70..79, 20..29) = identical dark (15,15,15), disconnected from A
  for (let y = 20; y <= 29; y++) {
    for (let x = 70; x <= 79; x++) {
      setPx(x, y, 15, 15, 15);
    }
  }

  // 2A: Contiguous, tolerance=25, expand=0 -> selects ONLY Character A core (10x10 = 100 px)
  const selContig = computeMagicWandSelection(rgba, W, H, 24, 24, {
    tolerance: 25,
    contiguous: true,
    expandPx: 0,
  });
  assert.equal(selContig.pixelCount, 100, `Expected 100 px core selection, got ${selContig.pixelCount}`);
  assert.equal(selContig.mask[24 * W + 24], 255, 'Clicked character A core must be selected');
  assert.equal(selContig.mask[19 * W + 24], 0, 'Antialiased halo must NOT be selected at tol=25 expand=0');
  assert.equal(selContig.mask[24 * W + 74], 0, 'Disconnected character B must NOT be selected when contiguous=true');

  // 2B: Contiguous, tolerance=25, expand=2 -> captures antialiased halo around A, still excludes B
  const selExpanded = computeMagicWandSelection(rgba, W, H, 24, 24, {
    tolerance: 25,
    contiguous: true,
    expandPx: 2,
  });
  assert.ok(selExpanded.pixelCount > 100, 'Expanded selection must capture antialiased halo pixels');
  assert.equal(selExpanded.mask[19 * W + 24], 255, 'Antialiased halo pixel must be captured with expandPx=2');
  assert.equal(selExpanded.mask[24 * W + 74], 0, 'Disconnected character B must remain unselected');

  // 2C: Non-contiguous, tolerance=25, expand=0 -> selects BOTH Character A and Character B (200 px)
  const selGlobal = computeMagicWandSelection(rgba, W, H, 24, 24, {
    tolerance: 25,
    contiguous: false,
    expandPx: 0,
  });
  assert.equal(selGlobal.pixelCount, 200, `Expected 200 px non-contiguous selection, got ${selGlobal.pixelCount}`);
  assert.equal(selGlobal.mask[24 * W + 24], 255, 'Character A must be selected');
  assert.equal(selGlobal.mask[24 * W + 74], 255, 'Character B must also be selected when contiguous=false');

  // 2D: Apply selection to manual delta (Add + Subtract)
  const delta = new Uint8Array(W * H);
  const added = applySelectionToManualDelta(delta, selExpanded.mask, 'add');
  assert.equal(added.modifiedPixels, selExpanded.pixelCount);
  assert.equal(delta[24 * W + 24], MANUAL_DELTA_ADD);

  const subtracted = applySelectionToManualDelta(delta, selContig.mask, 'subtract');
  assert.equal(subtracted.modifiedPixels, 100);
  assert.equal(delta[24 * W + 24], MANUAL_DELTA_ERASE);
  assert.equal(delta[19 * W + 24], MANUAL_DELTA_ADD, 'Outer halo should remain added after subtracting core');

  // 2E: Corner boundary clamping test
  setPx(0, 0, 10, 10, 10);
  const selCorner = computeMagicWandSelection(rgba, W, H, 0, 0, {
    tolerance: 10,
    contiguous: true,
    expandPx: 4,
  });
  assert.equal(selCorner.mask[0], 255, 'Corner pixel must be selected');
  assert.ok(selCorner.pixelCount > 1 && selCorner.pixelCount < W * H, 'Corner dilation must stay strictly clamped');
  console.log('   PASS: Magic Wand tolerance, contiguous/global flood-fill, antialias expansion, and add/subtract verified.');
}

async function verifyMaskExpansionPreservesManualEditsAndReviewAndBatch(): Promise<void> {
  console.log('3) Verifying 4-component Mask Expansion preservation, Detection Review, and Batch Detection...');
  runMigrations();

  const project = projectService.createProject({
    title: `__TEST_CLEANING_WORKFLOW_${Date.now()}__`,
    format: 'manga',
    reading_direction: 'rtl',
    source_language: 'ja',
    target_language: 'en',
  });

  try {
    const chapter = chapterService.createChapter(project.id, {
      title: 'Test Chapter 1',
      chapter_number: 1,
    });

    const W = 200;
    const H = 160;
    const pagePng = await createSyntheticPagePng(W, H);

    const createdPages = await chapterService.importPages(
      project.id,
      chapter.id,
      [1, 2, 3, 4].map((i) => ({
        originalname: `test-page-${i}.png`,
        mimetype: 'image/png',
        buffer: pagePng,
      })),
      { preserveOrder: true }
    );

    const page1 = createdPages[0];

    // --- PART A: Persist 2 unexpanded RF-DETR segmentation detections on Page 1 ---
    const detAInst = makeInstanceMaskRect(40, 40, 20, 20); // x: 40..59, y: 40..59
    const detBInst = makeInstanceMaskRect(120, 40, 20, 20); // x: 120..139, y: 40..59

    const persistedDets = await cleaningService.persistDetectionsWithInstanceMasks({
      projectId: project.id,
      chapterId: chapter.id,
      pageId: page1.id,
      pageNumber: page1.page_number,
      modelId: 'koharu-rfdetr-seg-2xl-onnx',
      rawDetections: [
        {
          classId: 0,
          className: 'text',
          confidence: 0.94,
          x: 40,
          y: 40,
          width: 20,
          height: 20,
          tileIndex: 0,
          instanceMask: detAInst,
        },
        {
          classId: 0,
          className: 'text',
          confidence: 0.89,
          x: 120,
          y: 40,
          width: 20,
          height: 20,
          tileIndex: 0,
          instanceMask: detBInst,
        },
      ],
    });
    assert.equal(persistedDets.length, 2, 'Expected 2 persisted detections');
    assert.equal(
      persistedDets[0].review_status,
      'approved',
      'New detections must auto-default to approved without requiring a manual approval step'
    );

    // Initial mask rebuild at default 3 px expansion
    const initBuild = await cleaningService.rebuildMaskFromCachedDetections(
      project.id,
      chapter.id,
      page1.id,
      {
        maskExpansionPx: 3,
        enabledClasses: DEFAULT_CLEANING_CLASS_SELECTION,
      }
    );
    const initMask = initBuild.state.active_mask;
    assert.ok(initMask && initMask.base_mask_asset_id, 'Initial model mask must persist base_mask_asset_id');

    const initBaseAsset = assetRepository.findById(initMask.base_mask_asset_id);
    assert.ok(initBaseAsset);
    const initBaseDecoded = await decodeGrayscalePng(
      fileStorageService.resolveStorageFilePath(initBaseAsset.relative_path)
    );

    // Paint manual edits into manualDelta:
    //  - Manual ADD at (10..19, 10..19) (outside any model detection)
    //  - Manual ERASE at (45..54, 45..54) (right inside detA!)
    const manualDelta = new Uint8Array(W * H);
    for (let y = 10; y < 20; y++) {
      for (let x = 10; x < 20; x++) {
        manualDelta[y * W + x] = MANUAL_DELTA_ADD;
      }
    }
    for (let y = 45; y < 55; y++) {
      for (let x = 45; x < 55; x++) {
        manualDelta[y * W + x] = MANUAL_DELTA_ERASE;
      }
    }
    const manualEffective = compositeCleaningMask(initBaseDecoded.data, manualDelta, W * H);

    const savedManualMask = await cleaningService.savePageMask(
      project.id,
      chapter.id,
      page1.id,
      await encodeGrayscalePng(manualEffective, W, H),
      {
        manualDeltaBuffer: await encodeGrayscalePng(manualDelta, W, H),
        baseMaskAssetId: initMask.base_mask_asset_id,
      }
    );
    assert.ok(savedManualMask.manual_delta_asset_id, 'Manual delta asset must be persisted');
    assert.equal(savedManualMask.source_type, 'edited_from_provider');

    // --- PART B: Sweep Mask Expansion (0 -> 10 -> 15 -> 0 -> 3 px) ---
    const expansionSnapshots = new Map<number, Uint8Array>();
    for (const expPx of [0, 10, 15, 0, 3]) {
      const rebuilt = await cleaningService.rebuildMaskFromCachedDetections(
        project.id,
        chapter.id,
        page1.id,
        {
          maskExpansionPx: expPx,
          enabledClasses: DEFAULT_CLEANING_CLASS_SELECTION,
        }
      );

      const activeMask = rebuilt.state.active_mask;
      assert.ok(activeMask && activeMask.base_mask_asset_id, `base_mask_asset_id missing at ${expPx}px`);
      assert.ok(activeMask.manual_delta_asset_id, `manual_delta_asset_id lost at ${expPx}px`);

      const effAsset = assetRepository.findById(activeMask.asset_id);
      const baseAsset = assetRepository.findById(activeMask.base_mask_asset_id);
      const deltaAsset = assetRepository.findById(activeMask.manual_delta_asset_id);
      assert.ok(effAsset && baseAsset && deltaAsset);

      const eff = await decodeGrayscalePng(fileStorageService.resolveStorageFilePath(effAsset.relative_path));
      const base = await decodeGrayscalePng(fileStorageService.resolveStorageFilePath(baseAsset.relative_path));
      const delta = await decodeGrayscalePng(fileStorageService.resolveStorageFilePath(deltaAsset.relative_path));

      // Verify deterministic recomposition matches saved effective mask byte-for-byte
      const recomposited = compositeCleaningMask(base.data, delta.data, W * H);
      assert.deepEqual(eff.data, recomposited, `Saved effective mask mismatch at ${expPx}px`);

      // Verify manual ADD persists even at 0 px expansion
      assert.equal(eff.data[15 * W + 15], 255, `Manual ADD must persist at ${expPx}px`);
      // Verify manual ERASE persists even at 15 px expansion
      assert.equal(eff.data[50 * W + 50], 0, `Manual ERASE inside detA must persist at ${expPx}px`);
      // Verify model expansion itself actually changes cleanly outside manual edit
      const probeAt7pxOutsideDetB = eff.data[50 * W + (139 + 7)]; // 7px right of detB
      if (expPx === 0 || expPx === 3) {
        assert.equal(probeAt7pxOutsideDetB, 0, `7px outside detB should be 0 at ${expPx}px`);
      } else {
        assert.equal(probeAt7pxOutsideDetB, 255, `7px outside detB should be 255 at ${expPx}px`);
      }

      if (expPx === 0) {
        if (!expansionSnapshots.has(0)) {
          expansionSnapshots.set(0, eff.data);
        } else {
          // Second 0 px pass MUST be byte-for-byte identical to first 0 px pass (no double dilation!)
          assert.deepEqual(
            eff.data,
            expansionSnapshots.get(0),
            'Returning to 0 px expansion after 15 px must match original 0 px mask byte-for-byte'
          );
        }
      }
      if (expPx === 3) {
        assert.deepEqual(
          eff.data,
          manualEffective,
          'Returning to 3 px expansion after 0->10->15->0 must match initial 3 px manual-edited mask byte-for-byte'
        );
      }
    }

    // Verify full reload from SQLite preserves all 4-component references
    const reloadedState = cleaningService.getPageCleaningState(project.id, chapter.id, page1.id);
    assert.ok(reloadedState.active_mask?.base_mask_asset_id);
    assert.ok(reloadedState.active_mask?.manual_delta_asset_id);
    console.log('   PASS: Manual ADD & ERASE survive 0->10->15->0->3 px expansion with zero double-dilation.');

    // --- PART C: Detection Approval & Rejection Workflow ---
    console.log('4) Verifying Detection Approval, Rejection & Restore workflow...');
    const [detA, detB] = persistedDets;

    // Reject detB -> excluded from active list & rebuilt mask, manual ADD preserved, raw detB + instance PNG intact
    const afterReject = await cleaningService.reviewDetection(
      project.id,
      chapter.id,
      page1.id,
      detB.id,
      {
        reviewStatus: 'rejected',
        enabledClasses: DEFAULT_CLEANING_CLASS_SELECTION,
        maskExpansionPx: 3,
      }
    );
    assert.equal(afterReject.detection.review_status, 'rejected');
    assert.equal(afterReject.detection.included_in_mask, false);
    assert.equal(afterReject.state.summary.detections_count, 1, 'Active detections count must exclude rejected');
    assert.equal(afterReject.state.summary.rejected_detections_count, 1);
    assert.equal(afterReject.state.summary.approved_detections_count, 1);

    // Verify detB pixels removed from mask while manual ADD (15,15) remains intact
    const effAfterRejectAsset = assetRepository.findById(afterReject.state.active_mask!.asset_id)!;
    const effAfterReject = await decodeGrayscalePng(
      fileStorageService.resolveStorageFilePath(effAfterRejectAsset.relative_path)
    );
    assert.equal(effAfterReject.data[50 * W + 130], 0, 'Rejected detB must be removed from effective mask');
    assert.equal(effAfterReject.data[15 * W + 15], 255, 'Manual ADD must survive detection rejection');

    // Verify raw detection + instance PNG still preserved in DB & disk
    const rawDetB = cleaningRepository.findDetectionById(page1.id, detB.id);
    assert.ok(rawDetB && rawDetB.mask_relative_path, 'Rejected detection must preserve raw DB row and instance mask');
    assert.ok(
      fs.existsSync(fileStorageService.resolveStorageFilePath(rawDetB.mask_relative_path)),
      'Rejected detection instance mask PNG must remain on disk for restore'
    );

    // Restore detB back to pending & also mark detA pending to exercise explicit approve/approve-all transitions
    const afterRestore = await cleaningService.reviewDetection(
      project.id,
      chapter.id,
      page1.id,
      detB.id,
      {
        reviewStatus: 'pending',
        enabledClasses: DEFAULT_CLEANING_CLASS_SELECTION,
        maskExpansionPx: 3,
      }
    );
    assert.equal(afterRestore.detection.review_status, 'pending');
    assert.equal(afterRestore.detection.included_in_mask, true);
    assert.equal(afterRestore.state.summary.detections_count, 2);
    assert.equal(afterRestore.state.summary.pending_detections_count, 1);

    await cleaningService.reviewDetection(project.id, chapter.id, page1.id, detA.id, {
      reviewStatus: 'pending',
      enabledClasses: DEFAULT_CLEANING_CLASS_SELECTION,
      maskExpansionPx: 3,
    });

    // Approve detA -> pending drops to 1, approved becomes 1
    const afterApproveA = await cleaningService.reviewDetection(
      project.id,
      chapter.id,
      page1.id,
      detA.id,
      {
        reviewStatus: 'approved',
        enabledClasses: DEFAULT_CLEANING_CLASS_SELECTION,
        maskExpansionPx: 3,
      }
    );
    assert.equal(afterApproveA.detection.review_status, 'approved');
    assert.equal(afterApproveA.state.summary.approved_detections_count, 1);
    assert.equal(afterApproveA.state.summary.pending_detections_count, 1);

    // Approve all remaining pending detections -> pending becomes 0, approved becomes 2
    const afterApproveAll = cleaningService.approveAllPendingDetections(
      project.id,
      chapter.id,
      page1.id
    );
    assert.equal(afterApproveAll.approvedCount, 1);
    assert.equal(afterApproveAll.state.summary.pending_detections_count, 0);
    assert.equal(afterApproveAll.state.summary.approved_detections_count, 2);
    console.log('   PASS: Reject, Restore, Approve, and Approve-All verified with full manual edit preservation.');

    // --- PART D: Batch Detection & Segmentation Manager ---
    console.log('5) Verifying Batch Detection (sequential, partial error isolation, retry failed, cancel)...');
    let page3Attempts = 0;
    const batch1Start = batchDetectionManager.startBatch({
      projectId: project.id,
      chapterId: chapter.id,
      scope: 'chapter',
      skipAlreadyDetected: false,
      maskExpansionPx: 3,
      customDetectorRunner: async ({ pageNumber }) => {
        await new Promise((r) => setTimeout(r, 15));
        if (pageNumber === 3 && page3Attempts === 0) {
          page3Attempts += 1;
          throw new Error('Simulated transient decode error on page 3');
        }
        return {
          width: W,
          height: H,
          tilesProcessed: 1,
          capability: 'instance_segmentation',
          executionProvider: 'cpu',
          durationMs: 12,
          detections: [
            {
              classId: 0,
              className: 'text',
              confidence: 0.91,
              x: 30,
              y: 30,
              width: 24,
              height: 18,
              tileIndex: 0,
              instanceMask: makeInstanceMaskRect(30, 30, 24, 18),
            },
          ],
        };
      },
    });

    const batch1Done = await batchDetectionManager.waitForBatch(batch1Start.id);
    assert.equal(batch1Done.status, 'completed_with_errors', 'Partial failure must report completed_with_errors');
    assert.equal(batch1Done.completed_pages, 3, 'Pages 1, 2, 4 must complete despite page 3 error');
    assert.equal(batch1Done.failed_pages, 1, 'Page 3 must be recorded as failed');

    // Verify pages 2 and 4 received persisted detections & initial masks
    const page2State = cleaningService.getPageCleaningState(project.id, chapter.id, createdPages[1].id);
    const page4State = cleaningService.getPageCleaningState(project.id, chapter.id, createdPages[3].id);
    assert.equal(page2State.detections.length, 1, 'Page 2 detections must be persisted');
    assert.ok(page2State.active_mask, 'Page 2 initial mask must be persisted');
    assert.equal(page4State.detections.length, 1, 'Page 4 detections must be persisted');
    assert.ok(page4State.active_mask, 'Page 4 initial mask must be persisted');

    // Retry failed pages (only Page 3 should run and succeed!)
    const retryStart = batchDetectionManager.retryFailedPages(batch1Done.id);
    assert.equal(retryStart.total_pages, 1, 'Retry batch must target only the 1 failed page');
    const retryDone = await batchDetectionManager.waitForBatch(retryStart.id);
    assert.equal(retryDone.status, 'completed', 'Retry batch must succeed');
    assert.equal(retryDone.completed_pages, 1);
    const page3State = cleaningService.getPageCleaningState(project.id, chapter.id, createdPages[2].id);
    assert.equal(page3State.detections.length, 1, 'Page 3 detections must now be persisted after retry');

    // Verify cooperative cancellation does not corrupt already-completed pages
    let cancelBatchId = '';
    const batchCancelStart = batchDetectionManager.startBatch({
      projectId: project.id,
      chapterId: chapter.id,
      scope: 'chapter',
      skipAlreadyDetected: false,
      maskExpansionPx: 3,
      customDetectorRunner: async ({ pageNumber }) => {
        await new Promise((r) => setTimeout(r, 20));
        if (pageNumber === 2 && cancelBatchId) {
          batchDetectionManager.cancelBatch(cancelBatchId);
        }
        return {
          width: W,
          height: H,
          tilesProcessed: 1,
          capability: 'instance_segmentation',
          executionProvider: 'cpu',
          durationMs: 10,
          detections: [
            {
              classId: 0,
              className: 'text',
              confidence: 0.95,
              x: 40,
              y: 40,
              width: 20,
              height: 20,
              tileIndex: 0,
              instanceMask: makeInstanceMaskRect(40, 40, 20, 20),
            },
          ],
        };
      },
    });
    cancelBatchId = batchCancelStart.id;
    const batchCancelDone = await batchDetectionManager.waitForBatch(batchCancelStart.id);
    assert.equal(batchCancelDone.status, 'cancelled', 'Cancelled batch must end in cancelled status');
    assert.equal(batchCancelDone.completed_pages, 1, 'Page 1 completed prior to cancel must stay completed');
    assert.equal(batchCancelDone.cancelled_pages, 3, 'Remaining 3 pages must be marked cancelled');

    // Page 1 detections & Page 2 previously saved state must remain valid and intact
    const page1AfterCancel = cleaningService.getPageCleaningState(project.id, chapter.id, page1.id);
    const page2AfterCancel = cleaningService.getPageCleaningState(project.id, chapter.id, createdPages[1].id);
    assert.equal(page1AfterCancel.detections.length, 1, 'Page 1 must remain intact after cancel');
    assert.equal(page2AfterCancel.detections.length, 1, 'Page 2 prior detections must not be corrupted by cancel');

    // Sanity check circular dilation helper directly
    const singleDot = new Uint8Array(21 * 21);
    singleDot[10 * 21 + 10] = 255;
    const dilatedDot = dilateBinaryMaskCircular(singleDot, 21, 21, 3);
    assert.equal(dilatedDot[10 * 21 + 13], 255, 'Axial point at r=3 must be dilated');
    assert.equal(dilatedDot[13 * 21 + 13], 0, 'Diagonal corner (3,3) at distance 4.24 > 3 must NOT be dilated');

    console.log('   PASS: Batch Detection sequential run, failure isolation, retry-failed, and cooperative cancel verified.');
  } finally {
    // Clean up all test rows & storage files completely
    projectService.deleteProject(project.id);
  }
}

async function main() {
  console.log('=== TypeBubbleX Cleaning Workflow Improvements Verification ===');
  await verifyStraightLineTool();
  await verifyMagicWandTool();
  await verifyMaskExpansionPreservesManualEditsAndReviewAndBatch();
  console.log('=== ALL 5 CLEANING WORKFLOW VERIFICATION SUITES PASSED ===');
}

main().catch((err) => {
  console.error('VERIFICATION FAILED:', err);
  process.exit(1);
});
