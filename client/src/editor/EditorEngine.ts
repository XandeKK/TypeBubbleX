import type {
  EditorDocumentData,
  EditorGridSettings,
  EditorLayer,
  EditorPageBackground,
  EditorToolId,
  EditorViewportSettings,
  EffectType,
  ElementMaskData,
  LayerMaskStroke,
  PageBackgroundVersion,
  PerspectiveConfig,
} from '../../../shared/types/editor.ts';
import { AssetManager } from './AssetManager.ts';
import {
  cloneEditorData,
  EditorDocument,
  getLayerCenter,
  getLayerWorldAABB,
  pointInLayerOBB,
  rotatePointAround,
  type DocumentBounds,
  type DocumentPoint,
} from './EditorDocument.ts';
import { fontRegistry } from './FontRegistry.ts';
import { AddLayersCommand, HistoryManager } from './HistoryManager.ts';
import { InputManager, type InputEngineHost } from './InputManager.ts';
import { LayerManager } from './LayerManager.ts';
import {
  clearMaskBufferCache,
  createDefaultElementMask,
  normalizeElementMask,
} from './MaskRenderer.ts';
import { RendererManager } from './RendererManager.ts';
import {
  findClosestPointOnCurve,
  insertCurveNodeOnSegment,
  normalizeCurvedText,
  normalizePerspective,
  removeCurveNodeByIndex,
  toggleCurveNodePointType,
} from './RichTextRenderer.ts';
import {
  SceneManager,
  type HandleId,
  type SceneOverlayState,
  type ScenePerformanceMetrics,
  type ViewportTransform,
} from './SceneManager.ts';
import { SelectionManager } from './SelectionManager.ts';
import { ToolManager } from './ToolManager.ts';
import { TransformManager } from './TransformManager.ts';

export interface BrushSettings {
  size: number;
  hardness: number;
  opacity: number;
}

export interface EditorEngineSnapshot {
  initialized: boolean;
  document: EditorDocumentData;
  selectedIds: string[];
  activeTool: EditorToolId;
  effectiveTool: EditorToolId;
  cursor: string;
  viewport: ViewportTransform;
  zoomPercent: number;
  cursorDocPoint: DocumentPoint | null;
  brushSettings: BrushSettings;
  maskEditLayerId: string | null;
  editingTextLayerId: string | null;
  selectedCurveNodeId: string | null;
  perspectiveEditLayerId: string | null;
  canUndo: boolean;
  canRedo: boolean;
  undoLabel: string | null;
  redoLabel: string | null;
  hasClipboard: boolean;
  dirty: boolean;
  cachedTextures: number;
  originalImagePreview: boolean;
  webglContextLost: boolean;
}

export interface AutoSaveConfig {
  debounceMs: number;
  minIntervalMs: number;
  maxDirtyWaitMs: number;
}

export const DEFAULT_AUTOSAVE_CONFIG: AutoSaveConfig = {
  debounceMs: 2500,
  minIntervalMs: 5000,
  maxDirtyWaitMs: 15000,
};

export interface ViewportSnapshot {
  viewport: ViewportTransform;
  zoomPercent: number;
}

export interface EditorEngineCallbacks {
  resolveAssetUrl: (assetId: string) => string | null;
  onAutoSave?: (document: EditorDocumentData) => Promise<void> | void;
  onImportImageFiles?: (files: File[], dropPoint?: DocumentPoint) => Promise<void> | void;
  onRequestManualSave?: () => void;
  autoSaveConfig?: Partial<AutoSaveConfig>;
}

export class EditorEngine implements InputEngineHost {
  public readonly document: EditorDocument;
  public readonly assetManager: AssetManager;
  public readonly history: HistoryManager;
  public readonly layers: LayerManager;
  public readonly selection: SelectionManager;
  public readonly transforms: TransformManager;
  public readonly tools: ToolManager;
  public readonly renderer: RendererManager;
  public readonly scene: SceneManager;
  public readonly input: InputManager;

  private readonly callbacks: EditorEngineCallbacks;
  private readonly autoSaveConfig: AutoSaveConfig;
  private hostElement: HTMLElement | null = null;
  private cachedHostRect: { left: number; top: number; width: number; height: number } | null = null;
  private pointerInteractionActive = false;
  private viewport: ViewportTransform = { x: 48, y: 36, scale: 0.45 };
  private marqueeRect: DocumentBounds | null = null;
  private drawMode: 'marquee' | 'text_draw' | null = null;
  private cursorDocPoint: DocumentPoint | null = null;
  private isPanningNow = false;
  private initialized = false;
  private destroyed = false;
  private loadGeneration = 0;
  private mutationVersion = 0;
  private dirty = false;
  private autoSaveTimer: ReturnType<typeof setTimeout> | null = null;
  private autoSaveScheduledForAt: number | null = null;
  private firstDirtyAt: number | null = null;
  private lastSaveAt = 0;
  private cursorEmitRafId: number | null = null;
  private viewportEmitRafId: number | null = null;
  private listeners = new Set<() => void>();
  private viewportListeners = new Set<() => void>();
  private cursorListeners = new Set<() => void>();
  private unsubFonts: (() => void) | null = null;
  private unsubActiveFontLoads: (() => void) | null = null;
  private readonly fontPinOwnerId = `editor:${crypto.randomUUID()}`;
  private lastKnownLibraryCount = -1;
  private webglContextLost = false;

  private brushSettings: BrushSettings = {
    size: 42,
    hardness: 0.9,
    opacity: 0,
  };
  private maskEditLayerId: string | null = null;
  private activeMaskStroke: { layerId: string; stroke: LayerMaskStroke } | null = null;
  private editingTextLayerId: string | null = null;
  private selectedCurveNodeId: string | null = null;
  private perspectiveBackup: { layerId: string; before: PerspectiveConfig } | null = null;
  private originalImagePreview = false;
  private paddingPreviewActive = false;
  private documentRevision = 0;
  private cachedDocSnapshotVersion = -1;
  private cachedDocSnapshot: EditorDocumentData | null = null;
  private snapshotCache: EditorEngineSnapshot;
  private viewportSnapshotCache: ViewportSnapshot;

  constructor(callbacks: EditorEngineCallbacks, initialDoc?: EditorDocumentData) {
    this.callbacks = callbacks;
    this.autoSaveConfig = {
      debounceMs: callbacks.autoSaveConfig?.debounceMs ?? DEFAULT_AUTOSAVE_CONFIG.debounceMs,
      minIntervalMs:
        callbacks.autoSaveConfig?.minIntervalMs ?? DEFAULT_AUTOSAVE_CONFIG.minIntervalMs,
      maxDirtyWaitMs:
        callbacks.autoSaveConfig?.maxDirtyWaitMs ?? DEFAULT_AUTOSAVE_CONFIG.maxDirtyWaitMs,
    };
    this.document = new EditorDocument(initialDoc);
    const docBrush = this.document.getData().maskBrush;
    this.brushSettings = {
      size: docBrush?.size ?? 42,
      hardness: 0.9,
      opacity: docBrush?.opacity ?? 0,
    };
    this.assetManager = new AssetManager();
    this.history = new HistoryManager(120);
    this.layers = new LayerManager(this.document, this.history);
    this.selection = new SelectionManager();
    this.transforms = new TransformManager(this.document, this.history);
    this.tools = new ToolManager();
    this.renderer = new RendererManager();
    this.scene = new SceneManager(
      this.assetManager,
      callbacks.resolveAssetUrl,
      () => this.syncAndRender(false)
    );
    this.input = new InputManager(this);
    this.viewportSnapshotCache = {
      viewport: { ...this.viewport },
      zoomPercent: Math.round(this.viewport.scale * 100),
    };
    this.snapshotCache = this.buildSnapshot();
  }

  public getAutoSaveConfig(): AutoSaveConfig {
    return { ...this.autoSaveConfig };
  }

  public getPerformanceMetrics(): ScenePerformanceMetrics {
    return this.scene.getPerformanceMetrics();
  }

  public resetPerformanceMetrics(): void {
    this.scene.resetPerformanceMetrics();
  }

  private isHostVisible(): boolean {
    return Boolean(
      this.hostElement && this.hostElement.clientWidth > 0 && this.hostElement.clientHeight > 0
    );
  }

  private syncDocumentFontPins(): void {
    if (this.destroyed) return;
    void fontRegistry.ensureDocumentFontsLoaded(this.document.getData(), this.fontPinOwnerId);
  }

  public async mount(hostElement: HTMLElement): Promise<void> {
    this.hostElement = hostElement;
    const app = await this.renderer.init(hostElement, {
      onAfterResize: () => {
        this.cachedHostRect = null;
        this.scene.syncViewportScaleChange(
          this.document,
          this.viewport,
          this.selection.getSelectedIds(),
          this.marqueeRect,
          this.buildOverlayState()
        );
        this.emitViewportChangeNow();
      },
      onContextLost: () => {
        this.webglContextLost = true;
        this.emitChange();
      },
      onContextRestored: () => {
        this.webglContextLost = false;
        this.syncAndRender(false);
      },
    });
    this.scene.attachToStage(app.stage);
    this.input.attach(hostElement);
    let lastFontsRef = fontRegistry.getFonts();

    // Re-resolve & pin document fonts when library metadata changes (e.g., startup sync, import, delete)
    this.unsubFonts = fontRegistry.subscribe(() => {
      if (this.destroyed) return;
      const nextFontsRef = fontRegistry.getFonts();
      if (nextFontsRef !== lastFontsRef) {
        lastFontsRef = nextFontsRef;
        this.lastKnownLibraryCount = nextFontsRef.length;
        this.syncDocumentFontPins();
        if (this.isHostVisible()) {
          this.syncAndRender(false);
        }
      }
    });

    // Re-render ONLY when an active font referenced by the current document finishes loading
    this.unsubActiveFontLoads = fontRegistry.subscribeActiveFontLoads((loadedCssFamilies) => {
      if (this.destroyed || !this.isHostVisible()) return;
      const docFamilies = fontRegistry.getDocumentCssFamilies(this.document.getData());
      for (const cssName of loadedCssFamilies) {
        if (docFamilies.has(cssName)) {
          this.syncAndRender(false);
          return;
        }
      }
    });

    this.initialized = true;
    this.webglContextLost = false;
    this.fitToScreen();
    this.preloadDocumentAssets();
    this.syncDocumentFontPins();
    this.syncAndRender(false);
    this.emitChange();
  }

  public async recoverRenderer(): Promise<void> {
    if (this.destroyed || !this.hostElement) return;
    const host = this.hostElement;
    this.scene.destroy();
    this.renderer.destroy();
    const app = await this.renderer.init(host, {
      onAfterResize: () => {
        this.cachedHostRect = null;
        this.syncAndRender(false);
      },
      onContextLost: () => {
        this.webglContextLost = true;
        this.emitChange();
      },
      onContextRestored: () => {
        this.webglContextLost = false;
        this.syncAndRender(false);
      },
    });
    this.scene.attachToStage(app.stage);
    this.webglContextLost = false;
    this.preloadDocumentAssets();
    this.syncDocumentFontPins();
    this.syncAndRender(false);
    this.emitChange();
  }

  public destroy(): void {
    this.destroyed = true;
    this.loadGeneration += 1;
    this.cancelPendingAutoSave();
    if (this.cursorEmitRafId !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(this.cursorEmitRafId);
      this.cursorEmitRafId = null;
    }
    if (this.viewportEmitRafId !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(this.viewportEmitRafId);
      this.viewportEmitRafId = null;
    }
    this.unsubFonts?.();
    this.unsubFonts = null;
    this.unsubActiveFontLoads?.();
    this.unsubActiveFontLoads = null;
    fontRegistry.clearPinnedSet(this.fontPinOwnerId);
    this.input.detach();
    this.scene.destroy();
    this.renderer.destroy();
    this.assetManager.destroy();
    clearMaskBufferCache();
    this.listeners.clear();
    this.viewportListeners.clear();
    this.cursorListeners.clear();
    this.hostElement = null;
    this.cachedHostRect = null;
    this.initialized = false;
    this.webglContextLost = false;
  }

  public subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  public getSnapshot = (): EditorEngineSnapshot => {
    return this.snapshotCache;
  };

  public subscribeViewport = (listener: () => void): (() => void) => {
    this.viewportListeners.add(listener);
    return () => {
      this.viewportListeners.delete(listener);
    };
  };

  public getViewportSnapshot = (): ViewportSnapshot => {
    return this.viewportSnapshotCache;
  };

  public subscribeCursor = (listener: () => void): (() => void) => {
    this.cursorListeners.add(listener);
    return () => {
      this.cursorListeners.delete(listener);
    };
  };

  public getCursorDocPoint = (): DocumentPoint | null => {
    return this.cursorDocPoint;
  };

  private buildSnapshot(): EditorEngineSnapshot {
    const labels = this.history.getLabels();
    if (this.cachedDocSnapshot === null || this.cachedDocSnapshotVersion !== this.documentRevision) {
      this.cachedDocSnapshot = this.document.getSnapshotData();
      this.cachedDocSnapshotVersion = this.documentRevision;
    }
    return {
      initialized: this.initialized,
      document: this.cachedDocSnapshot,
      selectedIds: this.selection.getSelectedIds(),
      activeTool: this.tools.getActiveTool(),
      effectiveTool: this.tools.getEffectiveTool(),
      cursor: this.originalImagePreview
        ? this.isPanningNow
          ? 'grabbing'
          : 'grab'
        : this.tools.getCursor(this.isPanningNow),
      viewport: { ...this.viewport },
      zoomPercent: Math.round(this.viewport.scale * 100),
      cursorDocPoint: this.cursorDocPoint ? { ...this.cursorDocPoint } : null,
      brushSettings: { ...this.brushSettings },
      maskEditLayerId: this.maskEditLayerId,
      editingTextLayerId: this.editingTextLayerId,
      selectedCurveNodeId: this.selectedCurveNodeId,
      perspectiveEditLayerId: this.perspectiveBackup?.layerId ?? null,
      canUndo: this.history.canUndo(),
      canRedo: this.history.canRedo(),
      undoLabel: labels.undoLabel,
      redoLabel: labels.redoLabel,
      hasClipboard: this.selection.hasClipboard(),
      dirty: this.dirty,
      cachedTextures: this.assetManager.getStats().cachedTextures,
      originalImagePreview: this.originalImagePreview,
      webglContextLost: this.webglContextLost,
    };
  }

  private emitChange(): void {
    if (this.destroyed) return;
    this.snapshotCache = this.buildSnapshot();
    for (const listener of this.listeners) {
      listener();
    }
  }

  private emitViewportChangeNow(): void {
    if (this.destroyed) return;
    if (this.viewportEmitRafId !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(this.viewportEmitRafId);
      this.viewportEmitRafId = null;
    }
    this.viewportSnapshotCache = {
      viewport: { ...this.viewport },
      zoomPercent: Math.round(this.viewport.scale * 100),
    };
    for (const listener of this.viewportListeners) {
      listener();
    }
  }

  private scheduleViewportEmit(): void {
    if (this.destroyed) return;
    this.viewportSnapshotCache = {
      viewport: { ...this.viewport },
      zoomPercent: Math.round(this.viewport.scale * 100),
    };
    if (this.viewportListeners.size === 0) return;
    if (typeof requestAnimationFrame !== 'function') {
      for (const listener of this.viewportListeners) {
        listener();
      }
      return;
    }
    if (this.viewportEmitRafId !== null) return;
    this.viewportEmitRafId = requestAnimationFrame(() => {
      this.viewportEmitRafId = null;
      if (this.destroyed) return;
      for (const listener of this.viewportListeners) {
        listener();
      }
    });
  }

  private scheduleCursorEmit(): void {
    if (this.destroyed || this.cursorListeners.size === 0) return;
    if (typeof requestAnimationFrame !== 'function') {
      for (const listener of this.cursorListeners) {
        listener();
      }
      return;
    }
    if (this.cursorEmitRafId !== null) return;
    this.cursorEmitRafId = requestAnimationFrame(() => {
      this.cursorEmitRafId = null;
      if (this.destroyed) return;
      for (const listener of this.cursorListeners) {
        listener();
      }
    });
  }

  public loadDocument(data: EditorDocumentData, resetHistory = true): void {
    if (this.destroyed) return;
    this.cancelPendingAutoSave();
    this.firstDirtyAt = null;
    this.lastSaveAt = 0;
    this.loadGeneration += 1;
    this.mutationVersion = 0;
    this.documentRevision += 1;
    clearMaskBufferCache();
    this.document.setData(data);
    const docBrush = this.document.getData().maskBrush;
    this.brushSettings = {
      size: docBrush?.size ?? 42,
      hardness: 0.9,
      opacity: docBrush?.opacity ?? 0,
    };
    this.selection.clear();
    this.editingTextLayerId = null;
    this.selectedCurveNodeId = null;
    this.perspectiveBackup = null;
    this.maskEditLayerId = null;
    this.activeMaskStroke = null;
    this.originalImagePreview = false;
    this.paddingPreviewActive = false;
    if (resetHistory) {
      this.history.clear();
    }
    this.dirty = false;
    this.assetManager.pruneUnused(this.document.getReferencedAssetIds());
    this.preloadDocumentAssets();
    this.syncDocumentFontPins();
    this.computeFitViewport();
    this.syncAndRender(false);
    this.emitViewportChangeNow();
  }

  private preloadDocumentAssets(): void {
    const gen = this.loadGeneration;
    for (const assetId of this.document.getReferencedAssetIds()) {
      const url = this.callbacks.resolveAssetUrl(assetId);
      if (!url) continue;
      void this.assetManager
        .loadTexture(assetId, url)
        .then((entry) => {
          if (this.destroyed || this.loadGeneration !== gen) return;
          const docData = this.document.getData();
          const activeBgAssetId = this.document.getActivePageBackgroundAssetId();
          if (
            activeBgAssetId &&
            activeBgAssetId === assetId &&
            docData.width === 1200 &&
            docData.height === 1800 &&
            (entry.width !== 1200 || entry.height !== 1800)
          ) {
            this.document.setDimensions(entry.width, entry.height);
            this.fitToScreen();
          } else if (
            docData.layers.length === 1 &&
            docData.layers[0].type === 'image' &&
            docData.layers[0].assetId === assetId &&
            docData.layers[0].naturalWidth === 1200 &&
            docData.layers[0].naturalHeight === 1800 &&
            (entry.width !== 1200 || entry.height !== 1800) &&
            docData.width === 1200 &&
            docData.height === 1800
          ) {
            this.document.setDimensions(entry.width, entry.height);
            docData.layers[0].width = entry.width;
            docData.layers[0].height = entry.height;
            docData.layers[0].naturalWidth = entry.width;
            docData.layers[0].naturalHeight = entry.height;
            this.fitToScreen();
          }
          this.syncAndRender(false);
          this.emitChange();
        })
        .catch(() => {
          // Ignore broken asset without blocking editor
        });
    }
  }

  public isDestroyed(): boolean {
    return this.destroyed;
  }

  public getMutationVersion(): number {
    return this.mutationVersion;
  }

  public cancelPendingAutoSave(): void {
    if (this.autoSaveTimer !== null) {
      globalThis.clearTimeout(this.autoSaveTimer);
      this.autoSaveTimer = null;
    }
    this.autoSaveScheduledForAt = null;
  }

  public markClean(savedVersion?: number): void {
    this.lastSaveAt = Date.now();
    if (savedVersion !== undefined && savedVersion !== this.mutationVersion) {
      // Newer edits arrived while the previous save was in flight: keep dirty=true
      // and ensure a follow-up autosave is scheduled if not already queued.
      if (this.dirty && this.autoSaveTimer === null) {
        this.scheduleAutoSave();
      }
      return;
    }
    this.dirty = false;
    this.firstDirtyAt = null;
    this.cancelPendingAutoSave();
    this.emitChange();
  }

  public requestManualSave(): void {
    this.callbacks.onRequestManualSave?.();
  }

  public getPageBackground(): EditorPageBackground | undefined {
    return this.document.getPageBackground();
  }

  /**
   * Returns the active locked page background assetId (Original or Approved Clean).
   */
  public getBasePageAssetId(): string | null {
    const bgAssetId = this.document.getActivePageBackgroundAssetId();
    if (bgAssetId) return bgAssetId;
    const layers = this.document.getData().layers;
    const baseImage = layers.find((l) => l.type === 'image');
    return baseImage && baseImage.type === 'image' ? baseImage.assetId : null;
  }

  /**
   * Non-destructively swaps ONLY the structurally locked page background version
   * ('original' <-> 'clean') by updating the background Sprite texture in place — without
   * rebuilding the PixiJS scene or altering any editable text layers, masks, effects, or selection.
   */
  public async switchPageBackgroundVersion(
    version: PageBackgroundVersion,
    options?: { markDirty?: boolean }
  ): Promise<boolean> {
    if (this.destroyed) return false;
    const gen = this.loadGeneration;
    const bg = this.document.getPageBackground();
    if (!bg) return false;
    const targetAssetId = version === 'clean' ? bg.cleanAssetId : bg.originalAssetId;
    if (!targetAssetId) return false;

    const url = this.callbacks.resolveAssetUrl(targetAssetId);
    if (url) {
      await this.assetManager.loadTexture(targetAssetId, url);
    }
    if (this.destroyed || this.loadGeneration !== gen) return false;

    const changed = this.document.setPageBackgroundVersion(version);
    this.syncAndRender(options?.markDirty ?? changed);
    return true;
  }

  public getOriginalImageAssetId(): string | null {
    const bgOriginal = this.document.getPageBackground()?.originalAssetId;
    if (bgOriginal) return bgOriginal;
    const layers = this.document.getData().layers;
    const baseImage = layers.find((l) => l.type === 'image');
    return baseImage && baseImage.type === 'image' ? baseImage.assetId : null;
  }

  public isOriginalImagePreviewActive(): boolean {
    return this.originalImagePreview;
  }

  /**
   * Temporarily overlays the original artwork above all editor elements, text boxes,
   * selection outlines, grid, and guides without altering any document layers or dirty state.
   */
  public async setOriginalImagePreview(enabled: boolean): Promise<boolean> {
    if (!enabled) {
      if (!this.originalImagePreview) return false;
      this.originalImagePreview = false;
      this.syncAndRender(false);
      return true;
    }

    const originalAssetId = this.getOriginalImageAssetId();
    if (!originalAssetId) return false;

    const url = this.callbacks.resolveAssetUrl(originalAssetId);
    if (url && !this.assetManager.getCached(originalAssetId)) {
      try {
        await this.assetManager.loadTexture(originalAssetId, url);
      } catch {
        // SceneManager will also gracefully handle missing textures
      }
    }

    this.editingTextLayerId = null;
    this.marqueeRect = null;
    this.originalImagePreview = true;
    this.syncAndRender(false);
    return true;
  }

  public toggleOriginalImagePreview(): void {
    void this.setOriginalImagePreview(!this.originalImagePreview);
  }

  public exitOriginalImagePreview(): void {
    void this.setOriginalImagePreview(false);
  }

  public setPaddingPreviewActive(active: boolean): void {
    if (this.paddingPreviewActive === active) return;
    this.paddingPreviewActive = active;
    this.requestRender();
  }

  private scheduleAutoSave(): void {
    if (!this.callbacks.onAutoSave || this.destroyed) return;
    const now = Date.now();
    if (this.firstDirtyAt === null) {
      this.firstDirtyAt = now;
    }

    const { debounceMs, minIntervalMs, maxDirtyWaitMs } = this.autoSaveConfig;
    const debounceTarget = now + debounceMs;
    const minIntervalTarget = this.lastSaveAt > 0 ? this.lastSaveAt + minIntervalMs : 0;
    const maxWaitTarget = this.firstDirtyAt + maxDirtyWaitMs;
    const targetTime = Math.min(Math.max(debounceTarget, minIntervalTarget), maxWaitTarget);

    // If an autosave timer is already scheduled to fire at or before maxWaitTarget and
    // we've hit the max-wait ceiling, do not keep pushing it back.
    if (
      this.autoSaveTimer !== null &&
      this.autoSaveScheduledForAt !== null &&
      targetTime >= maxWaitTarget &&
      this.autoSaveScheduledForAt <= maxWaitTarget
    ) {
      return;
    }

    if (this.autoSaveTimer !== null) {
      globalThis.clearTimeout(this.autoSaveTimer);
    }

    const delayMs = Math.max(0, targetTime - now);
    this.autoSaveScheduledForAt = now + delayMs;
    this.autoSaveTimer = globalThis.setTimeout(() => {
      this.autoSaveTimer = null;
      this.autoSaveScheduledForAt = null;
      if (this.destroyed || !this.dirty) return;
      this.lastSaveAt = Date.now();
      this.firstDirtyAt = null;
      void this.callbacks.onAutoSave?.(this.document.getData());
    }, delayMs);
  }

  private buildOverlayState(): SceneOverlayState {
    return {
      activeTool: this.tools.getEffectiveTool(),
      cursorDocPoint: this.cursorDocPoint,
      brushSize: this.brushSettings.size,
      brushOpacity: this.brushSettings.opacity,
      maskEditLayerId: this.maskEditLayerId,
      activeMaskStroke: this.activeMaskStroke,
      selectedCurveNodeId: this.selectedCurveNodeId,
      drawMode: this.drawMode,
      originalImagePreview: this.originalImagePreview,
      paddingPreviewActive: this.paddingPreviewActive,
    };
  }

  private syncAndRender(markDirty: boolean): void {
    if (this.destroyed) return;
    this.selection.pruneMissing(this.document);
    if (this.editingTextLayerId && !this.document.getLayer(this.editingTextLayerId)) {
      this.editingTextLayerId = null;
    }
    if (
      this.maskEditLayerId &&
      (!this.document.getLayer(this.maskEditLayerId) ||
        this.document.isEffectivelyLocked(this.maskEditLayerId))
    ) {
      this.maskEditLayerId = null;
      this.activeMaskStroke = null;
    }
    if (markDirty) {
      this.mutationVersion += 1;
      this.dirty = true;
      this.scheduleAutoSave();
    }
    this.documentRevision += 1;
    this.scene.syncDocument(
      this.document,
      this.viewport,
      this.selection.getSelectedIds(),
      this.marqueeRect,
      this.buildOverlayState()
    );
    this.renderer.requestRender();
    this.emitChange();
  }

  public requestRender(): void {
    if (this.destroyed) return;
    this.documentRevision += 1;
    this.scene.syncDocument(
      this.document,
      this.viewport,
      this.selection.getSelectedIds(),
      this.marqueeRect,
      this.buildOverlayState()
    );
    this.renderer.requestRender();
    this.emitChange();
  }

  /**
   * Fast-path frame update during active move/rotate/resize/sub-handle pointer drags:
   * updates only the transformed layer(s) and selection overlay without full scene teardown
   * or per-pixel React workspace re-renders.
   */
  public renderTransformDragFrame(): void {
    if (this.destroyed) return;
    const dragInfo = this.transforms.getActiveDragInfo();
    if (!dragInfo) {
      this.requestRender();
      return;
    }
    this.scene.syncTransformDrag(
      this.document,
      this.viewport,
      this.selection.getSelectedIds(),
      dragInfo,
      this.buildOverlayState()
    );
    this.renderer.requestRender();
  }

  public beginPointerInteraction(): void {
    this.pointerInteractionActive = true;
    if (this.hostElement) {
      const rect = this.hostElement.getBoundingClientRect();
      this.cachedHostRect = {
        left: rect.left,
        top: rect.top,
        width: rect.width,
        height: rect.height,
      };
    }
  }

  public endPointerInteraction(): void {
    this.pointerInteractionActive = false;
    this.cachedHostRect = null;
  }

  private getHostRect(): { left: number; top: number; width: number; height: number } | null {
    if (!this.hostElement) return null;
    if (this.pointerInteractionActive && this.cachedHostRect) {
      return this.cachedHostRect;
    }
    const rect = this.hostElement.getBoundingClientRect();
    return {
      left: rect.left,
      top: rect.top,
      width: rect.width,
      height: rect.height,
    };
  }

  public screenToDocument(clientX: number, clientY: number): DocumentPoint {
    const rect = this.getHostRect();
    if (!rect) return { x: 0, y: 0 };
    const localX = clientX - rect.left;
    const localY = clientY - rect.top;
    return {
      x: (localX - this.viewport.x) / this.viewport.scale,
      y: (localY - this.viewport.y) / this.viewport.scale,
    };
  }

  public getViewportScale(): number {
    return this.viewport.scale;
  }

  private computeFitViewport(): void {
    const vpSize = this.renderer.getViewportSize();
    const doc = this.document.getData();
    const padding = 48;
    const availW = Math.max(100, vpSize.width - padding * 2);
    const availH = Math.max(100, vpSize.height - padding * 2);
    const scale = Math.max(0.05, Math.min(2, Math.min(availW / doc.width, availH / doc.height)));
    this.viewport = {
      scale,
      x: Math.round((vpSize.width - doc.width * scale) / 2),
      y: Math.round((vpSize.height - doc.height * scale) / 2),
    };
  }

  // Navigation controls (transient interactions — never mark document dirty or rebuild layer tree)
  public fitToScreen(): void {
    this.computeFitViewport();
    this.scene.syncViewportScaleChange(
      this.document,
      this.viewport,
      this.selection.getSelectedIds(),
      this.marqueeRect,
      this.buildOverlayState()
    );
    this.renderer.requestRender();
    this.emitViewportChangeNow();
  }

  public zoomActualSize(): void {
    const vpSize = this.renderer.getViewportSize();
    const doc = this.document.getData();
    this.viewport = {
      scale: 1,
      x: Math.round((vpSize.width - doc.width) / 2),
      y: Math.round((vpSize.height - doc.height) / 2),
    };
    this.scene.syncViewportScaleChange(
      this.document,
      this.viewport,
      this.selection.getSelectedIds(),
      this.marqueeRect,
      this.buildOverlayState()
    );
    this.renderer.requestRender();
    this.emitViewportChangeNow();
  }

  public centerCanvas(): void {
    const vpSize = this.renderer.getViewportSize();
    const doc = this.document.getData();
    this.viewport = {
      ...this.viewport,
      x: Math.round((vpSize.width - doc.width * this.viewport.scale) / 2),
      y: Math.round((vpSize.height - doc.height * this.viewport.scale) / 2),
    };
    this.scene.applyViewport(this.viewport);
    this.renderer.requestRender();
    this.emitViewportChangeNow();
  }

  public zoomBy(factor: number): void {
    const rect = this.getHostRect();
    if (!rect) return;
    this.zoomAtScreenPoint(rect.left + rect.width / 2, rect.top + rect.height / 2, factor);
  }

  public zoomAtScreenPoint(clientX: number, clientY: number, factor: number): void {
    const rect = this.getHostRect();
    if (!rect) return;
    const sx = clientX - rect.left;
    const sy = clientY - rect.top;

    const docBeforeX = (sx - this.viewport.x) / this.viewport.scale;
    const docBeforeY = (sy - this.viewport.y) / this.viewport.scale;

    const nextScale = Math.max(0.05, Math.min(8, this.viewport.scale * factor));
    this.viewport = {
      scale: nextScale,
      x: sx - docBeforeX * nextScale,
      y: sy - docBeforeY * nextScale,
    };
    this.scene.syncViewportScaleChange(
      this.document,
      this.viewport,
      this.selection.getSelectedIds(),
      this.marqueeRect,
      this.buildOverlayState()
    );
    this.renderer.requestRender();
    this.scheduleViewportEmit();
  }

  public panByScreenDelta(dx: number, dy: number): void {
    if (this.destroyed) return;
    this.viewport = {
      ...this.viewport,
      x: this.viewport.x + dx,
      y: this.viewport.y + dy,
    };
    // Pure GPU transform update — zero layer-tree rebuild, zero overlay redraw, zero main React re-render
    this.scene.applyViewport(this.viewport);
    this.renderer.requestRender();
    this.scheduleViewportEmit();
  }

  // Tool & UI state
  public getEffectiveTool(): EditorToolId {
    return this.tools.getEffectiveTool();
  }

  public setActiveTool(tool: EditorToolId): void {
    const normalizedTool: EditorToolId = tool;
    if (normalizedTool !== 'perspective') {
      this.perspectiveBackup = null;
    }
    if (normalizedTool !== 'curve') {
      this.selectedCurveNodeId = null;
    }
    if (normalizedTool !== 'brush') {
      this.maskEditLayerId = null;
      this.activeMaskStroke = null;
    }

    this.tools.setActiveTool(normalizedTool);

    if (normalizedTool === 'brush') {
      const selected = this.selection.getSelectedIds()[0];
      const layer = selected ? this.document.getLayer(selected) : undefined;
      if (
        !this.maskEditLayerId &&
        layer &&
        this.layers.isMaskCapableLayer(layer) &&
        !this.document.isEffectivelyLocked(layer.id)
      ) {
        this.enterMaskEditMode(layer.id);
        return;
      }
    } else if (normalizedTool === 'perspective') {
      const selected = this.selection.getSelectedIds()[0];
      const layer = selected ? this.document.getLayer(selected) : undefined;
      if (layer && (layer.type === 'text' || layer.type === 'image')) {
        const currentPersp = normalizePerspective(layer.perspective);
        this.perspectiveBackup = {
          layerId: layer.id,
          before: cloneEditorData(currentPersp),
        };
        if (!currentPersp.enabled) {
          this.layers.updateLayerProperties(
            [layer.id],
            { perspective: { ...currentPersp, enabled: true } },
            'Enable Perspective'
          );
          this.syncAndRender(true);
          return;
        }
      }
    } else if (normalizedTool === 'curve') {
      const selected = this.selection.getSelectedIds()[0];
      const layer = selected ? this.document.getLayer(selected) : undefined;
      if (layer && layer.type === 'text') {
        const currentCurve = normalizeCurvedText(layer.curvedText, layer.width, layer.height);
        this.selectedCurveNodeId = currentCurve.nodes?.[0]?.id ?? null;
        if (!currentCurve.enabled) {
          this.layers.updateLayerProperties(
            [layer.id],
            { curvedText: { ...currentCurve, enabled: true } },
            'Enable Curved Text'
          );
          this.syncAndRender(true);
          return;
        }
      }
    }
    this.requestRender();
  }

  public confirmPerspectiveEdit(): void {
    this.perspectiveBackup = null;
    this.tools.setActiveTool('select');
    this.syncAndRender(false);
  }

  public cancelPerspectiveEdit(): void {
    if (this.perspectiveBackup) {
      const { layerId, before } = this.perspectiveBackup;
      this.perspectiveBackup = null;
      const layer = this.document.getLayer(layerId);
      if (layer && (layer.type === 'text' || layer.type === 'image')) {
        this.layers.updateLayerProperties(
          [layerId],
          { perspective: cloneEditorData(before) },
          'Cancel Perspective Edit'
        );
        this.tools.setActiveTool('select');
        this.syncAndRender(true);
        return;
      }
    }
    this.tools.setActiveTool('select');
    this.requestRender();
  }

  public setSpacePanActive(active: boolean): void {
    this.tools.setSpacePanActive(active);
    this.requestRender();
  }

  public isSpacePanActive(): boolean {
    return this.tools.isSpacePanActive();
  }

  public setIsPanning(panning: boolean): void {
    this.isPanningNow = panning;
    this.emitChange();
  }

  public setCursorDocPoint(docPoint: DocumentPoint | null): void {
    if (this.destroyed) return;
    const prev = this.cursorDocPoint;
    this.cursorDocPoint = docPoint;
    const eff = this.tools.getEffectiveTool();

    if (eff === 'brush' && !this.activeMaskStroke) {
      // Lightweight overlay-only cursor ring redraw without full layer-tree sync
      this.scene.updateOverlayOnly(
        this.document,
        this.viewport,
        this.selection.getSelectedIds(),
        this.marqueeRect,
        this.buildOverlayState()
      );
      this.renderer.requestRender();
    }

    // Avoid redundant React reconciliations during active transform/pan drags or sub-pixel hover jitter
    if (this.transforms.isDragging() || this.isPanningNow) {
      return;
    }
    if (
      prev &&
      docPoint &&
      Math.round(prev.x) === Math.round(docPoint.x) &&
      Math.round(prev.y) === Math.round(docPoint.y)
    ) {
      return;
    }
    this.scheduleCursorEmit();
  }

  public updateBrushSettings(patch: Partial<BrushSettings>): void {
    const nextSize =
      patch.size !== undefined && Number.isFinite(patch.size)
        ? Math.max(4, Math.min(300, Math.round(patch.size)))
        : this.brushSettings.size;
    const nextOpacity =
      patch.opacity !== undefined && Number.isFinite(patch.opacity)
        ? Math.max(0, Math.min(1, patch.opacity))
        : this.brushSettings.opacity;
    const nextHardness =
      patch.hardness !== undefined && Number.isFinite(patch.hardness)
        ? Math.max(0, Math.min(1, patch.hardness))
        : this.brushSettings.hardness;

    const changedPersisted =
      nextSize !== this.brushSettings.size ||
      Math.abs(nextOpacity - this.brushSettings.opacity) > 1e-6;

    this.brushSettings = {
      size: nextSize,
      hardness: nextHardness,
      opacity: nextOpacity,
    };
    this.document.updateMaskBrush({ size: nextSize, opacity: nextOpacity });
    if (changedPersisted) {
      this.syncAndRender(true);
    } else {
      this.requestRender();
    }
  }

  // Inline HTML text editing overlay
  public beginInlineTextEdit(layerId: string): void {
    const layer = this.document.getLayer(layerId);
    if (!layer || layer.type !== 'text' || this.document.isEffectivelyLocked(layerId)) return;
    this.editingTextLayerId = layerId;
    this.emitChange();
  }

  public endInlineTextEdit(): void {
    if (!this.editingTextLayerId) return;
    this.editingTextLayerId = null;
    this.emitChange();
  }

  // Integrated Element Mask Editing Mode & Non-Destructive Painting
  public isMaskEditingActive(): boolean {
    if (!this.maskEditLayerId || this.tools.getActiveTool() !== 'brush') return false;
    const layer = this.document.getLayer(this.maskEditLayerId);
    return Boolean(
      layer &&
        this.layers.isMaskCapableLayer(layer) &&
        !this.document.isEffectivelyLocked(this.maskEditLayerId)
    );
  }

  public enterMaskEditMode(
    layerId: string,
    defaultOverrides?: Partial<ElementMaskData>
  ): boolean {
    const layer = this.document.getLayer(layerId);
    if (
      !layer ||
      !this.layers.isMaskCapableLayer(layer) ||
      this.document.isEffectivelyLocked(layerId)
    ) {
      return false;
    }

    const hadMask = Boolean(layer.mask);
    this.layers.ensureElementMask(layerId, defaultOverrides);
    this.maskEditLayerId = layerId;
    this.selection.selectSingle(layerId);
    this.tools.setActiveTool('brush');
    this.syncAndRender(!hadMask);
    return true;
  }

  public exitMaskEditMode(): void {
    this.maskEditLayerId = null;
    this.activeMaskStroke = null;
    if (this.tools.getActiveTool() === 'brush') {
      this.tools.setActiveTool('select');
    }
    this.syncAndRender(false);
  }

  public attachMaskToLayer(
    layerId: string,
    overrides?: Partial<ElementMaskData>
  ): boolean {
    const layer = this.document.getLayer(layerId);
    if (!layer || !this.layers.isMaskCapableLayer(layer) || this.document.isEffectivelyLocked(layerId)) {
      return false;
    }
    const created = createDefaultElementMask(overrides);
    if (this.layers.setElementMask(layerId, created, 'Attach Layer Mask')) {
      this.selection.selectSingle(layerId);
      this.syncAndRender(true);
      return true;
    }
    return false;
  }

  public updateElementMask(
    layerId: string,
    patch: Partial<ElementMaskData>,
    label = 'Update Mask',
    mergeKey?: string
  ): void {
    const layer = this.document.getLayer(layerId);
    if (!layer || !this.layers.isMaskCapableLayer(layer)) return;
    const current = normalizeElementMask(layer.mask) ?? createDefaultElementMask();
    const next: ElementMaskData = { ...current, ...patch };
    if (this.layers.setElementMask(layerId, next, label, mergeKey)) {
      this.syncAndRender(true);
    }
  }

  public toggleElementMaskEnabled(layerId: string): void {
    const layer = this.document.getLayer(layerId);
    if (!layer || !layer.mask) return;
    this.updateElementMask(
      layerId,
      { enabled: !layer.mask.enabled },
      layer.mask.enabled ? 'Disable Mask' : 'Enable Mask'
    );
  }

  public removeElementMask(layerId: string): void {
    if (this.maskEditLayerId === layerId) {
      this.maskEditLayerId = null;
      this.activeMaskStroke = null;
      if (this.tools.getActiveTool() === 'brush') {
        this.tools.setActiveTool('select');
      }
    }
    if (this.layers.removeElementMask(layerId)) {
      this.syncAndRender(true);
    }
  }

  public clearElementMaskStrokes(layerId: string): void {
    if (this.layers.clearElementMaskStrokes(layerId)) {
      this.syncAndRender(true);
    }
  }

  private docPointToOwnerLocalNormalized(
    layer: EditorLayer,
    docPoint: DocumentPoint
  ): { norm: DocumentPoint; ownerW: number; ownerH: number } {
    const ownerW = Math.max(1, layer.width * Math.abs(layer.scaleX));
    const ownerH = Math.max(1, layer.height * Math.abs(layer.scaleY));
    const center = getLayerCenter(layer);
    const unrot = rotatePointAround(docPoint, center, -layer.rotation);
    return {
      norm: {
        x: Math.round(((unrot.x - layer.x) / ownerW) * 10000) / 10000,
        y: Math.round(((unrot.y - layer.y) / ownerH) * 10000) / 10000,
      },
      ownerW,
      ownerH,
    };
  }

  public beginBrushStroke(docPoint: DocumentPoint): boolean {
    if (!this.isMaskEditingActive() || !this.maskEditLayerId) {
      return false;
    }
    const targetLayer = this.document.getLayer(this.maskEditLayerId);
    if (!targetLayer) return false;

    const { norm, ownerW, ownerH } = this.docPointToOwnerLocalNormalized(targetLayer, docPoint);
    this.activeMaskStroke = {
      layerId: targetLayer.id,
      stroke: {
        id: crypto.randomUUID(),
        points: [norm],
        size: this.brushSettings.size,
        hardness: this.brushSettings.hardness,
        opacity: this.brushSettings.opacity,
        refWidth: ownerW,
        refHeight: ownerH,
      },
    };
    this.requestRender();
    return true;
  }

  public appendBrushPoint(docPoint: DocumentPoint): void {
    if (!this.activeMaskStroke) return;
    const targetLayer = this.document.getLayer(this.activeMaskStroke.layerId);
    if (!targetLayer) return;

    const { norm, ownerW, ownerH } = this.docPointToOwnerLocalNormalized(targetLayer, docPoint);
    const pts = this.activeMaskStroke.stroke.points;
    const prev = pts[pts.length - 1];
    const minDist = Math.max(1.5, this.brushSettings.size * 0.12);
    if (
      prev &&
      Math.hypot((norm.x - prev.x) * ownerW, (norm.y - prev.y) * ownerH) < minDist
    ) {
      return;
    }
    pts.push(norm);
    this.requestRender();
  }

  public commitBrushStroke(): void {
    if (!this.activeMaskStroke) return;
    const { layerId, stroke } = this.activeMaskStroke;
    this.activeMaskStroke = null;
    if (this.layers.appendElementMaskStroke(layerId, stroke)) {
      this.syncAndRender(true);
    } else {
      this.requestRender();
    }
  }

  // Hit-testing & Selection
  public hitTestToolHandle(docPoint: DocumentPoint): string | null {
    return this.scene.hitTestToolHandle(
      this.document,
      this.selection.getSelectedIds(),
      docPoint,
      this.viewport.scale,
      this.tools.getEffectiveTool()
    );
  }

  public hitTestHandle(docPoint: DocumentPoint): HandleId | null {
    return this.scene.hitTestSelectionHandle(
      this.document,
      this.selection.getSelectedIds(),
      docPoint,
      this.viewport.scale
    );
  }

  public hitTestLayer(docPoint: DocumentPoint): { id: string; type?: string } | null {
    return this.scene.hitTestLayer(this.document, docPoint);
  }

  public isLayerSelected(layerId: string): boolean {
    return this.selection.isSelected(layerId);
  }

  public getSelectedIds(): string[] {
    return this.selection.getSelectedIds();
  }

  public isPointInsideSelectedGroup(docPoint: DocumentPoint): boolean {
    const selectedIds = this.selection.getSelectedIds();
    if (selectedIds.length !== 1) return false;
    const layer = this.document.getLayer(selectedIds[0]);
    if (!layer || layer.type !== 'group' || this.document.isEffectivelyLocked(layer.id)) {
      return false;
    }
    return pointInLayerOBB(docPoint, layer);
  }

  public selectSingle(layerId: string | null): void {
    const prevMaskEditId = this.maskEditLayerId;
    if (this.editingTextLayerId && this.editingTextLayerId !== layerId) {
      this.editingTextLayerId = null;
    }
    if (this.perspectiveBackup && this.perspectiveBackup.layerId !== layerId) {
      this.perspectiveBackup = null;
    }
    if (this.maskEditLayerId && this.maskEditLayerId !== layerId) {
      this.maskEditLayerId = null;
      this.activeMaskStroke = null;
    }
    this.selectedCurveNodeId = null;
    this.selection.selectSingle(layerId);
    if (layerId) {
      const layer = this.document.getLayer(layerId);
      if (
        layer &&
        this.tools.getActiveTool() === 'brush' &&
        this.layers.isMaskCapableLayer(layer) &&
        !this.document.isEffectivelyLocked(layer.id)
      ) {
        const hadMask = Boolean(layer.mask);
        this.layers.ensureElementMask(layer.id);
        this.maskEditLayerId = layer.id;
        this.syncAndRender(!hadMask);
        return;
      }
      if (layer && layer.type === 'text' && this.tools.getActiveTool() === 'curve') {
        const c = normalizeCurvedText(layer.curvedText, layer.width, layer.height);
        this.selectedCurveNodeId = c.nodes?.[0]?.id ?? null;
      } else if (
        layer &&
        (layer.type === 'text' || layer.type === 'image') &&
        this.tools.getActiveTool() === 'perspective'
      ) {
        this.perspectiveBackup = {
          layerId: layer.id,
          before: cloneEditorData(normalizePerspective(layer.perspective)),
        };
      }
    } else if (this.tools.getActiveTool() === 'brush') {
      this.tools.setActiveTool('select');
    }
    if (prevMaskEditId !== this.maskEditLayerId) {
      this.syncAndRender(false);
      return;
    }
    // Lightweight overlay-only update for ordinary selection clicks (skips full layer-tree sync)
    this.scene.updateOverlayOnly(
      this.document,
      this.viewport,
      this.selection.getSelectedIds(),
      this.marqueeRect,
      this.buildOverlayState()
    );
    this.renderer.requestRender();
    this.emitChange();
  }

  public toggleSelection(layerId: string): void {
    this.selection.toggleSelection(layerId);
    this.scene.updateOverlayOnly(
      this.document,
      this.viewport,
      this.selection.getSelectedIds(),
      this.marqueeRect,
      this.buildOverlayState()
    );
    this.renderer.requestRender();
    this.emitChange();
  }

  public clearSelection(): void {
    const prevMaskEditId = this.maskEditLayerId;
    this.editingTextLayerId = null;
    this.selectedCurveNodeId = null;
    this.perspectiveBackup = null;
    this.maskEditLayerId = null;
    this.activeMaskStroke = null;
    if (this.tools.getActiveTool() === 'brush') {
      this.tools.setActiveTool('select');
    }
    this.selection.clear();
    if (prevMaskEditId !== null) {
      this.syncAndRender(false);
      return;
    }
    this.scene.updateOverlayOnly(
      this.document,
      this.viewport,
      this.selection.getSelectedIds(),
      this.marqueeRect,
      this.buildOverlayState()
    );
    this.renderer.requestRender();
    this.emitChange();
  }

  public selectByMarquee(rect: DocumentBounds, additive: boolean): void {
    const matchedIds: string[] = additive ? this.selection.getSelectedIds() : [];
    for (const layer of this.document.getFlatRenderOrder()) {
      if (layer.type === 'group' || layer.type === 'effect') continue;
      if (!this.document.isEffectivelyVisible(layer.id)) continue;
      if (this.document.isEffectivelyLocked(layer.id)) continue;

      const box = getLayerWorldAABB(layer);
      const intersects =
        box.x <= rect.x + rect.width &&
        box.x + box.width >= rect.x &&
        box.y <= rect.y + rect.height &&
        box.y + box.height >= rect.y;
      if (intersects) {
        matchedIds.push(layer.id);
      }
    }
    this.selection.setSelection(matchedIds);
    this.scene.updateOverlayOnly(
      this.document,
      this.viewport,
      this.selection.getSelectedIds(),
      this.marqueeRect,
      this.buildOverlayState()
    );
    this.renderer.requestRender();
    this.emitChange();
  }

  public setMarqueeRect(
    rect: DocumentBounds | null,
    drawMode: 'marquee' | 'text_draw' = 'marquee'
  ): void {
    this.marqueeRect = rect;
    this.drawMode = rect ? drawMode : null;
    this.scene.updateOverlayOnly(
      this.document,
      this.viewport,
      this.selection.getSelectedIds(),
      this.marqueeRect,
      this.buildOverlayState()
    );
    this.renderer.requestRender();
  }

  // Multi-point Curve Editing Helpers
  public selectCurveNodeByHandle(handle: string): void {
    const match = /^curve-(?:anchor|in|out):(\d+)$/.exec(handle);
    if (!match) return;
    const idx = Number(match[1]);
    const selectedId = this.selection.getSelectedIds()[0];
    const layer = selectedId ? this.document.getLayer(selectedId) : undefined;
    if (!layer || layer.type !== 'text') return;
    const curve = normalizeCurvedText(layer.curvedText, layer.width, layer.height);
    const node = curve.nodes?.[idx];
    if (node) {
      this.selectedCurveNodeId = node.id;
      this.requestRender();
    }
  }

  public setSelectedCurveNodeId(nodeId: string | null): void {
    this.selectedCurveNodeId = nodeId;
    this.requestRender();
  }

  public hasSelectedCurveNode(): boolean {
    const selectedId = this.selection.getSelectedIds()[0];
    const layer = selectedId ? this.document.getLayer(selectedId) : undefined;
    if (!layer || layer.type !== 'text' || !this.selectedCurveNodeId) return false;
    const curve = normalizeCurvedText(layer.curvedText, layer.width, layer.height);
    return Boolean(curve.nodes?.some((n) => n.id === this.selectedCurveNodeId));
  }

  public tryInsertCurvePoint(docPoint: DocumentPoint): boolean {
    const selectedId = this.selection.getSelectedIds()[0];
    const layer = selectedId ? this.document.getLayer(selectedId) : undefined;
    if (!layer || layer.type !== 'text' || this.document.isEffectivelyLocked(layer.id)) return false;

    const curve = normalizeCurvedText(layer.curvedText, layer.width, layer.height);
    const center = getLayerCenter(layer);
    const sx = Math.max(0.05, Math.abs(layer.scaleX));
    const sy = Math.max(0.05, Math.abs(layer.scaleY));
    const unrotated = rotatePointAround(docPoint, center, -layer.rotation);
    const localPoint = {
      x: (unrotated.x - layer.x) / sx,
      y: (unrotated.y - layer.y) / sy,
    };

    const hit = findClosestPointOnCurve(curve, localPoint);
    const thresholdDoc = 14 / Math.max(0.05, this.viewport.scale);
    if (!hit || hit.distance > thresholdDoc) return false;

    const { nextCurve, insertedNodeId } = insertCurveNodeOnSegment(curve, hit.segIndex, hit.t);
    this.selectedCurveNodeId = insertedNodeId;
    this.layers.updateLayerProperties(
      [layer.id],
      { curvedText: { ...nextCurve, enabled: true } },
      'Insert Curve Point'
    );
    this.syncAndRender(true);
    return true;
  }

  public addCurvePointAtMidpoint(): boolean {
    const selectedId = this.selection.getSelectedIds()[0];
    const layer = selectedId ? this.document.getLayer(selectedId) : undefined;
    if (!layer || layer.type !== 'text' || this.document.isEffectivelyLocked(layer.id)) return false;

    const curve = normalizeCurvedText(layer.curvedText, layer.width, layer.height);
    const nodes = curve.nodes ?? [];
    if (nodes.length < 2) return false;
    const selIdx = this.selectedCurveNodeId
      ? nodes.findIndex((n) => n.id === this.selectedCurveNodeId)
      : 0;
    const segIdx = selIdx >= 0 && selIdx < nodes.length - 1 ? selIdx : Math.max(0, nodes.length - 2);
    const { nextCurve, insertedNodeId } = insertCurveNodeOnSegment(curve, segIdx, 0.5);
    this.selectedCurveNodeId = insertedNodeId;
    this.layers.updateLayerProperties(
      [layer.id],
      { curvedText: { ...nextCurve, enabled: true } },
      'Add Curve Point'
    );
    this.syncAndRender(true);
    return true;
  }

  public deleteSelectedCurvePoint(): boolean {
    const selectedId = this.selection.getSelectedIds()[0];
    const layer = selectedId ? this.document.getLayer(selectedId) : undefined;
    if (!layer || layer.type !== 'text' || this.document.isEffectivelyLocked(layer.id)) return false;

    const curve = normalizeCurvedText(layer.curvedText, layer.width, layer.height);
    const nodes = curve.nodes ?? [];
    if (nodes.length <= 2) return true; // Preserves curve layer without deleting whole text object

    const idx = this.selectedCurveNodeId
      ? nodes.findIndex((n) => n.id === this.selectedCurveNodeId)
      : -1;
    if (idx === -1) return false;

    const nextCurve = removeCurveNodeByIndex(curve, idx);
    if (!nextCurve) return false;

    const nextNodes = nextCurve.nodes ?? [];
    this.selectedCurveNodeId = nextNodes[Math.min(idx, nextNodes.length - 1)]?.id ?? null;
    this.layers.updateLayerProperties(
      [layer.id],
      { curvedText: nextCurve },
      'Delete Curve Point'
    );
    this.syncAndRender(true);
    return true;
  }

  public toggleSelectedCurveNodeType(): boolean {
    const selectedId = this.selection.getSelectedIds()[0];
    const layer = selectedId ? this.document.getLayer(selectedId) : undefined;
    if (!layer || layer.type !== 'text' || this.document.isEffectivelyLocked(layer.id)) return false;

    const curve = normalizeCurvedText(layer.curvedText, layer.width, layer.height);
    const nodes = curve.nodes ?? [];
    const idx = this.selectedCurveNodeId
      ? nodes.findIndex((n) => n.id === this.selectedCurveNodeId)
      : 0;
    if (idx < 0 || idx >= nodes.length) return false;

    const nextCurve = toggleCurveNodePointType(curve, idx);
    this.layers.updateLayerProperties(
      [layer.id],
      { curvedText: nextCurve },
      'Toggle Curve Point Mode'
    );
    this.syncAndRender(true);
    return true;
  }

  // Interactive transforms
  public beginSubHandleDrag(layerId: string, handle: string, docPoint: DocumentPoint): boolean {
    return this.transforms.beginSubHandleDrag(layerId, handle, docPoint);
  }

  public beginMove(docPoint: DocumentPoint): boolean {
    return this.transforms.beginMove(this.selection.getSelectedIds(), docPoint);
  }

  public beginResize(layerId: string, handle: string, docPoint: DocumentPoint): boolean {
    return this.transforms.beginResize(layerId, handle as HandleId, docPoint);
  }

  public beginRotate(layerId: string, docPoint: DocumentPoint): boolean {
    return this.transforms.beginRotate(layerId, docPoint);
  }

  public updateTransformDrag(docPoint: DocumentPoint, shiftKey: boolean): void {
    this.transforms.updateDrag(docPoint, { shiftKey });
  }

  public commitTransformDrag(): void {
    if (this.transforms.commitDrag()) {
      this.syncAndRender(true);
    } else {
      this.syncAndRender(false);
    }
  }

  public isTransforming(): boolean {
    return this.transforms.isDragging();
  }

  public nudgeSelection(dx: number, dy: number): void {
    if (this.transforms.nudgeLayers(this.selection.getSelectedIds(), dx, dy)) {
      this.syncAndRender(true);
    }
  }

  public setLayerNumericTransform(
    layerId: string,
    patch: Partial<{
      x: number;
      y: number;
      width: number;
      height: number;
      rotation: number;
      scaleX: number;
      scaleY: number;
    }>
  ): void {
    if (this.transforms.setNumericTransform(layerId, patch)) {
      this.syncAndRender(true);
    }
  }

  // Layer creation & manipulation
  public async addUploadedImageLayer(params: {
    assetId: string;
    fileName: string;
    dropPoint?: DocumentPoint;
  }): Promise<void> {
    const url = this.callbacks.resolveAssetUrl(params.assetId);
    if (!url) return;
    const loaded = await this.assetManager.loadTexture(params.assetId, url);
    const layer = this.layers.createImageLayer({
      assetId: params.assetId,
      fileName: params.fileName,
      naturalWidth: loaded.width,
      naturalHeight: loaded.height,
      x: params.dropPoint ? Math.round(params.dropPoint.x - loaded.width / 2) : undefined,
      y: params.dropPoint ? Math.round(params.dropPoint.y - loaded.height / 2) : undefined,
    });
    this.selection.selectSingle(layer.id);
    this.syncAndRender(true);
  }

  public createTextRect(rect: DocumentBounds): void {
    const layer = this.layers.createTextLayer({
      x: rect.x,
      y: rect.y,
      width: rect.width,
      height: rect.height,
    });
    this.selection.selectSingle(layer.id);
    this.editingTextLayerId = layer.id;
    this.syncDocumentFontPins();
    this.syncAndRender(true);
  }

  public createTextAt(docPoint: DocumentPoint): void {
    const layer = this.layers.createTextLayer({
      x: Math.round(docPoint.x - 140),
      y: Math.round(docPoint.y - 48),
    });
    this.selection.selectSingle(layer.id);
    this.editingTextLayerId = layer.id;
    this.syncDocumentFontPins();
    this.syncAndRender(true);
  }

  public addTextLayer(): void {
    const layer = this.layers.createTextLayer();
    this.selection.selectSingle(layer.id);
    this.editingTextLayerId = layer.id;
    this.syncDocumentFontPins();
    this.syncAndRender(true);
  }

  public addEffectLayer(effectType: EffectType = 'brightness'): void {
    const layer = this.layers.createEffectLayer(effectType);
    this.selection.selectSingle(layer.id);
    this.syncAndRender(true);
  }

  private resolveMaskTargetLayer(): EditorLayer | null {
    const selectedId = this.selection.getSelectedIds()[0];
    const selectedLayer = selectedId ? this.document.getLayer(selectedId) : undefined;
    if (
      selectedLayer &&
      this.layers.isMaskCapableLayer(selectedLayer) &&
      !this.document.isEffectivelyLocked(selectedLayer.id)
    ) {
      return selectedLayer;
    }
    const candidates = [...this.document.getFlatRenderOrder()].reverse();
    return (
      candidates.find(
        (l) => this.layers.isMaskCapableLayer(l) && !this.document.isEffectivelyLocked(l.id)
      ) ?? null
    );
  }

  public addMaskLayer(): void {
    const owner = this.resolveMaskTargetLayer();
    if (!owner) return;
    this.enterMaskEditMode(owner.id, { shape: 'brush', baseFill: 'white' });
  }

  public createGroupFromSelection(): void {
    const group = this.layers.createGroup(this.selection.getSelectedIds());
    this.selection.selectSingle(group.id);
    this.syncAndRender(true);
  }

  public updateLayerProperties(
    layerIds: string[],
    patch: Record<string, unknown>,
    label?: string,
    mergeKey?: string
  ): void {
    this.layers.updateLayerProperties(layerIds, patch, label, mergeKey);
    if (
      'fontFamily' in patch ||
      'fontVariantId' in patch ||
      'fontWeight' in patch ||
      'italic' in patch
    ) {
      this.syncDocumentFontPins();
    }
    this.syncAndRender(true);
  }

  public toggleLayerVisibility(layerId: string): void {
    this.layers.toggleVisibility(layerId);
    this.syncAndRender(true);
  }

  public toggleLayerLock(layerId: string): void {
    this.layers.toggleLock(layerId);
    this.syncAndRender(true);
  }

  public toggleGroupExpanded(layerId: string): void {
    this.layers.toggleGroupExpanded(layerId);
    this.syncAndRender(false);
  }

  public renameLayer(layerId: string, name: string): void {
    this.layers.renameLayer(layerId, name);
    this.syncAndRender(true);
  }

  public moveLayerStep(layerId: string, direction: 'up' | 'down'): void {
    this.layers.moveLayerStep(layerId, direction);
    this.syncAndRender(true);
  }

  public moveLayerToPlacement(
    layerId: string,
    targetParentId: string | null,
    targetIndex?: number
  ): void {
    this.layers.moveLayerToPlacement(layerId, targetParentId, targetIndex);
    this.syncAndRender(true);
  }

  public duplicateSelection(): void {
    const created = this.layers.duplicateLayers(this.selection.getSelectedIds());
    if (created.length > 0) {
      this.selection.setSelection(created.map((c) => c.id));
      this.syncDocumentFontPins();
      this.syncAndRender(true);
    }
  }

  public duplicateLayer(layerId: string): void {
    const created = this.layers.duplicateLayers([layerId]);
    if (created.length > 0) {
      this.selection.setSelection(created.map((c) => c.id));
      this.syncDocumentFontPins();
      this.syncAndRender(true);
    }
  }

  public deleteSelection(): void {
    const ids = this.selection.getSelectedIds();
    if (ids.length === 0) return;
    this.layers.deleteLayers(ids);
    this.assetManager.pruneUnused(this.document.getReferencedAssetIds());
    this.syncDocumentFontPins();
    this.syncAndRender(true);
  }

  public deleteLayer(layerId: string): void {
    this.layers.deleteLayers([layerId]);
    this.assetManager.pruneUnused(this.document.getReferencedAssetIds());
    this.syncDocumentFontPins();
    this.syncAndRender(true);
  }

  public copySelection(): void {
    const count = this.selection.copySelection(this.document);
    if (count > 0) {
      this.emitChange();
    }
  }

  public pasteClipboard(): void {
    const items = this.selection.getClipboard();
    if (items.length === 0) return;

    const toInsert: EditorLayer[] = items.map((item, idx) => {
      const cloned = cloneEditorData(item);
      cloned.id = crypto.randomUUID();
      cloned.parentId = null;
      cloned.name = `${item.name} (Paste)`;
      cloned.locked = false;
      cloned.order = this.document.getChildren(null).length + idx;
      if (cloned.type !== 'group' && cloned.type !== 'effect') {
        cloned.x += 28;
        cloned.y += 28;
      }
      return cloned;
    });

    this.history.execute(this.document, new AddLayersCommand(toInsert, 'Paste Layer'));
    this.selection.setSelection(toInsert.map((l) => l.id));
    this.syncDocumentFontPins();
    this.syncAndRender(true);
  }

  // Guides, Grid & Canvas settings
  public addGuideAt(orientation: 'horizontal' | 'vertical', position: number): void {
    this.document.addGuide({
      id: crypto.randomUUID(),
      orientation,
      position: Math.round(position),
    });
    this.syncAndRender(true);
  }

  public removeGuide(guideId: string): void {
    this.document.removeGuide(guideId);
    this.syncAndRender(true);
  }

  public clearGuides(): void {
    this.document.clearGuides();
    this.syncAndRender(true);
  }

  public updateGrid(patch: Partial<EditorGridSettings>): void {
    this.document.updateGrid(patch);
    this.syncAndRender(true);
  }

  public updateViewportSettings(patch: Partial<EditorViewportSettings>): void {
    this.document.updateViewportSettings(patch);
    this.syncAndRender(true);
  }

  public resizeCanvas(width: number, height: number): void {
    this.document.setDimensions(width, height);
    this.syncAndRender(true);
  }

  // Undo / Redo
  public undo(): void {
    const undone = this.history.undo(this.document);
    if (undone) {
      this.syncDocumentFontPins();
      this.syncAndRender(true);
    }
  }

  public redo(): void {
    const redone = this.history.redo(this.document);
    if (redone) {
      this.syncDocumentFontPins();
      this.syncAndRender(true);
    }
  }

  // File drop & Export
  public onFilesDropped(files: File[], docPoint: DocumentPoint): void {
    const imageFiles = files.filter(
      (f) =>
        ['image/png', 'image/jpeg', 'image/jpg', 'image/webp'].includes(f.type.toLowerCase()) ||
        /\.(png|jpe?g|webp)$/i.test(f.name)
    );
    if (imageFiles.length === 0) return;
    void this.callbacks.onImportImageFiles?.(imageFiles, docPoint);
  }

  public async exportFlattenedBlob(
    mimeType: 'image/png' | 'image/jpeg' | 'image/webp' = 'image/png',
    options?: {
      quality?: number;
      targetWidth?: number;
      targetHeight?: number;
      transparentBackground?: boolean;
      backgroundColor?: string;
    }
  ): Promise<Blob> {
    const doc = this.document.getData();
    await fontRegistry.ensureDocumentFontsLoaded(doc, this.fontPinOwnerId);
    const allowTransparent = mimeType !== 'image/jpeg' && Boolean(options?.transparentBackground);
    this.scene.syncDocument(
      this.document,
      { x: 0, y: 0, scale: 1 },
      [],
      null,
      undefined,
      true,
      {
        transparentBackground: allowTransparent,
        backgroundColor: options?.backgroundColor,
      }
    );
    this.renderer.renderImmediate();
    const target = this.scene.getExportTarget();
    const blob = await this.renderer.exportContainerToBlob(target, doc.width, doc.height, mimeType, {
      quality: options?.quality,
      targetWidth: options?.targetWidth,
      targetHeight: options?.targetHeight,
      backgroundColor: options?.backgroundColor,
    });
    this.syncAndRender(false);
    return blob;
  }
}
