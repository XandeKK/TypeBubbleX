import { X } from 'lucide-react';
import { ErrorBoundary } from '../ui/ErrorBoundary.tsx';
import { FontManagerView, type AppliedFontSelection } from './FontManagerView.tsx';

interface FontManagerModalProps {
  open: boolean;
  onClose: () => void;
  selectedFontFamily?: string;
  onApplyFontFamily?: (familyName: string) => void;
  onApplyFontSelection?: (selection: AppliedFontSelection) => void;
}

export function FontManagerModal({
  open,
  onClose,
  selectedFontFamily,
  onApplyFontFamily,
  onApplyFontSelection,
}: FontManagerModalProps) {
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
      <div className="relative flex max-h-[88vh] w-full max-w-5xl flex-col overflow-hidden rounded-lg border border-[#2B3544] bg-[#0B0D11] shadow-2xl">
        <div className="flex h-11 shrink-0 items-center justify-between border-b border-[#222A36] bg-[#12161D] px-4">
          <span className="text-xs font-semibold text-[#E6EDF3]">
            Typesetting Font Library
          </span>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close font manager"
            className="inline-flex h-7 w-7 items-center justify-center rounded text-[#9AA5B4] hover:bg-[#1D2430] hover:text-[#E6EDF3]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4">
          <ErrorBoundary sectionLabel="Font Manager">
            <FontManagerView
              compact
              selectedFontFamily={selectedFontFamily}
              onSelectFontFamily={(family) => {
                onApplyFontFamily?.(family);
                if (!onApplyFontSelection) {
                  onClose();
                }
              }}
              onSelectFont={(selection) => {
                if (onApplyFontSelection) {
                  onApplyFontSelection(selection);
                } else {
                  onApplyFontFamily?.(selection.fontFamily);
                }
                onClose();
              }}
            />
          </ErrorBoundary>
        </div>
      </div>
    </div>
  );
}
