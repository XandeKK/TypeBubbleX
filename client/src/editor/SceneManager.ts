import {
  BlurFilter,
  ColorMatrixFilter,
  Container,
  type Filter,
  Graphics,
  Sprite,
  Texture,
} from 'pixi.js';
import type {
  EditorLayer,
  EditorToolId,
  EffectLayer,
  ImageLayer,
  LayerMaskStroke,
  PerspectiveConfig,
  TextLayer,
} from '../../../shared/types/editor.ts';
import type { AssetManager } from './AssetManager.ts';
import {
  getLayerCenter,
  getLayerCorners,
  pointInLayerOBB,
  rotatePointAround,
  type DocumentBounds,
  type DocumentPoint,
  type EditorDocument,
} from './EditorDocument.ts';
import { fontRegistry } from './FontRegistry.ts';
import {
  getElementMaskSignature,
  normalizeElementMask,
  renderElementMaskToCanvases,
} from './MaskRenderer.ts';
import { MotionBlurFilter } from './MotionBlurFilter.ts';
import { PerspectiveQuadNode, type PerspectiveCorners } from './PerspectiveQuadShader.ts';
import {
  computeTextLayerPadding,
  createDefaultGradient,
  getTextLayoutSignature,
  getTextOutlineGeometrySignature,
  getTextRenderSignature,
  normalizeCurvedText,
  normalizeMotionBlur,
  normalizePerspective,
  normalizeTextLayer,
  renderOutlineMaskToCanvas,
  renderPatternFillToCanvas,
  renderTextFillMaskToCanvas,
  renderTextLayerToCanvas,
  type CachedTextLayoutResult,
} from './RichTextRenderer.ts';
import { resolveTextBoxPadding } from '../../../shared/utils/textBoxPadding.ts';
import { TextGradientFilter } from './TextGradientFilter.ts';

export interface ViewportTransform {
  x: number;
  y: number;
  scale: number;
}

export type HandleId = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w' | 'rotate';

export interface SceneOverlayState {
  activeTool: EditorToolId;
  cursorDocPoint: DocumentPoint | null;
  brushSize: number;
  brushOpacity: number;
  maskEditLayerId: string | null;
  activeMaskStroke: { layerId: string; stroke: LayerMaskStroke } | null;
  selectedCurveNodeId?: string | null;
  drawMode?: 'marquee' | 'text_draw' | null;
  originalImagePreview?: boolean;
  paddingPreviewActive?: boolean;
}

export interface ScenePerformanceMetrics {
  layoutRebuilds: number;
  fillTextureRebuilds: number;
  outlineTextureRebuilds: number;
  gradientUniformUpdates: number;
  tintUpdates: number;
  backdropRedraws: number;
  maskRebuilds: number;
  lastSyncMs: number;
}

interface CachedOutlineRecord {
  id: string;
  geomSig: string;
  canvas?: HTMLCanvasElement;
  texture?: Texture;
  sprite: Sprite;
  gradientFilter?: TextGradientFilter;
  lastStyleKey?: string;
}

interface CachedNodeRecord {
  layerId: string;
  type: EditorLayer['type'];
  container: Container;
  contentContainer: Container;
  sprite?: Sprite;
  perspectiveQuad?: PerspectiveQuadNode;

  // Incremental text rendering state (zero-rebuild tint & gradient uniform updates)
  textLayersContainer?: Container;
  textLayoutSig?: string;
  cachedLayout?: CachedTextLayoutResult;
  fillMaskTexture?: Texture;
  fillSprite?: Sprite;
  fillGradientFilter?: TextGradientFilter;
  patternCanvas?: HTMLCanvasElement;
  patternTexture?: Texture;
  patternSig?: string;
  lastFillStyleKey?: string;
  outlineRecords?: Map<string, CachedOutlineRecord>;
  compositeCanvas?: HTMLCanvasElement;
  compositeTexture?: Texture;
  compositeSig?: string;

  // Integrated element mask state
  maskSprite?: Sprite;
  maskPreviewSprite?: Sprite;
  maskCanvas?: HTMLCanvasElement;
  maskPreviewCanvas?: HTMLCanvasElement;
  maskTexture?: Texture;
  maskPreviewTexture?: Texture;
  maskSignature?: string;

  motionBlurFilter?: MotionBlurFilter;
}

function parseHexColor(hex: string, fallback = 0xffffff): number {
  const cleaned = hex.trim().replace('#', '');
  if (/^[0-9a-fA-F]{6}$/.test(cleaned)) {
    return parseInt(cleaned, 16);
  }
  return fallback;
}

function syncCanvasTexture(
  existingTex: Texture | undefined,
  canvas: HTMLCanvasElement,
  reusedCanvas: boolean
): { texture: Texture; rebuilt: boolean } {
  if (reusedCanvas && existingTex && !existingTex.destroyed && existingTex.source) {
    existingTex.source.update();
    return { texture: existingTex, rebuilt: false };
  }
  const nextTex = Texture.from(canvas, true);
  if (existingTex && existingTex !== nextTex && !existingTex.destroyed) {
    existingTex.destroy(true);
  }
  return { texture: nextTex, rebuilt: true };
}

export class SceneManager {
  private readonly worldContainer = new Container();
  private readonly backdropGraphics = new Graphics();
  private readonly documentStageContainer = new Container();
  private readonly documentBgGraphics = new Graphics();
  private readonly pageBackgroundSprite = new Sprite(Texture.EMPTY);
  private readonly layersContainer = new Container();
  private readonly maskPreviewContainer = new Container();
  private readonly gridGraphics = new Graphics();
  private readonly guidesGraphics = new Graphics();
  private readonly overlayGraphics = new Graphics();
  private readonly originalPreviewSprite = new Sprite(Texture.EMPTY);

  private readonly nodeCache = new Map<string, CachedNodeRecord>();
  private readonly effectFilterCache = new Map<string, { type: string; filter: Filter }>();
  private readonly effectScopeWrappers: Container[] = [];
  private readonly assetManager: AssetManager;
  private readonly resolveAssetUrl: (assetId: string) => string | null;
  private readonly onTextureLoaded: () => void;

  private backdropBorderSig = '';
  private documentBgSig = '';
  private gridSig = '';
  private guidesSig = '';
  private lastWasExport = false;
  private hasScaleDependentFilters = false;

  private perfMetrics: ScenePerformanceMetrics = {
    layoutRebuilds: 0,
    fillTextureRebuilds: 0,
    outlineTextureRebuilds: 0,
    gradientUniformUpdates: 0,
    tintUpdates: 0,
    backdropRedraws: 0,
    maskRebuilds: 0,
    lastSyncMs: 0,
  };

  constructor(
    assetManager: AssetManager,
    resolveAssetUrl: (assetId: string) => string | null,
    onTextureLoaded: () => void
  ) {
    this.assetManager = assetManager;
    this.resolveAssetUrl = resolveAssetUrl;
    this.onTextureLoaded = onTextureLoaded;

    this.worldContainer.label = 'editor-world';
    this.documentStageContainer.label = 'document-stage';
    this.pageBackgroundSprite.label = 'locked-page-background';
    this.pageBackgroundSprite.eventMode = 'none';
    this.pageBackgroundSprite.visible = false;
    this.layersContainer.label = 'document-layers';
    this.maskPreviewContainer.label = 'mask-preview-overlays';

    this.originalPreviewSprite.label = 'original-image-preview-overlay';
    this.originalPreviewSprite.eventMode = 'none';
    this.originalPreviewSprite.visible = false;

    this.documentStageContainer.addChild(this.documentBgGraphics);
    this.documentStageContainer.addChild(this.pageBackgroundSprite);
    this.documentStageContainer.addChild(this.layersContainer);

    this.worldContainer.addChild(this.backdropGraphics);
    this.worldContainer.addChild(this.documentStageContainer);
    this.worldContainer.addChild(this.maskPreviewContainer);
    this.worldContainer.addChild(this.gridGraphics);
    this.worldContainer.addChild(this.guidesGraphics);
    this.worldContainer.addChild(this.overlayGraphics);
    // Topmost child of worldContainer so Original Image Preview cleanly covers every editor element
    this.worldContainer.addChild(this.originalPreviewSprite);
  }

  public getPerformanceMetrics(): ScenePerformanceMetrics {
    return { ...this.perfMetrics };
  }

  public resetPerformanceMetrics(): void {
    this.perfMetrics = {
      layoutRebuilds: 0,
      fillTextureRebuilds: 0,
      outlineTextureRebuilds: 0,
      gradientUniformUpdates: 0,
      tintUpdates: 0,
      backdropRedraws: 0,
      maskRebuilds: 0,
      lastSyncMs: 0,
    };
  }

  public attachToStage(stage: Container): void {
    if (this.worldContainer.parent !== stage) {
      stage.addChild(this.worldContainer);
    }
  }

  public getExportTarget(): Container {
    return this.documentStageContainer;
  }

  public applyViewport(viewport: ViewportTransform): void {
    this.worldContainer.position.set(viewport.x, viewport.y);
    this.worldContainer.scale.set(viewport.scale, viewport.scale);
  }

  public syncDocument(
    doc: EditorDocument,
    viewport: ViewportTransform,
    selectedIds: string[],
    marqueeRect: DocumentBounds | null,
    overlayState?: SceneOverlayState,
    isExport = false,
    exportOptions?: { transparentBackground?: boolean; backgroundColor?: string }
  ): void {
    const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const data = doc.getData();
    this.applyViewport(viewport);

    const activeTool: EditorToolId = overlayState?.activeTool ?? 'select';
    const activeMaskStroke = isExport ? null : (overlayState?.activeMaskStroke ?? null);
    const maskEditLayerId = isExport ? null : (overlayState?.maskEditLayerId ?? null);
    const renderScale = isExport ? 1 : Math.max(0.05, viewport.scale);

    this.syncPageBackground(doc);
    this.syncLayerTree(doc, activeTool, maskEditLayerId, activeMaskStroke, renderScale, isExport);

    if (isExport) {
      this.originalPreviewSprite.visible = false;
      this.backdropGraphics.clear();
      this.documentBgGraphics.clear();
      if (!exportOptions?.transparentBackground) {
        const bgHex = exportOptions?.backgroundColor || data.viewport.backgroundColor;
        this.documentBgGraphics
          .rect(0, 0, data.width, data.height)
          .fill({ color: parseHexColor(bgHex, 0x12161d) });
      }
      this.maskPreviewContainer.visible = false;
      this.gridGraphics.clear();
      this.guidesGraphics.clear();
      this.overlayGraphics.clear();
      this.lastWasExport = true;
      this.perfMetrics.lastSyncMs =
        (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0;
      return;
    }

    const previewOriginalActive = Boolean(overlayState?.originalImagePreview);
    this.drawDocumentBackdrop(
      data.width,
      data.height,
      data.viewport.backgroundColor,
      viewport.scale,
      this.lastWasExport
    );

    if (previewOriginalActive) {
      // Hide all editing overlays, grid, guides, and mask previews so original artwork is completely unobstructed
      this.maskPreviewContainer.visible = false;
      this.gridGraphics.clear();
      this.guidesGraphics.clear();
      this.overlayGraphics.clear();
      this.gridSig = '';
      this.guidesSig = '';
      this.syncOriginalPreviewOverlay(doc, true);
      this.lastWasExport = false;
      this.perfMetrics.lastSyncMs =
        (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0;
      return;
    }

    this.syncOriginalPreviewOverlay(doc, false);
    this.maskPreviewContainer.visible = true;
    this.drawGrid(doc, viewport.scale, this.lastWasExport);
    this.drawGuides(doc, viewport, this.lastWasExport);
    this.lastWasExport = false;

    this.drawSelectionOverlay(
      doc,
      selectedIds,
      marqueeRect,
      viewport.scale,
      overlayState ?? {
        activeTool: 'select',
        cursorDocPoint: null,
        brushSize: 32,
        brushOpacity: 0,
        maskEditLayerId: null,
        activeMaskStroke: null,
      }
    );

    this.perfMetrics.lastSyncMs =
      (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0;
  }

  /**
   * Lightweight overlay-only refresh (e.g. brush cursor ring, marquee drag, or selection change)
   * that avoids rebuilding the layer tree or re-evaluating text/mask/effect nodes.
   */
  public updateOverlayOnly(
    doc: EditorDocument,
    viewport: ViewportTransform,
    selectedIds: string[],
    marqueeRect: DocumentBounds | null,
    overlayState: SceneOverlayState
  ): void {
    if (overlayState.originalImagePreview) return;
    this.drawSelectionOverlay(doc, selectedIds, marqueeRect, viewport.scale, overlayState);
  }

  /**
   * Lightweight zoom fast path: updates worldContainer scale/position, crisp 1px screen-space
   * borders/grid/guides/selection overlays, and scale-dependent blur filters (if any) WITHOUT
   * tearing down or walking the layer tree.
   */
  public syncViewportScaleChange(
    doc: EditorDocument,
    viewport: ViewportTransform,
    selectedIds: string[],
    marqueeRect: DocumentBounds | null,
    overlayState?: SceneOverlayState
  ): void {
    const data = doc.getData();
    this.applyViewport(viewport);
    const renderScale = Math.max(0.05, viewport.scale);

    this.drawDocumentBackdrop(
      data.width,
      data.height,
      data.viewport.backgroundColor,
      viewport.scale,
      false
    );

    if (overlayState?.originalImagePreview) {
      return;
    }

    if (this.hasScaleDependentFilters) {
      for (const layer of data.layers) {
        if (layer.type === 'effect' && layer.visible && layer.opacity > 0) {
          if (layer.effectType === 'blur' || layer.effectType === 'motion_blur') {
            this.buildEffectFilter(layer, renderScale);
          }
        } else if (
          (layer.type === 'text' || layer.type === 'image' || layer.type === 'group') &&
          layer.motionBlur?.enabled
        ) {
          const rec = this.nodeCache.get(layer.id);
          if (rec?.motionBlurFilter) {
            this.applyRecordMotionBlur(rec, layer.motionBlur, renderScale);
          }
        }
      }
    }

    this.drawGrid(doc, viewport.scale, false);
    this.drawGuides(doc, viewport, false);
    this.drawSelectionOverlay(
      doc,
      selectedIds,
      marqueeRect,
      viewport.scale,
      overlayState ?? {
        activeTool: 'select',
        cursorDocPoint: null,
        brushSize: 32,
        brushOpacity: 0,
        maskEditLayerId: null,
        activeMaskStroke: null,
      }
    );
  }

  /**
   * Incremental drag fast path: updates only the actively transformed layer(s) and selection
   * overlay during interactive move/rotate/resize/sub-handle drags without rebuilding layersContainer.
   */
  public syncTransformDrag(
    doc: EditorDocument,
    viewport: ViewportTransform,
    selectedIds: string[],
    dragInfo: { mode: 'move' | 'resize' | 'rotate' | 'subhandle'; layerIds: string[] },
    overlayState?: SceneOverlayState
  ): void {
    const renderScale = Math.max(0.05, viewport.scale);
    const activeTool: EditorToolId = overlayState?.activeTool ?? 'select';
    const maskEditLayerId = overlayState?.maskEditLayerId ?? null;
    const activeMaskStroke = overlayState?.activeMaskStroke ?? null;

    if (dragInfo.mode === 'move' || dragInfo.mode === 'rotate') {
      for (const id of dragInfo.layerIds) {
        const layer = doc.getLayer(id);
        const rec = this.nodeCache.get(id);
        if (!layer || !rec) continue;
        if (layer.type === 'group') {
          const gw = Math.max(1, layer.width * Math.abs(layer.scaleX));
          const gh = Math.max(1, layer.height * Math.abs(layer.scaleY));
          const gcx = layer.x + gw / 2;
          const gcy = layer.y + gh / 2;
          if (rec.maskSprite && layer.mask?.enabled) {
            rec.maskSprite.position.set(gcx, gcy);
          }
          if (rec.maskPreviewSprite && rec.maskPreviewSprite.visible) {
            rec.maskPreviewSprite.position.set(gcx, gcy);
          }
          continue;
        }
        if (layer.type === 'effect' || layer.type === 'mask') continue;
        const w = layer.width * Math.abs(layer.scaleX);
        const h = layer.height * Math.abs(layer.scaleY);
        const cx = layer.x + w / 2;
        const cy = layer.y + h / 2;
        rec.container.position.set(cx, cy);
        rec.container.rotation = (layer.rotation * Math.PI) / 180;
        if (rec.maskPreviewSprite && rec.maskPreviewSprite.visible) {
          rec.maskPreviewSprite.position.set(cx, cy);
          rec.maskPreviewSprite.rotation = (layer.rotation * Math.PI) / 180;
        }
      }
    } else {
      for (const id of dragInfo.layerIds) {
        const layer = doc.getLayer(id);
        const rec = this.nodeCache.get(id);
        if (!layer || !rec || layer.type === 'effect' || layer.type === 'mask') continue;
        this.updateRecordProperties(
          rec,
          layer,
          activeTool,
          maskEditLayerId,
          activeMaskStroke,
          renderScale,
          false
        );
      }
    }

    this.drawSelectionOverlay(
      doc,
      selectedIds,
      null,
      viewport.scale,
      overlayState ?? {
        activeTool: 'select',
        cursorDocPoint: null,
        brushSize: 32,
        brushOpacity: 0,
        maskEditLayerId: null,
        activeMaskStroke: null,
      }
    );
  }

  private drawDocumentBackdrop(
    width: number,
    height: number,
    bgColorHex: string,
    scale: number,
    forceRedraw: boolean
  ): void {
    const borderSig = `${width}|${height}|${scale.toFixed(4)}`;
    if (forceRedraw || this.backdropBorderSig !== borderSig) {
      this.backdropBorderSig = borderSig;
      this.backdropGraphics.clear();
      const borderPx = 1 / Math.max(0.05, scale);
      this.backdropGraphics
        .rect(-borderPx, -borderPx, width + borderPx * 2, height + borderPx * 2)
        .stroke({ color: 0x2b3544, width: borderPx });
    }

    const bgSig = `${width}|${height}|${bgColorHex}`;
    if (forceRedraw || this.documentBgSig !== bgSig) {
      this.documentBgSig = bgSig;
      this.perfMetrics.backdropRedraws += 1;
      this.documentBgGraphics.clear();
      this.documentBgGraphics
        .rect(0, 0, width, height)
        .fill({ color: parseHexColor(bgColorHex, 0x12161d) });

      const tile = 24;
      const cols = Math.ceil(width / tile);
      const rows = Math.ceil(height / tile);
      if (cols * rows <= 6500) {
        for (let r = 0; r < rows; r++) {
          for (let c = 0; c < cols; c++) {
            if ((r + c) % 2 === 0) {
              const w = Math.min(tile, width - c * tile);
              const h = Math.min(tile, height - r * tile);
              this.documentBgGraphics
                .rect(c * tile, r * tile, w, h)
                .fill({ color: 0x161b23, alpha: 0.45 });
            }
          }
        }
      }
    }
  }

  private destroyRecordTextures(record: CachedNodeRecord): void {
    if (record.sprite) record.sprite.texture = Texture.EMPTY;
    if (record.fillSprite) record.fillSprite.texture = Texture.EMPTY;
    if (record.perspectiveQuad) record.perspectiveQuad.setTexture(Texture.EMPTY);
    if (record.maskSprite) record.maskSprite.texture = Texture.EMPTY;
    if (record.maskPreviewSprite) record.maskPreviewSprite.texture = Texture.EMPTY;

    if (record.fillMaskTexture && !record.fillMaskTexture.destroyed) {
      record.fillMaskTexture.destroy(true);
    }
    record.fillMaskTexture = undefined;

    if (record.patternTexture && !record.patternTexture.destroyed) {
      record.patternTexture.destroy(true);
    }
    record.patternTexture = undefined;

    if (record.compositeTexture && !record.compositeTexture.destroyed) {
      record.compositeTexture.destroy(true);
    }
    record.compositeTexture = undefined;

    if (record.outlineRecords) {
      for (const oRec of record.outlineRecords.values()) {
        oRec.sprite.texture = Texture.EMPTY;
        if (oRec.texture && !oRec.texture.destroyed) {
          oRec.texture.destroy(true);
        }
      }
      record.outlineRecords.clear();
    }

    if (record.maskTexture && !record.maskTexture.destroyed) {
      record.maskTexture.destroy(true);
    }
    record.maskTexture = undefined;

    if (record.maskPreviewTexture && !record.maskPreviewTexture.destroyed) {
      record.maskPreviewTexture.destroy(true);
    }
    record.maskPreviewTexture = undefined;
    record.fillGradientFilter = undefined;
    record.motionBlurFilter = undefined;
  }

  private releaseEffectScopeWrappers(): void {
    for (const wrapper of this.effectScopeWrappers) {
      wrapper.filters = [];
      wrapper.removeChildren();
      if (wrapper.parent) {
        wrapper.parent.removeChild(wrapper);
      }
      if (!wrapper.destroyed) {
        wrapper.destroy({ children: false });
      }
    }
    this.effectScopeWrappers.length = 0;
  }

  private syncLayerTree(
    doc: EditorDocument,
    activeTool: EditorToolId,
    maskEditLayerId: string | null,
    activeMaskStroke: { layerId: string; stroke: LayerMaskStroke } | null,
    renderScale: number,
    isExport: boolean
  ): void {
    const data = doc.getData();
    const activeIds = new Set(data.layers.map((l) => l.id));

    for (const [id, rec] of this.nodeCache.entries()) {
      if (!activeIds.has(id)) {
        if (rec.container.parent) {
          rec.container.parent.removeChild(rec.container);
        }
        if (rec.maskPreviewSprite?.parent) {
          rec.maskPreviewSprite.parent.removeChild(rec.maskPreviewSprite);
        }
        this.destroyRecordTextures(rec);
        rec.container.destroy({ children: true });
        this.nodeCache.delete(id);
      }
    }

    for (const [id] of this.effectFilterCache.entries()) {
      if (!activeIds.has(id)) {
        this.effectFilterCache.delete(id);
      }
    }

    this.releaseEffectScopeWrappers();
    this.layersContainer.removeChildren();
    this.layersContainer.filters = [];
    this.maskPreviewContainer.removeChildren();
    this.hasScaleDependentFilters = false;

    for (const rec of this.nodeCache.values()) {
      rec.contentContainer.mask = null;
      rec.container.filters = [];
    }

    const buildContainerChildren = (parentId: string | null, targetParent: Container) => {
      const children = doc.getChildren(parentId);
      let activeCompositionWrapper: Container | null = null;

      const ensureWrapper = (): Container => {
        if (!activeCompositionWrapper) {
          activeCompositionWrapper = new Container();
          activeCompositionWrapper.label = 'effect-scope';
          this.effectScopeWrappers.push(activeCompositionWrapper);
          const existingChildren = [...targetParent.children];
          targetParent.removeChildren();
          existingChildren.forEach((child) => activeCompositionWrapper!.addChild(child));
          targetParent.addChild(activeCompositionWrapper);
        }
        return activeCompositionWrapper;
      };

      for (const layer of children) {
        if (layer.type === 'effect') {
          if (layer.visible && layer.opacity > 0) {
            const filter = this.buildEffectFilter(layer, renderScale);
            if (filter) {
              const wrapper = ensureWrapper();
              wrapper.filters = [...(wrapper.filters ?? []), filter];
              activeCompositionWrapper = null;
            }
          }
          continue;
        }
        if (layer.type === 'mask') continue;

        const record = this.getOrCreateLayerRecord(layer);
        if (layer.type === 'group') {
          record.contentContainer.removeChildren();
          buildContainerChildren(layer.id, record.contentContainer);
        }
        this.updateRecordProperties(
          record,
          layer,
          activeTool,
          maskEditLayerId,
          activeMaskStroke,
          renderScale,
          isExport
        );

        targetParent.addChild(record.container);
      }
    };

    buildContainerChildren(null, this.layersContainer);
  }

  private getOrCreateLayerRecord(layer: EditorLayer): CachedNodeRecord {
    const existing = this.nodeCache.get(layer.id);
    if (existing && existing.type === layer.type) {
      return existing;
    }
    if (existing) {
      this.destroyRecordTextures(existing);
      existing.container.destroy({ children: true });
      this.nodeCache.delete(layer.id);
    }

    const container = new Container();
    container.label = `layer-${layer.type}-${layer.id}`;

    const contentContainer = new Container();
    contentContainer.label = `content-${layer.type}-${layer.id}`;
    container.addChild(contentContainer);

    const record: CachedNodeRecord = {
      layerId: layer.id,
      type: layer.type,
      container,
      contentContainer,
    };

    if (layer.type === 'image') {
      const sprite = new Sprite(Texture.EMPTY);
      sprite.anchor.set(0.5, 0.5);
      const quad = new PerspectiveQuadNode();
      contentContainer.addChild(sprite);
      contentContainer.addChild(quad.mesh);
      record.sprite = sprite;
      record.perspectiveQuad = quad;
    } else if (layer.type === 'text') {
      const textLayersContainer = new Container();
      textLayersContainer.label = `text-layers-${layer.id}`;
      const fillSprite = new Sprite(Texture.EMPTY);
      fillSprite.anchor.set(0.5, 0.5);
      const quad = new PerspectiveQuadNode();
      contentContainer.addChild(textLayersContainer);
      contentContainer.addChild(quad.mesh);
      record.textLayersContainer = textLayersContainer;
      record.fillSprite = fillSprite;
      record.perspectiveQuad = quad;
      record.outlineRecords = new Map();
    }

    this.nodeCache.set(layer.id, record);
    return record;
  }

  private applyRecordMotionBlur(
    record: CachedNodeRecord,
    rawConfig: TextLayer['motionBlur'],
    renderScale: number
  ): void {
    const mb = normalizeMotionBlur(rawConfig);
    const hasMotion =
      mb.enabled &&
      mb.intensity > 0.05 &&
      (mb.distance > 0.05 || mb.horizontalBlur > 0.05 || mb.verticalBlur > 0.05);

    if (hasMotion) {
      this.hasScaleDependentFilters = true;
      if (!record.motionBlurFilter) {
        record.motionBlurFilter = new MotionBlurFilter(mb, renderScale);
      } else {
        record.motionBlurFilter.updateConfig(mb, renderScale);
      }
      record.container.filters = [record.motionBlurFilter];
    } else {
      record.container.filters = [];
    }
  }

  private updateRecordProperties(
    record: CachedNodeRecord,
    layer: EditorLayer,
    activeTool: EditorToolId,
    maskEditLayerId: string | null,
    activeMaskStroke: { layerId: string; stroke: LayerMaskStroke } | null,
    renderScale: number,
    isExport: boolean
  ): void {
    record.container.visible = layer.visible;
    record.container.alpha = Math.max(0, Math.min(1, layer.opacity));
    record.container.blendMode = layer.blendMode;

    if (layer.type === 'group') {
      // Children already carry document-space coordinates so group wrapper remains at origin
      record.container.position.set(0, 0);
      record.container.rotation = 0;
      record.container.scale.set(1, 1);

      const gw = Math.max(1, layer.width * Math.abs(layer.scaleX));
      const gh = Math.max(1, layer.height * Math.abs(layer.scaleY));
      const gcx = layer.x + gw / 2;
      const gcy = layer.y + gh / 2;
      this.syncIntegratedMask(
        record,
        layer,
        gw,
        gh,
        gcx,
        gcy,
        activeTool,
        maskEditLayerId,
        activeMaskStroke,
        isExport,
        48
      );
      this.applyRecordMotionBlur(record, layer.motionBlur, renderScale);
      return;
    }

    const w = layer.width * Math.abs(layer.scaleX);
    const h = layer.height * Math.abs(layer.scaleY);
    const cx = layer.x + w / 2;
    const cy = layer.y + h / 2;

    record.container.position.set(cx, cy);
    record.container.rotation = (layer.rotation * Math.PI) / 180;

    if (layer.type === 'image' && record.sprite) {
      this.syncImageSprite(record, layer, w, h, renderScale);
      this.syncIntegratedMask(
        record,
        layer,
        w,
        h,
        cx,
        cy,
        activeTool,
        maskEditLayerId,
        activeMaskStroke,
        isExport,
        48
      );
    } else if (layer.type === 'text') {
      const pad = computeTextLayerPadding(layer);
      const maskMargin = Math.max(
        48,
        Math.ceil(pad * Math.max(Math.abs(layer.scaleX), Math.abs(layer.scaleY)))
      );
      this.syncTextNode(record, layer, w, h, renderScale);
      this.syncIntegratedMask(
        record,
        layer,
        w,
        h,
        cx,
        cy,
        activeTool,
        maskEditLayerId,
        activeMaskStroke,
        isExport,
        maskMargin
      );
    }
  }

  private syncIntegratedMask(
    record: CachedNodeRecord,
    layer: EditorLayer,
    ownerW: number,
    ownerH: number,
    cx: number,
    cy: number,
    activeTool: EditorToolId,
    maskEditLayerId: string | null,
    activeMaskStroke: { layerId: string; stroke: LayerMaskStroke } | null,
    isExport: boolean,
    margin: number
  ): void {
    const mask = normalizeElementMask(layer.mask);
    if (!mask || !mask.enabled) {
      record.contentContainer.mask = null;
      if (record.maskSprite && record.maskSprite.parent === record.container) {
        record.container.removeChild(record.maskSprite);
      }
      if (record.maskPreviewSprite) {
        record.maskPreviewSprite.visible = false;
      }
      return;
    }

    if (!record.maskSprite) {
      const ms = new Sprite(Texture.EMPTY);
      ms.anchor.set(0.5, 0.5);
      ms.renderable = false;
      ms.includeInBuild = false;
      ms.measurable = false;
      record.maskSprite = ms;
    }
    if (!record.maskPreviewSprite) {
      const ps = new Sprite(Texture.EMPTY);
      ps.anchor.set(0.5, 0.5);
      record.maskPreviewSprite = ps;
    }

    const maskSprite = record.maskSprite;
    const previewSprite = record.maskPreviewSprite;

    if (maskSprite.parent !== record.container) {
      record.container.addChild(maskSprite);
    }
    maskSprite.renderable = false;
    maskSprite.includeInBuild = false;
    maskSprite.measurable = false;

    const pendingStroke =
      activeMaskStroke && activeMaskStroke.layerId === layer.id ? activeMaskStroke.stroke : null;
    const showPreview =
      !isExport &&
      (Boolean(mask.previewOverlay) ||
        (maskEditLayerId === layer.id && activeTool === 'brush') ||
        Boolean(pendingStroke));

    const sig = getElementMaskSignature(mask, ownerW, ownerH, margin, pendingStroke, showPreview);
    if (
      record.maskSignature !== sig ||
      !record.maskTexture ||
      record.maskTexture.destroyed ||
      !record.maskTexture.source
    ) {
      const prevMaskW = record.maskCanvas?.width ?? -1;
      const prevMaskH = record.maskCanvas?.height ?? -1;
      const prevPreviewW = record.maskPreviewCanvas?.width ?? -1;
      const prevPreviewH = record.maskPreviewCanvas?.height ?? -1;

      const rendered = renderElementMaskToCanvases({
        mask,
        ownerWidth: ownerW,
        ownerHeight: ownerH,
        margin,
        activePreviewStroke: pendingStroke,
        includePreviewOverlay: showPreview,
        existingMaskCanvas: record.maskCanvas,
        existingPreviewCanvas: record.maskPreviewCanvas,
      });

      this.perfMetrics.maskRebuilds += 1;
      record.maskCanvas = rendered.alphaMaskCanvas;
      const maskReused =
        prevMaskW === rendered.alphaMaskCanvas.width &&
        prevMaskH === rendered.alphaMaskCanvas.height;
      const maskSync = syncCanvasTexture(record.maskTexture, rendered.alphaMaskCanvas, maskReused);
      record.maskTexture = maskSync.texture;
      maskSprite.texture = maskSync.texture;

      if (rendered.previewOverlayCanvas) {
        record.maskPreviewCanvas = rendered.previewOverlayCanvas;
        const prevReused =
          prevPreviewW === rendered.previewOverlayCanvas.width &&
          prevPreviewH === rendered.previewOverlayCanvas.height;
        const prevSync = syncCanvasTexture(
          record.maskPreviewTexture,
          rendered.previewOverlayCanvas,
          prevReused
        );
        record.maskPreviewTexture = prevSync.texture;
        previewSprite.texture = prevSync.texture;
      } else {
        previewSprite.texture = Texture.EMPTY;
      }
      record.maskSignature = sig;
    }

    const maskPixelW = Math.max(1, Math.round(ownerW)) + margin * 2;
    const maskPixelH = Math.max(1, Math.round(ownerH)) + margin * 2;

    if (layer.type === 'group') {
      maskSprite.position.set(cx, cy);
      maskSprite.rotation = 0;
    } else {
      maskSprite.position.set(0, 0);
      maskSprite.rotation = 0;
    }
    maskSprite.width = maskPixelW;
    maskSprite.height = maskPixelH;
    record.contentContainer.mask = maskSprite;

    if (
      layer.visible &&
      showPreview &&
      record.maskPreviewTexture &&
      !record.maskPreviewTexture.destroyed &&
      record.maskPreviewTexture.source
    ) {
      previewSprite.visible = true;
      previewSprite.position.set(cx, cy);
      previewSprite.rotation = (layer.rotation * Math.PI) / 180;
      previewSprite.width = maskPixelW;
      previewSprite.height = maskPixelH;
      this.maskPreviewContainer.addChild(previewSprite);
    } else {
      previewSprite.visible = false;
    }
  }

  private syncImageSprite(
    record: CachedNodeRecord,
    layer: ImageLayer,
    w: number,
    h: number,
    renderScale: number
  ): void {
    const sprite = record.sprite!;
    const quadNode = record.perspectiveQuad!;
    const cached = this.assetManager.getCached(layer.assetId);

    if (cached && !cached.texture.destroyed && cached.texture.source) {
      if (sprite.texture !== cached.texture) {
        sprite.texture = cached.texture;
      }
      const persp = normalizePerspective(layer.perspective);
      const tintColor = parseHexColor(layer.tint, 0xffffff);

      if (persp.enabled) {
        sprite.visible = false;
        quadNode.mesh.visible = true;
        quadNode.setTexture(cached.texture);
        quadNode.mesh.tint = tintColor;
        const corners = computeLocalPerspectiveQuad(
          persp,
          w,
          h,
          0,
          Math.abs(layer.scaleX),
          Math.abs(layer.scaleY)
        );
        quadNode.updateQuad(corners, layer.flipX, layer.flipY);
      } else {
        quadNode.mesh.visible = false;
        sprite.visible = true;
        sprite.width = w;
        sprite.height = h;
        sprite.scale.x = Math.abs(sprite.scale.x) * (layer.flipX ? -1 : 1);
        sprite.scale.y = Math.abs(sprite.scale.y) * (layer.flipY ? -1 : 1);
        sprite.tint = tintColor;
      }
    } else {
      quadNode.mesh.visible = false;
      quadNode.setTexture(Texture.EMPTY);
      if (sprite.texture !== Texture.EMPTY) {
        sprite.texture = Texture.EMPTY;
      }
      sprite.visible = false;
      const url = this.resolveAssetUrl(layer.assetId);
      if (url) {
        void this.assetManager.loadTexture(layer.assetId, url).then(() => {
          this.onTextureLoaded();
        });
      }
    }

    this.applyRecordMotionBlur(record, layer.motionBlur, renderScale);
  }

  private syncTextNode(
    record: CachedNodeRecord,
    rawLayer: TextLayer,
    w: number,
    h: number,
    renderScale: number
  ): void {
    const layer = normalizeTextLayer(rawLayer);
    const textContainer = record.textLayersContainer!;
    const fillSprite = record.fillSprite!;
    const quadNode = record.perspectiveQuad!;

    let patternAssetLoaded = true;
    if (layer.fillMode === 'pattern' && layer.pattern?.sourceType === 'asset' && layer.pattern.assetId) {
      const cached = this.assetManager.getCached(layer.pattern.assetId);
      if (!cached) {
        patternAssetLoaded = false;
        const url = this.resolveAssetUrl(layer.pattern.assetId);
        if (url) {
          void this.assetManager.loadTexture(layer.pattern.assetId, url).then(() => {
            this.onTextureLoaded();
          });
        }
      }
    }

    const sx = Math.abs(layer.scaleX);
    const sy = Math.abs(layer.scaleY);
    const persp = normalizePerspective(layer.perspective);

    if (persp.enabled) {
      textContainer.visible = false;
      quadNode.mesh.visible = true;
      const sig = getTextRenderSignature(layer, fontRegistry.getVersion(), patternAssetLoaded);
      if (
        record.compositeSig !== sig ||
        !record.compositeTexture ||
        record.compositeTexture.destroyed ||
        !record.compositeTexture.source
      ) {
        const prevW = record.compositeCanvas?.width ?? -1;
        const prevH = record.compositeCanvas?.height ?? -1;
        const rendered = renderTextLayerToCanvas(layer, this.assetManager, record.compositeCanvas);
        record.compositeCanvas = rendered.canvas;
        const reused =
          prevW === rendered.canvas.width && prevH === rendered.canvas.height;
        const texSync = syncCanvasTexture(record.compositeTexture, rendered.canvas, reused);
        record.compositeTexture = texSync.texture;
        quadNode.setTexture(texSync.texture);
        record.compositeSig = sig;
        this.perfMetrics.layoutRebuilds += 1;
        if (texSync.rebuilt) this.perfMetrics.fillTextureRebuilds += 1;
      } else {
        quadNode.setTexture(record.compositeTexture);
      }

      const pad = Math.max(4, computeTextLayerPadding(layer));
      const corners = computeLocalPerspectiveQuad(persp, w, h, pad, sx, sy);
      quadNode.updateQuad(corners, layer.scaleX < 0, layer.scaleY < 0);
      this.applyRecordMotionBlur(record, layer.motionBlur, renderScale);
      return;
    }

    quadNode.mesh.visible = false;
    textContainer.visible = true;

    // Step 1: Rebuild white glyph layout mask ONLY when typography/geometry/padding changes
    const layoutSig = getTextLayoutSignature(layer, fontRegistry.getVersion());
    if (
      record.textLayoutSig !== layoutSig ||
      !record.cachedLayout ||
      !record.fillMaskTexture ||
      record.fillMaskTexture.destroyed ||
      !record.fillMaskTexture.source
    ) {
      const layoutResult = renderTextFillMaskToCanvas(
        layer,
        record.cachedLayout?.fillMaskCanvas
      );
      record.cachedLayout = layoutResult;
      const texSync = syncCanvasTexture(
        record.fillMaskTexture,
        layoutResult.fillMaskCanvas,
        layoutResult.reusedCanvas
      );
      record.fillMaskTexture = texSync.texture;
      record.textLayoutSig = layoutSig;
      this.perfMetrics.layoutRebuilds += 1;
      if (texSync.rebuilt) {
        this.perfMetrics.fillTextureRebuilds += 1;
      }
    }

    const cachedLayout = record.cachedLayout;
    const pad = cachedLayout.padding;
    const spriteW = w + pad * 2 * sx;
    const spriteH = h + pad * 2 * sy;

    // Step 2: Update Fill Sprite via fast GPU tint / TextGradientFilter uniforms (0 Canvas redraws!)
    const fillMode = layer.fillMode ?? 'solid';
    if (fillMode === 'gradient') {
      const gradCfg = layer.gradient ?? createDefaultGradient();
      if (fillSprite.texture !== record.fillMaskTexture) {
        fillSprite.texture = record.fillMaskTexture;
      }
      fillSprite.tint = 0xffffff;
      fillSprite.alpha = 1;
      if (!record.fillGradientFilter) {
        record.fillGradientFilter = new TextGradientFilter(fillSprite);
      } else {
        record.fillGradientFilter.setTargetSprite(fillSprite);
      }
      record.fillGradientFilter.updateGradient(
        gradCfg,
        cachedLayout.textBounds,
        cachedLayout.totalWidth,
        cachedLayout.totalHeight
      );
      fillSprite.filters = [record.fillGradientFilter];

      const gradKey = `g|${layoutSig}|${JSON.stringify(gradCfg)}`;
      if (record.lastFillStyleKey !== gradKey) {
        record.lastFillStyleKey = gradKey;
        this.perfMetrics.gradientUniformUpdates += 1;
      }
    } else if (fillMode === 'pattern') {
      const patKey = `p|${layoutSig}|${patternAssetLoaded ? 1 : 0}|${layer.color}|${JSON.stringify(layer.pattern ?? null)}`;
      if (
        record.patternSig !== patKey ||
        !record.patternTexture ||
        record.patternTexture.destroyed ||
        !record.patternTexture.source
      ) {
        const res = renderPatternFillToCanvas(
          layer,
          cachedLayout,
          this.assetManager,
          record.patternCanvas
        );
        record.patternCanvas = res.canvas;
        const texSync = syncCanvasTexture(record.patternTexture, res.canvas, res.reused);
        record.patternTexture = texSync.texture;
        record.patternSig = patKey;
        if (texSync.rebuilt) this.perfMetrics.fillTextureRebuilds += 1;
      }
      fillSprite.texture = record.patternTexture;
      fillSprite.tint = 0xffffff;
      fillSprite.alpha = 1;
      fillSprite.filters = [];
      record.lastFillStyleKey = patKey;
    } else {
      if (fillSprite.texture !== record.fillMaskTexture) {
        fillSprite.texture = record.fillMaskTexture;
      }
      const tintHex = parseHexColor(layer.color || '#111827', 0x111827);
      fillSprite.tint = tintHex;
      fillSprite.alpha = 1;
      fillSprite.filters = [];

      const solidKey = `s|${tintHex}`;
      if (record.lastFillStyleKey !== solidKey) {
        record.lastFillStyleKey = solidKey;
        this.perfMetrics.tintUpdates += 1;
      }
    }

    // Step 3: Update Outline Sprites incrementally (tint or TextGradientFilter without re-stroking)
    const outlineRecords = record.outlineRecords!;
    const enabledOutlines = (layer.outlines ?? []).filter((o) => o.enabled && o.thickness > 0);
    const activeOutlineIds = new Set(enabledOutlines.map((o) => o.id));

    for (const [oid, oRec] of outlineRecords.entries()) {
      if (!activeOutlineIds.has(oid)) {
        if (oRec.sprite.parent) oRec.sprite.parent.removeChild(oRec.sprite);
        oRec.sprite.texture = Texture.EMPTY;
        if (oRec.texture && !oRec.texture.destroyed) {
          oRec.texture.destroy(true);
        }
        oRec.sprite.destroy();
        outlineRecords.delete(oid);
      }
    }

    const syncOutlineSprite = (outline: NonNullable<TextLayer['outlines']>[number]): Sprite => {
      let oRec = outlineRecords.get(outline.id);
      if (!oRec) {
        const sp = new Sprite(Texture.EMPTY);
        sp.anchor.set(0.5, 0.5);
        oRec = { id: outline.id, geomSig: '', sprite: sp };
        outlineRecords.set(outline.id, oRec);
      }

      const geomSig = `${layoutSig}|${getTextOutlineGeometrySignature(outline)}`;
      if (oRec.geomSig !== geomSig || !oRec.texture || oRec.texture.destroyed || !oRec.texture.source) {
        const rendered = renderOutlineMaskToCanvas(outline, cachedLayout, oRec.canvas);
        oRec.canvas = rendered.canvas;
        const texSync = syncCanvasTexture(oRec.texture, rendered.canvas, rendered.reused);
        oRec.texture = texSync.texture;
        oRec.sprite.texture = texSync.texture;
        oRec.geomSig = geomSig;
        if (texSync.rebuilt) {
          this.perfMetrics.outlineTextureRebuilds += 1;
        }
      }

      oRec.sprite.alpha = Math.max(0, Math.min(1, outline.opacity));
      if (outline.fillMode === 'gradient' && outline.gradient) {
        oRec.sprite.tint = 0xffffff;
        if (!oRec.gradientFilter) {
          oRec.gradientFilter = new TextGradientFilter(oRec.sprite);
        } else {
          oRec.gradientFilter.setTargetSprite(oRec.sprite);
        }
        oRec.gradientFilter.updateGradient(
          outline.gradient,
          cachedLayout.textBounds,
          cachedLayout.totalWidth,
          cachedLayout.totalHeight
        );
        oRec.sprite.filters = [oRec.gradientFilter];
        const styleKey = `og|${outline.opacity}|${JSON.stringify(outline.gradient)}`;
        if (oRec.lastStyleKey !== styleKey) {
          oRec.lastStyleKey = styleKey;
          this.perfMetrics.gradientUniformUpdates += 1;
        }
      } else {
        const tintColor = parseHexColor(outline.color || '#FFFFFF', 0xffffff);
        oRec.sprite.tint = tintColor;
        oRec.sprite.filters = [];
        const styleKey = `os|${tintColor}|${outline.opacity}`;
        if (oRec.lastStyleKey !== styleKey) {
          oRec.lastStyleKey = styleKey;
          this.perfMetrics.tintUpdates += 1;
        }
      }

      return oRec.sprite;
    };

    const outsideOutlines = enabledOutlines.filter((o) => o.position === 'outside').reverse();
    const insideOutlines = enabledOutlines.filter((o) => o.position === 'inside');
    const centerOutlines = enabledOutlines.filter((o) => o.position === 'center');

    const orderedSprites: Sprite[] = [
      ...outsideOutlines.map(syncOutlineSprite),
      fillSprite,
      ...insideOutlines.map(syncOutlineSprite),
      ...centerOutlines.map(syncOutlineSprite),
    ];

    let orderMatches = textContainer.children.length === orderedSprites.length;
    if (orderMatches) {
      for (let i = 0; i < orderedSprites.length; i++) {
        if (textContainer.children[i] !== orderedSprites[i]) {
          orderMatches = false;
          break;
        }
      }
    }
    if (!orderMatches) {
      textContainer.removeChildren();
      for (const sp of orderedSprites) {
        textContainer.addChild(sp);
      }
    }
    for (const sp of orderedSprites) {
      sp.position.set(0, 0);
      sp.width = spriteW;
      sp.height = spriteH;
      sp.scale.x = Math.abs(sp.scale.x) * (layer.scaleX < 0 ? -1 : 1);
      sp.scale.y = Math.abs(sp.scale.y) * (layer.scaleY < 0 ? -1 : 1);
    }

    this.applyRecordMotionBlur(record, layer.motionBlur, renderScale);
  }

  private buildEffectFilter(layer: EffectLayer, renderScale: number): Filter | null {
    const alphaWeight = Math.max(0, Math.min(1, layer.opacity));
    const existing = this.effectFilterCache.get(layer.id);

    if (layer.effectType === 'blur') {
      this.hasScaleDependentFilters = true;
      const strength = Math.max(0, layer.intensity) * alphaWeight * renderScale;
      if (existing && existing.type === 'blur') {
        const bf = existing.filter as BlurFilter;
        bf.strength = strength;
        bf.padding = Math.ceil(strength * 2) + 8;
        return bf;
      }
      const bf = new BlurFilter({ strength, quality: 3 });
      this.effectFilterCache.set(layer.id, { type: 'blur', filter: bf });
      return bf;
    }

    if (layer.effectType === 'motion_blur') {
      this.hasScaleDependentFilters = true;
      const config = {
        enabled: true,
        intensity: Math.max(0, Math.min(100, layer.intensity * alphaWeight)),
        angle: layer.angle ?? 0,
        distance: layer.distance ?? 24,
        direction: layer.direction ?? 'bidirectional',
        horizontalBlur: layer.horizontalBlur ?? 0,
        verticalBlur: layer.verticalBlur ?? 0,
      };
      if (existing && existing.type === 'motion_blur') {
        const mf = existing.filter as MotionBlurFilter;
        mf.updateConfig(config, renderScale);
        return mf;
      }
      const mf = new MotionBlurFilter(config, renderScale);
      this.effectFilterCache.set(layer.id, { type: 'motion_blur', filter: mf });
      return mf;
    }

    const cm =
      existing && existing.type === layer.effectType
        ? (existing.filter as ColorMatrixFilter)
        : new ColorMatrixFilter();
    cm.reset();
    cm.alpha = alphaWeight;

    if (layer.effectType === 'brightness') {
      const b = Math.max(0, 1 + layer.intensity / 100);
      cm.brightness(b, false);
    } else if (layer.effectType === 'contrast') {
      const normalized = Math.max(-1, Math.min(1, layer.intensity / 100));
      cm.contrast(0.5 + normalized * 0.5, false);
    } else if (layer.effectType === 'saturation') {
      const s = Math.max(-1, Math.min(1, layer.intensity / 100));
      cm.saturate(s, false);
    } else if (layer.effectType === 'grayscale') {
      cm.grayscale(Math.max(0, Math.min(1, layer.intensity / 100)), false);
    } else if (layer.effectType === 'invert') {
      cm.negative(false);
    }

    this.effectFilterCache.set(layer.id, { type: layer.effectType, filter: cm });
    return cm;
  }

  private drawGrid(doc: EditorDocument, scale: number, forceRedraw: boolean): void {
    const { grid, width, height } = doc.getData();
    const sig = grid.enabled ? `${width}|${height}|${grid.size}|${scale.toFixed(4)}` : 'off';
    if (!forceRedraw && this.gridSig === sig) return;
    this.gridSig = sig;

    this.gridGraphics.clear();
    if (!grid.enabled) return;

    const step = Math.max(8, grid.size);
    const strokeW = 1 / Math.max(0.05, scale);

    for (let x = step; x < width; x += step) {
      this.gridGraphics.moveTo(x, 0).lineTo(x, height);
    }
    for (let y = step; y < height; y += step) {
      this.gridGraphics.moveTo(0, y).lineTo(width, y);
    }
    this.gridGraphics.stroke({ color: 0x3b82f6, width: strokeW, alpha: 0.22 });
  }

  private drawGuides(doc: EditorDocument, viewport: ViewportTransform, forceRedraw: boolean): void {
    const { guides, viewport: vpSettings, width, height } = doc.getData();
    const sig =
      !vpSettings.showGuides || guides.length === 0
        ? 'off'
        : `${width}|${height}|${viewport.scale.toFixed(4)}|${guides
            .map((g) => `${g.orientation[0]}:${g.position}`)
            .join(',')}`;
    if (!forceRedraw && this.guidesSig === sig) return;
    this.guidesSig = sig;

    this.guidesGraphics.clear();
    if (!vpSettings.showGuides || guides.length === 0) return;

    const strokeW = 1 / Math.max(0.05, viewport.scale);
    const spanPad = 2000;

    for (const guide of guides) {
      if (guide.orientation === 'horizontal') {
        this.guidesGraphics
          .moveTo(-spanPad, guide.position)
          .lineTo(width + spanPad, guide.position);
      } else {
        this.guidesGraphics
          .moveTo(guide.position, -spanPad)
          .lineTo(guide.position, height + spanPad);
      }
    }
    this.guidesGraphics.stroke({ color: 0x22d3ee, width: strokeW, alpha: 0.78 });
  }

  private drawSelectionOverlay(
    doc: EditorDocument,
    selectedIds: string[],
    marqueeRect: DocumentBounds | null,
    scale: number,
    overlayState: SceneOverlayState
  ): void {
    this.overlayGraphics.clear();
    const invScale = 1 / Math.max(0.05, scale);
    const strokeW = 1.5 * invScale;

    if (overlayState.maskEditLayerId) {
      const maskTarget = doc.getLayer(overlayState.maskEditLayerId);
      if (maskTarget && maskTarget.type !== 'effect' && maskTarget.type !== 'mask') {
        const corners = getLayerCorners(maskTarget);
        this.overlayGraphics
          .moveTo(corners[0].x, corners[0].y)
          .lineTo(corners[1].x, corners[1].y)
          .lineTo(corners[2].x, corners[2].y)
          .lineTo(corners[3].x, corners[3].y)
          .closePath()
          .stroke({ color: 0xf59e0b, width: strokeW * 1.25, alpha: 0.9 });
      }
    }

    const selectedSet = new Set(selectedIds);

    // Always draw subtle, non-intrusive boundaries around every visible unselected TextLayer
    for (const layer of doc.getFlatRenderOrder()) {
      if (layer.type !== 'text') continue;
      if (selectedSet.has(layer.id)) continue;
      if (!doc.isEffectivelyVisible(layer.id)) continue;

      const corners = getLayerCorners(layer);
      const isLocked = doc.isEffectivelyLocked(layer.id);
      this.overlayGraphics
        .moveTo(corners[0].x, corners[0].y)
        .lineTo(corners[1].x, corners[1].y)
        .lineTo(corners[2].x, corners[2].y)
        .lineTo(corners[3].x, corners[3].y)
        .closePath()
        .stroke({
          color: isLocked ? 0x6c7787 : 0x3b82f6,
          width: 1.0 * invScale,
          alpha: isLocked ? 0.34 : 0.42,
        });
    }

    const selectedLayers = selectedIds
      .map((id) => doc.getLayer(id))
      .filter((l): l is EditorLayer => Boolean(l));

    if (selectedLayers.length === 1 && selectedLayers[0].type !== 'effect') {
      const layer = selectedLayers[0];
      const corners = getLayerCorners(layer);
      const locked = doc.isEffectivelyLocked(layer.id);
      const boxColor = locked ? 0x6c7787 : layer.type === 'group' ? 0xa855f7 : 0x3b82f6;
      const selectedStrokeW = layer.type === 'text' ? 1.85 * invScale : strokeW;

      this.overlayGraphics
        .moveTo(corners[0].x, corners[0].y)
        .lineTo(corners[1].x, corners[1].y)
        .lineTo(corners[2].x, corners[2].y)
        .lineTo(corners[3].x, corners[3].y)
        .closePath()
        .stroke({ color: boxColor, width: selectedStrokeW });

      // High-contrast emerald padding visualization (shaded margin strips + dashed inner content boundary)
      if (
        layer.type === 'text' &&
        !locked &&
        overlayState.activeTool !== 'perspective' &&
        overlayState.activeTool !== 'curve'
      ) {
        const sx = Math.abs(layer.scaleX);
        const sy = Math.abs(layer.scaleY);
        const pad = resolveTextBoxPadding(layer.width, layer.height, layer);
        const hasPadding =
          pad.effectivePaddingTop > 0 ||
          pad.effectivePaddingBottom > 0 ||
          pad.effectivePaddingLeft > 0 ||
          pad.effectivePaddingRight > 0;
        const emphasizingPadding = Boolean(overlayState.paddingPreviewActive);

        if (hasPadding || emphasizingPadding) {
          const center = getLayerCenter(layer);
          const halfW = (layer.width * sx) / 2;
          const halfH = (layer.height * sy) / 2;
          const insetLeft = -halfW + pad.effectivePaddingLeft * sx;
          const insetRight = halfW - pad.effectivePaddingRight * sx;
          const insetTop = -halfH + pad.effectivePaddingTop * sy;
          const insetBottom = halfH - pad.effectivePaddingBottom * sy;

          const toWorld = (lx: number, ly: number): DocumentPoint =>
            rotatePointAround({ x: center.x + lx, y: center.y + ly }, center, layer.rotation);

          const fillQuad = (
            x1: number,
            y1: number,
            x2: number,
            y2: number,
            alpha: number
          ) => {
            if (x2 - x1 <= 0.1 || y2 - y1 <= 0.1) return;
            const p0 = toWorld(x1, y1);
            const p1 = toWorld(x2, y1);
            const p2 = toWorld(x2, y2);
            const p3 = toWorld(x1, y2);
            this.overlayGraphics
              .moveTo(p0.x, p0.y)
              .lineTo(p1.x, p1.y)
              .lineTo(p2.x, p2.y)
              .lineTo(p3.x, p3.y)
              .closePath()
              .fill({ color: 0x10b981, alpha });
          };

          if (hasPadding) {
            const bandAlpha = emphasizingPadding ? 0.3 : 0.22;
            // Top & bottom full-width padding bands
            fillQuad(-halfW, -halfH, halfW, insetTop, bandAlpha);
            fillQuad(-halfW, insetBottom, halfW, halfH, bandAlpha);
            // Left & right padding bands strictly between top & bottom insets (no corner overlap)
            fillQuad(-halfW, insetTop, insetLeft, insetBottom, bandAlpha);
            fillQuad(insetRight, insetTop, halfW, insetBottom, bandAlpha);
          }

          if (insetRight > insetLeft + 2 && insetBottom > insetTop + 2) {
            const innerCorners = [
              toWorld(insetLeft, insetTop),
              toWorld(insetRight, insetTop),
              toWorld(insetRight, insetBottom),
              toWorld(insetLeft, insetBottom),
            ];
            drawDashedPolygon(
              this.overlayGraphics,
              innerCorners,
              6 * invScale,
              4 * invScale,
              0x10b981,
              (emphasizingPadding ? 1.85 : 1.5) * invScale,
              emphasizingPadding ? 0.98 : 0.92
            );
          }
        }
      }

      if (
        (layer.type === 'text' || layer.type === 'image') &&
        overlayState.activeTool === 'perspective' &&
        !locked
      ) {
        const persp = normalizePerspective(layer.perspective);
        const worldCorners = this.getWorldPerspectiveCorners(layer);

        if (persp.showQuadOutline !== false) {
          this.overlayGraphics
            .moveTo(worldCorners[0].x, worldCorners[0].y)
            .lineTo(worldCorners[1].x, worldCorners[1].y)
            .lineTo(worldCorners[2].x, worldCorners[2].y)
            .lineTo(worldCorners[3].x, worldCorners[3].y)
            .closePath()
            .stroke({ color: 0xf59e0b, width: strokeW * 1.2 });
        }

        if (persp.showHandles !== false) {
          for (const pt of worldCorners) {
            this.overlayGraphics
              .circle(pt.x, pt.y, 6 * invScale)
              .fill({ color: 0xf59e0b })
              .stroke({ color: 0x0b0d11, width: strokeW });
          }
        }
      } else if (layer.type === 'text' && overlayState.activeTool === 'curve' && !locked) {
        const worldNodes = this.getWorldCurveNodes(layer);
        for (let i = 0; i < worldNodes.length - 1; i++) {
          const a = worldNodes[i];
          const b = worldNodes[i + 1];
          this.overlayGraphics
            .moveTo(a.anchor.x, a.anchor.y)
            .bezierCurveTo(
              a.handleOut.x,
              a.handleOut.y,
              b.handleIn.x,
              b.handleIn.y,
              b.anchor.x,
              b.anchor.y
            );
        }
        this.overlayGraphics.stroke({ color: 0x22d3ee, width: strokeW * 1.35 });

        for (let i = 0; i < worldNodes.length; i++) {
          const n = worldNodes[i];
          if (i > 0) {
            this.overlayGraphics
              .moveTo(n.anchor.x, n.anchor.y)
              .lineTo(n.handleIn.x, n.handleIn.y);
          }
          if (i < worldNodes.length - 1) {
            this.overlayGraphics
              .moveTo(n.anchor.x, n.anchor.y)
              .lineTo(n.handleOut.x, n.handleOut.y);
          }
        }
        this.overlayGraphics.stroke({ color: 0x9aa5b4, width: strokeW * 0.9, alpha: 0.78 });

        for (let i = 0; i < worldNodes.length; i++) {
          const n = worldNodes[i];
          if (i > 0) {
            this.overlayGraphics
              .circle(n.handleIn.x, n.handleIn.y, 4.8 * invScale)
              .fill({ color: 0xffffff })
              .stroke({ color: 0x22d3ee, width: strokeW });
          }
          if (i < worldNodes.length - 1) {
            this.overlayGraphics
              .circle(n.handleOut.x, n.handleOut.y, 4.8 * invScale)
              .fill({ color: 0xffffff })
              .stroke({ color: 0x22d3ee, width: strokeW });
          }
        }

        for (let i = 0; i < worldNodes.length; i++) {
          const n = worldNodes[i];
          const isSelected = overlayState.selectedCurveNodeId === n.id;
          const sz = (isSelected ? 10.5 : 8.5) * invScale;
          const fillColor = isSelected
            ? 0xf59e0b
            : n.pointType === 'corner'
              ? 0xfbbf24
              : 0x22d3ee;

          if (n.pointType === 'corner') {
            const half = sz * 0.6;
            this.overlayGraphics
              .moveTo(n.anchor.x, n.anchor.y - half)
              .lineTo(n.anchor.x + half, n.anchor.y)
              .lineTo(n.anchor.x, n.anchor.y + half)
              .lineTo(n.anchor.x - half, n.anchor.y)
              .closePath()
              .fill({ color: fillColor })
              .stroke({ color: 0x0b0d11, width: strokeW });
          } else {
            this.overlayGraphics
              .rect(n.anchor.x - sz / 2, n.anchor.y - sz / 2, sz, sz)
              .fill({ color: fillColor })
              .stroke({ color: 0x0b0d11, width: strokeW });
          }
        }
      } else if (!locked && overlayState.activeTool !== 'brush') {
        const handles = this.getHandlePositionsForLayer(layer, scale);
        const topMid = {
          x: (corners[0].x + corners[1].x) / 2,
          y: (corners[0].y + corners[1].y) / 2,
        };
        const rotHandle = handles.rotate;
        this.overlayGraphics
          .moveTo(topMid.x, topMid.y)
          .lineTo(rotHandle.x, rotHandle.y)
          .stroke({ color: boxColor, width: strokeW });

        const handleSize = 8 * invScale;
        const halfH = handleSize / 2;
        const rectHandles: HandleId[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
        for (const hid of rectHandles) {
          const pt = handles[hid];
          this.overlayGraphics
            .rect(pt.x - halfH, pt.y - halfH, handleSize, handleSize)
            .fill({ color: 0xffffff })
            .stroke({ color: boxColor, width: strokeW });
        }

        this.overlayGraphics
          .circle(rotHandle.x, rotHandle.y, 4.5 * invScale)
          .fill({ color: boxColor })
          .stroke({ color: 0xffffff, width: strokeW });
      }
    } else if (selectedLayers.length > 0) {
      for (const layer of selectedLayers) {
        if (layer.type !== 'text') continue;
        const corners = getLayerCorners(layer);
        const locked = doc.isEffectivelyLocked(layer.id);
        this.overlayGraphics
          .moveTo(corners[0].x, corners[0].y)
          .lineTo(corners[1].x, corners[1].y)
          .lineTo(corners[2].x, corners[2].y)
          .lineTo(corners[3].x, corners[3].y)
          .closePath()
          .stroke({
            color: locked ? 0x6c7787 : 0x3b82f6,
            width: 1.55 * invScale,
            alpha: 0.9,
          });
      }
      const bounds = doc.getCombinedBounds(selectedIds);
      if (bounds) {
        this.overlayGraphics
          .rect(bounds.x, bounds.y, bounds.width, bounds.height)
          .stroke({ color: 0x3b82f6, width: strokeW });
      }
    }

    if (marqueeRect) {
      const drawMode = overlayState.drawMode ?? 'marquee';
      if (drawMode === 'text_draw') {
        this.overlayGraphics
          .rect(marqueeRect.x, marqueeRect.y, marqueeRect.width, marqueeRect.height)
          .fill({ color: 0x38bdf8, alpha: 0.14 })
          .stroke({ color: 0x38bdf8, width: 1.75 * invScale });
      } else {
        this.overlayGraphics
          .rect(marqueeRect.x, marqueeRect.y, marqueeRect.width, marqueeRect.height)
          .fill({ color: 0x3b82f6, alpha: 0.12 })
          .stroke({ color: 0x3b82f6, width: invScale });
      }
    }

    // Mask Brush circular cursor ring in document coordinates
    if (overlayState.activeTool === 'brush' && overlayState.cursorDocPoint) {
      const r = Math.max(2, overlayState.brushSize / 2);
      const ringColor =
        overlayState.brushOpacity <= 0.1
          ? 0xef4444
          : overlayState.brushOpacity >= 0.9
            ? 0x22c55e
            : 0x38bdf8;
      this.overlayGraphics
        .circle(overlayState.cursorDocPoint.x, overlayState.cursorDocPoint.y, r)
        .stroke({ color: ringColor, width: 1.5 * invScale, alpha: 0.95 });
    }
  }

  public getWorldPerspectiveCorners(
    rawLayer: TextLayer | ImageLayer
  ): [DocumentPoint, DocumentPoint, DocumentPoint, DocumentPoint] {
    const persp = normalizePerspective(rawLayer.perspective);
    const sx = Math.abs(rawLayer.scaleX);
    const sy = Math.abs(rawLayer.scaleY);
    const w = rawLayer.width * sx;
    const h = rawLayer.height * sy;
    const center = getLayerCenter(rawLayer);
    const localQuad = computeLocalPerspectiveQuad(persp, w, h, 0, sx, sy);
    return localQuad.map((pt) =>
      rotatePointAround({ x: center.x + pt.x, y: center.y + pt.y }, center, rawLayer.rotation)
    ) as [DocumentPoint, DocumentPoint, DocumentPoint, DocumentPoint];
  }

  public getWorldCurveNodes(rawLayer: TextLayer): Array<{
    id: string;
    anchor: DocumentPoint;
    handleIn: DocumentPoint;
    handleOut: DocumentPoint;
    pointType: 'smooth' | 'corner';
  }> {
    const layer = normalizeTextLayer(rawLayer);
    const curve = normalizeCurvedText(layer.curvedText, layer.width, layer.height);
    const center = getLayerCenter(layer);
    const sx = Math.abs(layer.scaleX);
    const sy = Math.abs(layer.scaleY);

    return curve.nodes!.map((n) => ({
      id: n.id,
      pointType: n.pointType,
      anchor: rotatePointAround(
        { x: layer.x + n.anchor.x * sx, y: layer.y + n.anchor.y * sy },
        center,
        layer.rotation
      ),
      handleIn: rotatePointAround(
        { x: layer.x + n.handleIn.x * sx, y: layer.y + n.handleIn.y * sy },
        center,
        layer.rotation
      ),
      handleOut: rotatePointAround(
        { x: layer.x + n.handleOut.x * sx, y: layer.y + n.handleOut.y * sy },
        center,
        layer.rotation
      ),
    }));
  }

  public getWorldCurvePoints(
    rawLayer: TextLayer
  ): [DocumentPoint, DocumentPoint, DocumentPoint, DocumentPoint] {
    const nodes = this.getWorldCurveNodes(rawLayer);
    const first = nodes[0];
    const last = nodes[nodes.length - 1];
    return [first.anchor, first.handleOut, last.handleIn, last.anchor];
  }

  public hitTestToolHandle(
    doc: EditorDocument,
    selectedIds: string[],
    docPoint: DocumentPoint,
    scale: number,
    activeTool: EditorToolId
  ): string | null {
    if (selectedIds.length !== 1) return null;
    const layer = doc.getLayer(selectedIds[0]);
    if (!layer || doc.isEffectivelyLocked(layer.id)) return null;

    const hitRadius = 11 / Math.max(0.05, scale);

    if (activeTool === 'perspective' && (layer.type === 'text' || layer.type === 'image')) {
      const persp = normalizePerspective(layer.perspective);
      if (persp.showHandles === false) return null;
      const corners = this.getWorldPerspectiveCorners(layer);
      for (let i = 0; i < corners.length; i++) {
        if (Math.hypot(docPoint.x - corners[i].x, docPoint.y - corners[i].y) <= hitRadius) {
          return `perspective:${i}`;
        }
      }
    } else if (activeTool === 'curve' && layer.type === 'text') {
      const nodes = this.getWorldCurveNodes(layer);
      for (let i = 0; i < nodes.length; i++) {
        if (
          Math.hypot(docPoint.x - nodes[i].anchor.x, docPoint.y - nodes[i].anchor.y) <= hitRadius
        ) {
          return `curve-anchor:${i}`;
        }
      }
      for (let i = 0; i < nodes.length; i++) {
        if (
          i > 0 &&
          Math.hypot(docPoint.x - nodes[i].handleIn.x, docPoint.y - nodes[i].handleIn.y) <=
            hitRadius
        ) {
          return `curve-in:${i}`;
        }
        if (
          i < nodes.length - 1 &&
          Math.hypot(docPoint.x - nodes[i].handleOut.x, docPoint.y - nodes[i].handleOut.y) <=
            hitRadius
        ) {
          return `curve-out:${i}`;
        }
      }
    }

    return null;
  }

  public getHandlePositionsForLayer(
    layer: EditorLayer,
    scale: number
  ): Record<HandleId, DocumentPoint> {
    const w = layer.width * Math.abs(layer.scaleX);
    const h = layer.height * Math.abs(layer.scaleY);
    const center = getLayerCenter(layer);
    const rotOffset = 24 / Math.max(0.05, scale);

    const localPts: Record<HandleId, DocumentPoint> = {
      nw: { x: layer.x, y: layer.y },
      n: { x: layer.x + w / 2, y: layer.y },
      ne: { x: layer.x + w, y: layer.y },
      e: { x: layer.x + w, y: layer.y + h / 2 },
      se: { x: layer.x + w, y: layer.y + h },
      s: { x: layer.x + w / 2, y: layer.y + h },
      sw: { x: layer.x, y: layer.y + h },
      w: { x: layer.x, y: layer.y + h / 2 },
      rotate: { x: layer.x + w / 2, y: layer.y - rotOffset },
    };

    const result = {} as Record<HandleId, DocumentPoint>;
    (Object.keys(localPts) as HandleId[]).forEach((key) => {
      result[key] = rotatePointAround(localPts[key], center, layer.rotation);
    });
    return result;
  }

  public hitTestSelectionHandle(
    doc: EditorDocument,
    selectedIds: string[],
    docPoint: DocumentPoint,
    scale: number
  ): HandleId | null {
    if (selectedIds.length !== 1) return null;
    const layer = doc.getLayer(selectedIds[0]);
    if (!layer || layer.type === 'effect' || layer.type === 'mask') return null;
    if (doc.isEffectivelyLocked(layer.id)) return null;

    const handles = this.getHandlePositionsForLayer(layer, scale);
    const hitRadius = 9 / Math.max(0.05, scale);
    const order: HandleId[] = ['rotate', 'nw', 'ne', 'se', 'sw', 'n', 'e', 's', 'w'];

    for (const hid of order) {
      const pt = handles[hid];
      const dx = docPoint.x - pt.x;
      const dy = docPoint.y - pt.y;
      if (Math.hypot(dx, dy) <= hitRadius) {
        return hid;
      }
    }
    return null;
  }

  /**
   * Hit-tests selectable canvas elements; skips effect/mask layers and group bounding wrappers
   * so masks NEVER block clicking or selecting primary elements.
   */
  public hitTestLayer(doc: EditorDocument, docPoint: DocumentPoint): EditorLayer | null {
    const flat = [...doc.getFlatRenderOrder()].reverse();
    for (const layer of flat) {
      if (layer.type === 'effect' || layer.type === 'mask' || layer.type === 'group') continue;
      if (!doc.isEffectivelyVisible(layer.id)) continue;
      if (doc.isEffectivelyLocked(layer.id)) continue;

      if (pointInLayerOBB(docPoint, layer)) {
        return layer;
      }
    }
    return null;
  }

  private syncPageBackground(doc: EditorDocument): void {
    const data = doc.getData();
    const assetId = doc.getActivePageBackgroundAssetId();
    if (!assetId) {
      this.pageBackgroundSprite.visible = false;
      this.pageBackgroundSprite.texture = Texture.EMPTY;
      return;
    }

    const cached = this.assetManager.getCached(assetId);
    const tex = cached?.texture ?? null;
    if (!tex || tex.destroyed) {
      this.pageBackgroundSprite.visible = false;
      this.pageBackgroundSprite.texture = Texture.EMPTY;
      const url = this.resolveAssetUrl(assetId);
      if (url) {
        void this.assetManager
          .loadTexture(assetId, url)
          .then(() => this.onTextureLoaded())
          .catch(() => {
            // Ignore broken background texture without crashing editor
          });
      }
      return;
    }

    if (this.pageBackgroundSprite.texture !== tex) {
      this.pageBackgroundSprite.texture = tex;
    }
    this.pageBackgroundSprite.visible = true;

    const texW = Math.max(1, cached?.width || tex.width);
    const texH = Math.max(1, cached?.height || tex.height);
    const aspectDiff = Math.abs(texW / texH - data.width / data.height);
    if (aspectDiff < 0.01) {
      this.pageBackgroundSprite.position.set(0, 0);
      this.pageBackgroundSprite.width = data.width;
      this.pageBackgroundSprite.height = data.height;
    } else {
      const scale = Math.min(data.width / texW, data.height / texH);
      const drawW = texW * scale;
      const drawH = texH * scale;
      this.pageBackgroundSprite.width = drawW;
      this.pageBackgroundSprite.height = drawH;
      this.pageBackgroundSprite.position.set(
        (data.width - drawW) / 2,
        (data.height - drawH) / 2
      );
    }
  }

  private syncOriginalPreviewOverlay(doc: EditorDocument, enabled: boolean): void {
    if (!enabled) {
      this.originalPreviewSprite.visible = false;
      this.originalPreviewSprite.texture = Texture.EMPTY;
      return;
    }

    const data = doc.getData();
    const fallbackImg = data.layers.find((l): l is ImageLayer => l.type === 'image');
    const originalAssetId = data.pageBackground?.originalAssetId ?? fallbackImg?.assetId ?? null;
    if (!originalAssetId) {
      this.originalPreviewSprite.visible = false;
      this.originalPreviewSprite.texture = Texture.EMPTY;
      return;
    }

    const cached = this.assetManager.getCached(originalAssetId);
    const tex = cached?.texture ?? null;
    if (!tex || tex.destroyed) {
      this.originalPreviewSprite.visible = false;
      this.originalPreviewSprite.texture = Texture.EMPTY;
      const url = this.resolveAssetUrl(originalAssetId);
      if (url) {
        void this.assetManager
          .loadTexture(originalAssetId, url)
          .then(() => this.onTextureLoaded())
          .catch(() => {
            // Ignore broken preview texture without crashing editor
          });
      }
      return;
    }

    if (this.originalPreviewSprite.texture !== tex) {
      this.originalPreviewSprite.texture = tex;
    }
    this.originalPreviewSprite.visible = true;

    const texW = Math.max(1, cached?.width || tex.width);
    const texH = Math.max(1, cached?.height || tex.height);
    const aspectDiff = Math.abs(texW / texH - data.width / data.height);
    if (aspectDiff < 0.01) {
      this.originalPreviewSprite.position.set(0, 0);
      this.originalPreviewSprite.width = data.width;
      this.originalPreviewSprite.height = data.height;
    } else {
      const scale = Math.min(data.width / texW, data.height / texH);
      const drawW = texW * scale;
      const drawH = texH * scale;
      this.originalPreviewSprite.width = drawW;
      this.originalPreviewSprite.height = drawH;
      this.originalPreviewSprite.position.set(
        (data.width - drawW) / 2,
        (data.height - drawH) / 2
      );
    }
  }

  public destroy(): void {
    this.releaseEffectScopeWrappers();
    this.pageBackgroundSprite.texture = Texture.EMPTY;
    this.originalPreviewSprite.texture = Texture.EMPTY;
    for (const rec of this.nodeCache.values()) {
      this.destroyRecordTextures(rec);
      rec.container.destroy({ children: true });
    }
    this.nodeCache.clear();
    for (const entry of this.effectFilterCache.values()) {
      const destroyable = entry.filter as { destroy?: () => void };
      destroyable.destroy?.();
    }
    this.effectFilterCache.clear();
    this.worldContainer.destroy({ children: true });
  }
}

function drawDashedPolygon(
  g: Graphics,
  points: DocumentPoint[],
  dashLen: number,
  gapLen: number,
  color: number,
  width: number,
  alpha: number
): void {
  if (points.length < 2) return;
  const safeDash = Math.max(0.5, dashLen);
  const safeGap = Math.max(0.5, gapLen);
  const step = safeDash + safeGap;

  for (let i = 0; i < points.length; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const dist = Math.hypot(dx, dy);
    if (dist <= 1e-4) continue;
    const ux = dx / dist;
    const uy = dy / dist;

    let pos = 0;
    while (pos < dist) {
      const end = Math.min(dist, pos + safeDash);
      g.moveTo(a.x + ux * pos, a.y + uy * pos).lineTo(a.x + ux * end, a.y + uy * end);
      pos += step;
    }
  }
  g.stroke({ color, width, alpha });
}

function computeLocalPerspectiveQuad(
  p: PerspectiveConfig,
  w: number,
  h: number,
  pad: number,
  sx: number,
  sy: number
): PerspectiveCorners {
  const tiltDx = (p.tiltX / 100) * w * 0.35;
  const tiltDy = (p.tiltY / 100) * h * 0.35;

  const base: PerspectiveCorners = [
    { x: -w / 2 + p.corners[0].x * sx + tiltDx, y: -h / 2 + p.corners[0].y * sy + tiltDy },
    { x: w / 2 + p.corners[1].x * sx - tiltDx, y: -h / 2 + p.corners[1].y * sy - tiltDy },
    { x: w / 2 + p.corners[2].x * sx + tiltDx, y: h / 2 + p.corners[2].y * sy + tiltDy },
    { x: -w / 2 + p.corners[3].x * sx - tiltDx, y: h / 2 + p.corners[3].y * sy - tiltDy },
  ];

  const expandX = w > 0 ? (w + pad * 2 * sx) / w : 1;
  const expandY = h > 0 ? (h + pad * 2 * sy) / h : 1;
  const rotRad = (p.rotation * Math.PI) / 180;
  const cos = Math.cos(rotRad);
  const sin = Math.sin(rotRad);

  return base.map((pt) => {
    const ex = pt.x * expandX;
    const ey = pt.y * expandY;
    return {
      x: ex * cos - ey * sin,
      y: ex * sin + ey * cos,
    };
  }) as PerspectiveCorners;
}
