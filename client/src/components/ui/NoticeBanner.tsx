import { useEffect, useId, useRef } from 'react';
import {
  notificationStore,
  type FloatingNotificationVariant,
} from '../../services/notificationStore.ts';

interface NoticeBannerProps {
  message: string | null;
  onDismiss?: () => void;
  variant?: FloatingNotificationVariant;
  persistent?: boolean;
  className?: string;
  size?: 'xs' | 'sm';
}

/**
 * Floating notification publisher compatible with all existing views.
 *
 * Syncs its message into the global FloatingNotificationViewport and renders `null` inline
 * so notifications never occupy layout space, push editor toolbars down, or resize workspaces.
 *
 * - `success` and `info` notifications auto-dismiss (both via `useAutoDismissNotice` and store timer).
 * - `error` and `warning` notifications persist until manually dismissed or cleared.
 */
export function NoticeBanner({
  message,
  onDismiss,
  variant = 'success',
  persistent,
}: NoticeBannerProps) {
  const slotId = useId();
  const onDismissRef = useRef(onDismiss);
  onDismissRef.current = onDismiss;

  useEffect(() => {
    if (message && message.trim().length > 0) {
      notificationStore.upsert(slotId, {
        message,
        variant,
        persistent,
        onDismiss: () => onDismissRef.current?.(),
      });
    } else {
      notificationStore.remove(slotId);
    }
  }, [slotId, message, variant, persistent]);

  useEffect(() => {
    return () => {
      notificationStore.remove(slotId);
    };
  }, [slotId]);

  return null;
}
