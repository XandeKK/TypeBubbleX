/**
 * Automated verification suite for TypeBubbleX — Image Cleaning Workflow Corrections:
 *  1. Batch Detection removes individual mask approval/rejection workflow:
 *     - Runs batch detection across 3 pages sequentially using deterministic synthetic detections + instance masks.
 *     - Verifies detections, cached instance masks, and initial binary masks persist immediately for every page
 *       with zero individual mask approval stage required.
 *     - Verifies normal Cleaning Editor operations (manual mask edit + Mask Expansion change) continue working
 *       seamlessly on batch-detected pages.
 *  2. Clean Version Approval workflow:
 *     - Runs real deterministic `flat_background_fill` inpainting to produce a real Clean Version PNG on disk.
 *     - Verifies `resolveActiveCleanVersionId(versions, job.id)` activates the new Clean Version candidate.
 *     - Calls `cleaningService.approveCleanVersion` and verifies SQLite persistence (`is_approved = 1`,
 *       `status = 'approved'`, `summary.status === 'clean_approved'`, `approved_clean_version_id`,
 *       `approved_clean_asset_id`) and `editor_documents.pageBackground` sync (`activeVersion === 'clean'`).
 *     - Verifies reloading page state (simulating navigating away and returning) preserves the approved state
 *       and keeps Original image untouched on disk.
 *  3. Clean Version Rejection workflow:
 *     - Case A (reject single candidate): verifies `rejectCleanVersion` marks version `rejected`, clears
 *       `summary.latest_clean_version_id`, transitions `summary.status` back to `'mask_available'`,
 *       makes `resolveActiveCleanVersionId` and `resolveInspectedCleanVersion` return `null` (so Original is
 *       restored immediately and rejected output never resurfaces on reload), while preserving historical
 *       records/files and the Original page image.
 *     - Case B (reject latest candidate when an older unapproved candidate exists): verifies rejecting v2 does
 *       NOT silently resurrect v1 as active (`summary.latest_clean_version_id === null`,
 *       `resolveActiveCleanVersionId === null`).
 *     - Case C (reject an already-approved Clean Version): verifies `approved_clean_version_id` clears to `null`,
 *       `editor_documents.pageBackground` reconciles back to `activeVersion = 'original'` and `cleanAssetId = null`,
 *       and page status reverts away from `clean_approved`.
 *     - Case D (generate new Clean Version after rejection): runs `flat_background_fill` again, verifies the new
 *       Clean Version becomes immediately active (`resolveActiveCleanVersionId(versions, job.id) === vNew.id`),
 *       `summary.status === 'clean_available'`, and can be approved cleanly without stale rejected interference.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import sharp from 'sharp';
import { DEFAULT_CLEANING_CLASS_SELECTION } from '../../shared/types/phase7a.ts';
import {
  resolveActiveCleanVersionId,
  resolveInspectedCleanVersion,
} from '../../shared/utils/cleaningStateHelpers.ts';
import {
  MANUAL_DELTA_ADD,
  MANUAL_DELTA_NEUTRAL,
} from '../../shared/utils/maskTools.ts';
import { runMigrations } from '../db/migrator.ts';
import { assetRepository } from '../repositories/assetRepository.ts';
import { cleaningRepository } from '../repositories/cleaningRepository.ts';
import { chapterService } from '../services/chapterService.ts';
import { batchDetectionManager } from '../services/cleaning/batchDetectionManager.ts';
import { cleaningService } from '../services/cleaning/cleaningService.ts';
import { editorDocumentService } from '../services/editorDocumentService.ts';
import { fileStorageService } from '../services/fileStorageService.ts';
import { projectService } from '../services/projectService.ts';

async function createSyntheticPagePng(width: number, height: number): Promise<Buffer> {
  const rgba = Buffer.alloc(width * height * 4, 255);
  // Dark text block inside white speech bubble so flat_background_fill cleanly inpaints it
  for (let y = 40; y < 70; y++) {
    for (let x = 50; x < 110; x++) {
      const idx = (y * width + x) * 4;
      rgba[idx] = 24;
      rgba[idx + 1] = 24;
      rgba[idx + 2] = 24;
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

async function waitForJobTerminal(jobId: string, timeoutMs = 15_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const job = cleaningRepository.findJobById(jobId);
    if (
      job &&
      (job.status === 'completed' || job.status === 'failed' || job.status === 'cancelled')
    ) {
      return job;
    }
    await new Promise((r) => setTimeout(r, 40));
  }
  throw new Error(`Timed out waiting for cleaning job ${jobId}`);
}

async function run(): Promise<void> {
  runMigrations();
  const project = projectService.createProject({
    title: 'Verify Cleaning Workflow Corrections',
    format: 'manga',
    reading_direction: 'rtl',
    source_language: 'Japanese',
    target_language: 'English',
  });

  try {
    const chapter = chapterService.createChapter(project.id, {
      chapter_number: 1,
      title: 'Workflow Corrections Test Chapter',
    });

    const W = 180;
    const H = 140;
    const pageBuf = await createSyntheticPagePng(W, H);
    const imported = await chapterService.importPages(project.id, chapter.id, [
      { originalname: 'page-01.png', mimetype: 'image/png', buffer: pageBuf },
      { originalname: 'page-02.png', mimetype: 'image/png', buffer: pageBuf },
      { originalname: 'page-03.png', mimetype: 'image/png', buffer: pageBuf },
    ]);
    assert.equal(imported.length, 3, 'Should import 3 synthetic pages');
    const [page1, page2, page3] = imported;

    // -------------------------------------------------------------------------
    // 1. BATCH DETECTION — DIRECTLY USABLE WITHOUT PER-MASK APPROVAL STAGE
    // -------------------------------------------------------------------------
    console.log('1) Verifying Batch Detection saves detections & masks directly without per-mask approval...');
    const batch = batchDetectionManager.startBatch({
      projectId: project.id,
      chapterId: chapter.id,
      scope: 'chapter',
      skipAlreadyDetected: false,
      enabledClasses: DEFAULT_CLEANING_CLASS_SELECTION,
      maskExpansionPx: 2,
      customDetectorRunner: async () => ({
        width: W,
        height: H,
        tilesProcessed: 1,
        capability: 'instance_segmentation',
        executionProvider: 'cpu',
        durationMs: 10,
        detections: [
          {
            classId: 0,
            className: 'text' as const,
            confidence: 0.95,
            x: 50,
            y: 40,
            width: 60,
            height: 30,
            tileIndex: 0,
            instanceMask: makeInstanceMaskRect(50, 40, 60, 30),
          },
        ],
      }),
    });

    const completedBatch = await batchDetectionManager.waitForBatch(batch.id);
    assert.equal(completedBatch.status, 'completed', 'Batch detection should complete cleanly');
    assert.equal(completedBatch.completed_pages, 3, 'All 3 pages should finish batch detection');

    for (const p of [page1, page2, page3]) {
      const state = cleaningService.getPageCleaningState(project.id, chapter.id, p.id);
      assert.equal(state.detections.length, 1, `Page ${p.page_number} should have 1 detection`);
      assert.ok(state.detections[0].has_mask, `Page ${p.page_number} should persist cached instance mask`);
      assert.ok(state.active_mask, `Page ${p.page_number} should immediately have an active mask`);
      assert.equal(
        state.summary.status,
        'mask_available',
        `Page ${p.page_number} should immediately be mask_available without mask approval`
      );
    }

    // Verify manual mask edit + Mask Expansion still works seamlessly on batch-detected page
    const manualDelta = new Uint8Array(W * H).fill(MANUAL_DELTA_NEUTRAL);
    manualDelta[10 * W + 10] = MANUAL_DELTA_ADD;
    const effectiveAfterManual = new Uint8Array(W * H);
    effectiveAfterManual[10 * W + 10] = 255;
    for (let y = 40; y < 70; y++) {
      for (let x = 50; x < 110; x++) {
        effectiveAfterManual[y * W + x] = 255;
      }
    }
    await cleaningService.savePageMask(
      project.id,
      chapter.id,
      page1.id,
      await encodeGrayscalePng(effectiveAfterManual, W, H),
      {
        manualDeltaBuffer: await encodeGrayscalePng(manualDelta, W, H),
      }
    );
    const expandedMask = await cleaningService.rebuildMaskFromCachedDetections(
      project.id,
      chapter.id,
      page1.id,
      {
        maskExpansionPx: 4,
        enabledClasses: DEFAULT_CLEANING_CLASS_SELECTION,
      }
    );
    assert.ok(expandedMask.state.active_mask?.id, 'Mask expansion should regenerate active mask');
    console.log('   PASS: Batch Detection persists detections & usable masks directly with manual edit compatibility.');

    // -------------------------------------------------------------------------
    // 2. CLEAN VERSION APPROVAL — PERSISTENCE, EDITOR SYNC & RELOAD STABILITY
    // -------------------------------------------------------------------------
    console.log('2) Verifying Clean Version approval persistence, Typeset Editor sync & reload...');
    const job1 = cleaningService.enqueueInpaintingJob(project.id, chapter.id, page1.id, {
      strategy: 'flat_background_fill',
    });
    const done1 = await waitForJobTerminal(job1.id);
    assert.equal(done1.status, 'completed', `Inpainting job 1 failed: ${done1.error_message}`);

    const stateAfterInpaint1 = cleaningService.getPageCleaningState(project.id, chapter.id, page1.id);
    assert.equal(stateAfterInpaint1.clean_versions.length, 1, 'Should have 1 Clean Version candidate');
    assert.equal(stateAfterInpaint1.summary.status, 'clean_available');
    const v1 = stateAfterInpaint1.clean_versions[0];
    assert.equal(v1.status, 'candidate');
    assert.equal(v1.is_approved, false);

    // Helper must select v1 when job1 completes
    const activeAfterJob1 = resolveActiveCleanVersionId(stateAfterInpaint1.clean_versions, job1.id);
    assert.equal(activeAfterJob1, v1.id, 'Newly completed inpainting result must become active preview');

    // Approve v1
    const approveReturnState = cleaningService.approveCleanVersion(
      project.id,
      chapter.id,
      page1.id,
      v1.id
    );
    const approvedV1 = approveReturnState.clean_versions.find((v) => v.id === v1.id);
    assert.ok(approvedV1, 'Approved version must exist in returned state');
    assert.equal(approvedV1.is_approved, true);
    assert.equal(approvedV1.status, 'approved');
    assert.equal(approveReturnState.summary.status, 'clean_approved');

    // Verify immediate state & reload state (simulating navigate away and return)
    const stateAfterApprove = cleaningService.getPageCleaningState(project.id, chapter.id, page1.id);
    assert.equal(stateAfterApprove.summary.status, 'clean_approved');
    assert.equal(stateAfterApprove.summary.approved_clean_version_id, v1.id);
    assert.equal(stateAfterApprove.summary.approved_clean_asset_id, v1.asset_id);
    assert.equal(
      resolveActiveCleanVersionId(stateAfterApprove.clean_versions),
      v1.id,
      'Approved Clean Version must remain active on reload'
    );
    assert.equal(
      resolveInspectedCleanVersion(stateAfterApprove.clean_versions, 'approved_clean', v1.id)?.id,
      v1.id
    );

    // Verify synced to editor_documents.pageBackground
    const editorDocAfterApprove = editorDocumentService.getOrCreateForPage(
      project.id,
      chapter.id,
      page1.id
    );
    assert.equal(editorDocAfterApprove.document.pageBackground?.activeVersion, 'clean');
    assert.equal(editorDocAfterApprove.document.pageBackground?.cleanAssetId, v1.asset_id);

    // Verify original asset remains intact on disk
    const origAsset = assetRepository.findById(page1.original_asset_id!);
    assert.ok(origAsset && fs.existsSync(fileStorageService.resolveStorageFilePath(origAsset.relative_path)));
    console.log('   PASS: Clean Version approval persists across reloads and syncs cleanly to Typeset Editor.');

    // -------------------------------------------------------------------------
    // 3. CLEAN VERSION REJECTION — IMMEDIATE RESET, NO RESURRECTION, NEW RUN OK
    // -------------------------------------------------------------------------
    console.log('3) Verifying Clean Version rejection (approved, single candidate, multi-candidate, and new run)...');

    // Case C: Rejecting an already-approved Clean Version reverts status and reconciles Typeset Editor to original
    const rejectReturnState = cleaningService.rejectCleanVersion(
      project.id,
      chapter.id,
      page1.id,
      v1.id
    );
    const rejectedV1 = rejectReturnState.clean_versions.find((v) => v.id === v1.id);
    assert.ok(rejectedV1, 'Rejected version must remain in history');
    assert.equal(rejectedV1.status, 'rejected');
    assert.equal(rejectedV1.is_approved, false);
    assert.equal(rejectReturnState.summary.status, 'mask_available');

    const stateAfterRejectV1 = cleaningService.getPageCleaningState(project.id, chapter.id, page1.id);
    assert.equal(stateAfterRejectV1.summary.status, 'mask_available', 'Page status must revert to mask_available');
    assert.equal(stateAfterRejectV1.summary.approved_clean_version_id, null);
    assert.equal(stateAfterRejectV1.summary.approved_clean_asset_id, null);
    assert.equal(stateAfterRejectV1.summary.latest_clean_version_id, null);
    assert.equal(stateAfterRejectV1.summary.clean_versions_count, 0);
    assert.equal(
      stateAfterRejectV1.clean_versions.length,
      1,
      'Historical rejected record must be preserved, not deleted'
    );
    assert.equal(
      resolveActiveCleanVersionId(stateAfterRejectV1.clean_versions),
      null,
      'Reloading after rejecting must NOT restore rejected Clean Version'
    );
    assert.equal(
      resolveInspectedCleanVersion(stateAfterRejectV1.clean_versions, 'side_by_side', v1.id),
      null,
      'Inspected Clean Version must never return a rejected version even if previewVersionId was stale'
    );
    const editorDocAfterReject = editorDocumentService.getOrCreateForPage(
      project.id,
      chapter.id,
      page1.id
    );
    assert.equal(
      editorDocAfterReject.document.pageBackground?.activeVersion,
      'original',
      'Typeset Editor must reconcile back to original after rejecting approved Clean Version'
    );
    assert.equal(editorDocAfterReject.document.pageBackground?.cleanAssetId ?? null, null);

    // Case A + B: Generate two candidates (v2 then v3) on page2 -> reject latest v3 -> ensure v2 is NOT silently resurrected!
    const job2a = cleaningService.enqueueInpaintingJob(project.id, chapter.id, page2.id, {
      strategy: 'flat_background_fill',
    });
    const done2a = await waitForJobTerminal(job2a.id);
    assert.equal(done2a.status, 'completed');

    // Small sleep to guarantee distinct created_at ordering
    await new Promise((r) => setTimeout(r, 15));

    const job2b = cleaningService.enqueueInpaintingJob(project.id, chapter.id, page2.id, {
      strategy: 'flat_background_fill',
    });
    const done2b = await waitForJobTerminal(job2b.id);
    assert.equal(done2b.status, 'completed');

    const p2BeforeReject = cleaningService.getPageCleaningState(project.id, chapter.id, page2.id);
    assert.equal(p2BeforeReject.clean_versions.length, 2);
    const newestP2 = p2BeforeReject.clean_versions[0];
    const olderP2 = p2BeforeReject.clean_versions[1];
    assert.equal(
      resolveActiveCleanVersionId(p2BeforeReject.clean_versions, job2b.id),
      newestP2.id,
      'Newest inpainting output must override any previous preview selection'
    );

    // Reject newest candidate (newestP2)
    cleaningService.rejectCleanVersion(project.id, chapter.id, page2.id, newestP2.id);
    const p2AfterReject = cleaningService.getPageCleaningState(project.id, chapter.id, page2.id);
    assert.equal(
      p2AfterReject.summary.latest_clean_version_id,
      null,
      'Rejecting newest candidate must NOT silently resurrect older unapproved candidate as latest_clean_version_id'
    );
    assert.equal(
      p2AfterReject.summary.status,
      'mask_available',
      'Page status must drop back to mask_available when newest candidate is rejected'
    );
    assert.equal(
      resolveActiveCleanVersionId(p2AfterReject.clean_versions),
      null,
      'resolveActiveCleanVersionId must return null when newest candidate is rejected (no silent resurrection)'
    );
    assert.ok(
      p2AfterReject.clean_versions.some((v) => v.id === olderP2.id),
      'Older historical version record must remain intact'
    );

    // Case D: Generate a fresh Clean Version after rejection on page1 -> immediately active & approvable
    await new Promise((r) => setTimeout(r, 15));
    const job1b = cleaningService.enqueueInpaintingJob(project.id, chapter.id, page1.id, {
      strategy: 'flat_background_fill',
    });
    const done1b = await waitForJobTerminal(job1b.id);
    assert.equal(done1b.status, 'completed');

    const stateAfterReInpaint = cleaningService.getPageCleaningState(project.id, chapter.id, page1.id);
    assert.equal(stateAfterReInpaint.summary.status, 'clean_available');
    const vFresh = stateAfterReInpaint.clean_versions[0];
    assert.notEqual(vFresh.id, v1.id);
    assert.equal(vFresh.status, 'candidate');
    assert.equal(
      resolveActiveCleanVersionId(stateAfterReInpaint.clean_versions, job1b.id),
      vFresh.id,
      'Fresh Clean Version generated after rejection must immediately become active'
    );

    // Approve the fresh version and verify clean state
    const approvedFreshState = cleaningService.approveCleanVersion(
      project.id,
      chapter.id,
      page1.id,
      vFresh.id
    );
    const approvedFresh = approvedFreshState.clean_versions.find((v) => v.id === vFresh.id);
    assert.ok(approvedFresh);
    assert.equal(approvedFresh.is_approved, true);
    assert.equal(approvedFresh.status, 'approved');
    const finalP1State = cleaningService.getPageCleaningState(project.id, chapter.id, page1.id);
    assert.equal(finalP1State.summary.status, 'clean_approved');
    assert.equal(finalP1State.summary.approved_clean_version_id, vFresh.id);
    assert.equal(
      finalP1State.clean_versions.find((v) => v.id === v1.id)?.status,
      'rejected',
      'Earlier rejected version stays cleanly marked rejected in history'
    );
    assert.ok(
      fs.existsSync(fileStorageService.resolveStorageFilePath(origAsset!.relative_path)),
      'Original page file must remain preserved throughout approve/reject cycles'
    );

    console.log('   PASS: Clean Version rejection immediately clears active preview, prevents silent resurrection, preserves history/original, and supports fresh re-inpainting.');
    console.log('\nALL CLEANING WORKFLOW CORRECTION CHECKS PASSED.');
  } finally {
    projectService.deleteProject(project.id);
  }
}

run().catch((err) => {
  console.error('FAILED:', err);
  process.exit(1);
});
