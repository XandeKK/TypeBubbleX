import type { EditorLayer } from '../../../shared/types/editor.ts';
import { cloneEditorData, normalizeLayerOrders, type EditorDocument } from './EditorDocument.ts';

export interface EditorCommand {
  readonly id: string;
  readonly label: string;
  readonly mergeKey?: string;
  execute(doc: EditorDocument): void;
  undo(doc: EditorDocument): void;
  canMerge?(next: EditorCommand): boolean;
  mergeWith?(next: EditorCommand): void;
}

export class AddLayersCommand implements EditorCommand {
  public readonly id: string;
  public readonly label: string;
  private readonly layersToAdd: EditorLayer[];

  constructor(layersToAdd: EditorLayer[], label = 'Add Layer') {
    this.id = crypto.randomUUID();
    this.label = label;
    this.layersToAdd = cloneEditorData(layersToAdd);
  }

  public execute(doc: EditorDocument): void {
    const data = doc.getData();
    for (const layer of this.layersToAdd) {
      if (!data.layers.some((l) => l.id === layer.id)) {
        data.layers.push(cloneEditorData(layer));
      }
    }
    normalizeLayerOrders(data.layers);
  }

  public undo(doc: EditorDocument): void {
    const removeIds = new Set(this.layersToAdd.map((l) => l.id));
    const data = doc.getData();
    data.layers = data.layers.filter((l) => !removeIds.has(l.id));
    normalizeLayerOrders(data.layers);
  }
}

export class DeleteLayersCommand implements EditorCommand {
  public readonly id: string;
  public readonly label: string;
  private readonly targetIds: Set<string>;
  private snapshotRemoved: Array<{ layer: EditorLayer; arrayIndex: number }> = [];

  constructor(layerIds: string[], label = 'Delete Layer') {
    this.id = crypto.randomUUID();
    this.label = label;
    this.targetIds = new Set(layerIds);
  }

  public execute(doc: EditorDocument): void {
    const data = doc.getData();
    const expanded = new Set<string>(this.targetIds);
    for (const id of this.targetIds) {
      for (const childId of doc.getDescendantIds(id)) {
        expanded.add(childId);
      }
    }

    this.snapshotRemoved = [];
    data.layers.forEach((layer, idx) => {
      if (expanded.has(layer.id)) {
        this.snapshotRemoved.push({ layer: cloneEditorData(layer), arrayIndex: idx });
      }
    });

    data.layers = data.layers.filter((l) => !expanded.has(l.id));
    normalizeLayerOrders(data.layers);
  }

  public undo(doc: EditorDocument): void {
    const data = doc.getData();
    const sorted = [...this.snapshotRemoved].sort((a, b) => a.arrayIndex - b.arrayIndex);
    for (const item of sorted) {
      if (!data.layers.some((l) => l.id === item.layer.id)) {
        const idx = Math.min(item.arrayIndex, data.layers.length);
        data.layers.splice(idx, 0, cloneEditorData(item.layer));
      }
    }
    normalizeLayerOrders(data.layers);
  }
}

export interface LayerTransformSnapshot {
  layerId: string;
  before: {
    x: number;
    y: number;
    width: number;
    height: number;
    rotation: number;
    scaleX: number;
    scaleY: number;
  };
  after: {
    x: number;
    y: number;
    width: number;
    height: number;
    rotation: number;
    scaleX: number;
    scaleY: number;
  };
}

export const GEOMETRIC_PATCH_KEYS = new Set([
  'x',
  'y',
  'width',
  'height',
  'rotation',
  'scaleX',
  'scaleY',
  'padding',
  'perspective',
  'parentId',
  'visible',
]);

export function doesPatchAffectBounds(patch: Record<string, unknown>): boolean {
  for (const key of Object.keys(patch)) {
    if (GEOMETRIC_PATCH_KEYS.has(key)) return true;
  }
  return false;
}

export class TransformLayersCommand implements EditorCommand {
  public readonly id: string;
  public readonly label: string;
  public readonly mergeKey?: string;
  public readonly affectsBounds = true;
  private transforms: LayerTransformSnapshot[];

  constructor(transforms: LayerTransformSnapshot[], label = 'Transform', mergeKey?: string) {
    this.id = crypto.randomUUID();
    this.label = label;
    this.mergeKey = mergeKey;
    this.transforms = cloneEditorData(transforms);
  }

  public execute(doc: EditorDocument): void {
    const layers = doc.getData().layers;
    for (const item of this.transforms) {
      const idx = layers.findIndex((l) => l.id === item.layerId);
      if (idx === -1) continue;
      layers[idx] = { ...layers[idx], ...item.after };
    }
  }

  public undo(doc: EditorDocument): void {
    const layers = doc.getData().layers;
    for (const item of this.transforms) {
      const idx = layers.findIndex((l) => l.id === item.layerId);
      if (idx === -1) continue;
      layers[idx] = { ...layers[idx], ...item.before };
    }
  }

  public canMerge(next: EditorCommand): boolean {
    return (
      Boolean(this.mergeKey) &&
      next instanceof TransformLayersCommand &&
      next.mergeKey === this.mergeKey
    );
  }

  public mergeWith(next: EditorCommand): void {
    if (!(next instanceof TransformLayersCommand)) return;
    const nextMap = new Map(next.transforms.map((t) => [t.layerId, t]));
    for (const item of this.transforms) {
      const updated = nextMap.get(item.layerId);
      if (updated) {
        item.after = cloneEditorData(updated.after);
      }
    }
  }
}

function clonePropsRecord<T extends Record<string, unknown>>(record: T): T {
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(record)) {
    out[key] = cloneEditorData(record[key]);
  }
  return out as T;
}

export class UpdateLayerPropsCommand implements EditorCommand {
  public readonly id: string;
  public readonly label: string;
  public readonly mergeKey?: string;
  public readonly affectsBounds: boolean;
  private readonly layerIds: string[];
  private readonly beforeMap: Record<string, Record<string, unknown>>;
  private afterPatch: Record<string, unknown>;

  constructor(
    layerIds: string[],
    beforeMap: Record<string, Record<string, unknown>>,
    afterPatch: Record<string, unknown>,
    label = 'Update Properties',
    mergeKey?: string
  ) {
    this.id = crypto.randomUUID();
    this.label = label;
    this.mergeKey = mergeKey;
    this.layerIds = [...layerIds];
    const clonedBefore: Record<string, Record<string, unknown>> = {};
    for (const key of Object.keys(beforeMap)) {
      clonedBefore[key] = clonePropsRecord(beforeMap[key]);
    }
    this.beforeMap = clonedBefore;
    this.afterPatch = clonePropsRecord(afterPatch);
    this.affectsBounds = doesPatchAffectBounds(this.afterPatch);
  }

  public execute(doc: EditorDocument): void {
    const layers = doc.getData().layers;
    for (const id of this.layerIds) {
      const idx = layers.findIndex((l) => l.id === id);
      if (idx === -1) continue;
      layers[idx] = { ...layers[idx], ...clonePropsRecord(this.afterPatch) } as EditorLayer;
    }
  }

  public undo(doc: EditorDocument): void {
    const layers = doc.getData().layers;
    for (const id of this.layerIds) {
      const idx = layers.findIndex((l) => l.id === id);
      const before = this.beforeMap[id];
      if (idx === -1 || !before) continue;
      layers[idx] = { ...layers[idx], ...clonePropsRecord(before) } as EditorLayer;
    }
  }

  public canMerge(next: EditorCommand): boolean {
    return (
      Boolean(this.mergeKey) &&
      next instanceof UpdateLayerPropsCommand &&
      next.mergeKey === this.mergeKey
    );
  }

  public mergeWith(next: EditorCommand): void {
    if (!(next instanceof UpdateLayerPropsCommand)) return;
    this.afterPatch = { ...this.afterPatch, ...clonePropsRecord(next.afterPatch) };
  }
}

export interface LayerOrderPlacement {
  layerId: string;
  parentId: string | null;
  order: number;
}

export class ReorderLayersCommand implements EditorCommand {
  public readonly id: string;
  public readonly label: string;
  private readonly before: LayerOrderPlacement[];
  private readonly after: LayerOrderPlacement[];

  constructor(
    before: LayerOrderPlacement[],
    after: LayerOrderPlacement[],
    label = 'Reorder Layers'
  ) {
    this.id = crypto.randomUUID();
    this.label = label;
    this.before = cloneEditorData(before);
    this.after = cloneEditorData(after);
  }

  public execute(doc: EditorDocument): void {
    const map = new Map(this.after.map((p) => [p.layerId, p]));
    const data = doc.getData();
    data.layers = data.layers.map((layer) => {
      const placement = map.get(layer.id);
      if (!placement) return layer;
      return { ...layer, parentId: placement.parentId, order: placement.order };
    });
    normalizeLayerOrders(data.layers);
  }

  public undo(doc: EditorDocument): void {
    const map = new Map(this.before.map((p) => [p.layerId, p]));
    const data = doc.getData();
    data.layers = data.layers.map((layer) => {
      const placement = map.get(layer.id);
      if (!placement) return layer;
      return { ...layer, parentId: placement.parentId, order: placement.order };
    });
    normalizeLayerOrders(data.layers);
  }
}

export class GroupLayersCommand implements EditorCommand {
  public readonly id: string;
  public readonly label: string;
  private readonly groupLayer: EditorLayer;
  private readonly childBefore: LayerOrderPlacement[];
  private readonly childIds: string[];

  constructor(groupLayer: EditorLayer, childIds: string[], childBefore: LayerOrderPlacement[]) {
    this.id = crypto.randomUUID();
    this.label = 'Group Layers';
    this.groupLayer = cloneEditorData(groupLayer);
    this.childIds = [...childIds];
    this.childBefore = cloneEditorData(childBefore);
  }

  public execute(doc: EditorDocument): void {
    const data = doc.getData();
    if (!data.layers.some((l) => l.id === this.groupLayer.id)) {
      data.layers.push(cloneEditorData(this.groupLayer));
    }
    this.childIds.forEach((cid, idx) => {
      const layerIdx = data.layers.findIndex((l) => l.id === cid);
      if (layerIdx !== -1) {
        data.layers[layerIdx] = {
          ...data.layers[layerIdx],
          parentId: this.groupLayer.id,
          order: idx,
        };
      }
    });
    normalizeLayerOrders(data.layers);
  }

  public undo(doc: EditorDocument): void {
    const data = doc.getData();
    const map = new Map(this.childBefore.map((c) => [c.layerId, c]));
    for (const cid of this.childIds) {
      const layerIdx = data.layers.findIndex((l) => l.id === cid);
      const prev = map.get(cid);
      if (layerIdx !== -1 && prev) {
        data.layers[layerIdx] = {
          ...data.layers[layerIdx],
          parentId: prev.parentId,
          order: prev.order,
        };
      }
    }
    data.layers = data.layers.filter((l) => l.id !== this.groupLayer.id);
    normalizeLayerOrders(data.layers);
  }
}

function doesCommandAffectBounds(command: EditorCommand): boolean {
  if (command instanceof UpdateLayerPropsCommand) {
    return command.affectsBounds;
  }
  return true;
}

/**
 * Command-based undo/redo history manager. Operates on EditorDocument commands
 * rather than PixiJS scene snapshots.
 */
export class HistoryManager {
  private undoStack: EditorCommand[] = [];
  private redoStack: EditorCommand[] = [];
  private readonly maxEntries: number;
  private lastPushedAt = 0;
  private readonly mergeWindowMs = 2000;

  constructor(maxEntries = 120) {
    this.maxEntries = maxEntries;
  }

  public execute(doc: EditorDocument, command: EditorCommand): void {
    command.execute(doc);
    if (doesCommandAffectBounds(command)) {
      doc.recomputeAllGroupBounds();
    }
    const now = Date.now();
    const top = this.undoStack[this.undoStack.length - 1];

    if (
      top &&
      now - this.lastPushedAt < this.mergeWindowMs &&
      top.canMerge &&
      top.mergeWith &&
      top.canMerge(command)
    ) {
      top.mergeWith(command);
    } else {
      this.undoStack.push(command);
      if (this.undoStack.length > this.maxEntries) {
        this.undoStack.shift();
      }
    }

    this.lastPushedAt = now;
    this.redoStack = [];
  }

  public pushExecuted(command: EditorCommand): void {
    this.undoStack.push(command);
    if (this.undoStack.length > this.maxEntries) {
      this.undoStack.shift();
    }
    this.lastPushedAt = Date.now();
    this.redoStack = [];
  }

  public undo(doc: EditorDocument): EditorCommand | null {
    const command = this.undoStack.pop();
    if (!command) return null;
    command.undo(doc);
    if (doesCommandAffectBounds(command)) {
      doc.recomputeAllGroupBounds();
    }
    this.redoStack.push(command);
    return command;
  }

  public redo(doc: EditorDocument): EditorCommand | null {
    const command = this.redoStack.pop();
    if (!command) return null;
    command.execute(doc);
    if (doesCommandAffectBounds(command)) {
      doc.recomputeAllGroupBounds();
    }
    this.undoStack.push(command);
    return command;
  }

  public canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  public canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  public getLabels(): { undoLabel: string | null; redoLabel: string | null } {
    return {
      undoLabel: this.undoStack[this.undoStack.length - 1]?.label ?? null,
      redoLabel: this.redoStack[this.redoStack.length - 1]?.label ?? null,
    };
  }

  public clear(): void {
    this.undoStack = [];
    this.redoStack = [];
  }
}
