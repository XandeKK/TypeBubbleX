import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { EditorDocumentData, TextLayer } from '../../shared/types/editor.ts';
import {
  DEFAULT_TEXT_PADDING,
  DEFAULT_TEXT_PADDING_BOTTOM,
  DEFAULT_TEXT_PADDING_LEFT,
  DEFAULT_TEXT_PADDING_RIGHT,
  DEFAULT_TEXT_PADDING_TOP,
  extractTextBoxPadding,
  MAX_TEXT_PADDING,
  MIN_INNER_TEXT_HEIGHT,
  MIN_INNER_TEXT_WIDTH,
  resolveTextBoxPadding,
  sanitizeTextPaddingValue,
} from '../../shared/utils/textBoxPadding.ts';
import { EditorDocument } from '../../client/src/editor/EditorDocument.ts';
import { EditorEngine } from '../../client/src/editor/EditorEngine.ts';
import { HistoryManager } from '../../client/src/editor/HistoryManager.ts';
import { LayerManager } from '../../client/src/editor/LayerManager.ts';
import {
  getTextLayoutSignature,
  layoutTextGlyphs,
  normalizeTextLayer,
} from '../../client/src/editor/RichTextRenderer.ts';

function createMockCanvasContext(charWidth = 10): CanvasRenderingContext2D {
  return {
    font: '',
    textBaseline: 'middle',
    textAlign: 'center',
    measureText(text: string) {
      const w = Array.from(text).length * charWidth;
      return {
        width: w,
        actualBoundingBoxAscent: 8,
        actualBoundingBoxDescent: 4,
        actualBoundingBoxLeft: w / 2,
        actualBoundingBoxRight: w / 2,
      } as TextMetrics;
    },
  } as unknown as CanvasRenderingContext2D;
}

function makeTextLayer(overrides: Partial<TextLayer> = {}): TextLayer {
  return normalizeTextLayer({
    id: 'text-1',
    name: 'Dialogue 1',
    type: 'text',
    parentId: null,
    order: 0,
    visible: true,
    locked: false,
    opacity: 1,
    x: 40,
    y: 60,
    width: 200,
    height: 120,
    rotation: 0,
    scaleX: 1,
    scaleY: 1,
    blendMode: 'normal',
    text: 'Hello brave new world',
    fontFamily: 'DM Sans',
    fontSize: 20,
    fontWeight: '400',
    italic: false,
    underline: false,
    color: '#111827',
    align: 'center',
    lineHeight: 1.25,
    letterSpacing: 0,
    wordWrap: true,
    orientation: 'horizontal',
    fillMode: 'solid',
    ...overrides,
  });
}

async function run() {
  console.log('=== Verifying Individual 4-Side Text Box Padding, Boundaries & Original Preview ===\n');

  // 1. All 4 defaults are strictly 0; sanitization & asymmetric clamping preserve independence
  assert.equal(DEFAULT_TEXT_PADDING, 0);
  assert.equal(DEFAULT_TEXT_PADDING_TOP, 0);
  assert.equal(DEFAULT_TEXT_PADDING_BOTTOM, 0);
  assert.equal(DEFAULT_TEXT_PADDING_LEFT, 0);
  assert.equal(DEFAULT_TEXT_PADDING_RIGHT, 0);
  assert.equal(sanitizeTextPaddingValue(undefined), 0);
  assert.equal(sanitizeTextPaddingValue(null), 0);
  assert.equal(sanitizeTextPaddingValue(-15), 0);
  assert.equal(sanitizeTextPaddingValue(999), MAX_TEXT_PADDING);
  assert.equal(sanitizeTextPaddingValue(14.6), 15);

  const zeroDefaultPad = resolveTextBoxPadding(200, 120, {});
  assert.equal(zeroDefaultPad.paddingTop, 0);
  assert.equal(zeroDefaultPad.paddingBottom, 0);
  assert.equal(zeroDefaultPad.paddingLeft, 0);
  assert.equal(zeroDefaultPad.paddingRight, 0);
  assert.equal(zeroDefaultPad.innerWidth, 200);
  assert.equal(zeroDefaultPad.innerHeight, 120);

  const asymPad = resolveTextBoxPadding(200, 120, {
    paddingTop: 10,
    paddingBottom: 22,
    paddingLeft: 14,
    paddingRight: 30,
  });
  assert.equal(asymPad.effectivePaddingTop, 10);
  assert.equal(asymPad.effectivePaddingBottom, 22);
  assert.equal(asymPad.effectivePaddingLeft, 14);
  assert.equal(asymPad.effectivePaddingRight, 30);
  assert.equal(asymPad.innerLeft, 14);
  assert.equal(asymPad.innerRight, 170);
  assert.equal(asymPad.innerWidth, 156);
  assert.equal(asymPad.innerTop, 10);
  assert.equal(asymPad.innerBottom, 98);
  assert.equal(asymPad.innerHeight, 88);

  // Asymmetric clamping: setting only paddingLeft excessively keeps paddingRight at 0!
  const clampedSingleSide = resolveTextBoxPadding(40, 36, {
    paddingLeft: 120,
    paddingRight: 0,
    paddingTop: 120,
    paddingBottom: 0,
  });
  assert.equal(clampedSingleSide.innerWidth, MIN_INNER_TEXT_WIDTH);
  assert.equal(clampedSingleSide.innerHeight, MIN_INNER_TEXT_HEIGHT);
  assert.equal(clampedSingleSide.effectivePaddingLeft, 40 - MIN_INNER_TEXT_WIDTH);
  assert.equal(clampedSingleSide.effectivePaddingRight, 0);
  assert.equal(clampedSingleSide.effectivePaddingTop, 36 - MIN_INNER_TEXT_HEIGHT);
  assert.equal(clampedSingleSide.effectivePaddingBottom, 0);
  console.log('PASS [1] Zero defaults, 4-side extraction, and asymmetric clamping');

  // 2. Backwards compatibility: legacy boxes stay 0/0/0/0; saved paddingX/Y & 4-side values preserved
  const legacyNoPad = normalizeTextLayer({
    ...makeTextLayer(),
    paddingTop: undefined,
    paddingBottom: undefined,
    paddingLeft: undefined,
    paddingRight: undefined,
    paddingX: undefined,
    paddingY: undefined,
  } as TextLayer);
  assert.equal(legacyNoPad.paddingTop, 0);
  assert.equal(legacyNoPad.paddingBottom, 0);
  assert.equal(legacyNoPad.paddingLeft, 0);
  assert.equal(legacyNoPad.paddingRight, 0);

  const migratedLegacyXY = normalizeTextLayer({
    ...makeTextLayer(),
    paddingTop: undefined,
    paddingBottom: undefined,
    paddingLeft: undefined,
    paddingRight: undefined,
    paddingX: 18,
    paddingY: 12,
  } as TextLayer);
  assert.equal(migratedLegacyXY.paddingLeft, 18);
  assert.equal(migratedLegacyXY.paddingRight, 18);
  assert.equal(migratedLegacyXY.paddingTop, 12);
  assert.equal(migratedLegacyXY.paddingBottom, 12);

  // Changing ANY single side invalidates layout cache signature independently
  const sigBase = getTextLayoutSignature(legacyNoPad, 1);
  assert.notEqual(sigBase, getTextLayoutSignature({ ...legacyNoPad, paddingTop: 10 }, 1));
  assert.notEqual(sigBase, getTextLayoutSignature({ ...legacyNoPad, paddingBottom: 10 }, 1));
  assert.notEqual(sigBase, getTextLayoutSignature({ ...legacyNoPad, paddingLeft: 10 }, 1));
  assert.notEqual(sigBase, getTextLayoutSignature({ ...legacyNoPad, paddingRight: 10 }, 1));
  console.log('PASS [2] Saved value preservation, legacy migration & per-side layout signature invalidation');

  // 3. Each side independently updates text layout, wrapping, and positioning without altering box size
  const ctx = createMockCanvasContext(10); // 10px per char

  // 3a. Padding Left alone shifts left-aligned and centered text right & forces wrap
  const baseHoriz = makeTextLayer({
    width: 200,
    height: 100,
    text: 'Alpha Beta Gamma', // 160px wide
    fontSize: 20,
    lineHeight: 1.25, // lineAdvance = 25px
    align: 'left',
  });
  const layout0 = layoutTextGlyphs(ctx, baseHoriz, baseHoriz.width, baseHoriz.height);
  assert.equal(new Set(layout0.glyphs.map((g) => Math.round(g.y * 10))).size, 1);
  assert.equal(layout0.glyphs[0].x - layout0.glyphs[0].width / 2, 0);

  const leftOnly = makeTextLayer({ ...baseHoriz, paddingLeft: 60 }); // innerWidth = 140 -> wraps!
  const layoutLeft = layoutTextGlyphs(ctx, leftOnly, leftOnly.width, leftOnly.height);
  assert.ok(new Set(layoutLeft.glyphs.map((g) => Math.round(g.y * 10))).size >= 2);
  assert.equal(layoutLeft.glyphs[0].x - layoutLeft.glyphs[0].width / 2, 60);
  assert.equal(leftOnly.paddingRight, 0);
  assert.equal(leftOnly.paddingTop, 0);
  assert.equal(leftOnly.paddingBottom, 0);
  assert.equal(leftOnly.width, 200);
  assert.equal(leftOnly.height, 100);

  // 3b. Padding Right alone shifts right-aligned text left & forces wrap
  const rightOnly = makeTextLayer({
    width: 200,
    height: 100,
    text: 'Hello', // 50px wide
    align: 'right',
    paddingRight: 28,
  });
  const layoutRight = layoutTextGlyphs(ctx, rightOnly, rightOnly.width, rightOnly.height);
  const lastG = layoutRight.glyphs[layoutRight.glyphs.length - 1];
  assert.equal(lastG.x + lastG.width / 2, 200 - 28);
  assert.equal(rightOnly.paddingLeft, 0);

  // 3c. Center-aligned text responds asymmetrically to Left vs Right padding
  const centerLeftPad = makeTextLayer({
    width: 200,
    height: 100,
    text: 'Hello', // 50px wide
    align: 'center',
    paddingLeft: 40,
    paddingRight: 0,
  });
  const layoutCenterLeft = layoutTextGlyphs(ctx, centerLeftPad, 200, 100);
  const centerLeftX = layoutCenterLeft.glyphs[0].x - layoutCenterLeft.glyphs[0].width / 2;
  assert.equal(centerLeftX, 40 + (160 - 50) / 2); // 95 (shifted right from 75!)

  const centerRightPad = makeTextLayer({
    width: 200,
    height: 100,
    text: 'Hello', // 50px wide
    align: 'center',
    paddingLeft: 0,
    paddingRight: 40,
  });
  const layoutCenterRight = layoutTextGlyphs(ctx, centerRightPad, 200, 100);
  const centerRightX = layoutCenterRight.glyphs[0].x - layoutCenterRight.glyphs[0].width / 2;
  assert.equal(centerRightX, (160 - 50) / 2); // 55 (shifted left from 75!)

  // 3d. Padding Top shifts text downward; Padding Bottom shifts text upward
  const oneLineBase = makeTextLayer({ width: 200, height: 100, text: 'Hi', fontSize: 20, lineHeight: 1.0 });
  const yBase = layoutTextGlyphs(ctx, oneLineBase, 200, 100).glyphs[0].y;
  const yTopPadded = layoutTextGlyphs(
    ctx,
    makeTextLayer({ ...oneLineBase, paddingTop: 30 }),
    200,
    100
  ).glyphs[0].y;
  const yBottomPadded = layoutTextGlyphs(
    ctx,
    makeTextLayer({ ...oneLineBase, paddingBottom: 30 }),
    200,
    100
  ).glyphs[0].y;
  assert.equal(yBase, 50);
  assert.equal(yTopPadded, 65, 'Padding Top alone must shift text downward inside [30, 100]');
  assert.equal(yBottomPadded, 35, 'Padding Bottom alone must shift text upward inside [0, 70]');
  console.log('PASS [3] Independent Top, Bottom, Left, and Right layout, wrapping & alignment');

  // 4. Vertical Manga RTL responds independently to paddingTop & paddingBottom
  const vBase = makeTextLayer({
    width: 160,
    height: 160,
    orientation: 'vertical',
    text: 'ABCDEF', // 6 chars * 21px = 126px
    fontSize: 20,
    lineHeight: 1.2,
    align: 'right',
  });
  const vCols0 = new Set(layoutTextGlyphs(ctx, vBase, 160, 160).glyphs.map((g) => Math.round(g.x * 10)));
  assert.equal(vCols0.size, 1);

  const vBottomWrap = makeTextLayer({ ...vBase, paddingBottom: 80 }); // innerHeight = 80 -> 2 cols
  const vColsBottom = new Set(
    layoutTextGlyphs(ctx, vBottomWrap, 160, 160).glyphs.map((g) => Math.round(g.x * 10))
  );
  assert.ok(vColsBottom.size >= 2, 'Padding Bottom alone must wrap vertical Manga text into multiple columns');
  assert.equal(vBottomWrap.paddingTop, 0);
  console.log('PASS [4] Vertical Manga RTL respects independent top/bottom padding');

  // 5. LayerManager: new text layer starts at 0/0/0/0 and independent updates never touch other sides
  const doc = new EditorDocument();
  const history = new HistoryManager();
  const lm = new LayerManager(doc, history);
  const created = lm.createTextLayer({ text: 'Sample bubble', width: 240, height: 110 });
  assert.equal(created.paddingTop, 0);
  assert.equal(created.paddingBottom, 0);
  assert.equal(created.paddingLeft, 0);
  assert.equal(created.paddingRight, 0);
  assert.equal(created.fontWeight, '400');

  lm.updateLayerProperties([created.id], { paddingTop: 15 }, 'Padding Top');
  let cur = doc.getLayer(created.id) as TextLayer;
  assert.deepEqual(extractTextBoxPadding(cur), {
    paddingTop: 15,
    paddingBottom: 0,
    paddingLeft: 0,
    paddingRight: 0,
  });
  assert.equal(cur.width, 240);
  assert.equal(cur.height, 110);

  lm.updateLayerProperties([created.id], { paddingRight: 24 }, 'Padding Right');
  cur = doc.getLayer(created.id) as TextLayer;
  assert.deepEqual(extractTextBoxPadding(cur), {
    paddingTop: 15,
    paddingBottom: 0,
    paddingLeft: 0,
    paddingRight: 24,
  });

  lm.updateLayerProperties([created.id], { paddingBottom: 9 }, 'Padding Bottom');
  cur = doc.getLayer(created.id) as TextLayer;
  assert.deepEqual(extractTextBoxPadding(cur), {
    paddingTop: 15,
    paddingBottom: 9,
    paddingLeft: 0,
    paddingRight: 24,
  });

  lm.updateLayerProperties([created.id], { paddingLeft: 18 }, 'Padding Left');
  cur = doc.getLayer(created.id) as TextLayer;
  assert.deepEqual(extractTextBoxPadding(cur), {
    paddingTop: 15,
    paddingBottom: 9,
    paddingLeft: 18,
    paddingRight: 24,
  });
  assert.equal(cur.width, 240);
  assert.equal(cur.height, 110);
  console.log('PASS [5] LayerManager per-side updates are strictly independent and keep box dimensions fixed');

  // 6. EditorEngine Original Image Preview & Padding Preview non-destructiveness
  const sampleDoc: EditorDocumentData = {
    version: 1,
    width: 1000,
    height: 1400,
    pageBackground: {
      activeVersion: 'clean',
      originalAssetId: 'asset-original-1',
      cleanAssetId: 'asset-clean-1',
    },
    layers: [
      makeTextLayer({
        id: 't1',
        order: 0,
        text: 'First bubble',
        paddingTop: 10,
        paddingBottom: 6,
        paddingLeft: 14,
        paddingRight: 8,
      }),
      makeTextLayer({ id: 't2', order: 1, text: 'Second bubble', x: 300, y: 200 }),
    ],
    guides: [],
    grid: { enabled: true, size: 32, snap: false },
    viewport: {
      showRulers: true,
      showGuides: true,
      snapToGuides: true,
      backgroundColor: '#12161D',
    },
  };

  const engine = new EditorEngine({ resolveAssetUrl: () => null }, sampleDoc);
  const syncedPreviewFlags: boolean[] = [];
  const syncedPaddingPreviewFlags: boolean[] = [];
  engine.scene.syncDocument = ((_doc, _vp, _sel, _marquee, overlayState) => {
    syncedPreviewFlags.push(Boolean(overlayState?.originalImagePreview));
    syncedPaddingPreviewFlags.push(Boolean(overlayState?.paddingPreviewActive));
  }) as typeof engine.scene.syncDocument;

  engine.selectSingle('t1');
  engine.beginInlineTextEdit('t1');
  const beforeLayersJson = JSON.stringify(engine.document.getData().layers);
  const beforeBgJson = JSON.stringify(engine.document.getPageBackground());

  engine.setPaddingPreviewActive(true);
  assert.equal(syncedPaddingPreviewFlags[syncedPaddingPreviewFlags.length - 1], true);
  assert.equal(engine.getSnapshot().dirty, false);
  engine.setPaddingPreviewActive(false);

  assert.equal(await engine.setOriginalImagePreview(true), true);
  assert.equal(engine.getSnapshot().originalImagePreview, true);
  assert.equal(syncedPreviewFlags[syncedPreviewFlags.length - 1], true);
  assert.equal(engine.getSnapshot().dirty, false);
  assert.equal(engine.getSnapshot().editingTextLayerId, null);
  assert.equal(JSON.stringify(engine.document.getData().layers), beforeLayersJson);
  assert.equal(JSON.stringify(engine.document.getPageBackground()), beforeBgJson);

  assert.equal(await engine.setOriginalImagePreview(false), true);
  assert.equal(engine.getSnapshot().originalImagePreview, false);
  assert.deepEqual(engine.getSnapshot().selectedIds, ['t1']);
  console.log('PASS [6] EditorEngine Original Preview & Padding Preview remain strictly non-destructive');

  // 7. Static invariants on dedicated Padding tab (4 independent controls, no shared H/V controls) & export safety
  const sceneSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'client/src/editor/SceneManager.ts'),
    'utf8'
  );
  const propsSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'client/src/components/editor/EditorPropertiesPanel.tsx'),
    'utf8'
  );
  assert.ok(sceneSrc.includes('pad.effectivePaddingTop'), 'SceneManager must use effectivePaddingTop');
  assert.ok(sceneSrc.includes('pad.effectivePaddingBottom'), 'SceneManager must use effectivePaddingBottom');
  assert.ok(sceneSrc.includes('pad.effectivePaddingLeft'), 'SceneManager must use effectivePaddingLeft');
  assert.ok(sceneSrc.includes('pad.effectivePaddingRight'), 'SceneManager must use effectivePaddingRight');
  assert.ok(sceneSrc.includes('if (isExport) {\n      this.originalPreviewSprite.visible = false;'));
  assert.ok(propsSrc.includes("{ id: 'padding', label: 'Padding' }"));
  assert.ok(propsSrc.includes("label: 'Padding Top'"));
  assert.ok(propsSrc.includes("label: 'Padding Bottom'"));
  assert.ok(propsSrc.includes("label: 'Padding Left'"));
  assert.ok(propsSrc.includes("label: 'Padding Right'"));
  assert.ok(!propsSrc.includes('Horizontal Padding'), 'Shared Horizontal Padding control must be removed');
  assert.ok(!propsSrc.includes('Vertical Padding'), 'Shared Vertical Padding control must be removed');
  console.log('PASS [7] Dedicated Padding tab has 4 independent side controls and removes shared H/V controls');

  console.log('\nALL INDIVIDUAL 4-SIDE PADDING, BOUNDARY & ORIGINAL PREVIEW CHECKS PASSED!');
}

run().catch((err) => {
  console.error('Verification failed:', err);
  process.exit(1);
});
