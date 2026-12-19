import type {
  CurvedTextConfig,
  EditorLayer,
  PerspectiveConfig,
} from '../../../shared/types/editor.ts';
import {
  cloneEditorData,
  getLayerCenter,
  rotatePointAround,
  type DocumentPoint,
  type EditorDocument,
} from './EditorDocument.ts';
import {
  TransformLayersCommand,
  UpdateLayerPropsCommand,
  type HistoryManager,
  type LayerTransformSnapshot,
} from './HistoryManager.ts';
import {
  normalizeCurvedText,
  normalizePerspective,
} from './RichTextRenderer.ts';
import type { HandleId } from './SceneManager.ts';

type TransformSnapshotItem = LayerTransformSnapshot['before'];

interface SubHandleSession {
  kind: 'perspective' | 'curve';
  curvePart?: 'anchor' | 'in' | 'out';
  layerId: string;
  index: number;
  startDocPoint: DocumentPoint;
  beforeLayer: EditorLayer;
}

interface ActiveDragSession {
  mode: 'move' | 'resize' | 'rotate';
  handle?: HandleId;
  targetGroupId?: string;
  groupBefore?: TransformSnapshotItem;
  startDocPoint: DocumentPoint;
  snapshots: Array<{ layerId: string; before: TransformSnapshotItem }>;
  pivotCenter?: DocumentPoint;
  startAngleRad?: number;
}

function round1(v: number): number {
  return Math.round(v * 10) / 10;
}

export class TransformManager {
  private readonly doc: EditorDocument;
  private readonly history: HistoryManager;
  private session: ActiveDragSession | null = null;
  private subSession: SubHandleSession | null = null;

  constructor(doc: EditorDocument, history: HistoryManager) {
    this.doc = doc;
    this.history = history;
  }

  public getActiveDragInfo(): {
    mode: 'move' | 'resize' | 'rotate' | 'subhandle';
    layerIds: string[];
  } | null {
    if (this.subSession) {
      return { mode: 'subhandle', layerIds: [this.subSession.layerId] };
    }
    if (this.session) {
      const ids = this.session.snapshots.map((s) => s.layerId);
      if (this.session.targetGroupId && !ids.includes(this.session.targetGroupId)) {
        ids.push(this.session.targetGroupId);
      }
      return { mode: this.session.mode, layerIds: ids };
    }
    return null;
  }

  private captureSnapshot(layer: EditorLayer): TransformSnapshotItem {
    return {
      x: layer.x,
      y: layer.y,
      width: layer.width,
      height: layer.height,
      rotation: layer.rotation,
      scaleX: layer.scaleX,
      scaleY: layer.scaleY,
    };
  }

  private expandSelectableIds(layerIds: string[]): string[] {
    const out = new Set<string>();
    for (const id of layerIds) {
      const layer = this.doc.getLayer(id);
      if (!layer || this.doc.isEffectivelyLocked(id)) continue;
      if (layer.type === 'group') {
        for (const cid of this.doc.getDescendantIds(id)) {
          const child = this.doc.getLayer(cid);
          if (child && child.type !== 'group' && child.type !== 'effect' && !this.doc.isEffectivelyLocked(cid)) {
            out.add(cid);
          }
        }
      } else {
        out.add(id);
      }
    }
    return Array.from(out);
  }

  public beginSubHandleDrag(
    layerId: string,
    handleId: string,
    startDocPoint: DocumentPoint
  ): boolean {
    const layer = this.doc.getLayer(layerId);
    if (!layer || this.doc.isEffectivelyLocked(layerId)) return false;

    const perspMatch = /^perspective:([0-3])$/.exec(handleId);
    if (perspMatch) {
      if (layer.type !== 'text' && layer.type !== 'image') return false;
      layer.perspective = normalizePerspective(layer.perspective);
      this.subSession = {
        kind: 'perspective',
        layerId,
        index: Number(perspMatch[1]),
        startDocPoint,
        beforeLayer: cloneEditorData(layer),
      };
      return true;
    }

    const curveMatch = /^curve-(anchor|in|out):(\d+)$/.exec(handleId);
    if (curveMatch) {
      if (layer.type !== 'text') return false;
      layer.curvedText = normalizeCurvedText(layer.curvedText, layer.width, layer.height);
      const index = Number(curveMatch[2]);
      if (index < 0 || index >= (layer.curvedText.nodes?.length ?? 0)) return false;
      this.subSession = {
        kind: 'curve',
        curvePart: curveMatch[1] as 'anchor' | 'in' | 'out',
        layerId,
        index,
        startDocPoint,
        beforeLayer: cloneEditorData(layer),
      };
      return true;
    }

    const legacyCurveMatch = /^curve:([0-3])$/.exec(handleId);
    if (legacyCurveMatch && layer.type === 'text') {
      layer.curvedText = normalizeCurvedText(layer.curvedText, layer.width, layer.height);
      const rawIdx = Number(legacyCurveMatch[1]);
      const nodes = layer.curvedText.nodes!;
      const mapping: Array<{ part: 'anchor' | 'in' | 'out'; index: number }> = [
        { part: 'anchor', index: 0 },
        { part: 'out', index: 0 },
        { part: 'in', index: nodes.length - 1 },
        { part: 'anchor', index: nodes.length - 1 },
      ];
      const mapped = mapping[rawIdx];
      this.subSession = {
        kind: 'curve',
        curvePart: mapped.part,
        layerId,
        index: mapped.index,
        startDocPoint,
        beforeLayer: cloneEditorData(layer),
      };
      return true;
    }

    return false;
  }

  public beginMove(layerIds: string[], startDocPoint: DocumentPoint): boolean {
    const targetIds = this.expandSelectableIds(layerIds);
    if (targetIds.length === 0) return false;

    this.session = {
      mode: 'move',
      startDocPoint,
      snapshots: targetIds.map((id) => ({
        layerId: id,
        before: this.captureSnapshot(this.doc.getLayer(id)!),
      })),
    };
    return true;
  }

  public beginResize(layerId: string, handle: HandleId, startDocPoint: DocumentPoint): boolean {
    const layer = this.doc.getLayer(layerId);
    if (!layer || layer.type === 'effect' || this.doc.isEffectivelyLocked(layerId)) return false;

    if (layer.type === 'group') {
      const targetIds = this.expandSelectableIds([layerId]);
      if (targetIds.length === 0) return false;
      this.session = {
        mode: 'resize',
        handle,
        targetGroupId: layerId,
        groupBefore: this.captureSnapshot(layer),
        startDocPoint,
        snapshots: targetIds.map((id) => ({
          layerId: id,
          before: this.captureSnapshot(this.doc.getLayer(id)!),
        })),
      };
      return true;
    }

    this.session = {
      mode: 'resize',
      handle,
      startDocPoint,
      snapshots: [
        {
          layerId,
          before: this.captureSnapshot(layer),
        },
      ],
    };
    return true;
  }

  public beginRotate(layerId: string, startDocPoint: DocumentPoint): boolean {
    const layer = this.doc.getLayer(layerId);
    if (!layer || layer.type === 'effect' || this.doc.isEffectivelyLocked(layerId)) return false;

    const center = getLayerCenter(layer);
    const startAngleRad = Math.atan2(startDocPoint.y - center.y, startDocPoint.x - center.x);

    if (layer.type === 'group') {
      const targetIds = this.expandSelectableIds([layerId]);
      if (targetIds.length === 0) return false;
      this.session = {
        mode: 'rotate',
        handle: 'rotate',
        targetGroupId: layerId,
        groupBefore: this.captureSnapshot(layer),
        startDocPoint,
        pivotCenter: center,
        startAngleRad,
        snapshots: targetIds.map((id) => ({
          layerId: id,
          before: this.captureSnapshot(this.doc.getLayer(id)!),
        })),
      };
      return true;
    }

    this.session = {
      mode: 'rotate',
      handle: 'rotate',
      startDocPoint,
      pivotCenter: center,
      startAngleRad,
      snapshots: [
        {
          layerId,
          before: this.captureSnapshot(layer),
        },
      ],
    };
    return true;
  }

  public updateDrag(currentDocPoint: DocumentPoint, modifiers: { shiftKey: boolean }): void {
    if (this.subSession) {
      const layer = this.doc.getLayer(this.subSession.layerId);
      const before = this.subSession.beforeLayer;
      if (!layer) return;

      const scaleX = Math.max(0.05, Math.abs(layer.scaleX));
      const scaleY = Math.max(0.05, Math.abs(layer.scaleY));
      const w = layer.width * scaleX;
      const h = layer.height * scaleY;
      const center = { x: layer.x + w / 2, y: layer.y + h / 2 };

      const localStart = rotatePointAround(this.subSession.startDocPoint, center, -layer.rotation);
      const localCurr = rotatePointAround(currentDocPoint, center, -layer.rotation);
      const dx = (localCurr.x - localStart.x) / scaleX;
      const dy = (localCurr.y - localStart.y) / scaleY;

      if (
        this.subSession.kind === 'perspective' &&
        (layer.type === 'text' || layer.type === 'image') &&
        (before.type === 'text' || before.type === 'image') &&
        before.perspective
      ) {
        const nextCorners = cloneEditorData(before.perspective.corners);
        const target = nextCorners[this.subSession.index];
        target.x = round1(target.x + dx);
        target.y = round1(target.y + dy);
        layer.perspective = {
          ...normalizePerspective(layer.perspective),
          enabled: true,
          corners: nextCorners,
        } satisfies PerspectiveConfig;
        this.doc.recomputeAllGroupBounds();
      } else if (
        this.subSession.kind === 'curve' &&
        layer.type === 'text' &&
        before.type === 'text' &&
        before.curvedText
      ) {
        const baseCurve = normalizeCurvedText(before.curvedText, layer.width, layer.height);
        const nextNodes = cloneEditorData(baseCurve.nodes!);
        const beforeNode = baseCurve.nodes![this.subSession.index];
        const targetNode = nextNodes[this.subSession.index];
        if (!targetNode || !beforeNode) return;

        const part = this.subSession.curvePart ?? 'anchor';
        if (part === 'anchor') {
          targetNode.anchor = { x: round1(beforeNode.anchor.x + dx), y: round1(beforeNode.anchor.y + dy) };
          targetNode.handleIn = { x: round1(beforeNode.handleIn.x + dx), y: round1(beforeNode.handleIn.y + dy) };
          targetNode.handleOut = { x: round1(beforeNode.handleOut.x + dx), y: round1(beforeNode.handleOut.y + dy) };
        } else if (part === 'out') {
          targetNode.handleOut = {
            x: round1(beforeNode.handleOut.x + dx),
            y: round1(beforeNode.handleOut.y + dy),
          };
          if (targetNode.pointType === 'smooth') {
            const vx = targetNode.handleOut.x - targetNode.anchor.x;
            const vy = targetNode.handleOut.y - targetNode.anchor.y;
            const len = Math.hypot(vx, vy);
            if (len > 0.5) {
              const inLen = Math.hypot(
                beforeNode.handleIn.x - beforeNode.anchor.x,
                beforeNode.handleIn.y - beforeNode.anchor.y
              );
              targetNode.handleIn = {
                x: round1(targetNode.anchor.x - (vx / len) * inLen),
                y: round1(targetNode.anchor.y - (vy / len) * inLen),
              };
            }
          }
        } else if (part === 'in') {
          targetNode.handleIn = {
            x: round1(beforeNode.handleIn.x + dx),
            y: round1(beforeNode.handleIn.y + dy),
          };
          if (targetNode.pointType === 'smooth') {
            const vx = targetNode.handleIn.x - targetNode.anchor.x;
            const vy = targetNode.handleIn.y - targetNode.anchor.y;
            const len = Math.hypot(vx, vy);
            if (len > 0.5) {
              const outLen = Math.hypot(
                beforeNode.handleOut.x - beforeNode.anchor.x,
                beforeNode.handleOut.y - beforeNode.anchor.y
              );
              targetNode.handleOut = {
                x: round1(targetNode.anchor.x - (vx / len) * outLen),
                y: round1(targetNode.anchor.y - (vy / len) * outLen),
              };
            }
          }
        }

        layer.curvedText = normalizeCurvedText(
          {
            ...baseCurve,
            enabled: true,
            nodes: nextNodes,
          },
          layer.width,
          layer.height
        ) satisfies CurvedTextConfig;
      }
      return;
    }

    if (!this.session) return;

    if (this.session.mode === 'move') {
      let dx = currentDocPoint.x - this.session.startDocPoint.x;
      let dy = currentDocPoint.y - this.session.startDocPoint.y;

      if (modifiers.shiftKey) {
        if (Math.abs(dx) > Math.abs(dy)) dy = 0;
        else dx = 0;
      }

      const data = this.doc.getData();
      const firstSnap = this.session.snapshots[0];
      if (firstSnap && (data.grid.snap || data.viewport.snapToGuides)) {
        const candidateX = firstSnap.before.x + dx;
        const candidateY = firstSnap.before.y + dy;
        const snapped = this.applySnapping(
          candidateX,
          candidateY,
          firstSnap.before.width * Math.abs(firstSnap.before.scaleX),
          firstSnap.before.height * Math.abs(firstSnap.before.scaleY)
        );
        dx += snapped.x - candidateX;
        dy += snapped.y - candidateY;
      }

      for (const item of this.session.snapshots) {
        const layer = this.doc.getLayer(item.layerId);
        if (!layer) continue;
        layer.x = round1(item.before.x + dx);
        layer.y = round1(item.before.y + dy);
      }
      this.doc.recomputeAllGroupBounds();
      return;
    }

    if (this.session.mode === 'rotate' && this.session.pivotCenter && this.session.startAngleRad !== undefined) {
      const currentAngle = Math.atan2(
        currentDocPoint.y - this.session.pivotCenter.y,
        currentDocPoint.x - this.session.pivotCenter.x
      );
      let deltaDeg = ((currentAngle - this.session.startAngleRad) * 180) / Math.PI;
      if (modifiers.shiftKey) {
        deltaDeg = Math.round(deltaDeg / 15) * 15;
      }

      if (this.session.targetGroupId) {
        const pivot = this.session.pivotCenter;
        for (const item of this.session.snapshots) {
          const child = this.doc.getLayer(item.layerId);
          if (!child) continue;
          const cw = item.before.width * Math.abs(item.before.scaleX);
          const ch = item.before.height * Math.abs(item.before.scaleY);
          const beforeCenter = { x: item.before.x + cw / 2, y: item.before.y + ch / 2 };
          const rotatedCenter = rotatePointAround(beforeCenter, pivot, deltaDeg);
          child.x = round1(rotatedCenter.x - cw / 2);
          child.y = round1(rotatedCenter.y - ch / 2);
          child.rotation = round1((((item.before.rotation + deltaDeg) % 360) + 360) % 360);
        }
        this.doc.recomputeAllGroupBounds();
        return;
      }

      const snap = this.session.snapshots[0];
      const layer = this.doc.getLayer(snap.layerId);
      if (!layer) return;
      const nextRot = snap.before.rotation + deltaDeg;
      layer.rotation = round1((((nextRot % 360) + 360) % 360));
      this.doc.recomputeAllGroupBounds();
      return;
    }

    if (this.session.mode === 'resize' && this.session.handle) {
      const handle = this.session.handle;

      if (this.session.targetGroupId && this.session.groupBefore) {
        const gb = this.session.groupBefore;
        const baseW = Math.max(16, gb.width);
        const baseH = Math.max(16, gb.height);
        const dx = currentDocPoint.x - this.session.startDocPoint.x;
        const dy = currentDocPoint.y - this.session.startDocPoint.y;

        let nextX = gb.x;
        let nextY = gb.y;
        let nextW = baseW;
        let nextH = baseH;

        if (handle.includes('e')) nextW = Math.max(16, baseW + dx);
        if (handle.includes('s')) nextH = Math.max(16, baseH + dy);
        if (handle.includes('w')) {
          const clampedDx = Math.min(dx, baseW - 16);
          nextX = gb.x + clampedDx;
          nextW = baseW - clampedDx;
        }
        if (handle.includes('n')) {
          const clampedDy = Math.min(dy, baseH - 16);
          nextY = gb.y + clampedDy;
          nextH = baseH - clampedDy;
        }
        if (modifiers.shiftKey && baseW > 0 && baseH > 0) {
          const aspect = baseW / baseH;
          if (handle === 'n' || handle === 's') {
            nextW = nextH * aspect;
          } else {
            nextH = nextW / aspect;
            if (handle.includes('n')) {
              nextY = gb.y + (baseH - nextH);
            }
          }
        }

        const scaleXRatio = nextW / baseW;
        const scaleYRatio = nextH / baseH;
        for (const item of this.session.snapshots) {
          const child = this.doc.getLayer(item.layerId);
          if (!child) continue;
          child.x = round1(nextX + (item.before.x - gb.x) * scaleXRatio);
          child.y = round1(nextY + (item.before.y - gb.y) * scaleYRatio);
          child.width = round1(Math.max(4, item.before.width * scaleXRatio));
          child.height = round1(Math.max(4, item.before.height * scaleYRatio));
        }
        this.doc.recomputeAllGroupBounds();
        return;
      }

      const snap = this.session.snapshots[0];
      const layer = this.doc.getLayer(snap.layerId);
      if (!layer) return;

      const before = snap.before;
      const absScaleX = Math.max(0.05, Math.abs(before.scaleX));
      const absScaleY = Math.max(0.05, Math.abs(before.scaleY));
      const baseW = before.width * absScaleX;
      const baseH = before.height * absScaleY;
      const center = {
        x: before.x + baseW / 2,
        y: before.y + baseH / 2,
      };
      const localStart = rotatePointAround(this.session.startDocPoint, center, -before.rotation);
      const localCurr = rotatePointAround(currentDocPoint, center, -before.rotation);
      const dx = localCurr.x - localStart.x;
      const dy = localCurr.y - localStart.y;

      let nextX = before.x;
      let nextY = before.y;
      let nextW = baseW;
      let nextH = baseH;

      if (handle.includes('e')) {
        nextW = Math.max(16, baseW + dx);
      }
      if (handle.includes('s')) {
        nextH = Math.max(16, baseH + dy);
      }
      if (handle.includes('w')) {
        const clampedDx = Math.min(dx, baseW - 16);
        nextX = before.x + clampedDx;
        nextW = baseW - clampedDx;
      }
      if (handle.includes('n')) {
        const clampedDy = Math.min(dy, baseH - 16);
        nextY = before.y + clampedDy;
        nextH = baseH - clampedDy;
      }

      if (modifiers.shiftKey && baseW > 0 && baseH > 0) {
        const aspect = baseW / baseH;
        if (handle === 'n' || handle === 's') {
          nextW = nextH * aspect;
        } else {
          nextH = nextW / aspect;
          if (handle.includes('n')) {
            nextY = before.y + (baseH - nextH);
          }
        }
      }

      layer.x = round1(nextX);
      layer.y = round1(nextY);
      layer.width = round1(nextW / absScaleX);
      layer.height = round1(nextH / absScaleY);
      layer.scaleX = before.scaleX;
      layer.scaleY = before.scaleY;
      this.doc.recomputeAllGroupBounds();
    }
  }

  public commitDrag(): boolean {
    if (this.subSession) {
      const sub = this.subSession;
      this.subSession = null;
      const layer = this.doc.getLayer(sub.layerId);
      if (!layer) return false;

      if (
        sub.kind === 'perspective' &&
        (layer.type === 'text' || layer.type === 'image') &&
        (sub.beforeLayer.type === 'text' || sub.beforeLayer.type === 'image')
      ) {
        const beforeVal = cloneEditorData(sub.beforeLayer.perspective);
        const afterVal = cloneEditorData(layer.perspective);
        if (JSON.stringify(beforeVal) === JSON.stringify(afterVal)) return false;
        this.doc.recomputeAllGroupBounds();
        this.history.pushExecuted(
          new UpdateLayerPropsCommand(
            [sub.layerId],
            { [sub.layerId]: { perspective: beforeVal } },
            { perspective: afterVal },
            'Adjust Perspective'
          )
        );
        return true;
      }

      if (sub.kind === 'curve' && layer.type === 'text' && sub.beforeLayer.type === 'text') {
        const beforeVal = cloneEditorData(sub.beforeLayer.curvedText);
        const afterVal = cloneEditorData(layer.curvedText);
        if (JSON.stringify(beforeVal) === JSON.stringify(afterVal)) return false;
        this.history.pushExecuted(
          new UpdateLayerPropsCommand(
            [sub.layerId],
            { [sub.layerId]: { curvedText: beforeVal } },
            { curvedText: afterVal },
            'Adjust Text Curve'
          )
        );
        return true;
      }
      return false;
    }

    if (!this.session) return false;
    const active = this.session;
    this.session = null;

    this.doc.recomputeAllGroupBounds();

    const diffs: LayerTransformSnapshot[] = [];
    for (const item of active.snapshots) {
      const layer = this.doc.getLayer(item.layerId);
      if (!layer) continue;
      const after = this.captureSnapshot(layer);
      const changed =
        after.x !== item.before.x ||
        after.y !== item.before.y ||
        after.width !== item.before.width ||
        after.height !== item.before.height ||
        after.rotation !== item.before.rotation ||
        after.scaleX !== item.before.scaleX ||
        after.scaleY !== item.before.scaleY;

      if (changed) {
        diffs.push({
          layerId: item.layerId,
          before: cloneEditorData(item.before),
          after,
        });
      }
    }

    if (diffs.length === 0) return false;

    const label =
      active.mode === 'move' ? 'Move' : active.mode === 'rotate' ? 'Rotate' : 'Resize';
    this.history.pushExecuted(new TransformLayersCommand(diffs, label));
    return true;
  }

  public isDragging(): boolean {
    return this.session !== null || this.subSession !== null;
  }

  public nudgeLayers(layerIds: string[], dx: number, dy: number): boolean {
    const targetIds = this.expandSelectableIds(layerIds);
    if (targetIds.length === 0) return false;

    const diffs: LayerTransformSnapshot[] = [];
    for (const id of targetIds) {
      const layer = this.doc.getLayer(id);
      if (!layer) continue;
      const before = this.captureSnapshot(layer);
      const after = {
        ...before,
        x: round1(before.x + dx),
        y: round1(before.y + dy),
      };
      diffs.push({ layerId: id, before, after });
    }

    if (diffs.length === 0) return false;
    this.history.execute(
      this.doc,
      new TransformLayersCommand(diffs, 'Nudge Layers', `nudge:${targetIds.join(',')}`)
    );
    return true;
  }

  public setNumericTransform(
    layerId: string,
    patch: Partial<TransformSnapshotItem>,
    label = 'Transform Layer'
  ): boolean {
    const layer = this.doc.getLayer(layerId);
    if (!layer || this.doc.isEffectivelyLocked(layerId)) return false;

    if (layer.type === 'group') {
      const targetIds = this.expandSelectableIds([layerId]);
      if (targetIds.length === 0) return false;
      const before = this.captureSnapshot(layer);
      const dx = (patch.x !== undefined ? patch.x : before.x) - before.x;
      const dy = (patch.y !== undefined ? patch.y : before.y) - before.y;
      const sxRatio = patch.width !== undefined ? Math.max(8, patch.width) / Math.max(1, before.width) : 1;
      const syRatio = patch.height !== undefined ? Math.max(8, patch.height) / Math.max(1, before.height) : 1;

      const diffs: LayerTransformSnapshot[] = [];
      for (const cid of targetIds) {
        const child = this.doc.getLayer(cid);
        if (!child) continue;
        const cBefore = this.captureSnapshot(child);
        const cAfter: TransformSnapshotItem = {
          ...cBefore,
          x: round1(before.x + dx + (cBefore.x - before.x) * sxRatio),
          y: round1(before.y + dy + (cBefore.y - before.y) * syRatio),
          width: round1(Math.max(4, cBefore.width * sxRatio)),
          height: round1(Math.max(4, cBefore.height * syRatio)),
        };
        diffs.push({ layerId: cid, before: cBefore, after: cAfter });
      }
      if (diffs.length === 0) return false;
      this.history.execute(
        this.doc,
        new TransformLayersCommand(diffs, label, `num-transform:${layerId}`)
      );
      return true;
    }

    const before = this.captureSnapshot(layer);
    const after: TransformSnapshotItem = {
      x: patch.x !== undefined ? patch.x : before.x,
      y: patch.y !== undefined ? patch.y : before.y,
      width: patch.width !== undefined ? Math.max(1, patch.width) : before.width,
      height: patch.height !== undefined ? Math.max(1, patch.height) : before.height,
      rotation: patch.rotation !== undefined ? patch.rotation : before.rotation,
      scaleX: patch.scaleX !== undefined ? patch.scaleX : before.scaleX,
      scaleY: patch.scaleY !== undefined ? patch.scaleY : before.scaleY,
    };

    this.history.execute(
      this.doc,
      new TransformLayersCommand(
        [{ layerId, before, after }],
        label,
        `num-transform:${layerId}`
      )
    );
    return true;
  }

  private applySnapping(
    x: number,
    y: number,
    width: number,
    height: number
  ): { x: number; y: number } {
    const data = this.doc.getData();
    let outX = x;
    let outY = y;
    const threshold = 8;

    if (data.grid.enabled && data.grid.snap && data.grid.size >= 4) {
      const g = data.grid.size;
      const gx = Math.round(x / g) * g;
      const gy = Math.round(y / g) * g;
      if (Math.abs(gx - x) <= threshold) outX = gx;
      if (Math.abs(gy - y) <= threshold) outY = gy;
    }

    if (data.viewport.showGuides && data.viewport.snapToGuides && data.guides.length > 0) {
      for (const guide of data.guides) {
        if (guide.orientation === 'vertical') {
          if (Math.abs(guide.position - outX) <= threshold) outX = guide.position;
          else if (Math.abs(guide.position - (outX + width)) <= threshold) outX = guide.position - width;
          else if (Math.abs(guide.position - (outX + width / 2)) <= threshold) outX = guide.position - width / 2;
        } else {
          if (Math.abs(guide.position - outY) <= threshold) outY = guide.position;
          else if (Math.abs(guide.position - (outY + height)) <= threshold) outY = guide.position - height;
          else if (Math.abs(guide.position - (outY + height / 2)) <= threshold) outY = guide.position - height / 2;
        }
      }
    }

    return { x: outX, y: outY };
  }
}
