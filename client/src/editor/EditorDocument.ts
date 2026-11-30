import type {
  EditorDocumentData,
  EditorGridSettings,
  EditorGuide,
  EditorLayer,
  EditorMaskBrushSettings,
  EditorPageBackground,
  EditorViewportSettings,
  MaskLayer,
  PageBackgroundVersion,
} from '../../../shared/types/editor.ts';
import {
  convertLegacyMaskLayerToElementMask,
  normalizeElementMask,
} from './MaskRenderer.ts';
import {
  normalizeMotionBlur,
  normalizePerspective,
  normalizeTextLayer,
} from './RichTextRenderer.ts';

export interface DocumentPoint {
  x: number;
  y: number;
}

export interface DocumentBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export function cloneEditorData<T>(value: T): T {
  if (value === undefined || value === null || typeof value !== 'object') {
    return value;
  }
  return JSON.parse(JSON.stringify(value)) as T;
}

export function createEmptyDocument(width = 1200, height = 1800): EditorDocumentData {
  return {
    version: 1,
    width,
    height,
    layers: [],
    guides: [],
    grid: {
      enabled: false,
      size: 32,
      snap: false,
    },
    viewport: {
      showRulers: true,
      showGuides: true,
      snapToGuides: true,
      backgroundColor: '#0B0D11',
    },
    maskBrush: {
      size: 42,
      opacity: 0,
    },
  };
}

export function normalizeLayerOrders(layers: EditorLayer[]): void {
  const byParent = new Map<string | null, EditorLayer[]>();
  for (const layer of layers) {
    const key = layer.parentId ?? null;
    const list = byParent.get(key) ?? [];
    list.push(layer);
    byParent.set(key, list);
  }
  for (const list of byParent.values()) {
    list.sort((a, b) => a.order - b.order);
    list.forEach((item, index) => {
      item.order = index;
    });
  }
}

export function getLayerCenter(layer: EditorLayer): DocumentPoint {
  const w = layer.width * Math.abs(layer.scaleX);
  const h = layer.height * Math.abs(layer.scaleY);
  return {
    x: layer.x + w / 2,
    y: layer.y + h / 2,
  };
}

export function rotatePointAround(
  point: DocumentPoint,
  origin: DocumentPoint,
  angleDeg: number
): DocumentPoint {
  if (angleDeg === 0) return { ...point };
  const rad = (angleDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const dx = point.x - origin.x;
  const dy = point.y - origin.y;
  return {
    x: origin.x + dx * cos - dy * sin,
    y: origin.y + dx * sin + dy * cos,
  };
}

export function getLayerCorners(layer: EditorLayer): [DocumentPoint, DocumentPoint, DocumentPoint, DocumentPoint] {
  const w = layer.width * Math.abs(layer.scaleX);
  const h = layer.height * Math.abs(layer.scaleY);
  const center = { x: layer.x + w / 2, y: layer.y + h / 2 };
  const corners: [DocumentPoint, DocumentPoint, DocumentPoint, DocumentPoint] = [
    { x: layer.x, y: layer.y },
    { x: layer.x + w, y: layer.y },
    { x: layer.x + w, y: layer.y + h },
    { x: layer.x, y: layer.y + h },
  ];
  return corners.map((pt) => rotatePointAround(pt, center, layer.rotation)) as [
    DocumentPoint,
    DocumentPoint,
    DocumentPoint,
    DocumentPoint,
  ];
}

export function getLayerWorldAABB(layer: EditorLayer): DocumentBounds {
  const corners = getLayerCorners(layer);
  const xs = corners.map((c) => c.x);
  const ys = corners.map((c) => c.y);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  return {
    x: minX,
    y: minY,
    width: Math.max(1, maxX - minX),
    height: Math.max(1, maxY - minY),
  };
}

export function pointInLayerOBB(point: DocumentPoint, layer: EditorLayer): boolean {
  const w = layer.width * Math.abs(layer.scaleX);
  const h = layer.height * Math.abs(layer.scaleY);
  const center = { x: layer.x + w / 2, y: layer.y + h / 2 };
  const local = rotatePointAround(point, center, -layer.rotation);
  return local.x >= layer.x && local.x <= layer.x + w && local.y >= layer.y && local.y <= layer.y + h;
}

export class EditorDocument {
  private data: EditorDocumentData;

  constructor(initial?: EditorDocumentData) {
    this.data = initial ? cloneEditorData(initial) : createEmptyDocument();
    this.normalizeMaskBrush();
    this.normalizeLayersInPlace();
    normalizeLayerOrders(this.data.layers);
    this.recomputeAllGroupBounds();
  }

  private normalizeMaskBrush(): void {
    const raw = this.data.maskBrush;
    const size =
      raw && Number.isFinite(Number(raw.size))
        ? Math.max(4, Math.min(300, Math.round(Number(raw.size))))
        : 42;
    const opacity =
      raw && Number.isFinite(Number(raw.opacity))
        ? Math.max(0, Math.min(1, Number(raw.opacity)))
        : 0;
    this.data.maskBrush = { size, opacity };
  }

  private normalizeLayersInPlace(): void {
    const legacyMasks: MaskLayer[] = [];
    const normalized: EditorLayer[] = [];

    for (const layer of this.data.layers) {
      if (layer.type === 'mask') {
        legacyMasks.push(layer);
        continue;
      }
      if (layer.type === 'text') {
        const next = normalizeTextLayer(layer);
        next.mask = normalizeElementMask(layer.mask);
        normalized.push(next);
        continue;
      }
      if (layer.type === 'image') {
        normalized.push({
          ...layer,
          motionBlur: normalizeMotionBlur(layer.motionBlur),
          perspective: normalizePerspective(layer.perspective),
          mask: normalizeElementMask(layer.mask),
        });
        continue;
      }
      if (layer.type === 'group') {
        normalized.push({
          ...layer,
          padding: layer.padding ?? 0,
          motionBlur: normalizeMotionBlur(layer.motionBlur),
          rotation: 0,
          scaleX: 1,
          scaleY: 1,
          mask: normalizeElementMask(layer.mask),
        });
        continue;
      }
      if (layer.type === 'effect' && layer.effectType === 'motion_blur') {
        normalized.push({
          ...layer,
          horizontalBlur: layer.horizontalBlur ?? 0,
          verticalBlur: layer.verticalBlur ?? 0,
        });
        continue;
      }
      normalized.push(layer);
    }

    // Migrate any legacy standalone MaskLayer records into their owner layers' ElementMaskData
    for (const maskLayer of legacyMasks) {
      const targetIds =
        maskLayer.targetLayerIds && maskLayer.targetLayerIds.length > 0
          ? new Set(maskLayer.targetLayerIds)
          : null;

      const candidateOwners = normalized.filter((candidate) => {
        if (candidate.type !== 'image' && candidate.type !== 'text' && candidate.type !== 'group') {
          return false;
        }
        if (targetIds) {
          return targetIds.has(candidate.id);
        }
        return (candidate.parentId ?? null) === (maskLayer.parentId ?? null);
      });

      for (const owner of candidateOwners) {
        if (!owner.mask) {
          owner.mask = convertLegacyMaskLayerToElementMask(maskLayer, owner);
        }
      }
    }

    this.data.layers = normalized;
  }

  public getData(): EditorDocumentData {
    return this.data;
  }

  /**
   * Returns a shallow structural-sharing snapshot for React store subscribers.
   * Commands replace modified layer objects by reference so React sees changes
   * without cloning the entire document on every interaction frame.
   */
  public getSnapshotData(): EditorDocumentData {
    return {
      ...this.data,
      pageBackground: this.data.pageBackground ? { ...this.data.pageBackground } : undefined,
      layers: [...this.data.layers],
      guides: [...this.data.guides],
      grid: { ...this.data.grid },
      viewport: { ...this.data.viewport },
      maskBrush: { ...(this.data.maskBrush ?? { size: 42, opacity: 0 }) },
    };
  }

  public getPageBackground(): EditorPageBackground | undefined {
    return this.data.pageBackground;
  }

  public getActivePageBackgroundAssetId(): string | null {
    const bg = this.data.pageBackground;
    if (!bg) return null;
    if (bg.activeVersion === 'clean' && bg.cleanAssetId) {
      return bg.cleanAssetId;
    }
    return bg.originalAssetId ?? null;
  }

  public setPageBackgroundVersion(version: PageBackgroundVersion): boolean {
    const bg = this.data.pageBackground;
    if (!bg) return false;
    if (version === 'clean' && !bg.cleanAssetId) return false;
    if (bg.activeVersion === version) return false;
    this.data.pageBackground = {
      ...bg,
      activeVersion: version,
    };
    return true;
  }

  public cloneData(): EditorDocumentData {
    return cloneEditorData(this.data);
  }

  public setData(next: EditorDocumentData): void {
    this.data = cloneEditorData(next);
    this.normalizeMaskBrush();
    this.normalizeLayersInPlace();
    normalizeLayerOrders(this.data.layers);
    this.recomputeAllGroupBounds();
  }

  public recomputeAllGroupBounds(): void {
    const depthCache = new Map<string, number>();
    const getDepth = (layerId: string, seen = new Set<string>()): number => {
      const cached = depthCache.get(layerId);
      if (cached !== undefined) return cached;
      const layer = this.getLayer(layerId);
      if (!layer || !layer.parentId || seen.has(layerId)) {
        depthCache.set(layerId, 0);
        return 0;
      }
      seen.add(layerId);
      const d = 1 + getDepth(layer.parentId, seen);
      depthCache.set(layerId, d);
      return d;
    };

    const groups = this.data.layers
      .filter((l): l is Extract<EditorLayer, { type: 'group' }> => l.type === 'group')
      .sort((a, b) => getDepth(b.id) - getDepth(a.id));

    for (const group of groups) {
      const children = this.getChildren(group.id).filter((c) => c.type !== 'effect');
      const pad = Math.max(0, group.padding ?? 0);
      group.rotation = 0;
      group.scaleX = 1;
      group.scaleY = 1;

      if (children.length === 0) {
        group.width = Math.max(48, group.width || 120);
        group.height = Math.max(48, group.height || 80);
        continue;
      }

      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;

      for (const child of children) {
        const box = getLayerWorldAABB(child);
        minX = Math.min(minX, box.x);
        minY = Math.min(minY, box.y);
        maxX = Math.max(maxX, box.x + box.width);
        maxY = Math.max(maxY, box.y + box.height);
      }

      if (Number.isFinite(minX)) {
        group.x = Math.round((minX - pad) * 10) / 10;
        group.y = Math.round((minY - pad) * 10) / 10;
        group.width = Math.round(Math.max(8, maxX - minX + pad * 2) * 10) / 10;
        group.height = Math.round(Math.max(8, maxY - minY + pad * 2) * 10) / 10;
      }
    }
  }

  public serialize(): string {
    return JSON.stringify(this.data);
  }

  public static deserialize(json: string): EditorDocument {
    const parsed = JSON.parse(json) as EditorDocumentData;
    return new EditorDocument(parsed);
  }

  public getLayer(layerId: string): EditorLayer | undefined {
    return this.data.layers.find((l) => l.id === layerId);
  }

  public getChildren(parentId: string | null): EditorLayer[] {
    return this.data.layers
      .filter((l) => (l.parentId ?? null) === parentId)
      .sort((a, b) => a.order - b.order);
  }

  public getDescendantIds(parentId: string): string[] {
    const ids: string[] = [];
    const visit = (pid: string) => {
      for (const child of this.getChildren(pid)) {
        ids.push(child.id);
        if (child.type === 'group') {
          visit(child.id);
        }
      }
    };
    visit(parentId);
    return ids;
  }

  /**
   * Returns layers in bottom-to-top render order (lowest z-index first).
   */
  public getFlatRenderOrder(): EditorLayer[] {
    const out: EditorLayer[] = [];
    const visit = (parentId: string | null) => {
      const children = this.getChildren(parentId);
      for (const child of children) {
        out.push(child);
        if (child.type === 'group') {
          visit(child.id);
        }
      }
    };
    visit(null);
    return out;
  }

  /**
   * Returns layers in top-to-bottom UI tree order (highest z-index first).
   */
  public getFlatPanelOrder(): Array<{ layer: EditorLayer; depth: number }> {
    const out: Array<{ layer: EditorLayer; depth: number }> = [];
    const visit = (parentId: string | null, depth: number) => {
      const children = [...this.getChildren(parentId)].reverse();
      for (const child of children) {
        out.push({ layer: child, depth });
        if (child.type === 'group' && child.expanded) {
          visit(child.id, depth + 1);
        }
      }
    };
    visit(null, 0);
    return out;
  }

  public isEffectivelyVisible(layerId: string): boolean {
    let curr = this.getLayer(layerId);
    while (curr) {
      if (!curr.visible) return false;
      curr = curr.parentId ? this.getLayer(curr.parentId) : undefined;
    }
    return true;
  }

  public isEffectivelyLocked(layerId: string): boolean {
    let curr = this.getLayer(layerId);
    while (curr) {
      if (curr.locked) return true;
      curr = curr.parentId ? this.getLayer(curr.parentId) : undefined;
    }
    return false;
  }

  public getReferencedAssetIds(): Set<string> {
    const set = new Set<string>();
    const activeBgAssetId = this.getActivePageBackgroundAssetId();
    if (activeBgAssetId) {
      set.add(activeBgAssetId);
    }
    for (const layer of this.data.layers) {
      if (layer.type === 'image' && layer.assetId) {
        set.add(layer.assetId);
      } else if (
        layer.type === 'text' &&
        layer.pattern?.sourceType === 'asset' &&
        layer.pattern.assetId
      ) {
        set.add(layer.pattern.assetId);
      }
    }
    return set;
  }

  public getCombinedBounds(layerIds: string[]): DocumentBounds | null {
    const targets = layerIds
      .map((id) => this.getLayer(id))
      .filter((l): l is EditorLayer => Boolean(l));
    if (targets.length === 0) return null;

    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;

    for (const layer of targets) {
      const box = getLayerWorldAABB(layer);
      minX = Math.min(minX, box.x);
      minY = Math.min(minY, box.y);
      maxX = Math.max(maxX, box.x + box.width);
      maxY = Math.max(maxY, box.y + box.height);
    }

    if (!Number.isFinite(minX)) return null;
    return {
      x: minX,
      y: minY,
      width: Math.max(1, maxX - minX),
      height: Math.max(1, maxY - minY),
    };
  }

  public setDimensions(width: number, height: number): void {
    this.data.width = Math.max(1, Math.round(width));
    this.data.height = Math.max(1, Math.round(height));
  }

  public updateGrid(patch: Partial<EditorGridSettings>): void {
    this.data.grid = { ...this.data.grid, ...patch };
  }

  public updateViewportSettings(patch: Partial<EditorViewportSettings>): void {
    this.data.viewport = { ...this.data.viewport, ...patch };
  }

  public addGuide(guide: EditorGuide): void {
    this.data.guides.push(guide);
  }

  public removeGuide(guideId: string): void {
    this.data.guides = this.data.guides.filter((g) => g.id !== guideId);
  }

  public clearGuides(): void {
    this.data.guides = [];
  }

  public updateMaskBrush(patch: Partial<EditorMaskBrushSettings>): void {
    const current = this.data.maskBrush ?? { size: 42, opacity: 0 };
    const size =
      patch.size !== undefined && Number.isFinite(patch.size)
        ? Math.max(4, Math.min(300, Math.round(patch.size)))
        : current.size;
    const opacity =
      patch.opacity !== undefined && Number.isFinite(patch.opacity)
        ? Math.max(0, Math.min(1, patch.opacity))
        : current.opacity;
    this.data.maskBrush = { size, opacity };
  }
}
