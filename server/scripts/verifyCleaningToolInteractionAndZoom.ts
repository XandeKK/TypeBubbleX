import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  applyCleaningToolSwitch,
  resolveCleaningViewportPointerAction,
  shouldPerformInitialViewportFit,
  supportsBrushCursorOverlay,
  type CleaningMaskTool,
  type CleaningToolTransitionState,
} from '../../shared/utils/cleaningToolState.ts';

function runUnitTests(): void {
  const allTools: CleaningMaskTool[] = [
    'add',
    'erase',
    'line_add',
    'line_erase',
    'magic_wand',
    'pan',
  ];

  // 1. Exhaustive pairwise + repeated tool switches must strictly preserve zoom & pan
  let state: CleaningToolTransitionState = {
    brushTool: 'add',
    interactionMode: 'brush',
    isActivelyPanning: false,
    hasLinePreview: false,
    hasBrushHover: true,
    viewport: { zoom: 2.35, pan: { x: -412.5, y: 188.25 } },
  };

  for (let round = 0; round < 3; round++) {
    for (const fromTool of allTools) {
      for (const toTool of allTools) {
        const activeMode =
          fromTool === 'pan'
            ? 'pan'
            : fromTool === 'line_add' || fromTool === 'line_erase'
              ? 'line'
              : fromTool === 'add' || fromTool === 'erase'
                ? 'brush'
                : 'none';

        state = {
          brushTool: fromTool,
          interactionMode: activeMode,
          isActivelyPanning: fromTool === 'pan',
          hasLinePreview: fromTool === 'line_add' || fromTool === 'line_erase',
          hasBrushHover: true,
          viewport: { zoom: 2.35, pan: { x: -412.5, y: 188.25 } },
        };

        const next = applyCleaningToolSwitch(state, toTool);
        assert.equal(next.brushTool, toTool);
        assert.equal(next.interactionMode, 'none');
        assert.equal(next.isActivelyPanning, false);
        assert.equal(next.hasLinePreview, false);
        assert.equal(next.viewport.zoom, 2.35, `Zoom changed on ${fromTool} -> ${toTool}`);
        assert.deepEqual(
          next.viewport.pan,
          { x: -412.5, y: 188.25 },
          `Pan changed on ${fromTool} -> ${toTool}`
        );

        if (toTool === 'magic_wand' || toTool === 'pan') {
          assert.equal(
            next.hasBrushHover,
            false,
            `Brush hover must clear when switching to ${toTool}`
          );
        }
      }
    }
  }

  // 2. Repeated Magic Wand <-> Pan / Line+ / Line- switches preserve arbitrary custom zoom/pan
  const targetSequence: CleaningMaskTool[] = [
    'magic_wand',
    'pan',
    'magic_wand',
    'line_add',
    'magic_wand',
    'line_erase',
    'pan',
    'add',
    'magic_wand',
    'erase',
    'magic_wand',
  ];
  let seqState: CleaningToolTransitionState = {
    brushTool: 'pan',
    interactionMode: 'pan',
    isActivelyPanning: true,
    hasLinePreview: false,
    hasBrushHover: false,
    viewport: { zoom: 3.1, pan: { x: -720, y: -340 } },
  };
  for (const tool of targetSequence) {
    seqState = applyCleaningToolSwitch(seqState, tool);
    assert.equal(seqState.viewport.zoom, 3.1);
    assert.deepEqual(seqState.viewport.pan, { x: -720, y: -340 });
    assert.equal(seqState.interactionMode, 'none');
  }

  // 3. Initial viewport fit runs at most ONCE per page asset and NEVER on subsequent resizes
  assert.equal(
    shouldPerformInitialViewportFit({
      fittedAssetKey: null,
      currentAssetKey: 'page-1::/api/pages/1/image',
      viewportWidth: 0,
      viewportHeight: 0,
      imageWidth: 1200,
      imageHeight: 1800,
    }),
    false,
    'Must not fit while viewport is 0x0'
  );

  assert.equal(
    shouldPerformInitialViewportFit({
      fittedAssetKey: null,
      currentAssetKey: 'page-1::/api/pages/1/image',
      viewportWidth: 960,
      viewportHeight: 720,
      imageWidth: 1200,
      imageHeight: 1800,
    }),
    true,
    'Must perform initial fit once viewport has valid size'
  );

  // Simulate toolbar height change (-36px), sidebar resize, or window resize on SAME asset
  for (const [w, h] of [
    [960, 684],
    [960, 720],
    [820, 684],
    [1280, 900],
  ]) {
    assert.equal(
      shouldPerformInitialViewportFit({
        fittedAssetKey: 'page-1::/api/pages/1/image',
        currentAssetKey: 'page-1::/api/pages/1/image',
        viewportWidth: w,
        viewportHeight: h,
        imageWidth: 1200,
        imageHeight: 1800,
      }),
      false,
      `Must NOT re-fit on viewport resize (${w}x${h}) for already fitted asset`
    );
  }

  // Navigating to a new page asset allows one fresh initial fit
  assert.equal(
    shouldPerformInitialViewportFit({
      fittedAssetKey: 'page-1::/api/pages/1/image',
      currentAssetKey: 'page-2::/api/pages/2/image',
      viewportWidth: 960,
      viewportHeight: 720,
      imageWidth: 1200,
      imageHeight: 1800,
    }),
    true,
    'Must allow initial fit when switching to a different page asset'
  );

  // 4. Deterministic pointer routing per active tool
  const expectedMaskActions: Record<CleaningMaskTool, string> = {
    add: 'brush',
    erase: 'brush',
    line_add: 'line',
    line_erase: 'line',
    magic_wand: 'magic_wand',
    pan: 'pan',
  };

  for (const tool of allTools) {
    assert.equal(
      resolveCleaningViewportPointerAction({
        viewMode: 'mask_overlay',
        brushTool: tool,
        detectionTool: 'select',
        button: 0,
        isSpacePanning: false,
      }),
      expectedMaskActions[tool],
      `Left click with ${tool} must route strictly to ${expectedMaskActions[tool]}`
    );

    // Spacebar pan always overrides active tool cleanly
    assert.equal(
      resolveCleaningViewportPointerAction({
        viewMode: 'mask_overlay',
        brushTool: tool,
        detectionTool: 'select',
        button: 0,
        isSpacePanning: true,
      }),
      'pan',
      `Spacebar + click with ${tool} must pan`
    );

    // Middle mouse button always pans
    assert.equal(
      resolveCleaningViewportPointerAction({
        viewMode: 'mask_overlay',
        brushTool: tool,
        detectionTool: 'select',
        button: 1,
        isSpacePanning: false,
      }),
      'pan',
      `Middle click with ${tool} must pan`
    );

    // Right click is ignored
    assert.equal(
      resolveCleaningViewportPointerAction({
        viewMode: 'mask_overlay',
        brushTool: tool,
        detectionTool: 'select',
        button: 2,
        isSpacePanning: false,
      }),
      'ignore',
      `Right click with ${tool} must be ignored`
    );
  }

  // 5. Brush cursor overlay only for brush & line tools in mask_overlay
  assert.equal(supportsBrushCursorOverlay('mask_overlay', 'add', false), true);
  assert.equal(supportsBrushCursorOverlay('mask_overlay', 'erase', false), true);
  assert.equal(supportsBrushCursorOverlay('mask_overlay', 'line_add', false), true);
  assert.equal(supportsBrushCursorOverlay('mask_overlay', 'line_erase', false), true);
  assert.equal(supportsBrushCursorOverlay('mask_overlay', 'magic_wand', false), false);
  assert.equal(supportsBrushCursorOverlay('mask_overlay', 'pan', false), false);
  assert.equal(supportsBrushCursorOverlay('mask_overlay', 'add', true), false);
  assert.equal(supportsBrushCursorOverlay('original', 'add', false), false);
}

function runWiringAssertions(): void {
  const workspacePath = path.resolve(
    process.cwd(),
    'client/src/components/chapters/CleaningWorkspaceView.tsx'
  );
  const src = fs.readFileSync(workspacePath, 'utf8');

  // Verify utility imports & usage
  for (const symbol of [
    'shouldPerformInitialViewportFit',
    'resolveCleaningViewportPointerAction',
    'supportsBrushCursorOverlay',
    'selectBrushTool',
    'cancelActiveViewportInteraction',
    'handleViewportPointerCancel',
  ]) {
    assert.ok(
      src.includes(symbol),
      `CleaningWorkspaceView.tsx must wire ${symbol}`
    );
  }

  // Verify old destructive ResizeObserver ref is removed
  assert.ok(
    !src.includes('lastViewportBoxRef'),
    'Old destructive lastViewportBoxRef ResizeObserver auto-refit must be removed'
  );

  // Verify Magic Wand sub-toolbar is rendered as a non-shifting floating overlay inside the viewport
  assert.ok(
    src.includes('data-testid="magic-wand-floating-bar"'),
    'Magic Wand contextual controls must render inside data-testid="magic-wand-floating-bar"'
  );
  assert.ok(
    src.includes('absolute inset-x-0 top-0 z-20'),
    'Magic Wand bar must be absolutely positioned so toggling it never resizes the viewport'
  );

  // Verify Magic Wand floating bar isolates pointer and native wheel events from canvas
  const barIdx = src.lastIndexOf('data-testid="magic-wand-floating-bar"');
  const barSnippet = src.slice(barIdx, barIdx + 500);
  assert.ok(
    barSnippet.includes('onPointerDown={(e) => e.stopPropagation()}') &&
      src.includes("closest('[data-testid=\"magic-wand-floating-bar\"]')"),
    'Magic Wand floating bar must isolate pointer events and be excluded from native wheel zoom'
  );

  // Verify onPointerCancel uses dedicated cancel handler (does not commit strokes)
  assert.ok(
    src.includes('onPointerCancel={handleViewportPointerCancel}'),
    'Viewport must bind onPointerCancel to handleViewportPointerCancel'
  );
  assert.ok(
    !src.includes('onPointerCancel={handleViewportPointerUp}'),
    'Viewport must NOT route onPointerCancel to handleViewportPointerUp'
  );

  // Verify unified ResizeObserver guards both single & compare modes and disconnects after initial fit
  const roMatches = src.match(/new ResizeObserver\(/g) ?? [];
  assert.equal(roMatches.length, 1, 'Expected single unified ResizeObserver for initial deferred fit');
  assert.ok(
    src.includes('initialSingleFitAssetRef') && src.includes('initialCompareFitAssetRef'),
    'Initial fit refs must track single and compare modes independently'
  );
  assert.ok(
    src.includes('observer.disconnect()'),
    'ResizeObserver must disconnect after performing its single deferred initial fit'
  );
}

runUnitTests();
runWiringAssertions();
console.log('verifyCleaningToolInteractionAndZoom: ALL CHECKS PASSED');
