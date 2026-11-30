import type { PageCleaningState, PageCleanVersionRecord } from '../types/phase7a.ts';

export type CleaningPreviewMode =
  | 'original'
  | 'detections'
  | 'mask_overlay'
  | 'inpaint_preview'
  | 'approved_clean'
  | 'side_by_side';

/**
 * Resolves the active Clean Version ID for initial page load or post-job refresh.
 *
 * Rules:
 * 1. If a newly completed inpainting job produced a non-rejected version, always select it
 *    so the user immediately sees their new Clean Version for review.
 * 2. Otherwise, if an explicitly approved Clean Version exists (`is_approved && status === 'approved'`),
 *    select it so approved state persists across page switches and reloads.
 * 3. Otherwise, inspect the chronologically newest version (`created_at DESC`):
 *    - If the newest version was explicitly `rejected`, return `null` so rejected results are
 *      never restored and older discarded candidates are not silently resurrected.
 *    - If the newest version is an unreviewed `candidate`, select it.
 */
export function resolveActiveCleanVersionId(
  versions: PageCleanVersionRecord[],
  preferredJobId?: string | null
): string | null {
  if (versions.length === 0) return null;

  if (preferredJobId) {
    const fromJob = versions.find(
      (v) => v.job_id === preferredJobId && v.status !== 'rejected'
    );
    if (fromJob) return fromJob.id;
  }

  const approved = versions.find((v) => v.is_approved && v.status === 'approved');
  if (approved) return approved.id;

  const newestByCreated = [...versions].sort((a, b) =>
    b.created_at.localeCompare(a.created_at)
  )[0];

  if (!newestByCreated || newestByCreated.status === 'rejected') {
    return null;
  }

  return newestByCreated.id;
}

/**
 * Resolves the Clean Version currently displayed in Clean Preview, Approved, or Side-by-Side mode.
 *
 * Guarantees:
 * - Rejected versions (`status === 'rejected'`) are NEVER returned as the active Clean Version.
 * - `approved_clean` mode strictly returns the explicitly approved version (or `null`).
 * - When `previewVersionId` is `null` (e.g., immediately after rejecting the displayed result),
 *   returns `null` instead of falling back to `versions[0]`.
 */
export function resolveInspectedCleanVersion(
  versions: PageCleanVersionRecord[],
  viewMode: string,
  previewVersionId: string | null
): PageCleanVersionRecord | null {
  const approved = versions.find((v) => v.is_approved && v.status === 'approved') ?? null;

  if (viewMode === 'approved_clean') {
    return approved;
  }

  if (!previewVersionId) {
    return null;
  }

  const matched = versions.find((v) => v.id === previewVersionId && v.status !== 'rejected');
  return matched ?? null;
}

/**
 * Returns true when the page has an approved or currently available (non-rejected) Clean Version.
 */
export function hasAvailableCleanVersion(
  state: Pick<PageCleaningState, 'clean_versions'> | null | undefined,
  preferredJobId?: string | null
): boolean {
  if (!state) return false;
  return resolveActiveCleanVersionId(state.clean_versions, preferredJobId) !== null;
}

/**
 * Returns true when the page has an explicitly approved Clean Version.
 */
export function hasApprovedCleanVersion(
  state: Pick<PageCleaningState, 'clean_versions'> | null | undefined
): boolean {
  if (!state) return false;
  return state.clean_versions.some((v) => v.is_approved && v.status === 'approved');
}

/**
 * Returns true when the page has a generated or saved cleaning mask.
 */
export function hasGeneratedCleaningMask(
  state: Pick<PageCleaningState, 'active_mask' | 'masks' | 'summary'> | null | undefined
): boolean {
  if (!state) return false;
  return Boolean(
    state.active_mask ||
      state.masks.length > 0 ||
      state.summary.active_mask_id ||
      state.summary.mask_count > 0
  );
}

/**
 * Determines the appropriate Cleaning preview mode based strictly on the destination page's
 * actual saved state and available content (never inherited from the previous page):
 *
 * 1. Approved or available Clean Version -> `side_by_side`
 * 2. No Clean Version, but generated masks exist -> `mask_overlay` (Mask Editor)
 * 3. Neither Clean Version nor masks -> `original` (Original Image)
 */
export function resolveAdaptiveCleaningViewMode(
  state: Pick<PageCleaningState, 'clean_versions' | 'active_mask' | 'masks' | 'summary'> | null | undefined,
  preferredJobId?: string | null
): CleaningPreviewMode {
  if (!state) return 'original';
  if (hasAvailableCleanVersion(state, preferredJobId)) {
    return 'side_by_side';
  }
  if (hasGeneratedCleaningMask(state)) {
    return 'mask_overlay';
  }
  return 'original';
}

/**
 * Optimistic preview mode derived from a page's summary status during page navigation
 * before the full PageCleaningState fetch resolves, preventing any flash of an empty Clean panel.
 */
export function resolveOptimisticCleaningViewModeFromStatus(
  status: string | null | undefined
): CleaningPreviewMode {
  if (status === 'clean_approved' || status === 'clean_available') {
    return 'side_by_side';
  }
  if (status === 'mask_available') {
    return 'mask_overlay';
  }
  return 'original';
}
