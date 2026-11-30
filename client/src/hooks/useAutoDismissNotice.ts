import { useCallback, useEffect, useRef, useState } from 'react';

export const DEFAULT_NOTICE_DURATION_MS = 4500;

export interface AutoDismissTimerController {
  show: (message: string | null) => void;
  clear: () => void;
  dispose: () => void;
  getMessage: () => string | null;
}

/**
 * Pure timer controller backing `useAutoDismissNotice` so expiration,
 * replacement, timer reset, and cleanup can be unit-tested deterministically.
 */
export function createAutoDismissNoticeController(
  onChange: (message: string | null) => void,
  durationMs: number = DEFAULT_NOTICE_DURATION_MS
): AutoDismissTimerController {
  let current: string | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const cancelTimer = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };

  const clear = () => {
    cancelTimer();
    if (current !== null) {
      current = null;
      onChange(null);
    }
  };

  const show = (message: string | null) => {
    cancelTimer();
    const normalized = message && message.trim().length > 0 ? message : null;
    current = normalized;
    onChange(normalized);

    if (normalized !== null && durationMs > 0) {
      timer = setTimeout(() => {
        timer = null;
        current = null;
        onChange(null);
      }, durationMs);
    }
  };

  const dispose = () => {
    cancelTimer();
    current = null;
  };

  return {
    show,
    clear,
    dispose,
    getMessage: () => current,
  };
}

/**
 * Drop-in replacement for transient `useState<string | null>(null)` notices.
 *
 * - Automatically dismisses informational/success messages after `durationMs`.
 * - Replaces any active message cleanly and resets the auto-dismiss timer.
 * - Cleans up its timer on unmount or manual dismiss (`setNotice(null)`).
 */
export function useAutoDismissNotice(
  durationMs: number = DEFAULT_NOTICE_DURATION_MS
): [string | null, (next: string | null) => void, () => void] {
  const [notice, setNoticeState] = useState<string | null>(null);
  const controllerRef = useRef<AutoDismissTimerController | null>(null);

  if (!controllerRef.current) {
    controllerRef.current = createAutoDismissNoticeController((msg) => {
      setNoticeState(msg);
    }, durationMs);
  }

  useEffect(() => {
    return () => {
      controllerRef.current?.dispose();
    };
  }, []);

  const setNotice = useCallback((next: string | null) => {
    controllerRef.current?.show(next);
  }, []);

  const clearNotice = useCallback(() => {
    controllerRef.current?.clear();
  }, []);

  return [notice, setNotice, clearNotice];
}
