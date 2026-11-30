import { AlertCircle, AlertTriangle, CheckCircle2, Info, X } from 'lucide-react';
import { useSyncExternalStore } from 'react';
import {
  notificationStore,
  type FloatingNotificationItem,
  type FloatingNotificationVariant,
} from '../../services/notificationStore.ts';

const VARIANT_STYLES: Record<
  FloatingNotificationVariant,
  {
    container: string;
    icon: string;
    close: string;
    label: string;
  }
> = {
  success: {
    container: 'border-[#22C55E]/45 bg-[#111917]/95 text-[#DCFCE7]',
    icon: 'text-[#4ADE80]',
    close: 'text-[#86EFAC]/80 hover:bg-[#22C55E]/20 hover:text-[#DCFCE7]',
    label: 'Success',
  },
  info: {
    container: 'border-[#3B82F6]/45 bg-[#111622]/95 text-[#DBEAFE]',
    icon: 'text-[#60A5FA]',
    close: 'text-[#93C5FD]/80 hover:bg-[#3B82F6]/20 hover:text-[#EFF6FF]',
    label: 'Info',
  },
  warning: {
    container: 'border-[#F59E0B]/50 bg-[#1C1810]/95 text-[#FEF3C7]',
    icon: 'text-[#FBBF24]',
    close: 'text-[#FCD34D]/80 hover:bg-[#F59E0B]/20 hover:text-[#FFFBEB]',
    label: 'Warning',
  },
  error: {
    container: 'border-[#EF4444]/55 bg-[#1F1215]/95 text-[#FEE2E2]',
    icon: 'text-[#F87171]',
    close: 'text-[#FCA5A5]/80 hover:bg-[#EF4444]/20 hover:text-[#FEF2F2]',
    label: 'Error',
  },
};

function VariantIcon({ variant }: { variant: FloatingNotificationVariant }) {
  const iconClass = `mt-0.5 h-4 w-4 shrink-0 ${VARIANT_STYLES[variant].icon}`;
  switch (variant) {
    case 'error':
      return <AlertCircle className={iconClass} aria-hidden="true" />;
    case 'warning':
      return <AlertTriangle className={iconClass} aria-hidden="true" />;
    case 'info':
      return <Info className={iconClass} aria-hidden="true" />;
    case 'success':
    default:
      return <CheckCircle2 className={iconClass} aria-hidden="true" />;
  }
}

function FloatingNotificationCard({ item }: { item: FloatingNotificationItem }) {
  const styles = VARIANT_STYLES[item.variant];
  const isAlert = item.variant === 'error' || item.variant === 'warning';

  return (
    <div
      role={isAlert ? 'alert' : 'status'}
      aria-live={isAlert ? 'assertive' : 'polite'}
      data-testid={`floating-notification-${item.variant}`}
      className={`pointer-events-auto flex w-full items-start gap-2.5 rounded-lg border px-3.5 py-2.5 text-xs leading-relaxed shadow-xl shadow-black/45 backdrop-blur-md transition-all duration-150 ${styles.container}`}
    >
      <VariantIcon variant={item.variant} />
      <div className="min-w-0 flex-1 break-words">
        <span className="sr-only">{styles.label}: </span>
        {item.message}
      </div>
      <button
        type="button"
        onClick={() => notificationStore.dismiss(item.id)}
        aria-label="Dismiss notification"
        className={`-mr-1 -mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded transition-colors ${styles.close}`}
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}

/**
 * Application-wide fixed floating notification viewport.
 * Anchored near top-right without occupying document flow, shifting layout, or blocking canvas tools.
 */
export function FloatingNotificationViewport() {
  const items = useSyncExternalStore(
    notificationStore.subscribe,
    notificationStore.getSnapshot,
    notificationStore.getSnapshot
  );

  if (items.length === 0) return null;

  return (
    <div
      data-testid="floating-notification-viewport"
      aria-label="Notifications"
      className="pointer-events-none fixed top-14 right-4 z-50 flex w-[calc(100vw-2rem)] max-w-sm flex-col gap-2"
    >
      {items.map((item) => (
        <FloatingNotificationCard key={item.id} item={item} />
      ))}
    </div>
  );
}
