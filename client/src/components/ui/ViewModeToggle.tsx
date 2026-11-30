import { LayoutGrid, List } from 'lucide-react';
import type { CollectionViewMode } from '../../../../shared/utils/collectionViewMode.ts';

interface ViewModeToggleProps {
  value: CollectionViewMode;
  onChange: (mode: CollectionViewMode) => void;
  ariaLabel: string;
}

export function ViewModeToggle({ value, onChange, ariaLabel }: ViewModeToggleProps) {
  return (
    <div
      role="group"
      aria-label={ariaLabel}
      className="inline-flex shrink-0 items-center rounded-md border border-[#222A36] bg-[#12161D] p-0.5"
    >
      <button
        type="button"
        onClick={() => onChange('grid')}
        aria-pressed={value === 'grid'}
        title="Grid view"
        className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-medium whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:outline-[#3B82F6] ${
          value === 'grid'
            ? 'bg-[#1D2430] text-[#E6EDF3]'
            : 'text-[#9AA5B4] hover:text-[#E6EDF3]'
        }`}
      >
        <LayoutGrid className="h-3.5 w-3.5" />
        <span>Grid</span>
      </button>
      <button
        type="button"
        onClick={() => onChange('list')}
        aria-pressed={value === 'list'}
        title="List view"
        className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-medium whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:outline-[#3B82F6] ${
          value === 'list'
            ? 'bg-[#1D2430] text-[#E6EDF3]'
            : 'text-[#9AA5B4] hover:text-[#E6EDF3]'
        }`}
      >
        <List className="h-3.5 w-3.5" />
        <span>List</span>
      </button>
    </div>
  );
}
