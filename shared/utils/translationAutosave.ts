import type { RegionTranslationStatus } from '../constants/domain.ts';

export type TranslationAutosaveStatus = 'idle' | 'dirty' | 'saving' | 'saved' | 'error';

export interface TranslationSavePayload {
  pageId: string;
  regionId: string;
  translated_text: string;
  translation_status: RegionTranslationStatus;
  translation_notes: string;
}

export interface TranslationRegionSaveState {
  status: TranslationAutosaveStatus;
  error: string | null;
  lastSavedAt: number | null;
}

export interface TranslationAutosaveOptions<TResult> {
  debounceMs?: number;
  saveFn: (payload: TranslationSavePayload) => Promise<TResult>;
  onStateChange?: (regionId: string, state: TranslationRegionSaveState) => void;
  /**
   * Called when a save resolves. `isLatest` is true only if no newer edits
   * were scheduled for the same region while the request was in flight.
   */
  onSaved?: (payload: TranslationSavePayload, result: TResult, isLatest: boolean) => void;
  onError?: (payload: TranslationSavePayload, errorMessage: string, isLatest: boolean) => void;
}

interface PendingEntry {
  payload: TranslationSavePayload;
  seq: number;
  timer: ReturnType<typeof setTimeout> | null;
}

/**
 * Debounced, race-safe autosave controller for per-region translation edits.
 *
 * Guarantees:
 * - Coalesces rapid typing into a single save after `debounceMs`.
 * - Tracks monotonic per-region sequence numbers so older in-flight responses
 *   never overwrite newer user edits or incorrectly mark newer drafts as saved.
 * - Supports explicit `flush()` on region switch, page switch, sync-to-editor,
 *   or workspace unmount.
 * - Preserves failed payloads so `retry(regionId)` saves the latest user text.
 */
export class TranslationAutosaveController<TResult = unknown> {
  private readonly debounceMs: number;
  private readonly saveFn: (payload: TranslationSavePayload) => Promise<TResult>;
  private readonly onStateChange?: (regionId: string, state: TranslationRegionSaveState) => void;
  private readonly onSaved?: (
    payload: TranslationSavePayload,
    result: TResult,
    isLatest: boolean
  ) => void;
  private readonly onError?: (
    payload: TranslationSavePayload,
    errorMessage: string,
    isLatest: boolean
  ) => void;

  private readonly seqByRegion = new Map<string, number>();
  private readonly pendingByRegion = new Map<string, PendingEntry>();
  private readonly failedByRegion = new Map<string, { payload: TranslationSavePayload; seq: number }>();
  private readonly inFlightByRegion = new Map<string, Promise<boolean>>();
  private readonly stateByRegion = new Map<string, TranslationRegionSaveState>();

  constructor(options: TranslationAutosaveOptions<TResult>) {
    this.debounceMs = Math.max(0, options.debounceMs ?? 650);
    this.saveFn = options.saveFn;
    this.onStateChange = options.onStateChange;
    this.onSaved = options.onSaved;
    this.onError = options.onError;
  }

  public getState(regionId: string): TranslationRegionSaveState {
    return (
      this.stateByRegion.get(regionId) ?? {
        status: 'idle',
        error: null,
        lastSavedAt: null,
      }
    );
  }

  public hasPendingOrDirty(regionId: string): boolean {
    return this.pendingByRegion.has(regionId) || this.failedByRegion.has(regionId);
  }

  public getLatestSeq(regionId: string): number {
    return this.seqByRegion.get(regionId) ?? 0;
  }

  /**
   * Schedules a debounced save for `payload.regionId`.
   * Cancels any previous pending timer for that region and bumps its sequence.
   */
  public schedule(payload: TranslationSavePayload): number {
    const regionId = payload.regionId;
    const prevPending = this.pendingByRegion.get(regionId);
    if (prevPending?.timer) {
      clearTimeout(prevPending.timer);
    }
    this.failedByRegion.delete(regionId);

    const nextSeq = (this.seqByRegion.get(regionId) ?? 0) + 1;
    this.seqByRegion.set(regionId, nextSeq);

    const timer = setTimeout(() => {
      void this.executePending(regionId);
    }, this.debounceMs);

    this.pendingByRegion.set(regionId, {
      payload: { ...payload },
      seq: nextSeq,
      timer,
    });

    this.setState(regionId, {
      status: 'dirty',
      error: null,
      lastSavedAt: this.getState(regionId).lastSavedAt,
    });

    return nextSeq;
  }

  /**
   * Immediately executes pending debounced save(s) and waits for any in-flight
   * save(s) for the target region(s) to finish.
   */
  public async flush(regionId?: string): Promise<boolean> {
    if (regionId) {
      if (this.pendingByRegion.has(regionId)) {
        return this.executePending(regionId);
      }
      const inFlight = this.inFlightByRegion.get(regionId);
      if (inFlight) {
        return inFlight;
      }
      return !this.failedByRegion.has(regionId);
    }

    const targetIds = new Set<string>([
      ...this.pendingByRegion.keys(),
      ...this.inFlightByRegion.keys(),
    ]);
    if (targetIds.size === 0) return true;

    const results = await Promise.all(Array.from(targetIds).map((id) => this.flush(id)));
    return results.every(Boolean);
  }

  /**
   * Retries a failed save (or flushes pending edits if user kept typing).
   */
  public async retry(regionId: string, overridePayload?: TranslationSavePayload): Promise<boolean> {
    if (overridePayload) {
      const prevPending = this.pendingByRegion.get(regionId);
      if (prevPending?.timer) {
        clearTimeout(prevPending.timer);
      }
      this.failedByRegion.delete(regionId);
      const nextSeq = (this.seqByRegion.get(regionId) ?? 0) + 1;
      this.seqByRegion.set(regionId, nextSeq);
      this.pendingByRegion.set(regionId, {
        payload: { ...overridePayload },
        seq: nextSeq,
        timer: null,
      });
      return this.executePending(regionId);
    }

    if (this.pendingByRegion.has(regionId)) {
      return this.executePending(regionId);
    }

    const failed = this.failedByRegion.get(regionId);
    if (!failed) return true;

    this.failedByRegion.delete(regionId);
    const nextSeq = (this.seqByRegion.get(regionId) ?? 0) + 1;
    this.seqByRegion.set(regionId, nextSeq);
    this.pendingByRegion.set(regionId, {
      payload: { ...failed.payload },
      seq: nextSeq,
      timer: null,
    });
    return this.executePending(regionId);
  }

  /**
   * Clears state for a deleted region or page switch after flushing.
   */
  public clearRegion(regionId: string): void {
    const pending = this.pendingByRegion.get(regionId);
    if (pending?.timer) {
      clearTimeout(pending.timer);
    }
    this.pendingByRegion.delete(regionId);
    this.failedByRegion.delete(regionId);
    this.stateByRegion.delete(regionId);
  }

  /**
   * Cancels all pending timers without triggering saves (for clean teardown when desired).
   */
  public cancelAllTimers(): void {
    for (const entry of this.pendingByRegion.values()) {
      if (entry.timer) {
        clearTimeout(entry.timer);
        entry.timer = null;
      }
    }
  }

  private async executePending(regionId: string): Promise<boolean> {
    const entry = this.pendingByRegion.get(regionId);
    if (!entry) {
      const inFlight = this.inFlightByRegion.get(regionId);
      return inFlight ? inFlight : true;
    }

    if (entry.timer) {
      clearTimeout(entry.timer);
    }
    this.pendingByRegion.delete(regionId);

    const { payload, seq } = entry;
    this.setState(regionId, {
      status: 'saving',
      error: null,
      lastSavedAt: this.getState(regionId).lastSavedAt,
    });

    let savePromise!: Promise<boolean>;
    savePromise = (async (): Promise<boolean> => {
      try {
        const result = await this.saveFn(payload);
        const isLatest = this.seqByRegion.get(regionId) === seq && !this.pendingByRegion.has(regionId);
        if (isLatest) {
          this.failedByRegion.delete(regionId);
          this.setState(regionId, {
            status: 'saved',
            error: null,
            lastSavedAt: Date.now(),
          });
        }
        this.onSaved?.(payload, result, isLatest);
        return true;
      } catch (err) {
        const errorMessage = err instanceof Error ? err.message : 'Failed to save translation.';
        const isLatest = this.seqByRegion.get(regionId) === seq && !this.pendingByRegion.has(regionId);
        if (isLatest) {
          this.failedByRegion.set(regionId, { payload, seq });
          this.setState(regionId, {
            status: 'error',
            error: errorMessage,
            lastSavedAt: this.getState(regionId).lastSavedAt,
          });
        }
        this.onError?.(payload, errorMessage, isLatest);
        return false;
      } finally {
        if (this.inFlightByRegion.get(regionId) === savePromise) {
          this.inFlightByRegion.delete(regionId);
        }
      }
    })();

    this.inFlightByRegion.set(regionId, savePromise);
    return savePromise;
  }

  private setState(regionId: string, state: TranslationRegionSaveState): void {
    this.stateByRegion.set(regionId, state);
    this.onStateChange?.(regionId, state);
  }
}
