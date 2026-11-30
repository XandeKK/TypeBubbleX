export interface NavigablePageItem {
  id: string;
  page_number: number;
}

export interface PageNavigationState {
  currentIndex: number;
  totalPages: number;
  currentPageNumber: number | null;
  prevPageId: string | null;
  nextPageId: string | null;
  canGoPrev: boolean;
  canGoNext: boolean;
}

/**
 * Computes Previous/Next targets and boundary disabled states for compact page navigation.
 */
export function getPageNavigationState<T extends NavigablePageItem>(
  pages: readonly T[],
  selectedPageId: string | null | undefined
): PageNavigationState {
  const totalPages = pages.length;
  if (totalPages === 0) {
    return {
      currentIndex: -1,
      totalPages: 0,
      currentPageNumber: null,
      prevPageId: null,
      nextPageId: null,
      canGoPrev: false,
      canGoNext: false,
    };
  }

  const foundIndex = selectedPageId
    ? pages.findIndex((page) => page.id === selectedPageId)
    : -1;
  const currentIndex = foundIndex >= 0 ? foundIndex : 0;
  const currentPage = pages[currentIndex] ?? null;
  const prevPage = currentIndex > 0 ? pages[currentIndex - 1] : null;
  const nextPage = currentIndex < totalPages - 1 ? pages[currentIndex + 1] : null;

  return {
    currentIndex,
    totalPages,
    currentPageNumber: currentPage?.page_number ?? null,
    prevPageId: prevPage?.id ?? null,
    nextPageId: nextPage?.id ?? null,
    canGoPrev: prevPage !== null,
    canGoNext: nextPage !== null,
  };
}

/**
 * Formats a concise page selector dropdown label clearly showing current page and total pages.
 */
export function formatPageOptionLabel(
  pageNumber: number,
  totalPages: number,
  suffix?: string | null
): string {
  const base = `Page ${pageNumber} / ${totalPages}`;
  const cleanSuffix = suffix?.trim();
  return cleanSuffix ? `${base} · ${cleanSuffix}` : base;
}
