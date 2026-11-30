import type { EditorToolId } from '../../../shared/types/editor.ts';

export interface EditorToolDescriptor {
  id: EditorToolId;
  label: string;
  shortcut: string;
  cursor: string;
}

export const EDITOR_TOOLS: EditorToolDescriptor[] = [
  { id: 'select', label: 'Select & Transform', shortcut: 'V', cursor: 'default' },
  { id: 'pan', label: 'Pan Canvas', shortcut: 'H', cursor: 'grab' },
  { id: 'text', label: 'Text Box (Drag to Size)', shortcut: 'T', cursor: 'crosshair' },
  { id: 'perspective', label: 'Perspective Transform', shortcut: 'P', cursor: 'crosshair' },
  { id: 'curve', label: 'Curved Text Path', shortcut: 'C', cursor: 'crosshair' },
  { id: 'brush', label: 'Mask Brush', shortcut: 'B', cursor: 'none' },
  { id: 'guide', label: 'Guide Line', shortcut: 'G', cursor: 'col-resize' },
  { id: 'zoom', label: 'Zoom', shortcut: 'Z', cursor: 'zoom-in' },
];

export class ToolManager {
  private activeTool: EditorToolId = 'select';
  private spacePanActive = false;

  public getActiveTool(): EditorToolId {
    return this.activeTool;
  }

  public setActiveTool(tool: EditorToolId): void {
    this.activeTool = tool;
  }

  public isSpacePanActive(): boolean {
    return this.spacePanActive;
  }

  public setSpacePanActive(active: boolean): void {
    this.spacePanActive = active;
  }

  public getEffectiveTool(): EditorToolId {
    return this.spacePanActive ? 'pan' : this.activeTool;
  }

  public getCursor(isPanningNow = false): string {
    if (isPanningNow) return 'grabbing';
    const eff = this.getEffectiveTool();
    const found = EDITOR_TOOLS.find((t) => t.id === eff);
    return found?.cursor ?? 'default';
  }
}
