import type {
  EditorLayer,
  EffectLayer,
  EffectType,
  ElementMaskData,
  GroupLayer,
  ImageLayer,
  LayerMaskStroke,
  TextLayer,
} from '../../../shared/types/editor.ts';
import {
  DEFAULT_TEXT_PADDING_BOTTOM,
  DEFAULT_TEXT_PADDING_LEFT,
  DEFAULT_TEXT_PADDING_RIGHT,
  DEFAULT_TEXT_PADDING_TOP,
} from '../../../shared/utils/textBoxPadding.ts';
import { cloneEditorData, type EditorDocument } from './EditorDocument.ts';
import {
  AddLayersCommand,
  DeleteLayersCommand,
  GroupLayersCommand,
  ReorderLayersCommand,
  UpdateLayerPropsCommand,
  type HistoryManager,
  type LayerOrderPlacement,
} from './HistoryManager.ts';
import { createDefaultElementMask, normalizeElementMask } from './MaskRenderer.ts';
import {
  createDefaultCurvedText,
  createDefaultMotionBlur,
  createDefaultPerspective,
  normalizeTextLayer,
} from './RichTextRenderer.ts';

export function isMaskCapableLayer(
  layer: EditorLayer | undefined | null
): layer is ImageLayer | TextLayer | GroupLayer {
  return Boolean(
    layer && (layer.type === 'image' || layer.type === 'text' || layer.type === 'group')
  );
}

export class LayerManager {
  private readonly doc: EditorDocument;
  private readonly history: HistoryManager;

  constructor(doc: EditorDocument, history: HistoryManager) {
    this.doc = doc;
    this.history = history;
  }

  private getNextOrder(parentId: string | null): number {
    const siblings = this.doc.getChildren(parentId);
    if (siblings.length === 0) return 0;
    return Math.max(...siblings.map((s) => s.order)) + 1;
  }

  public createImageLayer(params: {
    assetId: string;
    fileName: string;
    naturalWidth: number;
    naturalHeight: number;
    x?: number;
    y?: number;
    width?: number;
    height?: number;
    name?: string;
    parentId?: string | null;
  }): ImageLayer {
    const parentId = params.parentId ?? null;
    const width = params.width ?? params.naturalWidth;
    const height = params.height ?? params.naturalHeight;
    const layer: ImageLayer = {
      id: crypto.randomUUID(),
      name: params.name ?? params.fileName,
      type: 'image',
      parentId,
      order: this.getNextOrder(parentId),
      visible: true,
      locked: false,
      opacity: 1,
      x: params.x ?? Math.max(0, Math.round((this.doc.getData().width - width) / 2)),
      y: params.y ?? Math.max(0, Math.round((this.doc.getData().height - height) / 2)),
      width,
      height,
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
      blendMode: 'normal',
      assetId: params.assetId,
      fileName: params.fileName,
      naturalWidth: params.naturalWidth,
      naturalHeight: params.naturalHeight,
      tint: '#FFFFFF',
      flipX: false,
      flipY: false,
      motionBlur: createDefaultMotionBlur(),
      perspective: createDefaultPerspective(),
    };

    this.history.execute(this.doc, new AddLayersCommand([layer], 'Add Image Layer'));
    return layer;
  }

  public createTextLayer(params?: {
    x?: number;
    y?: number;
    width?: number;
    height?: number;
    text?: string;
    fontFamily?: string;
    parentId?: string | null;
  }): TextLayer {
    const parentId = params?.parentId ?? null;
    const docData = this.doc.getData();
    const width = Math.max(24, Math.round(params?.width ?? 280));
    const height = Math.max(24, Math.round(params?.height ?? 104));
    const layer = normalizeTextLayer({
      id: crypto.randomUUID(),
      name: `Text ${this.doc.getData().layers.filter((l) => l.type === 'text').length + 1}`,
      type: 'text',
      parentId,
      order: this.getNextOrder(parentId),
      visible: true,
      locked: false,
      opacity: 1,
      x: params?.x !== undefined ? Math.round(params.x) : Math.round((docData.width - width) / 2),
      y: params?.y !== undefined ? Math.round(params.y) : Math.round((docData.height - height) / 2),
      width,
      height,
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
      blendMode: 'normal',
      text: params?.text ?? 'Dialogue text',
      fontFamily: params?.fontFamily ?? 'DM Sans',
      fontSize: 32,
      fontWeight: '400',
      italic: false,
      underline: false,
      color: '#111827',
      align: 'center',
      lineHeight: 1.25,
      letterSpacing: 0,
      paddingTop: DEFAULT_TEXT_PADDING_TOP,
      paddingBottom: DEFAULT_TEXT_PADDING_BOTTOM,
      paddingLeft: DEFAULT_TEXT_PADDING_LEFT,
      paddingRight: DEFAULT_TEXT_PADDING_RIGHT,
      wordWrap: true,
      orientation: 'horizontal',
      fillMode: 'solid',
      curvedText: createDefaultCurvedText(width, height),
    });

    this.history.execute(this.doc, new AddLayersCommand([layer], 'Add Text Layer'));
    return layer;
  }

  public createEffectLayer(effectType: EffectType = 'brightness', parentId: string | null = null): EffectLayer {
    const docData = this.doc.getData();
    const defaultIntensity =
      effectType === 'blur'
        ? 4
        : effectType === 'grayscale' || effectType === 'invert'
          ? 100
          : effectType === 'motion_blur'
            ? 65
            : 20;
    const layer: EffectLayer = {
      id: crypto.randomUUID(),
      name: `Effect: ${effectType.replace('_', ' ')}`,
      type: 'effect',
      parentId,
      order: this.getNextOrder(parentId),
      visible: true,
      locked: false,
      opacity: 1,
      x: 0,
      y: 0,
      width: docData.width,
      height: docData.height,
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
      blendMode: 'normal',
      effectType,
      intensity: defaultIntensity,
      angle: effectType === 'motion_blur' ? 0 : undefined,
      distance: effectType === 'motion_blur' ? 24 : undefined,
      direction: effectType === 'motion_blur' ? 'bidirectional' : undefined,
      horizontalBlur: effectType === 'motion_blur' ? 0 : undefined,
      verticalBlur: effectType === 'motion_blur' ? 0 : undefined,
    };

    this.history.execute(this.doc, new AddLayersCommand([layer], 'Add Effect Layer'));
    return layer;
  }

  public isMaskCapableLayer(layer: EditorLayer | undefined): boolean {
    return Boolean(
      layer && (layer.type === 'image' || layer.type === 'text' || layer.type === 'group')
    );
  }

  public setElementMask(
    layerId: string,
    mask: ElementMaskData | undefined,
    label = 'Update Element Mask',
    mergeKey?: string
  ): boolean {
    const layer = this.doc.getLayer(layerId);
    if (!this.isMaskCapableLayer(layer) || this.doc.isEffectivelyLocked(layerId)) {
      return false;
    }
    const prevMask = cloneEditorData(layer!.mask);
    const nextMask = mask ? normalizeElementMask(mask) : undefined;
    this.history.execute(
      this.doc,
      new UpdateLayerPropsCommand(
        [layerId],
        { [layerId]: { mask: prevMask } },
        { mask: nextMask },
        label,
        mergeKey
      )
    );
    return true;
  }

  public ensureElementMask(
    layerId: string,
    overrides?: Partial<ElementMaskData>,
    label = 'Attach Layer Mask'
  ): ElementMaskData | null {
    const layer = this.doc.getLayer(layerId);
    if (!this.isMaskCapableLayer(layer) || this.doc.isEffectivelyLocked(layerId)) {
      return null;
    }
    if (layer!.mask) {
      return normalizeElementMask(layer!.mask) ?? null;
    }
    const created = createDefaultElementMask(overrides);
    this.setElementMask(layerId, created, label);
    return created;
  }

  public appendElementMaskStroke(layerId: string, stroke: LayerMaskStroke): boolean {
    const layer = this.doc.getLayer(layerId);
    if (!this.isMaskCapableLayer(layer) || this.doc.isEffectivelyLocked(layerId)) {
      return false;
    }
    const prevMask = cloneEditorData(layer!.mask);
    const baseMask = normalizeElementMask(layer!.mask) ?? createDefaultElementMask();
    const nextMask: ElementMaskData = {
      ...baseMask,
      enabled: true,
      strokes: [...baseMask.strokes, cloneEditorData(stroke)],
    };
    this.history.execute(
      this.doc,
      new UpdateLayerPropsCommand(
        [layerId],
        { [layerId]: { mask: prevMask } },
        { mask: nextMask },
        'Mask Brush Stroke'
      )
    );
    return true;
  }

  public clearElementMaskStrokes(layerId: string): boolean {
    const layer = this.doc.getLayer(layerId);
    if (!this.isMaskCapableLayer(layer) || !layer?.mask || this.doc.isEffectivelyLocked(layerId)) {
      return false;
    }
    const prevMask = cloneEditorData(layer.mask);
    if ((prevMask?.strokes?.length ?? 0) === 0) return false;
    const nextMask: ElementMaskData = {
      ...normalizeElementMask(layer.mask)!,
      strokes: [],
    };
    this.history.execute(
      this.doc,
      new UpdateLayerPropsCommand(
        [layerId],
        { [layerId]: { mask: prevMask } },
        { mask: nextMask },
        'Clear Mask Strokes'
      )
    );
    return true;
  }

  public removeElementMask(layerId: string): boolean {
    const layer = this.doc.getLayer(layerId);
    if (!this.isMaskCapableLayer(layer) || !layer?.mask || this.doc.isEffectivelyLocked(layerId)) {
      return false;
    }
    return this.setElementMask(layerId, undefined, 'Remove Layer Mask');
  }

  public createGroup(selectedLayerIds: string[] = []): GroupLayer {
    const validIds = selectedLayerIds.filter((id) => Boolean(this.doc.getLayer(id)));
    const first = validIds.length > 0 ? this.doc.getLayer(validIds[0]) : undefined;
    const parentId = first?.parentId ?? null;

    const docData = this.doc.getData();
    const group: GroupLayer = {
      id: crypto.randomUUID(),
      name: `Group ${docData.layers.filter((l) => l.type === 'group').length + 1}`,
      type: 'group',
      parentId,
      order: this.getNextOrder(parentId),
      visible: true,
      locked: false,
      opacity: 1,
      x: Math.round(docData.width * 0.25),
      y: Math.round(docData.height * 0.25),
      width: 160,
      height: 120,
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
      blendMode: 'normal',
      expanded: true,
      padding: 0,
      motionBlur: createDefaultMotionBlur(),
    };

    if (validIds.length === 0) {
      this.history.execute(this.doc, new AddLayersCommand([group], 'Add Group'));
    } else {
      const before: LayerOrderPlacement[] = validIds
        .map((id) => this.doc.getLayer(id))
        .filter((l): l is EditorLayer => Boolean(l))
        .map((l) => ({ layerId: l.id, parentId: l.parentId, order: l.order }));
      this.history.execute(this.doc, new GroupLayersCommand(group, validIds, before));
    }

    return (this.doc.getLayer(group.id) as GroupLayer | undefined) ?? group;
  }

  public updateLayerProperties(
    layerIds: string[],
    patch: Record<string, unknown>,
    label = 'Update Layer',
    mergeKey?: string
  ): void {
    const beforeMap: Record<string, Record<string, unknown>> = {};
    const patchKeys = Object.keys(patch);
    for (const id of layerIds) {
      const layer = this.doc.getLayer(id) as Record<string, unknown> | undefined;
      if (!layer) continue;
      const snap: Record<string, unknown> = {};
      for (const k of patchKeys) {
        snap[k] = cloneEditorData(layer[k]);
      }
      beforeMap[id] = snap;
    }

    if (Object.keys(beforeMap).length === 0) return;
    this.history.execute(
      this.doc,
      new UpdateLayerPropsCommand(layerIds, beforeMap, patch, label, mergeKey)
    );
  }

  public toggleVisibility(layerId: string): void {
    const layer = this.doc.getLayer(layerId);
    if (!layer) return;
    this.updateLayerProperties([layerId], { visible: !layer.visible }, 'Toggle Visibility');
  }

  public toggleLock(layerId: string): void {
    const layer = this.doc.getLayer(layerId);
    if (!layer) return;
    this.updateLayerProperties([layerId], { locked: !layer.locked }, 'Toggle Lock');
  }

  public toggleGroupExpanded(layerId: string): void {
    const layer = this.doc.getLayer(layerId);
    if (!layer || layer.type !== 'group') return;
    layer.expanded = !layer.expanded;
  }

  public renameLayer(layerId: string, name: string): void {
    const trimmed = name.trim();
    if (!trimmed) return;
    this.updateLayerProperties([layerId], { name: trimmed }, 'Rename Layer');
  }

  public moveLayerStep(layerId: string, direction: 'up' | 'down'): void {
    const target = this.doc.getLayer(layerId);
    if (!target) return;
    const siblings = this.doc.getChildren(target.parentId);
    const index = siblings.findIndex((s) => s.id === layerId);
    if (index === -1) return;

    // Note: higher order renders on top ("up" in panel = +1 order)
    const swapIdx = direction === 'up' ? index + 1 : index - 1;
    if (swapIdx < 0 || swapIdx >= siblings.length) return;

    const before: LayerOrderPlacement[] = siblings.map((s) => ({
      layerId: s.id,
      parentId: s.parentId,
      order: s.order,
    }));
    const reordered = [...siblings];
    const [moved] = reordered.splice(index, 1);
    reordered.splice(swapIdx, 0, moved);

    const after: LayerOrderPlacement[] = reordered.map((s, idx) => ({
      layerId: s.id,
      parentId: s.parentId,
      order: idx,
    }));

    this.history.execute(this.doc, new ReorderLayersCommand(before, after, 'Reorder Layer'));
  }

  public moveLayerToPlacement(
    layerId: string,
    targetParentId: string | null,
    targetIndexInParent?: number
  ): void {
    const target = this.doc.getLayer(layerId);
    if (!target) return;
    if (targetParentId === layerId) return;
    if (targetParentId && this.doc.getDescendantIds(layerId).includes(targetParentId)) return;

    const allLayers = this.doc.getData().layers;
    const before: LayerOrderPlacement[] = allLayers.map((l) => ({
      layerId: l.id,
      parentId: l.parentId,
      order: l.order,
    }));

    const destSiblings = this.doc
      .getChildren(targetParentId)
      .filter((l) => l.id !== layerId);
    const insertIdx =
      targetIndexInParent !== undefined
        ? Math.max(0, Math.min(destSiblings.length, targetIndexInParent))
        : destSiblings.length;

    const clonedTarget = { ...target, parentId: targetParentId };
    destSiblings.splice(insertIdx, 0, clonedTarget);

    const after: LayerOrderPlacement[] = before.map((p) => {
      if (p.layerId === layerId) {
        return { layerId, parentId: targetParentId, order: insertIdx };
      }
      const idxInDest = destSiblings.findIndex((s) => s.id === p.layerId);
      if (idxInDest !== -1) {
        return { layerId: p.layerId, parentId: targetParentId, order: idxInDest };
      }
      return p;
    });

    this.history.execute(this.doc, new ReorderLayersCommand(before, after, 'Move Layer'));
  }

  public duplicateLayers(layerIds: string[], offset = 24): EditorLayer[] {
    const created: EditorLayer[] = [];

    const cloneRecursive = (src: EditorLayer, nextParentId: string | null, orderOverride?: number) => {
      const cloned = cloneEditorData(src);
      cloned.id = crypto.randomUUID();
      cloned.parentId = nextParentId;
      cloned.name = `${src.name} (Copy)`;
      cloned.locked = false;
      cloned.order = orderOverride ?? this.getNextOrder(nextParentId) + created.length;
      if (cloned.type !== 'group' && cloned.type !== 'effect') {
        cloned.x += offset;
        cloned.y += offset;
      }
      created.push(cloned);

      if (src.type === 'group') {
        const children = this.doc.getChildren(src.id);
        children.forEach((child, idx) => {
          cloneRecursive(child, cloned.id, idx);
        });
      }
    };

    for (const id of layerIds) {
      const layer = this.doc.getLayer(id);
      if (!layer) continue;
      cloneRecursive(layer, layer.parentId);
    }

    if (created.length > 0) {
      this.history.execute(this.doc, new AddLayersCommand(created, 'Duplicate Layer'));
    }

    return created.filter((c) => !created.some((p) => p.id === c.parentId));
  }

  public deleteLayers(layerIds: string[]): void {
    const deletable = layerIds.filter((id) => {
      const l = this.doc.getLayer(id);
      return Boolean(l && !this.doc.isEffectivelyLocked(id));
    });
    if (deletable.length === 0) return;
    this.history.execute(this.doc, new DeleteLayersCommand(deletable, 'Delete Layer'));
  }
}
