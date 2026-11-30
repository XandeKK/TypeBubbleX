export type CollectionViewMode = 'grid' | 'list';

export type CollectionSectionKey = 'work_manager' | 'chapters' | 'characters' | 'locations';

export const DEFAULT_COLLECTION_VIEW_MODE: CollectionViewMode = 'grid';

export const COLLECTION_VIEW_STORAGE_KEYS: Record<CollectionSectionKey, string> = {
  work_manager: 'typebubblex.work_manager_view_mode',
  chapters: 'typebubblex.chapters_view_mode',
  characters: 'typebubblex.characters_view_mode',
  locations: 'typebubblex.locations_view_mode',
};

export function normalizeCollectionViewMode(value: unknown): CollectionViewMode {
  return value === 'list' ? 'list' : 'grid';
}

export function resolveChapterPreviewAssetId(chapter: {
  cover_asset_id?: string | null;
  preview_asset_id?: string | null;
}): string | null {
  return chapter.cover_asset_id ?? chapter.preview_asset_id ?? null;
}

export function readCachedCollectionViewMode(section: CollectionSectionKey): CollectionViewMode {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return DEFAULT_COLLECTION_VIEW_MODE;
    }
    const raw = window.localStorage.getItem(COLLECTION_VIEW_STORAGE_KEYS[section]);
    return normalizeCollectionViewMode(raw);
  } catch {
    return DEFAULT_COLLECTION_VIEW_MODE;
  }
}

export function writeCachedCollectionViewMode(
  section: CollectionSectionKey,
  mode: CollectionViewMode
): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return;
    }
    window.localStorage.setItem(
      COLLECTION_VIEW_STORAGE_KEYS[section],
      normalizeCollectionViewMode(mode)
    );
  } catch {
    // Non-fatal in restricted storage environments
  }
}
