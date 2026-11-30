import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type {
  CleaningMaskRecord,
  PageCleaningState,
  PageCleanVersionRecord,
} from '../../shared/types/phase7a.ts';
import {
  hasApprovedCleanVersion,
  hasAvailableCleanVersion,
  hasGeneratedCleaningMask,
  resolveAdaptiveCleaningViewMode,
  resolveOptimisticCleaningViewModeFromStatus,
} from '../../shared/utils/cleaningStateHelpers.ts';
import {
  formatPageOptionLabel,
  getPageNavigationState,
} from '../../shared/utils/pageNavigation.ts';
import {
  createNotificationStore,
  MAX_VISIBLE_NOTIFICATIONS,
} from '../../client/src/services/notificationStore.ts';

function makeEmptyCleaningState(
  overrides: Partial<PageCleaningState> = {}
): PageCleaningState {
  return {
    page_id: 'page-1',
    original_asset_id: 'asset-orig-1',
    original_width: 800,
    original_height: 1200,
    summary: {
      status: 'original_only',
      detections_count: 0,
      text_detections_count: 0,
      onomatopoeia_detections_count: 0,
      bubble_detections_count: 0,
      panel_detections_count: 0,
      segmentation_masks_count: 0,
      pending_detections_count: 0,
      approved_detections_count: 0,
      rejected_detections_count: 0,
      active_mask_id: null,
      active_mask_asset_id: null,
      mask_count: 0,
      approved_clean_version_id: null,
      approved_clean_asset_id: null,
      latest_clean_version_id: null,
      latest_clean_asset_id: null,
      clean_versions_count: 0,
      active_job_id: null,
      active_job_status: null,
    },
    detections: [],
    active_mask: null,
    masks: [],
    clean_versions: [],
    jobs: [],
    ...overrides,
  };
}

function makeMaskRecord(id = 'mask-1'): CleaningMaskRecord {
  return {
    id,
    project_id: 'proj-1',
    chapter_id: 'chap-1',
    page_id: 'page-1',
    asset_id: 'asset-mask-1',
    base_mask_asset_id: 'asset-mask-base-1',
    manual_delta_asset_id: null,
    source_type: 'provider_generated',
    provider_id: 'rf_detr_seg_2xl',
    width: 800,
    height: 1200,
    is_active: true,
    metadata: {},
    created_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-01-01T00:00:00.000Z',
  };
}

function makeCleanVersion(
  overrides: Partial<PageCleanVersionRecord> = {}
): PageCleanVersionRecord {
  return {
    id: 'clean-1',
    project_id: 'proj-1',
    chapter_id: 'chap-1',
    page_id: 'page-1',
    asset_id: 'asset-clean-1',
    file_name: 'clean-1.png',
    mask_id: 'mask-1',
    job_id: 'job-inpaint-1',
    source_type: 'inpainting',
    provider_id: 'lama_manga_onnx',
    provider_version: '1.0',
    status: 'candidate',
    is_approved: false,
    width: 800,
    height: 1200,
    dimension_mismatch: false,
    metadata: {},
    created_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

function runAdaptiveCleaningPreviewTests() {
  // 1. Page with approved Clean Version -> side_by_side
  const approvedState = makeEmptyCleaningState({
    active_mask: makeMaskRecord(),
    masks: [makeMaskRecord()],
    clean_versions: [
      makeCleanVersion({ id: 'clean-approved', status: 'approved', is_approved: true }),
    ],
  });
  assert.equal(hasAvailableCleanVersion(approvedState), true);
  assert.equal(hasApprovedCleanVersion(approvedState), true);
  assert.equal(resolveAdaptiveCleaningViewMode(approvedState), 'side_by_side');

  // 2. Page with available (candidate) Clean Version -> side_by_side
  const candidateState = makeEmptyCleaningState({
    active_mask: makeMaskRecord(),
    masks: [makeMaskRecord()],
    clean_versions: [
      makeCleanVersion({ id: 'clean-candidate', status: 'candidate', is_approved: false }),
    ],
  });
  assert.equal(hasAvailableCleanVersion(candidateState), true);
  assert.equal(hasApprovedCleanVersion(candidateState), false);
  assert.equal(resolveAdaptiveCleaningViewMode(candidateState), 'side_by_side');

  // 3. Page with NO Clean Version but generated masks -> mask_overlay
  const maskOnlyState = makeEmptyCleaningState({
    active_mask: makeMaskRecord(),
    masks: [makeMaskRecord()],
    clean_versions: [],
  });
  assert.equal(hasAvailableCleanVersion(maskOnlyState), false);
  assert.equal(hasGeneratedCleaningMask(maskOnlyState), true);
  assert.equal(resolveAdaptiveCleaningViewMode(maskOnlyState), 'mask_overlay');

  // 4. Page with ONLY rejected Clean Version and generated masks -> mask_overlay (never empty Clean panel!)
  const rejectedWithMaskState = makeEmptyCleaningState({
    active_mask: makeMaskRecord(),
    masks: [makeMaskRecord()],
    clean_versions: [
      makeCleanVersion({ id: 'clean-rejected', status: 'rejected', is_approved: false }),
    ],
  });
  assert.equal(hasAvailableCleanVersion(rejectedWithMaskState), false);
  assert.equal(resolveAdaptiveCleaningViewMode(rejectedWithMaskState), 'mask_overlay');

  // 5. Page with neither Clean Version nor masks -> original
  const originalOnlyState = makeEmptyCleaningState();
  assert.equal(hasAvailableCleanVersion(originalOnlyState), false);
  assert.equal(hasGeneratedCleaningMask(originalOnlyState), false);
  assert.equal(resolveAdaptiveCleaningViewMode(originalOnlyState), 'original');

  // 6. Page with ONLY rejected Clean Version and NO masks -> original
  const rejectedWithoutMaskState = makeEmptyCleaningState({
    clean_versions: [
      makeCleanVersion({ id: 'clean-rejected', status: 'rejected', is_approved: false }),
    ],
  });
  assert.equal(resolveAdaptiveCleaningViewMode(rejectedWithoutMaskState), 'original');

  // 7. Optimistic summary status mapping
  assert.equal(resolveOptimisticCleaningViewModeFromStatus('clean_approved'), 'side_by_side');
  assert.equal(resolveOptimisticCleaningViewModeFromStatus('clean_available'), 'side_by_side');
  assert.equal(resolveOptimisticCleaningViewModeFromStatus('mask_available'), 'mask_overlay');
  assert.equal(resolveOptimisticCleaningViewModeFromStatus('detection_available'), 'original');
  assert.equal(resolveOptimisticCleaningViewModeFromStatus('original_only'), 'original');
  assert.equal(resolveOptimisticCleaningViewModeFromStatus(undefined), 'original');
}

function runFloatingNotificationStoreTests() {
  let currentTime = 1000;
  let nextHandle = 1;
  const scheduled = new Map<number, { fn: () => void; fireAt: number }>();

  const store = createNotificationStore({
    maxVisible: MAX_VISIBLE_NOTIFICATIONS,
    timers: {
      setTimeout: (fn, ms) => {
        const id = nextHandle++;
        scheduled.set(id, { fn, fireAt: currentTime + ms });
        return id as unknown as ReturnType<typeof setTimeout>;
      },
      clearTimeout: (handle) => {
        scheduled.delete(handle as unknown as number);
      },
      now: () => currentTime,
    },
  });

  const advanceTime = (ms: number) => {
    currentTime += ms;
    for (const [id, entry] of [...scheduled.entries()]) {
      if (entry.fireAt <= currentTime) {
        scheduled.delete(id);
        entry.fn();
      }
    }
  };

  // 1. Success notification auto-dismisses and invokes onDismiss
  let successDismissed = 0;
  store.upsert('slot-a', {
    message: 'Saved changes.',
    variant: 'success',
    onDismiss: () => {
      successDismissed += 1;
    },
  });
  assert.equal(store.getSnapshot().length, 1);
  assert.equal(store.getSnapshot()[0].persistent, false);
  advanceTime(4500);
  assert.equal(store.getSnapshot().length, 0);
  assert.equal(successDismissed, 1);

  // 2. Error notification persists until manually dismissed
  let errorDismissed = 0;
  store.upsert('slot-err', {
    message: 'Failed to connect to local inference server.',
    variant: 'error',
    onDismiss: () => {
      errorDismissed += 1;
    },
  });
  assert.equal(store.getSnapshot().length, 1);
  assert.equal(store.getSnapshot()[0].persistent, true);
  advanceTime(60_000);
  assert.equal(store.getSnapshot().length, 1);
  assert.equal(errorDismissed, 0);
  store.dismiss('slot-err');
  assert.equal(store.getSnapshot().length, 0);
  assert.equal(errorDismissed, 1);

  // 3. Same slot replaces message in place; duplicate active messages across slots dedupe
  store.upsert('slot-1', { message: 'Mask saved.', variant: 'success' });
  store.upsert('slot-1', { message: 'Mask updated.', variant: 'success' });
  assert.equal(store.getSnapshot().length, 1);
  assert.equal(store.getSnapshot()[0].message, 'Mask updated.');

  store.upsert('slot-2', { message: 'Mask updated.', variant: 'success' });
  assert.equal(store.getSnapshot().length, 1);

  // 4. Stack cap prevents excessive accumulation and preserves persistent errors over transient notices
  store.clear();
  store.upsert('err-1', { message: 'Critical error 1', variant: 'error' });
  store.upsert('info-1', { message: 'Notice 1', variant: 'info' });
  store.upsert('info-2', { message: 'Notice 2', variant: 'success' });
  store.upsert('info-3', { message: 'Notice 3', variant: 'success' });
  assert.equal(store.getSnapshot().length, MAX_VISIBLE_NOTIFICATIONS);
  assert.equal(
    store.getSnapshot().some((item) => item.id === 'err-1'),
    true,
    'Persistent error must be preserved when evicting transient notifications'
  );
  assert.equal(
    store.getSnapshot().some((item) => item.id === 'info-1'),
    false,
    'Oldest transient notice should be evicted first'
  );

  // 5. remove() clears silently without triggering onDismiss
  let silentFlag = false;
  store.upsert('silent-slot', {
    message: 'Temp',
    variant: 'info',
    onDismiss: () => {
      silentFlag = true;
    },
  });
  store.remove('silent-slot');
  assert.equal(silentFlag, false);
}

function runPageNavigationTests() {
  const pages = [
    { id: 'p1', page_number: 1 },
    { id: 'p2', page_number: 2 },
    { id: 'p3', page_number: 3 },
  ];

  // First page: Previous disabled, Next enabled
  const first = getPageNavigationState(pages, 'p1');
  assert.deepEqual(first, {
    currentIndex: 0,
    totalPages: 3,
    currentPageNumber: 1,
    prevPageId: null,
    nextPageId: 'p2',
    canGoPrev: false,
    canGoNext: true,
  });

  // Middle page: both enabled
  const mid = getPageNavigationState(pages, 'p2');
  assert.deepEqual(mid, {
    currentIndex: 1,
    totalPages: 3,
    currentPageNumber: 2,
    prevPageId: 'p1',
    nextPageId: 'p3',
    canGoPrev: true,
    canGoNext: true,
  });

  // Last page: Previous enabled, Next disabled
  const last = getPageNavigationState(pages, 'p3');
  assert.deepEqual(last, {
    currentIndex: 2,
    totalPages: 3,
    currentPageNumber: 3,
    prevPageId: 'p2',
    nextPageId: null,
    canGoPrev: true,
    canGoNext: false,
  });

  // Single page: both disabled
  const single = getPageNavigationState([{ id: 'only', page_number: 1 }], 'only');
  assert.equal(single.canGoPrev, false);
  assert.equal(single.canGoNext, false);
  assert.equal(single.totalPages, 1);

  // Empty list: safe defaults
  const empty = getPageNavigationState([], null);
  assert.equal(empty.totalPages, 0);
  assert.equal(empty.canGoPrev, false);
  assert.equal(empty.canGoNext, false);

  // Option label formatting
  assert.equal(formatPageOptionLabel(3, 12), 'Page 3 / 12');
  assert.equal(formatPageOptionLabel(3, 12, 'Approved'), 'Page 3 / 12 · Approved');
  assert.equal(formatPageOptionLabel(3, 12, '  '), 'Page 3 / 12');
}

function runStaticWiringChecks() {
  const root = process.cwd();
  const read = (relPath: string) => fs.readFileSync(path.join(root, relPath), 'utf8');

  const appSource = read('client/src/App.tsx');
  assert.match(appSource, /<FloatingNotificationViewport\s*\/>/);

  const noticeBannerSource = read('client/src/components/ui/NoticeBanner.tsx');
  assert.match(noticeBannerSource, /notificationStore\.upsert/);
  assert.match(noticeBannerSource, /return null;/);

  const viewportSource = read('client/src/components/ui/FloatingNotificationViewport.tsx');
  assert.match(viewportSource, /fixed top-14 right-4 z-50/);
  assert.match(viewportSource, /pointer-events-none/);
  assert.match(viewportSource, /pointer-events-auto/);

  const cleaningSource = read('client/src/components/chapters/CleaningWorkspaceView.tsx');
  assert.match(cleaningSource, /resolveAdaptiveCleaningViewMode/);
  assert.match(cleaningSource, /adaptViewMode:\s*true/);
  assert.match(cleaningSource, /<PageNavigator/);
  assert.doesNotMatch(cleaningSource, /P\.\{p\.page_number\}/);

  const translationSource = read('client/src/components/translation/Phase5TranslationWorkspace.tsx');
  assert.match(translationSource, /<PageNavigator/);
  assert.match(translationSource, /onSelectPage=\{handleSelectPageSafe\}/);
  assert.doesNotMatch(translationSource, /P\.\{page\.page_number\}/);

  const toolbarSource = read('client/src/components/editor/EditorToolbar.tsx');
  assert.match(toolbarSource, /<PageNavigator/);
  assert.doesNotMatch(toolbarSource, /P\.\{p\.page_number\}/);

  const editorSource = read('client/src/components/editor/PixiImageEditor.tsx');
  assert.match(editorSource, /const handleSelectPageSafe = useCallback/);
  assert.match(editorSource, /<NoticeBanner[\s\S]*variant="error"[\s\S]*message=\{editorError\}/);
}

runAdaptiveCleaningPreviewTests();
runFloatingNotificationStoreTests();
runPageNavigationTests();
runStaticWiringChecks();

console.log(
  'ALL VERIFICATION CHECKS PASSED: adaptive cleaning preview mode, floating notifications, and compact page navigation verified.'
);
