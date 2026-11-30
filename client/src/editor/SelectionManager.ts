import type { EditorLayer } from '../../../shared/types/editor.ts';
import { cloneEditorData, type DocumentBounds, type EditorDocument } from './EditorDocument.ts';

export class SelectionManager {
  private selectedIds: string[] = [];
  private clipboard: EditorLayer[] = [];

  public getSelectedIds(): string[] {
    return [...this.selectedIds];
  }

  public isSelected(layerId: string): boolean {
    return this.selectedIds.includes(layerId);
  }

  public setSelection(ids: string[]): void {
    const unique = Array.from(new Set(ids));
    this.selectedIds = unique;
  }

  public selectSingle(layerId: string | null): void {
    this.selectedIds = layerId ? [layerId] : [];
  }

  public toggleSelection(layerId: string): void {
    if (this.selectedIds.includes(layerId)) {
      this.selectedIds = this.selectedIds.filter((id) => id !== layerId);
    } else {
      this.selectedIds = [...this.selectedIds, layerId];
    }
  }

  public clear(): void {
    this.selectedIds = [];
  }

  public pruneMissing(doc: EditorDocument): void {
    this.selectedIds = this.selectedIds.filter((id) => Boolean(doc.getLayer(id)));
  }

  public getSelectedLayers(doc: EditorDocument): EditorLayer[] {
    return this.selectedIds
      .map((id) => doc.getLayer(id))
      .filter((l): l is EditorLayer => Boolean(l));
  }

  public getSelectionBounds(doc: EditorDocument): DocumentBounds | null {
    return doc.getCombinedBounds(this.selectedIds);
  }

  public copySelection(doc: EditorDocument): number {
    const layers = this.getSelectedLayers(doc);
    if (layers.length === 0) return 0;
    this.clipboard = layers.map((l) => cloneEditorData(l));
    return this.clipboard.length;
  }

  public getClipboard(): EditorLayer[] {
    return this.clipboard.map((l) => cloneEditorData(l));
  }

  public hasClipboard(): boolean {
    return this.clipboard.length > 0;
  }
}
