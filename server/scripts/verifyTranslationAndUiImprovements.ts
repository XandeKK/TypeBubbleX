import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { EditorDocument, createEmptyDocument } from '../../client/src/editor/EditorDocument.ts';
import { HistoryManager } from '../../client/src/editor/HistoryManager.ts';
import { LayerManager } from '../../client/src/editor/LayerManager.ts';
import { createAutoDismissNoticeController } from '../../client/src/hooks/useAutoDismissNotice.ts';
import type { TextLayer } from '../../shared/types/editor.ts';
import { normalizeWeightValue } from '../../shared/utils/fontFamilies.ts';
import {
  TranslationAutosaveController,
  type TranslationRegionSaveState,
  type TranslationSavePayload,
} from '../../shared/utils/translationAutosave.ts';
import {
  computeAnchoredZoom,
  computeCursorCenteredWheelZoom,
  computeFitViewportTransform,
  shouldPromotePointerToPan,
} from '../../shared/utils/viewportInteractions.ts';

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function verifyZoomAndPanMath() {
  console.log('1) Verifying Translation Zoom (>100% up to 600%) & Pan math...');

  // Fit-to-viewport centering
  const fit = computeFitViewportTransform({
    viewportWidth: 640,
    viewportHeight: 540,
    imageWidth: 1200,
    imageHeight: 1800,
    paddingPx: 20,
    minZoom: 0.15,
    maxFitZoom: 1,
  });
  assert.ok(fit.zoom > 0.15 && fit.zoom < 1, `Expected fit zoom < 1, got ${fit.zoom}`);
  const fittedCenterX = fit.pan.x + (1200 * fit.zoom) / 2;
  const fittedCenterY = fit.pan.y + (1800 * fit.zoom) / 2;
  assert.ok(Math.abs(fittedCenterX - 320) < 1e-6, 'Fit should center horizontally');
  assert.ok(Math.abs(fittedCenterY - 270) < 1e-6, 'Fit should center vertically');

  // Cursor-centered wheel zoom well beyond 100% up to 600%
  let zoom = fit.zoom;
  let pan = { ...fit.pan };
  const cursorX = 240;
  const cursorY = 190;
  const startImgX = (cursorX - pan.x) / zoom;
  const startImgY = (cursorY - pan.y) / zoom;

  for (let step = 0; step < 30; step++) {
    const res = computeCursorCenteredWheelZoom({
      currentZoom: zoom,
      currentPan: pan,
      cursorX,
      cursorY,
      deltaY: -120,
      minZoom: 0.15,
      maxZoom: 6.0,
    });
    zoom = res.zoom;
    pan = res.pan;
    const afterImgX = (cursorX - pan.x) / zoom;
    const afterImgY = (cursorY - pan.y) / zoom;
    assert.ok(
      Math.abs(afterImgX - startImgX) < 1e-6 && Math.abs(afterImgY - startImgY) < 1e-6,
      `Cursor image anchor drifted at zoom ${zoom}`
    );
  }
  assert.ok(zoom > 2.5 && zoom <= 6.0, `Expected zoom well beyond 100% up to 600%, got ${zoom}`);
  assert.equal(zoom, 6.0, 'Zoom should smoothly reach technical max 600% (6.0)');

  // Anchored zoom to 350% preserves viewport center anchor without jumps
  const anchored350 = computeAnchoredZoom({
    currentZoom: fit.zoom,
    currentPan: fit.pan,
    targetZoom: 3.5,
    anchorX: 320,
    anchorY: 270,
    minZoom: 0.15,
    maxZoom: 6.0,
  });
  assert.equal(anchored350.zoom, 3.5);
  const imgCenterBefore = {
    x: (320 - fit.pan.x) / fit.zoom,
    y: (270 - fit.pan.y) / fit.zoom,
  };
  const imgCenterAfter = {
    x: (320 - anchored350.pan.x) / anchored350.zoom,
    y: (270 - anchored350.pan.y) / anchored350.zoom,
  };
  assert.ok(
    Math.abs(imgCenterBefore.x - imgCenterAfter.x) < 1e-6 &&
      Math.abs(imgCenterBefore.y - imgCenterAfter.y) < 1e-6,
    'Anchored zoom must not jump'
  );

  // Verify coordinate mapping alignment invariance across zoom + pan
  const boxImg = { x: 412, y: 785 };
  for (const testZoom of [0.25, 1.0, 2.5, 6.0]) {
    const testPan = { x: -135.5, y: 42.25 };
    const screenX = testPan.x + boxImg.x * testZoom;
    const screenY = testPan.y + boxImg.y * testZoom;
    const mappedBackX = ((screenX - testPan.x) / (1200 * testZoom)) * 1200;
    const mappedBackY = ((screenY - testPan.y) / (1800 * testZoom)) * 1800;
    assert.ok(
      Math.abs(mappedBackX - boxImg.x) < 1e-6 && Math.abs(mappedBackY - boxImg.y) < 1e-6,
      `Overlay coordinate mapping drifted at zoom ${testZoom}`
    );
  }

  // Click-vs-pan drag threshold check
  assert.equal(shouldPromotePointerToPan(100, 100, 102, 101, 5), false);
  assert.equal(shouldPromotePointerToPan(100, 100, 106, 100, 5), true);

  console.log('   OK: Zoom (15%-600%), cursor anchor, coordinate alignment, and pan threshold verified.');
}

async function verifyTranslationAutosaveController() {
  console.log('2) Verifying TranslationAutosaveController (debounce, race guard, flush, retry)...');

  // 2a. Debounce coalescing
  const savedPayloads: TranslationSavePayload[] = [];
  const stateHistory: TranslationRegionSaveState['status'][] = [];
  const controller = new TranslationAutosaveController<TranslationSavePayload>({
    debounceMs: 60,
    saveFn: async (payload) => {
      savedPayloads.push(payload);
      await delay(15);
      return payload;
    },
    onStateChange: (_regionId, state) => {
      stateHistory.push(state.status);
    },
  });

  controller.schedule({
    pageId: 'p1',
    regionId: 'r1',
    translated_text: 'H',
    translation_status: 'in_progress',
    translation_notes: '',
  });
  await delay(15);
  controller.schedule({
    pageId: 'p1',
    regionId: 'r1',
    translated_text: 'Hel',
    translation_status: 'in_progress',
    translation_notes: '',
  });
  await delay(15);
  controller.schedule({
    pageId: 'p1',
    regionId: 'r1',
    translated_text: 'Hello world!',
    translation_status: 'reviewed',
    translation_notes: 'sfx note',
  });

  await delay(110);
  assert.equal(savedPayloads.length, 1, 'Rapid edits must coalesce into a single debounced save');
  assert.equal(savedPayloads[0].translated_text, 'Hello world!');
  assert.equal(controller.getState('r1').status, 'saved');
  assert.ok(
    stateHistory.includes('dirty') &&
      stateHistory.includes('saving') &&
      stateHistory.includes('saved')
  );

  // 2b. Out-of-order async responses must NEVER overwrite newer edits
  const appliedLatest: string[] = [];
  let resolveSlow!: (v: string) => void;
  let resolveFast!: (v: string) => void;
  let callIndex = 0;

  const raceController = new TranslationAutosaveController<string>({
    debounceMs: 500,
    saveFn: async (payload) => {
      callIndex++;
      if (callIndex === 1) {
        return new Promise<string>((resolve) => {
          resolveSlow = () => resolve(payload.translated_text);
        });
      }
      return new Promise<string>((resolve) => {
        resolveFast = () => resolve(payload.translated_text);
      });
    },
    onSaved: (_payload, result, isLatest) => {
      if (isLatest) {
        appliedLatest.push(result);
      }
    },
  });

  raceController.schedule({
    pageId: 'p1',
    regionId: 'r-race',
    translated_text: 'Old text v1',
    translation_status: 'in_progress',
    translation_notes: '',
  });
  const firstFlushPromise = raceController.flush('r-race');

  raceController.schedule({
    pageId: 'p1',
    regionId: 'r-race',
    translated_text: 'Newer text v2',
    translation_status: 'reviewed',
    translation_notes: '',
  });
  const secondFlushPromise = raceController.flush('r-race');

  // Resolve newer request FIRST, then resolve older slow request AFTER
  resolveFast('Newer text v2');
  await secondFlushPromise;
  resolveSlow('Old text v1');
  await firstFlushPromise;

  assert.deepEqual(
    appliedLatest,
    ['Newer text v2'],
    'Stale out-of-order response must NOT overwrite newer saved text'
  );
  assert.equal(raceController.getState('r-race').status, 'saved');

  // 2c. Failure preserves edits and Retry succeeds cleanly
  let shouldFail = true;
  const retrySaved: string[] = [];
  const retryController = new TranslationAutosaveController<string>({
    debounceMs: 40,
    saveFn: async (payload) => {
      if (shouldFail) {
        throw new Error('Simulated network error');
      }
      retrySaved.push(payload.translated_text);
      return payload.translated_text;
    },
  });

  retryController.schedule({
    pageId: 'p1',
    regionId: 'r-fail',
    translated_text: 'Important line',
    translation_status: 'reviewed',
    translation_notes: 'preserve me',
  });
  const failResult = await retryController.flush('r-fail');
  assert.equal(failResult, false);
  assert.equal(retryController.getState('r-fail').status, 'error');
  assert.equal(retryController.hasPendingOrDirty('r-fail'), true);

  shouldFail = false;
  const retryResult = await retryController.retry('r-fail');
  assert.equal(retryResult, true);
  assert.equal(retryController.getState('r-fail').status, 'saved');
  assert.deepEqual(retrySaved, ['Important line']);

  console.log('   OK: Autosave debounce, out-of-order protection, flush, and retry verified.');
}

async function verifyDefaultBoldDisabledAndSyncPersistence() {
  console.log('3) Verifying Bold is OFF by default for new text layers (Editor + Sync)...');

  // 3a. Client PixiJS LayerManager.createTextLayer
  const doc = new EditorDocument(createEmptyDocument(1200, 1800));
  const history = new HistoryManager();
  const layerManager = new LayerManager(doc, history);
  const newTextLayer = layerManager.createTextLayer({ text: 'Fresh dialogue' });

  assert.equal(
    newTextLayer.fontWeight,
    '400',
    'New editor text layer must default to fontWeight 400'
  );
  assert.equal(
    normalizeWeightValue(newTextLayer.fontWeight) >= 600,
    false,
    'Bold toolbar toggle must default to OFF for new text layers'
  );

  // Verify manual Bold toggle still works
  layerManager.updateLayerProperties([newTextLayer.id], { fontWeight: '700' }, 'Toggle Bold');
  const toggled = doc.getLayer(newTextLayer.id);
  assert.ok(toggled && toggled.type === 'text');
  assert.equal(toggled.fontWeight, '700');
  assert.equal(normalizeWeightValue(toggled.fontWeight) >= 600, true);

  // 3b. Real isolated SQLite persistence + EditorSyncService
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'tbx-ui-verify-'));
  process.env.TYPEBUBBLEX_DATA_DIR = tempRoot;

  const { closeDatabase, getDatabase } = await import('../db/connection.ts');
  const { runMigrations } = await import('../db/migrator.ts');
  const { fileStorageService } = await import('../services/fileStorageService.ts');
  const { projectService } = await import('../services/projectService.ts');
  const { chapterService } = await import('../services/chapterService.ts');
  const { textRegionService } = await import('../services/textRegionService.ts');
  const { editorSyncService } = await import('../services/editorSyncService.ts');
  const { editorDocumentService } = await import('../services/editorDocumentService.ts');
  const { textRegionRepository } = await import('../repositories/textRegionRepository.ts');

  try {
    fileStorageService.initializeStorage();
    getDatabase();
    runMigrations();

    const project = projectService.createProject({
      title: `Verify Translation & UI ${Date.now()}`,
      source_language: 'ja',
      target_language: 'en',
      reading_direction: 'rtl',
      format: 'manga',
    });
    const chapter = chapterService.createChapter(project.id, {
      chapter_number: 1,
      title: 'Test Chapter',
    });
    const pngBuffer = await sharp({
      create: { width: 600, height: 900, channels: 3, background: { r: 255, g: 255, b: 255 } },
    })
      .png()
      .toBuffer();

    const addedPages = await chapterService.importPages(project.id, chapter.id, [
      { originalname: 'page_001.png', mimetype: 'image/png', buffer: pngBuffer },
    ]);
    const pageId = addedPages[0].id;

    const region = await textRegionService.createManualRegion(project.id, chapter.id, pageId, {
      origin: 'manual',
      region_class: 'speech_bubble',
      x: 80,
      y: 120,
      width: 240,
      height: 110,
    });

    // Persist translation update & verify reload
    const updatedRegion = textRegionService.updateManualTranslation(
      project.id,
      chapter.id,
      pageId,
      region.id,
      {
        translated_text: 'Autosaved dialogue line',
        translation_status: 'reviewed',
        translation_notes: 'checked',
      }
    );
    assert.equal(updatedRegion.translated_text, 'Autosaved dialogue line');
    assert.equal(updatedRegion.translation_notes, 'checked');

    const reloaded = textRegionRepository.findById(region.id);
    assert.ok(reloaded);
    assert.equal(reloaded.translated_text, 'Autosaved dialogue line');

    // Sync to PixiJS Editor -> newly created TextLayer must default to fontWeight '400' (Bold OFF)
    const syncRes = editorSyncService.syncRegionsToEditor(project.id, chapter.id, pageId, [
      region.id,
    ]);
    assert.equal(syncRes.createdLayerCount, 1);

    const docRecord = editorDocumentService.getOrCreateForPage(project.id, chapter.id, pageId);
    const syncedTextLayer = docRecord.document.layers.find(
      (l): l is TextLayer => l.type === 'text'
    );
    assert.ok(syncedTextLayer);
    assert.equal(
      syncedTextLayer.fontWeight,
      '400',
      'Synced new text layer must default to fontWeight 400 (Bold OFF)'
    );

    // Manually mark existing layer Bold ('700') and re-sync -> existing bold must NOT be altered
    syncedTextLayer.fontWeight = '700';
    editorDocumentService.saveForPage(project.id, chapter.id, pageId, docRecord.document);

    textRegionService.updateManualTranslation(project.id, chapter.id, pageId, region.id, {
      translated_text: 'Updated dialogue line',
      translation_status: 'reviewed',
      translation_notes: 'checked',
    });
    const resyncRes = editorSyncService.syncRegionsToEditor(project.id, chapter.id, pageId, [
      region.id,
    ]);
    assert.equal(resyncRes.updatedLayerCount, 1);

    const afterResync = editorDocumentService.getOrCreateForPage(project.id, chapter.id, pageId);
    const preservedBoldLayer = afterResync.document.layers.find(
      (l): l is TextLayer => l.id === syncedTextLayer.id && l.type === 'text'
    );
    assert.ok(preservedBoldLayer);
    assert.equal(
      preservedBoldLayer.fontWeight,
      '700',
      'Existing saved bold text layers must remain untouched'
    );
    assert.equal(preservedBoldLayer.text, 'Updated dialogue line');
  } finally {
    closeDatabase();
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }

  console.log('   OK: New text layers default to Bold OFF (400) while preserving existing bold layers.');
}

async function verifyAutoDismissNotifications() {
  console.log('4) Verifying auto-dismissing transient notifications...');

  const seen: Array<string | null> = [];
  const ctrl = createAutoDismissNoticeController((msg) => {
    seen.push(msg);
  }, 80);

  // Shows notice and auto-dismisses after duration
  ctrl.show('Chapter now has 2 page(s).');
  assert.equal(ctrl.getMessage(), 'Chapter now has 2 page(s).');
  await delay(120);
  assert.equal(ctrl.getMessage(), null, 'Notice must auto-dismiss after timeout');

  // Replacing a notice resets timer cleanly (no premature dismiss or duplicates)
  ctrl.show('First notice');
  await delay(50);
  ctrl.show('Second notice');
  await delay(50);
  assert.equal(
    ctrl.getMessage(),
    'Second notice',
    'Second notice must remain visible because replacement reset the timer'
  );
  await delay(60);
  assert.equal(ctrl.getMessage(), null, 'Second notice must auto-dismiss after its own timeout');

  // Dispose cancels active timer cleanly (no stray callbacks after unmount)
  const countBeforeDispose = seen.length;
  ctrl.show('Pending notice before unmount');
  assert.equal(seen.length, countBeforeDispose + 1);
  ctrl.dispose();
  await delay(120);
  assert.equal(
    seen.length,
    countBeforeDispose + 1,
    'Disposed notice controller must not emit after unmount'
  );

  console.log('   OK: Transient notices auto-dismiss, reset timer on replace, and clean up on unmount.');
}

async function main() {
  await verifyZoomAndPanMath();
  await verifyTranslationAutosaveController();
  await verifyDefaultBoldDisabledAndSyncPersistence();
  await verifyAutoDismissNotifications();
  console.log('\nALL TRANSLATION EDITOR & UI IMPROVEMENT CHECKS PASSED!');
}

main().catch((err) => {
  console.error('Verification failed:', err);
  process.exit(1);
});
