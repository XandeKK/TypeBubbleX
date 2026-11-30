export type FloatingNotificationVariant = 'success' | 'info' | 'warning' | 'error';

export interface FloatingNotificationItem {
  id: string;
  message: string;
  variant: FloatingNotificationVariant;
  persistent: boolean;
  createdAt: number;
  updatedAt: number;
  onDismiss?: () => void;
}

export interface UpsertNotificationInput {
  message: string;
  variant?: FloatingNotificationVariant;
  persistent?: boolean;
  autoDismissMs?: number;
  onDismiss?: () => void;
}

export const MAX_VISIBLE_NOTIFICATIONS = 3;
export const DEFAULT_FLOATING_AUTO_DISMISS_MS = 4500;

interface TimerAdapter {
  setTimeout: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  clearTimeout: (handle: ReturnType<typeof setTimeout>) => void;
  now: () => number;
}

const defaultTimers: TimerAdapter = {
  setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
  clearTimeout: (handle) => globalThis.clearTimeout(handle),
  now: () => Date.now(),
};

export interface NotificationStore {
  subscribe: (listener: () => void) => () => void;
  getSnapshot: () => readonly FloatingNotificationItem[];
  upsert: (id: string, input: UpsertNotificationInput) => void;
  remove: (id: string) => void;
  dismiss: (id: string) => void;
  clear: () => void;
}

/**
 * Creates a lightweight, framework-agnostic store for application-wide floating notifications.
 *
 * Guarantees:
 * - Slot-keyed updates replace existing notifications from the same source instead of stacking.
 * - Identical active messages with the same variant are deduplicated.
 * - Stack size is capped to prevent accumulation or overlap, preserving persistent errors/warnings
 *   over transient success/info notifications when evicting.
 * - Temporary success/info notifications auto-dismiss; errors/warnings persist until dismissed.
 */
export function createNotificationStore(
  options: { maxVisible?: number; timers?: TimerAdapter } = {}
): NotificationStore {
  const maxVisible = Math.max(1, options.maxVisible ?? MAX_VISIBLE_NOTIFICATIONS);
  const timers = options.timers ?? defaultTimers;

  let items: FloatingNotificationItem[] = [];
  const listeners = new Set<() => void>();
  const autoDismissHandles = new Map<string, ReturnType<typeof setTimeout>>();

  const emit = () => {
    for (const listener of listeners) {
      listener();
    }
  };

  const clearTimer = (id: string) => {
    const existing = autoDismissHandles.get(id);
    if (existing !== undefined) {
      timers.clearTimeout(existing);
      autoDismissHandles.delete(id);
    }
  };

  const enforceCap = (nextItems: FloatingNotificationItem[]): FloatingNotificationItem[] => {
    if (nextItems.length <= maxVisible) return nextItems;
    const trimmed = [...nextItems];
    while (trimmed.length > maxVisible) {
      // Evict the oldest non-persistent notification first so errors/warnings stay visible
      const transientIndex = trimmed.findIndex((item) => !item.persistent);
      const evictIndex = transientIndex >= 0 ? transientIndex : 0;
      const [evicted] = trimmed.splice(evictIndex, 1);
      if (evicted) {
        clearTimer(evicted.id);
      }
    }
    return trimmed;
  };

  const dismiss = (id: string) => {
    clearTimer(id);
    const existing = items.find((item) => item.id === id);
    if (!existing) return;
    items = items.filter((item) => item.id !== id);
    emit();
    existing.onDismiss?.();
  };

  const remove = (id: string) => {
    clearTimer(id);
    if (!items.some((item) => item.id === id)) return;
    items = items.filter((item) => item.id !== id);
    emit();
  };

  const upsert = (id: string, input: UpsertNotificationInput) => {
    const message = input.message.trim();
    if (!message) {
      remove(id);
      return;
    }

    const variant: FloatingNotificationVariant = input.variant ?? 'success';
    const persistent =
      input.persistent !== undefined
        ? input.persistent
        : variant === 'error' || variant === 'warning';
    const now = timers.now();

    clearTimer(id);

    // Deduplicate identical active messages from other slots so notices never pile up
    const deduped = items.filter((item) => {
      if (item.id === id) return true;
      const isDuplicate = item.message === message && item.variant === variant;
      if (isDuplicate) {
        clearTimer(item.id);
        return false;
      }
      return true;
    });

    const existingIndex = deduped.findIndex((item) => item.id === id);
    let nextItems: FloatingNotificationItem[];

    if (existingIndex >= 0) {
      const existing = deduped[existingIndex];
      const updatedItem: FloatingNotificationItem = {
        ...existing,
        message,
        variant,
        persistent,
        updatedAt: now,
        onDismiss: input.onDismiss,
      };
      // Move updated item to the end (most recent)
      nextItems = [
        ...deduped.slice(0, existingIndex),
        ...deduped.slice(existingIndex + 1),
        updatedItem,
      ];
    } else {
      nextItems = [
        ...deduped,
        {
          id,
          message,
          variant,
          persistent,
          createdAt: now,
          updatedAt: now,
          onDismiss: input.onDismiss,
        },
      ];
    }

    items = enforceCap(nextItems);

    if (!persistent) {
      const durationMs = input.autoDismissMs ?? DEFAULT_FLOATING_AUTO_DISMISS_MS;
      if (durationMs > 0) {
        const handle = timers.setTimeout(() => {
          dismiss(id);
        }, durationMs);
        autoDismissHandles.set(id, handle);
      }
    }

    emit();
  };

  const clear = () => {
    for (const id of autoDismissHandles.keys()) {
      clearTimer(id);
    }
    if (items.length === 0) return;
    items = [];
    emit();
  };

  return {
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getSnapshot: () => items,
    upsert,
    remove,
    dismiss,
    clear,
  };
}

export const notificationStore = createNotificationStore();
