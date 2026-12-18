import { X } from 'lucide-react';
import { useEffect, type ReactNode } from 'react';

interface ModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children: ReactNode;
  footer?: ReactNode;
  maxWidthClass?: string;
}

export function Modal({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  maxWidthClass = 'max-w-lg',
}: ModalProps) {
  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [open, onClose]);

  if (!open) {
    return null;
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center overflow-hidden bg-black/70 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="modal-title"
    >
      <div
        className={`flex max-h-[calc(100dvh-32px)] w-full ${maxWidthClass} flex-col overflow-hidden rounded-lg border border-[#2B3544] bg-[#12161D] shadow-2xl`}
      >
        <div className="flex shrink-0 items-start justify-between gap-4 border-b border-[#222A36] px-6 py-4">
          <div className="min-w-0">
            <h2 id="modal-title" className="font-display text-base font-semibold text-[#E6EDF3]">
              {title}
            </h2>
            {description ? (
              <p className="mt-1 text-xs text-[#9AA5B4]">{description}</p>
            ) : null}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close dialog"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-[#9AA5B4] transition-colors hover:bg-[#1D2430] hover:text-[#E6EDF3] focus-visible:outline-2 focus-visible:outline-[#3B82F6]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-6">{children}</div>
        {footer ? (
          <div className="shrink-0 border-t border-[#222A36] bg-[#12161D] px-6 py-3.5">
            {footer}
          </div>
        ) : null}
      </div>
    </div>
  );
}
