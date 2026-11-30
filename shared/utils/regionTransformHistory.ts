import type { OcrOrientationMode, TextWritingDirection } from '../constants/domain.ts';

export interface RegionTransformSnapshot {
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  orientation_mode: OcrOrientationMode;
  writing_direction: TextWritingDirection;
}

export interface RegionTransformHistoryEntry {
  regionId: string;
  label: string;
  before: RegionTransformSnapshot;
  after: RegionTransformSnapshot;
}

export function snapshotsEqual(
  a: RegionTransformSnapshot,
  b: RegionTransformSnapshot
): boolean {
  return (
    Math.abs(a.x - b.x) < 0.01 &&
    Math.abs(a.y - b.y) < 0.01 &&
    Math.abs(a.width - b.width) < 0.01 &&
    Math.abs(a.height - b.height) < 0.01 &&
    Math.abs(a.rotation - b.rotation) < 0.05 &&
    a.orientation_mode === b.orientation_mode &&
    a.writing_direction === b.writing_direction
  );
}

export class RegionTransformHistory {
  private undoStack: RegionTransformHistoryEntry[] = [];
  private redoStack: RegionTransformHistoryEntry[] = [];
  private readonly maxEntries: number;

  public constructor(maxEntries = 100) {
    this.maxEntries = maxEntries;
  }

  public push(entry: RegionTransformHistoryEntry): boolean {
    if (snapshotsEqual(entry.before, entry.after)) {
      return false;
    }
    this.undoStack.push({
      regionId: entry.regionId,
      label: entry.label,
      before: { ...entry.before },
      after: { ...entry.after },
    });
    if (this.undoStack.length > this.maxEntries) {
      this.undoStack.shift();
    }
    this.redoStack = [];
    return true;
  }

  public undo(): RegionTransformHistoryEntry | null {
    const entry = this.undoStack.pop();
    if (!entry) return null;
    this.redoStack.push(entry);
    return entry;
  }

  public redo(): RegionTransformHistoryEntry | null {
    const entry = this.redoStack.pop();
    if (!entry) return null;
    this.undoStack.push(entry);
    return entry;
  }

  public canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  public canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  public clear(): void {
    this.undoStack = [];
    this.redoStack = [];
  }

  public getCounts(): { undo: number; redo: number } {
    return {
      undo: this.undoStack.length,
      redo: this.redoStack.length,
    };
  }
}
