import type { EditorToolId } from '../../../shared/types/editor.ts';
import type { DocumentBounds, DocumentPoint } from './EditorDocument.ts';

export interface InputEngineHost {
  screenToDocument(clientX: number, clientY: number): DocumentPoint;
  getViewportScale(): number;
  getEffectiveTool(): EditorToolId;
  setActiveTool(tool: EditorToolId): void;
  setSpacePanActive(active: boolean): void;
  isSpacePanActive(): boolean;
  isOriginalImagePreviewActive(): boolean;
  toggleOriginalImagePreview(): void;
  exitOriginalImagePreview(): void;
  isMaskEditingActive(): boolean;
  enterMaskEditMode(layerId: string): boolean;
  exitMaskEditMode(): void;
  hitTestToolHandle(docPoint: DocumentPoint): string | null;
  hitTestHandle(docPoint: DocumentPoint): string | null;
  hitTestLayer(docPoint: DocumentPoint): { id: string; type?: string } | null;
  isPointInsideSelectedGroup(docPoint: DocumentPoint): boolean;
  isLayerSelected(layerId: string): boolean;
  getSelectedIds(): string[];
  selectSingle(layerId: string | null): void;
  toggleSelection(layerId: string): void;
  selectByMarquee(rect: DocumentBounds, additive: boolean): void;
  setMarqueeRect(rect: DocumentBounds | null, drawMode?: 'marquee' | 'text_draw'): void;
  selectCurveNodeByHandle(handle: string): void;
  tryInsertCurvePoint(docPoint: DocumentPoint): boolean;
  hasSelectedCurveNode(): boolean;
  deleteSelectedCurvePoint(): boolean;
  beginSubHandleDrag(layerId: string, handle: string, docPoint: DocumentPoint): boolean;
  beginMove(docPoint: DocumentPoint): boolean;
  beginResize(layerId: string, handle: string, docPoint: DocumentPoint): boolean;
  beginRotate(layerId: string, docPoint: DocumentPoint): boolean;
  updateTransformDrag(docPoint: DocumentPoint, shiftKey: boolean): void;
  commitTransformDrag(): void;
  isTransforming(): boolean;
  beginBrushStroke(docPoint: DocumentPoint): boolean;
  appendBrushPoint(docPoint: DocumentPoint): void;
  commitBrushStroke(): void;
  beginInlineTextEdit(layerId: string): void;
  panByScreenDelta(dx: number, dy: number): void;
  zoomAtScreenPoint(clientX: number, clientY: number, factor: number): void;
  fitToScreen(): void;
  zoomActualSize(): void;
  createTextRect(rect: DocumentBounds): void;
  addGuideAt(orientation: 'horizontal' | 'vertical', position: number): void;
  undo(): void;
  redo(): void;
  copySelection(): void;
  pasteClipboard(): void;
  duplicateSelection(): void;
  deleteSelection(): void;
  nudgeSelection(dx: number, dy: number): void;
  clearSelection(): void;
  setCursorDocPoint(docPoint: DocumentPoint | null): void;
  setIsPanning(panning: boolean): void;
  onFilesDropped(files: File[], docPoint: DocumentPoint): void;
  requestRender(): void;
  renderTransformDragFrame(): void;
  beginPointerInteraction(): void;
  endPointerInteraction(): void;
  requestManualSave(): void;
}

type PointerMode =
  | 'none'
  | 'pan'
  | 'transform'
  | 'marquee'
  | 'text_draw'
  | 'brush_stroke';

function isTypingInField(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName.toLowerCase();
  if (tag === 'input' || tag === 'textarea' || tag === 'select') return true;
  return target.isContentEditable;
}

export const MIN_DRAG_TEXT_WIDTH = 16;
export const MIN_DRAG_TEXT_HEIGHT = 12;

export class InputManager {
  private readonly host: InputEngineHost;
  private element: HTMLElement | null = null;
  private pointerMode: PointerMode = 'none';
  private lastScreenX = 0;
  private lastScreenY = 0;
  private dragStartDoc: DocumentPoint = { x: 0, y: 0 };
  private dragShift = false;
  private activePointerId: number | null = null;

  constructor(host: InputEngineHost) {
    this.host = host;
  }

  public attach(element: HTMLElement): void {
    this.detach();
    this.element = element;
    element.addEventListener('pointerdown', this.onPointerDown);
    element.addEventListener('pointermove', this.onPointerMove);
    element.addEventListener('pointerup', this.onPointerUp);
    element.addEventListener('pointercancel', this.onPointerUp);
    element.addEventListener('pointerleave', this.onPointerLeave);
    element.addEventListener('dblclick', this.onDoubleClick);
    element.addEventListener('wheel', this.onWheel, { passive: false });
    element.addEventListener('dragover', this.onDragOver);
    element.addEventListener('drop', this.onDrop);
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
  }

  public detach(): void {
    if (this.element) {
      this.element.removeEventListener('pointerdown', this.onPointerDown);
      this.element.removeEventListener('pointermove', this.onPointerMove);
      this.element.removeEventListener('pointerup', this.onPointerUp);
      this.element.removeEventListener('pointercancel', this.onPointerUp);
      this.element.removeEventListener('pointerleave', this.onPointerLeave);
      this.element.removeEventListener('dblclick', this.onDoubleClick);
      this.element.removeEventListener('wheel', this.onWheel);
      this.element.removeEventListener('dragover', this.onDragOver);
      this.element.removeEventListener('drop', this.onDrop);
      this.element = null;
    }
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
  }

  private onDoubleClick = (event: MouseEvent): void => {
    if (this.host.isOriginalImagePreviewActive()) return;
    const tool = this.host.getEffectiveTool();
    if (tool !== 'select') return;
    const docPoint = this.host.screenToDocument(event.clientX, event.clientY);
    const hit = this.host.hitTestLayer(docPoint);
    if (!hit) return;
    this.host.selectSingle(hit.id);
    if (hit.type === 'text') {
      this.host.beginInlineTextEdit(hit.id);
    }
  };

  private onPointerDown = (event: PointerEvent): void => {
    if (!this.element) return;
    this.element.focus({ preventScroll: true });
    this.host.beginPointerInteraction();

    this.lastScreenX = event.clientX;
    this.lastScreenY = event.clientY;
    this.activePointerId = event.pointerId;
    try {
      this.element.setPointerCapture(event.pointerId);
    } catch {
      // Ignore synthetic events
    }

    if (event.button === 1 || this.host.getEffectiveTool() === 'pan') {
      event.preventDefault();
      this.pointerMode = 'pan';
      this.host.setIsPanning(true);
      return;
    }

    const docPoint = this.host.screenToDocument(event.clientX, event.clientY);
    this.host.setCursorDocPoint(docPoint);

    if (event.button !== 0) return;

    if (this.host.isOriginalImagePreviewActive()) {
      if (this.host.getEffectiveTool() === 'zoom') {
        const factor = event.altKey ? 1 / 1.25 : 1.25;
        this.host.zoomAtScreenPoint(event.clientX, event.clientY, factor);
        return;
      }
      // Allow comfortable left-drag panning while inspecting Original Image Preview without touching hidden layers
      event.preventDefault();
      this.pointerMode = 'pan';
      this.host.setIsPanning(true);
      return;
    }

    const tool = this.host.getEffectiveTool();

    if (tool === 'zoom') {
      const factor = event.altKey ? 1 / 1.25 : 1.25;
      this.host.zoomAtScreenPoint(event.clientX, event.clientY, factor);
      return;
    }

    if (tool === 'text') {
      this.pointerMode = 'text_draw';
      this.dragStartDoc = docPoint;
      this.host.setMarqueeRect({ x: docPoint.x, y: docPoint.y, width: 0, height: 0 }, 'text_draw');
      return;
    }

    if (tool === 'guide') {
      if (event.shiftKey) {
        this.host.addGuideAt('horizontal', Math.round(docPoint.y));
      } else {
        this.host.addGuideAt('vertical', Math.round(docPoint.x));
      }
      return;
    }

    if (tool === 'brush') {
      if (this.host.isMaskEditingActive() && this.host.beginBrushStroke(docPoint)) {
        this.pointerMode = 'brush_stroke';
        return;
      }
      const hitLayer = this.host.hitTestLayer(docPoint);
      if (hitLayer && this.host.enterMaskEditMode(hitLayer.id)) {
        if (this.host.beginBrushStroke(docPoint)) {
          this.pointerMode = 'brush_stroke';
        }
      }
      return;
    }

    if (tool === 'perspective' || tool === 'curve') {
      const selectedIds = this.host.getSelectedIds();
      const subHandle = this.host.hitTestToolHandle(docPoint);
      if (subHandle && selectedIds.length === 1) {
        if (tool === 'curve') {
          this.host.selectCurveNodeByHandle(subHandle);
        }
        this.pointerMode = 'transform';
        this.host.beginSubHandleDrag(selectedIds[0], subHandle, docPoint);
        return;
      }

      if (tool === 'curve' && selectedIds.length === 1) {
        if (this.host.tryInsertCurvePoint(docPoint)) {
          return;
        }
      }

      const hitLayer = this.host.hitTestLayer(docPoint);
      if (hitLayer) {
        this.host.selectSingle(hitLayer.id);
        this.pointerMode = 'transform';
        this.host.beginMove(docPoint);
      }
      return;
    }

    // Select & Transform tool
    const handle = this.host.hitTestHandle(docPoint);
    const selectedIds = this.host.getSelectedIds();
    if (handle && selectedIds.length === 1) {
      this.pointerMode = 'transform';
      if (handle === 'rotate') {
        this.host.beginRotate(selectedIds[0], docPoint);
      } else {
        this.host.beginResize(selectedIds[0], handle, docPoint);
      }
      return;
    }

    // If a Group is currently selected and pointer clicks inside its bounds (without Alt), move the group
    if (!event.altKey && !event.shiftKey && this.host.isPointInsideSelectedGroup(docPoint)) {
      this.pointerMode = 'transform';
      this.host.beginMove(docPoint);
      return;
    }

    const hitLayer = this.host.hitTestLayer(docPoint);
    if (hitLayer) {
      if (event.shiftKey) {
        this.host.toggleSelection(hitLayer.id);
      } else if (!this.host.isLayerSelected(hitLayer.id)) {
        this.host.selectSingle(hitLayer.id);
      }
      this.pointerMode = 'transform';
      this.host.beginMove(docPoint);
      return;
    }

    if (!event.shiftKey) {
      this.host.selectSingle(null);
    }
    this.pointerMode = 'marquee';
    this.dragStartDoc = docPoint;
    this.dragShift = event.shiftKey;
    this.host.setMarqueeRect({ x: docPoint.x, y: docPoint.y, width: 0, height: 0 }, 'marquee');
  };

  private onPointerMove = (event: PointerEvent): void => {
    // Hot path: during pan, skip screenToDocument / getBoundingClientRect / cursor updates completely
    if (this.pointerMode === 'pan') {
      const dx = event.clientX - this.lastScreenX;
      const dy = event.clientY - this.lastScreenY;
      this.lastScreenX = event.clientX;
      this.lastScreenY = event.clientY;
      if (dx !== 0 || dy !== 0) {
        this.host.panByScreenDelta(dx, dy);
      }
      return;
    }

    const docPoint = this.host.screenToDocument(event.clientX, event.clientY);

    if (this.pointerMode === 'transform' && this.host.isTransforming()) {
      this.host.updateTransformDrag(docPoint, event.shiftKey);
      this.host.renderTransformDragFrame();
      return;
    }

    this.host.setCursorDocPoint(docPoint);

    if (this.pointerMode === 'brush_stroke') {
      this.host.appendBrushPoint(docPoint);
      return;
    }

    if (this.pointerMode === 'marquee' || this.pointerMode === 'text_draw') {
      const x = Math.min(this.dragStartDoc.x, docPoint.x);
      const y = Math.min(this.dragStartDoc.y, docPoint.y);
      const width = Math.abs(docPoint.x - this.dragStartDoc.x);
      const height = Math.abs(docPoint.y - this.dragStartDoc.y);
      this.host.setMarqueeRect({ x, y, width, height }, this.pointerMode);
    }
  };

  private onPointerUp = (event: PointerEvent): void => {
    if (this.element && this.activePointerId !== null) {
      try {
        if (this.element.hasPointerCapture(this.activePointerId)) {
          this.element.releasePointerCapture(this.activePointerId);
        }
      } catch {
        // Ignore
      }
    }
    this.activePointerId = null;

    if (this.pointerMode === 'pan') {
      this.host.setIsPanning(false);
    } else if (this.pointerMode === 'brush_stroke') {
      this.host.commitBrushStroke();
    } else if (this.pointerMode === 'transform') {
      this.host.commitTransformDrag();
    } else if (this.pointerMode === 'marquee') {
      const docPoint = this.host.screenToDocument(event.clientX, event.clientY);
      const rect: DocumentBounds = {
        x: Math.min(this.dragStartDoc.x, docPoint.x),
        y: Math.min(this.dragStartDoc.y, docPoint.y),
        width: Math.abs(docPoint.x - this.dragStartDoc.x),
        height: Math.abs(docPoint.y - this.dragStartDoc.y),
      };
      this.host.setMarqueeRect(null);
      if (rect.width >= 4 || rect.height >= 4) {
        this.host.selectByMarquee(rect, this.dragShift);
      }
    } else if (this.pointerMode === 'text_draw') {
      const docPoint = this.host.screenToDocument(event.clientX, event.clientY);
      const rawWidth = Math.abs(docPoint.x - this.dragStartDoc.x);
      const rawHeight = Math.abs(docPoint.y - this.dragStartDoc.y);
      this.host.setMarqueeRect(null);

      // Guard against accidental clicks or near-zero boxes
      if (rawWidth >= MIN_DRAG_TEXT_WIDTH && rawHeight >= MIN_DRAG_TEXT_HEIGHT) {
        const rect: DocumentBounds = {
          x: Math.round(Math.min(this.dragStartDoc.x, docPoint.x)),
          y: Math.round(Math.min(this.dragStartDoc.y, docPoint.y)),
          width: Math.round(rawWidth),
          height: Math.round(rawHeight),
        };
        this.host.createTextRect(rect);
        this.host.setActiveTool('select');
      }
    }

    this.pointerMode = 'none';
    this.host.endPointerInteraction();
  };

  private onPointerLeave = (): void => {
    if (this.pointerMode === 'none') {
      this.host.setCursorDocPoint(null);
    }
  };

  private onWheel = (event: WheelEvent): void => {
    event.preventDefault();
    if (event.ctrlKey || event.metaKey || !event.shiftKey) {
      const factor = event.deltaY < 0 ? 1.12 : 1 / 1.12;
      this.host.zoomAtScreenPoint(event.clientX, event.clientY, factor);
    } else {
      this.host.panByScreenDelta(-event.deltaY, -event.deltaX);
    }
  };

  private onDragOver = (event: DragEvent): void => {
    if (event.dataTransfer && Array.from(event.dataTransfer.types).includes('Files')) {
      event.preventDefault();
      event.dataTransfer.dropEffect = 'copy';
    }
  };

  private onDrop = (event: DragEvent): void => {
    if (!event.dataTransfer?.files || event.dataTransfer.files.length === 0) return;
    event.preventDefault();
    const docPoint = this.host.screenToDocument(event.clientX, event.clientY);
    this.host.onFilesDropped(Array.from(event.dataTransfer.files), docPoint);
  };

  private onKeyDown = (event: KeyboardEvent): void => {
    if (isTypingInField(event.target)) return;

    const mod = event.ctrlKey || event.metaKey;

    if (event.code === 'Space') {
      if (!this.host.isSpacePanActive()) {
        event.preventDefault();
        this.host.setSpacePanActive(true);
      }
      return;
    }

    if (mod && event.key.toLowerCase() === 's') {
      event.preventDefault();
      this.host.requestManualSave();
      return;
    }

    if (mod && event.key.toLowerCase() === 'z') {
      event.preventDefault();
      if (event.shiftKey) {
        this.host.redo();
      } else {
        this.host.undo();
      }
      return;
    }

    if (mod && event.key.toLowerCase() === 'y') {
      event.preventDefault();
      this.host.redo();
      return;
    }

    if (mod && event.key.toLowerCase() === 'c') {
      event.preventDefault();
      this.host.copySelection();
      return;
    }

    if (mod && event.key.toLowerCase() === 'v') {
      if (this.host.isOriginalImagePreviewActive()) return;
      event.preventDefault();
      this.host.pasteClipboard();
      return;
    }

    if (mod && event.key.toLowerCase() === 'd') {
      if (this.host.isOriginalImagePreviewActive()) return;
      event.preventDefault();
      this.host.duplicateSelection();
      return;
    }

    if (mod && event.key === '0') {
      event.preventDefault();
      this.host.fitToScreen();
      return;
    }

    if (mod && event.key === '1') {
      event.preventDefault();
      this.host.zoomActualSize();
      return;
    }

    if (event.key === 'Delete' || event.key === 'Backspace') {
      if (this.host.isOriginalImagePreviewActive()) return;
      if (this.host.getEffectiveTool() === 'curve' && this.host.hasSelectedCurveNode()) {
        event.preventDefault();
        this.host.deleteSelectedCurvePoint();
        return;
      }
      if (this.host.getSelectedIds().length > 0) {
        event.preventDefault();
        this.host.deleteSelection();
      }
      return;
    }

    if (event.key === 'Escape') {
      if (this.host.isOriginalImagePreviewActive()) {
        this.host.exitOriginalImagePreview();
        return;
      }
      if (this.host.isMaskEditingActive()) {
        this.host.exitMaskEditMode();
        return;
      }
      this.host.clearSelection();
      return;
    }

    if (!mod && !event.altKey && event.key.toLowerCase() === 'o') {
      event.preventDefault();
      this.host.toggleOriginalImagePreview();
      return;
    }

    if (this.host.isOriginalImagePreviewActive()) {
      return;
    }

    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.key)) {
      if (this.host.getSelectedIds().length > 0) {
        event.preventDefault();
        const step = event.shiftKey ? 10 : 1;
        if (event.key === 'ArrowUp') this.host.nudgeSelection(0, -step);
        else if (event.key === 'ArrowDown') this.host.nudgeSelection(0, step);
        else if (event.key === 'ArrowLeft') this.host.nudgeSelection(-step, 0);
        else if (event.key === 'ArrowRight') this.host.nudgeSelection(step, 0);
      }
      return;
    }

    if (!mod && !event.altKey) {
      const k = event.key.toLowerCase();
      if (k === 'v') this.host.setActiveTool('select');
      else if (k === 'h') this.host.setActiveTool('pan');
      else if (k === 't') this.host.setActiveTool('text');
      else if (k === 'p') this.host.setActiveTool('perspective');
      else if (k === 'c') this.host.setActiveTool('curve');
      else if (k === 'b') this.host.setActiveTool('brush');
      else if (k === 'g') this.host.setActiveTool('guide');
      else if (k === 'z') this.host.setActiveTool('zoom');
    }
  };

  private onKeyUp = (event: KeyboardEvent): void => {
    if (event.code === 'Space') {
      this.host.setSpacePanActive(false);
    }
  };
}
