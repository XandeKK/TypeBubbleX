import { useEffect, useRef } from 'react';

export interface ContextMenuItem {
  id: string;
  label: string;
  danger?: boolean;
  disabled?: boolean;
  dividerBefore?: boolean;
  onSelect: () => void;
}

interface ContextMenuProps {
  open: boolean;
  x: number;
  y: number;
  items: ContextMenuItem[];
  onClose: () => void;
}

export function ContextMenu({ open, x, y, items, onClose }: ContextMenuProps) {
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        onClose();
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };

    window.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('scroll', onClose, true);
    return () => {
      window.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('scroll', onClose, true);
    };
  }, [open, onClose]);

  if (!open || items.length === 0) {
    return null;
  }

  const adjustedX = Math.min(x, window.innerWidth - 210);
  const adjustedY = Math.min(y, window.innerHeight - items.length * 36 - 24);

  return (
    <div
      ref={menuRef}
      role="menu"
      style={{ top: Math.max(8, adjustedY), left: Math.max(8, adjustedX) }}
      className="fixed z-50 min-w-[190px] rounded-md border border-[#2E3848] bg-[#171C25] py-1 shadow-2xl"
    >
      {items.map((item) => (
        <div key={item.id}>
          {item.dividerBefore ? <div className="my-1 border-t border-[#222A36]" /> : null}
          <button
            type="button"
            role="menuitem"
            disabled={item.disabled}
            onClick={() => {
              onClose();
              item.onSelect();
            }}
            className={`flex w-full items-center px-3 py-1.5 text-left text-xs font-medium transition-colors disabled:opacity-40 ${
              item.danger
                ? 'text-[#FCA5A5] hover:bg-[#DC2626]/20'
                : 'text-[#E6EDF3] hover:bg-[#222B3A]'
            }`}
          >
            {item.label}
          </button>
        </div>
      ))}
    </div>
  );
}
