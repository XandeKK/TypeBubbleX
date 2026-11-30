import { ChevronLeft, ChevronRight } from 'lucide-react';
import {
  formatPageOptionLabel,
  getPageNavigationState,
  type NavigablePageItem,
} from '../../../../shared/utils/pageNavigation.ts';

interface PageNavigatorProps<T extends NavigablePageItem> {
  pages: readonly T[];
  selectedPageId: string | null;
  onSelectPage: (pageId: string) => void;
  disabled?: boolean;
  /** Optional short suffix shown after "Page X / N" inside the dropdown options (e.g. cleaning status). */
  getPageSuffix?: (page: T) => string | null | undefined;
  className?: string;
}

/**
 * Compact page navigation bar arranged as:
 *   [Previous] [Page Selector Dropdown] [Next]
 *
 * Replaces long horizontal lists of P.1, P.2, P.3... buttons so chapters with many pages
 * stay compact and easy to navigate while preserving existing page-switch save handlers.
 */
export function PageNavigator<T extends NavigablePageItem>({
  pages,
  selectedPageId,
  onSelectPage,
  disabled = false,
  getPageSuffix,
  className = '',
}: PageNavigatorProps<T>) {
  const nav = getPageNavigationState(pages, selectedPageId);
  const prevDisabled = disabled || !nav.canGoPrev || !nav.prevPageId;
  const nextDisabled = disabled || !nav.canGoNext || !nav.nextPageId;
  const selectDisabled = disabled || nav.totalPages === 0;

  return (
    <div
      data-testid="page-navigator"
      className={`inline-flex items-center gap-1 rounded border border-[#222A36] bg-[#0B0D11] p-0.5 ${className}`}
    >
      <button
        type="button"
        disabled={prevDisabled}
        onClick={() => {
          if (nav.prevPageId) onSelectPage(nav.prevPageId);
        }}
        title={prevDisabled ? 'Already on the first page' : 'Previous page'}
        aria-label="Previous page"
        className="inline-flex h-6 items-center gap-1 rounded px-2 text-[11px] font-medium text-[#E6EDF3] whitespace-nowrap shrink-0 transition-colors hover:bg-[#1D2430] disabled:pointer-events-none disabled:opacity-35"
      >
        <ChevronLeft className="h-3.5 w-3.5 shrink-0" />
        <span>Previous</span>
      </button>

      <select
        aria-label="Jump to page"
        disabled={selectDisabled}
        value={selectedPageId ?? pages[0]?.id ?? ''}
        onChange={(e) => {
          const nextId = e.target.value;
          if (nextId && nextId !== selectedPageId) {
            onSelectPage(nextId);
          }
        }}
        className="h-6 min-w-[116px] max-w-[200px] rounded border border-[#222A36] bg-[#12161D] px-2 font-mono-tabular text-[11px] font-medium text-[#E6EDF3] focus:border-[#3B82F6] focus:outline-none disabled:opacity-50"
      >
        {pages.length === 0 ? (
          <option value="">No pages</option>
        ) : (
          pages.map((page) => (
            <option key={page.id} value={page.id}>
              {formatPageOptionLabel(page.page_number, nav.totalPages, getPageSuffix?.(page))}
            </option>
          ))
        )}
      </select>

      <button
        type="button"
        disabled={nextDisabled}
        onClick={() => {
          if (nav.nextPageId) onSelectPage(nav.nextPageId);
        }}
        title={nextDisabled ? 'Already on the last page' : 'Next page'}
        aria-label="Next page"
        className="inline-flex h-6 items-center gap-1 rounded px-2 text-[11px] font-medium text-[#E6EDF3] whitespace-nowrap shrink-0 transition-colors hover:bg-[#1D2430] disabled:pointer-events-none disabled:opacity-35"
      >
        <span>Next</span>
        <ChevronRight className="h-3.5 w-3.5 shrink-0" />
      </button>
    </div>
  );
}
