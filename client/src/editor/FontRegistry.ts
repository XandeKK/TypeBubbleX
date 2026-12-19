import type { EditorDocumentData, EditorLayer, TextLayer } from '../../../shared/types/editor.ts';
import type { FontCategoryEntity, FontEntity, FontListPayload } from '../../../shared/types/font.ts';
import {
  BUILTIN_SYSTEM_FONT_FAMILIES,
  groupFontsIntoFamilies,
  normalizeWeightValue,
  selectBestVariantInFamily,
  getVariantDisplayLabel,
  type FontFamilyGroup,
  type MissingFontReportItem,
  type ResolvedTextFont,
} from '../../../shared/utils/fontFamilies.ts';
import { resolveFontFileUrl } from '../api/httpClient.ts';

export const SYSTEM_FONT_FAMILIES = BUILTIN_SYSTEM_FONT_FAMILIES;

export type FontFaceLoadPurpose = 'preview' | 'active';
export type FontFaceLoadState = 'idle' | 'loading' | 'loaded' | 'error';

export interface FontRegistrySnapshot {
  fonts: FontEntity[];
  families: FontFamilyGroup[];
  categories: FontCategoryEntity[];
  loadedFamilies: string[];
  libraryLoaded: boolean;
  version: number;
}

export interface FontRegistryStats {
  totalFonts: number;
  totalFamilies: number;
  loadedFacesCount: number;
  pinnedFacesCount: number;
  previewFacesCount: number;
  failedFacesCount: number;
  pendingQueueCount: number;
  activeLoadsCount: number;
  maxPreviewFaces: number;
  maxConcurrentLoads: number;
}

export interface EnsureFontLoadedOptions {
  purpose?: FontFaceLoadPurpose;
  url?: string;
}

interface QueuedFontLoadTask {
  cssFamily: string;
  url: string;
  purpose: FontFaceLoadPurpose;
  promise: Promise<boolean>;
  resolve: (loaded: boolean) => void;
  cancelled: boolean;
}

const MAX_CONCURRENT_FONT_LOADS = 6;
const MAX_PREVIEW_FACES = 80;
const ACTIVE_EMIT_COALESCE_MS = 20;
const MAX_RESOLVED_FONT_CACHE = 512;

const SYSTEM_FAMILY_SET = new Set<string>(
  BUILTIN_SYSTEM_FONT_FAMILIES.map((f) => f.toLowerCase())
);
const KNOWN_GENERIC_OR_BUILTIN_FAMILIES = new Set<string>([
  ...BUILTIN_SYSTEM_FONT_FAMILIES.map((f) => f.toLowerCase()),
  'sans-serif',
  'serif',
  'monospace',
  'cursive',
  'fantasy',
  'system-ui',
]);

/**
 * Coordinates custom font metadata and lazy, bounded browser FontFace registration.
 *
 * Key scalability invariants (tested with 3,570+ installed fonts):
 * 1. `syncFromLibrary()` NEVER eagerly loads FontFace binaries into `document.fonts`.
 * 2. Fonts are loaded strictly on demand via a concurrency-capped queue (max 6 concurrent loads).
 * 3. Active editor / compare fonts are pinned by owner ID and never evicted while in use.
 * 4. Non-pinned preview faces are bounded by an LRU cache (`MAX_PREVIEW_FACES = 80`) and
 *    evicted cleanly via `document.fonts.delete(face)` when browsing large libraries.
 * 5. Preview loads notify only per-face subscribers (`subscribeFace`) — they NEVER bump
 *    the global library version or trigger PixiJS / workspace re-renders.
 * 6. Family/variant resolution uses O(1) indexed maps + bounded memoization so resolving
 *    text layers never linearly scans thousands of fonts during editing or rendering.
 */
class FontRegistry {
  private fonts: FontEntity[] = [];
  private families: FontFamilyGroup[] = [];
  private categories: FontCategoryEntity[] = [];
  private libraryLoaded = false;
  private libraryRevision = 0;

  private fontById = new Map<string, FontEntity>();
  private fontByCssName = new Map<string, FontEntity>();
  private groupByVariantId = new Map<string, FontFamilyGroup>();
  private groupByCssName = new Map<string, FontFamilyGroup>();
  private groupByFamilyKey = new Map<string, FontFamilyGroup>();
  private groupByAliasLower = new Map<string, FontFamilyGroup>();
  private resolvedFontCache = new Map<string, ResolvedTextFont>();
  private missingFontsCache = new WeakMap<
    EditorLayer[],
    { revision: number; items: MissingFontReportItem[] }
  >();
  private cachedSelectableFamilies: Array<{
    family: string;
    label: string;
    isCustom: boolean;
    group?: FontFamilyGroup;
    font?: FontEntity;
  }> | null = null;
  private resolveFontUrlFn: (fontId: string) => string | null = resolveFontFileUrl;

  // Browser FontFace tracking
  private loadedFaceKeys = new Map<string, string>(); // cssFamily -> loaded URL signature
  private loadedFaces = new Map<string, FontFace>(); // cssFamily -> FontFace instance
  private previewLruOrder = new Map<string, number>(); // cssFamily -> monotonic access tick
  private lruTick = 0;
  private failedFaceKeys = new Map<string, { url: string; reason: string }>();

  // Owner-scoped active font pinning (prevents eviction of fonts used by open editors or compare mode)
  private pinnedSetsByOwner = new Map<string, Set<string>>();
  private pinnedCssFamilies = new Set<string>();

  // Concurrency-capped load queue
  private loadQueue: QueuedFontLoadTask[] = [];
  private queuedByCssName = new Map<string, QueuedFontLoadTask>();
  private inFlightByCssName = new Map<
    string,
    { url: string; purpose: FontFaceLoadPurpose; promise: Promise<boolean> }
  >();
  private activeLoadCount = 0;

  // Global library / active-font subscribers (PixiJS, EditorPropertiesPanel, FontCombobox)
  private listeners = new Set<() => void>();
  private activeLoadListeners = new Set<(loadedCssFamilies: ReadonlySet<string>) => void>();
  private pendingActiveNotifiedFaces = new Set<string>();
  private activeEmitTimer: ReturnType<typeof setTimeout> | null = null;
  private version = 1;

  // Lightweight per-face subscribers (FontFamilyCard, FontCombobox rows)
  private faceListeners = new Map<string, Set<() => void>>();

  private snapshotCache: FontRegistrySnapshot = {
    fonts: [],
    families: [],
    categories: [],
    loadedFamilies: Array.from(SYSTEM_FONT_FAMILIES),
    libraryLoaded: false,
    version: 1,
  };

  public subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  /**
   * Subscribe specifically to coalesced batches of active/pinned font face load completions
   * (used by EditorEngine so it only re-renders when a font referenced by its open document loads).
   */
  public subscribeActiveFontLoads = (
    listener: (loadedCssFamilies: ReadonlySet<string>) => void
  ): (() => void) => {
    this.activeLoadListeners.add(listener);
    return () => {
      this.activeLoadListeners.delete(listener);
    };
  };

  /**
   * Subscribe to load state transitions for a single CSS font family name.
   * Preview loads only notify listeners of that exact face, avoiding global re-renders.
   */
  public subscribeFace = (cssFamily: string, listener: () => void): (() => void) => {
    let bucket = this.faceListeners.get(cssFamily);
    if (!bucket) {
      bucket = new Set();
      this.faceListeners.set(cssFamily, bucket);
    }
    bucket.add(listener);
    return () => {
      const current = this.faceListeners.get(cssFamily);
      if (!current) return;
      current.delete(listener);
      if (current.size === 0) {
        this.faceListeners.delete(cssFamily);
      }
    };
  };

  public getSnapshot = (): FontRegistrySnapshot => {
    return this.snapshotCache;
  };

  public getVersion(): number {
    return this.version;
  }

  public getFonts(): FontEntity[] {
    return this.fonts;
  }

  public getFamilyGroups(): FontFamilyGroup[] {
    return this.families;
  }

  public getCategories(): FontCategoryEntity[] {
    return this.categories;
  }

  public isLibraryLoaded(): boolean {
    return this.libraryLoaded;
  }

  public isSystemFamily(familyName: string): boolean {
    return SYSTEM_FAMILY_SET.has(familyName.trim().toLowerCase());
  }

  public isLoaded(familyName: string): boolean {
    if (this.isSystemFamily(familyName)) return true;
    return this.loadedFaceKeys.has(familyName);
  }

  public isPinned(cssFamily: string): boolean {
    return this.pinnedCssFamilies.has(cssFamily);
  }

  public getFaceLoadState(cssFamily: string): FontFaceLoadState {
    if (!cssFamily || this.isSystemFamily(cssFamily)) return 'loaded';
    if (this.loadedFaceKeys.has(cssFamily)) return 'loaded';
    if (this.inFlightByCssName.has(cssFamily) || this.queuedByCssName.has(cssFamily)) {
      return 'loading';
    }
    if (this.failedFaceKeys.has(cssFamily)) return 'error';
    return 'idle';
  }

  public getFaceError(cssFamily: string): string | null {
    return this.failedFaceKeys.get(cssFamily)?.reason ?? null;
  }

  public getStats(): FontRegistryStats {
    let pinnedLoaded = 0;
    let previewLoaded = 0;
    for (const cssName of this.loadedFaceKeys.keys()) {
      if (this.pinnedCssFamilies.has(cssName)) pinnedLoaded += 1;
      else previewLoaded += 1;
    }
    return {
      totalFonts: this.fonts.length,
      totalFamilies: this.families.length,
      loadedFacesCount: this.loadedFaceKeys.size,
      pinnedFacesCount: pinnedLoaded,
      previewFacesCount: previewLoaded,
      failedFacesCount: this.failedFaceKeys.size,
      pendingQueueCount: this.loadQueue.length,
      activeLoadsCount: this.activeLoadCount,
      maxPreviewFaces: MAX_PREVIEW_FACES,
      maxConcurrentLoads: MAX_CONCURRENT_FONT_LOADS,
    };
  }

  public setFontUrlResolver(resolver: (fontId: string) => string | null): void {
    this.resolveFontUrlFn = resolver;
  }

  /**
   * Registers font metadata received from paginated API responses so on-demand
   * FontFace loading works immediately even before a full library sync completes.
   */
  public registerMetadata(fonts: FontEntity[]): void {
    for (const font of fonts) {
      this.fontById.set(font.id, font);
      this.fontByCssName.set(font.family_name, font);
    }
  }

  public setPinnedSet(ownerId: string, cssFamilies: Iterable<string>): void {
    const next = new Set<string>();
    for (const cssName of cssFamilies) {
      if (cssName && !this.isSystemFamily(cssName)) {
        next.add(cssName);
      }
    }
    if (next.size === 0) {
      this.pinnedSetsByOwner.delete(ownerId);
    } else {
      this.pinnedSetsByOwner.set(ownerId, next);
    }
    this.rebuildPinnedUnion();
    this.evictPreviewLruIfNeeded();
  }

  public clearPinnedSet(ownerId: string): void {
    if (!this.pinnedSetsByOwner.has(ownerId)) return;
    this.pinnedSetsByOwner.delete(ownerId);
    this.rebuildPinnedUnion();
    this.evictPreviewLruIfNeeded();
  }

  private findFamilyGroupFast(
    fontRef: string,
    explicitVariantId?: string
  ): FontFamilyGroup | null {
    if (explicitVariantId) {
      const byVariant = this.groupByVariantId.get(explicitVariantId);
      if (byVariant) return byVariant;
    }

    const trimmed = fontRef.trim();
    if (!trimmed) return null;

    const byCss = this.groupByCssName.get(trimmed);
    if (byCss) return byCss;

    const lower = trimmed.toLowerCase();
    const byFamilyKey = this.groupByFamilyKey.get(lower);
    if (byFamilyKey) return byFamilyKey;

    return this.groupByAliasLower.get(lower) ?? null;
  }

  public resolveTextLayerFont(
    layer: Pick<TextLayer, 'fontFamily' | 'fontWeight' | 'italic' | 'fontVariantId' | 'fontDisplayName'>
  ): ResolvedTextFont {
    const cacheKey = `${layer.fontFamily || ''}|${layer.fontWeight || '400'}|${layer.italic ? 1 : 0}|${layer.fontVariantId || ''}|${layer.fontDisplayName || ''}`;
    const cached = this.resolvedFontCache.get(cacheKey);
    if (cached) {
      return cached;
    }

    const targetWeight = normalizeWeightValue(layer.fontWeight || '400');
    const targetItalic = Boolean(layer.italic);
    const wantsBold = targetWeight >= 600;

    let result: ResolvedTextFont;
    const group = this.findFamilyGroupFast(layer.fontFamily || '', layer.fontVariantId);
    if (group) {
      const selection = selectBestVariantInFamily(group, {
        targetWeight,
        targetItalic,
        explicitVariantId: layer.fontVariantId,
      });

      const variant = selection.variant;
      const variantLabel = getVariantDisplayLabel(variant);
      const cssWeight = selection.isSyntheticBold ? String(targetWeight) : '400';
      const cssStyle: 'normal' | 'italic' = selection.isSyntheticItalic ? 'italic' : 'normal';

      const statusParts: string[] = [variantLabel];
      if (selection.isSyntheticBold && selection.isSyntheticItalic) {
        statusParts.push('Synthetic Bold & Italic');
      } else if (selection.isSyntheticBold) {
        statusParts.push('Synthetic Bold');
      } else if (selection.isSyntheticItalic) {
        statusParts.push('Synthetic Italic');
      } else if (wantsBold || targetItalic) {
        statusParts.push('Real Variant');
      }

      result = {
        status: 'installed',
        cssFamily: variant.family_name,
        cssWeight,
        cssStyle,
        familyGroup: group,
        matchedVariant: variant,
        familyLabel: group.displayLabel,
        variantStatusLabel: statusParts.join(' · '),
        isBoldRequested: wantsBold,
        isItalicRequested: targetItalic,
        isRealBold: selection.isRealBold,
        isSyntheticBold: selection.isSyntheticBold,
        isRealItalic: selection.isRealItalic,
        isSyntheticItalic: selection.isSyntheticItalic,
        isFallback: false,
        missingLabel: null,
      };
    } else {
      const normalizedRef = (layer.fontFamily || '').trim();
      if (!normalizedRef || KNOWN_GENERIC_OR_BUILTIN_FAMILIES.has(normalizedRef.toLowerCase())) {
        const systemName = normalizedRef || 'DM Sans';
        result = {
          status: 'system',
          cssFamily: systemName,
          cssWeight: String(targetWeight),
          cssStyle: targetItalic ? 'italic' : 'normal',
          familyGroup: null,
          matchedVariant: null,
          familyLabel: systemName,
          variantStatusLabel: 'System Font',
          isBoldRequested: wantsBold,
          isItalicRequested: targetItalic,
          isRealBold: wantsBold,
          isSyntheticBold: false,
          isRealItalic: targetItalic,
          isSyntheticItalic: false,
          isFallback: false,
          missingLabel: null,
        };
      } else {
        const missingLabel = layer.fontDisplayName?.trim() || normalizedRef;
        result = {
          status: 'missing',
          cssFamily: 'DM Sans',
          cssWeight: String(targetWeight),
          cssStyle: targetItalic ? 'italic' : 'normal',
          familyGroup: null,
          matchedVariant: null,
          familyLabel: missingLabel,
          variantStatusLabel: 'Missing Font · Fallback (DM Sans)',
          isBoldRequested: wantsBold,
          isItalicRequested: targetItalic,
          isRealBold: false,
          isSyntheticBold: wantsBold,
          isRealItalic: false,
          isSyntheticItalic: targetItalic,
          isFallback: true,
          missingLabel,
        };
      }
    }

    if (this.resolvedFontCache.size >= MAX_RESOLVED_FONT_CACHE) {
      this.resolvedFontCache.clear();
    }
    this.resolvedFontCache.set(cacheKey, result);
    return result;
  }

  public detectMissingFonts(document: EditorDocumentData | null | undefined): MissingFontReportItem[] {
    if (!this.libraryLoaded || !document || !Array.isArray(document.layers)) return [];
    const cached = this.missingFontsCache.get(document.layers);
    if (cached && cached.revision === this.libraryRevision) {
      return cached.items;
    }

    const byFamily = new Map<string, MissingFontReportItem>();
    for (const layer of document.layers) {
      if (layer.type !== 'text') continue;
      const resolved = this.resolveTextLayerFont(layer);
      if (resolved.status !== 'missing') continue;

      const key = layer.fontFamily.trim();
      const existing = byFamily.get(key);
      const candidateLabel = layer.fontDisplayName?.trim() || key;
      if (existing) {
        existing.layerIds.push(layer.id);
        existing.layerCount += 1;
        if (existing.storedLabel === key && candidateLabel !== key) {
          existing.storedLabel = candidateLabel;
        }
      } else {
        byFamily.set(key, {
          fontFamily: key,
          storedLabel: candidateLabel,
          layerIds: [layer.id],
          layerCount: 1,
        });
      }
    }

    const items = Array.from(byFamily.values());
    this.missingFontsCache.set(document.layers, { revision: this.libraryRevision, items });
    return items;
  }

  public getDocumentCssFamilies(document: EditorDocumentData | null | undefined): Set<string> {
    const result = new Set<string>();
    if (!document) return result;
    for (const layer of document.layers) {
      if (layer.type !== 'text') continue;
      const resolved = this.resolveTextLayerFont(layer);
      if (resolved.status === 'installed' && resolved.matchedVariant) {
        result.add(resolved.matchedVariant.family_name);
      }
    }
    return result;
  }

  public getAllSelectableFamilies(): Array<{
    family: string;
    label: string;
    isCustom: boolean;
    group?: FontFamilyGroup;
    font?: FontEntity;
  }> {
    if (this.cachedSelectableFamilies) {
      return this.cachedSelectableFamilies;
    }
    const custom = this.families.map((group) => ({
      family: group.familyName,
      label: group.displayLabel,
      isCustom: true,
      group,
      font: group.defaultVariant,
    }));
    const system = SYSTEM_FONT_FAMILIES.map((family) => ({
      family,
      label: family,
      isCustom: false,
    }));
    this.cachedSelectableFamilies = [...custom, ...system];
    return this.cachedSelectableFamilies;
  }

  private rebuildLookupIndexes(): void {
    this.groupByVariantId.clear();
    this.groupByCssName.clear();
    this.groupByFamilyKey.clear();
    this.groupByAliasLower.clear();
    this.resolvedFontCache.clear();
    this.cachedSelectableFamilies = null;
    this.libraryRevision += 1;

    for (const group of this.families) {
      if (!this.groupByFamilyKey.has(group.familyKey)) {
        this.groupByFamilyKey.set(group.familyKey, group);
      }
      for (const alias of group.aliases) {
        const key = alias.toLowerCase();
        if (key && !this.groupByAliasLower.has(key)) {
          this.groupByAliasLower.set(key, group);
        }
      }
      for (const variant of group.variants) {
        this.groupByVariantId.set(variant.id, group);
        this.groupByCssName.set(variant.family_name, group);
        const dispKey = variant.display_name?.toLowerCase();
        if (dispKey && !this.groupByAliasLower.has(dispKey)) {
          this.groupByAliasLower.set(dispKey, group);
        }
        const fullKey = variant.full_name?.toLowerCase();
        if (fullKey && !this.groupByAliasLower.has(fullKey)) {
          this.groupByAliasLower.set(fullKey, group);
        }
        const psKey = variant.postscript_name?.toLowerCase();
        if (psKey && !this.groupByAliasLower.has(psKey)) {
          this.groupByAliasLower.set(psKey, group);
        }
      }
    }
  }

  /**
   * Synchronizes font metadata from SQLite without eagerly registering FontFaces.
   * Only removes FontFaces for fonts that were deleted from the library, and updates
   * any already-loaded face whose binary hash changed.
   */
  public syncFromLibrary(
    payload: FontListPayload,
    resolveFontUrl: (fontId: string) => string | null = resolveFontFileUrl
  ): void {
    this.resolveFontUrlFn = resolveFontUrl;
    this.fonts = payload.fonts;
    this.families = groupFontsIntoFamilies(payload.fonts);
    this.categories = payload.categories;
    this.libraryLoaded = true;
    this.rebuildLookupIndexes();

    this.fontById.clear();
    this.fontByCssName.clear();
    const activeCssNames = new Set<string>();

    for (const font of payload.fonts) {
      this.fontById.set(font.id, font);
      this.fontByCssName.set(font.family_name, font);
      activeCssNames.add(font.family_name);
    }

    // Unregister removed font faces from document.fonts so deleted fonts immediately reflect as unavailable
    const facesToRefresh: FontEntity[] = [];
    for (const [cssName, face] of this.loadedFaces.entries()) {
      const font = this.fontByCssName.get(cssName);
      if (!activeCssNames.has(cssName) || !font) {
        this.deleteFaceFromDocument(cssName, face);
        this.failedFaceKeys.delete(cssName);
        this.notifyFaceListeners(cssName);
      } else {
        const expectedUrl = this.buildFontUrl(font);
        if (expectedUrl && this.loadedFaceKeys.get(cssName) !== expectedUrl) {
          // Font binary was replaced in place; reload only if it was already loaded
          this.deleteFaceFromDocument(cssName, face);
          this.failedFaceKeys.delete(cssName);
          facesToRefresh.push(font);
        }
      }
    }

    // Clear stale failure records for deleted or updated fonts
    for (const [cssName, failed] of this.failedFaceKeys.entries()) {
      const font = this.fontByCssName.get(cssName);
      if (!font) {
        this.failedFaceKeys.delete(cssName);
      } else {
        const expectedUrl = this.buildFontUrl(font);
        if (expectedUrl && expectedUrl !== failed.url) {
          this.failedFaceKeys.delete(cssName);
        }
      }
    }

    this.emitLibrarySnapshotNow();

    // Only reload faces that were already active/loaded and had their binary replaced
    for (const font of facesToRefresh) {
      const purpose: FontFaceLoadPurpose = this.pinnedCssFamilies.has(font.family_name)
        ? 'active'
        : 'preview';
      void this.ensureFontLoaded(font, { purpose });
    }
  }

  /**
   * Loads and optionally pins ONLY the custom font variants referenced by an editor document.
   */
  public async ensureDocumentFontsLoaded(
    document: EditorDocumentData | null | undefined,
    pinOwnerId?: string
  ): Promise<void> {
    if (!document) {
      if (pinOwnerId) this.clearPinnedSet(pinOwnerId);
      return;
    }

    const variantsToLoad = new Map<string, FontEntity>();
    for (const layer of document.layers) {
      if (layer.type !== 'text') continue;
      const resolved = this.resolveTextLayerFont(layer);
      if (resolved.status === 'installed' && resolved.matchedVariant) {
        variantsToLoad.set(resolved.matchedVariant.family_name, resolved.matchedVariant);
      }
    }

    if (pinOwnerId) {
      this.setPinnedSet(pinOwnerId, variantsToLoad.keys());
    }

    if (variantsToLoad.size === 0) return;

    await Promise.allSettled(
      Array.from(variantsToLoad.values()).map((variant) =>
        this.ensureFontLoaded(variant, { purpose: 'active' })
      )
    );
  }

  /**
   * Cancels queued (not yet started) preview loads, e.g., when navigating to a different
   * page or changing filters in Font Manager so new visible cards load immediately.
   */
  public cancelQueuedPreviews(): void {
    if (this.loadQueue.length === 0) return;
    const remaining: QueuedFontLoadTask[] = [];
    for (const task of this.loadQueue) {
      if (task.purpose === 'preview' && !this.pinnedCssFamilies.has(task.cssFamily)) {
        task.cancelled = true;
        this.queuedByCssName.delete(task.cssFamily);
        task.resolve(false);
        this.notifyFaceListeners(task.cssFamily);
      } else {
        remaining.push(task);
      }
    }
    this.loadQueue = remaining;
  }

  /**
   * Lazily registers a single font binary into `document.fonts` via the concurrency-capped queue.
   */
  public ensureFontLoaded(
    fontOrCssName: FontEntity | string,
    options: EnsureFontLoadedOptions = {}
  ): Promise<boolean> {
    const purpose: FontFaceLoadPurpose = options.purpose ?? 'preview';

    let font: FontEntity | undefined;
    let cssFamily: string;
    if (typeof fontOrCssName === 'string') {
      cssFamily = fontOrCssName;
      font = this.fontByCssName.get(cssFamily);
    } else {
      font = fontOrCssName;
      cssFamily = font.family_name;
      this.fontById.set(font.id, font);
      this.fontByCssName.set(font.family_name, font);
    }

    if (!cssFamily || this.isSystemFamily(cssFamily)) {
      return Promise.resolve(true);
    }

    const url = options.url ?? (font ? this.buildFontUrl(font) : null);
    if (!url) {
      return Promise.resolve(false);
    }

    return this.enqueueFontLoad(cssFamily, url, purpose);
  }

  /**
   * Backward-compatible wrapper for explicit CSS family + URL registration.
   */
  public async registerFontFace(
    familyName: string,
    url: string,
    purpose: FontFaceLoadPurpose = 'active'
  ): Promise<void> {
    await this.enqueueFontLoad(familyName, url, purpose);
  }

  /**
   * Awaits only currently in-flight or queued active loads (never loads the entire library).
   */
  public async waitForAllLoaded(): Promise<void> {
    const pending: Promise<unknown>[] = [];
    for (const entry of this.inFlightByCssName.values()) {
      pending.push(entry.promise);
    }
    for (const task of this.loadQueue) {
      if (task.purpose === 'active') {
        pending.push(task.promise);
      }
    }
    if (pending.length > 0) {
      await Promise.allSettled(pending);
    }
  }

  /**
   * Resets internal state (primarily for automated tests).
   */
  public resetForTests(): void {
    this.cancelQueuedPreviews();
    for (const [cssName, face] of this.loadedFaces.entries()) {
      this.deleteFaceFromDocument(cssName, face);
    }
    this.fonts = [];
    this.families = [];
    this.categories = [];
    this.libraryLoaded = false;
    this.fontById.clear();
    this.fontByCssName.clear();
    this.groupByVariantId.clear();
    this.groupByCssName.clear();
    this.groupByFamilyKey.clear();
    this.groupByAliasLower.clear();
    this.resolvedFontCache.clear();
    this.cachedSelectableFamilies = null;
    this.libraryRevision += 1;
    this.loadedFaces.clear();
    this.loadedFaceKeys.clear();
    this.previewLruOrder.clear();
    this.failedFaceKeys.clear();
    this.pinnedSetsByOwner.clear();
    this.pinnedCssFamilies.clear();
    this.loadQueue = [];
    this.queuedByCssName.clear();
    this.inFlightByCssName.clear();
    this.activeLoadCount = 0;
    this.pendingActiveNotifiedFaces.clear();
    if (this.activeEmitTimer !== null) {
      clearTimeout(this.activeEmitTimer);
      this.activeEmitTimer = null;
    }
    this.version = 1;
    this.emitLibrarySnapshotNow();
  }

  private buildFontUrl(font: FontEntity): string | null {
    const baseUrl = this.resolveFontUrlFn(font.id);
    if (!baseUrl) return null;
    const versionTag = font.content_hash ? font.content_hash.slice(0, 10) : font.updated_at;
    return `${baseUrl}?v=${encodeURIComponent(versionTag)}`;
  }

  private enqueueFontLoad(
    cssFamily: string,
    url: string,
    purpose: FontFaceLoadPurpose
  ): Promise<boolean> {
    // Already loaded with exact URL signature
    if (this.loadedFaceKeys.get(cssFamily) === url) {
      this.touchLru(cssFamily);
      return Promise.resolve(true);
    }

    // Known corrupted/unsupported binary for this exact URL — do not retry endlessly
    const failed = this.failedFaceKeys.get(cssFamily);
    if (failed && failed.url === url) {
      return Promise.resolve(false);
    }

    // Already loading right now
    const inflight = this.inFlightByCssName.get(cssFamily);
    if (inflight && inflight.url === url) {
      if (purpose === 'active' && inflight.purpose !== 'active') {
        inflight.purpose = 'active';
      }
      return inflight.promise;
    }

    // Already queued
    const existingQueued = this.queuedByCssName.get(cssFamily);
    if (existingQueued && existingQueued.url === url && !existingQueued.cancelled) {
      if (purpose === 'active' && existingQueued.purpose !== 'active') {
        existingQueued.purpose = 'active';
        // Promote to front of queue ahead of preview tasks
        const idx = this.loadQueue.indexOf(existingQueued);
        if (idx > 0) {
          this.loadQueue.splice(idx, 1);
          this.loadQueue.unshift(existingQueued);
        }
      }
      return existingQueued.promise;
    }

    let resolveTask!: (loaded: boolean) => void;
    const promise = new Promise<boolean>((resolve) => {
      resolveTask = resolve;
    });

    const task: QueuedFontLoadTask = {
      cssFamily,
      url,
      purpose,
      promise,
      resolve: resolveTask,
      cancelled: false,
    };

    if (purpose === 'active') {
      this.loadQueue.unshift(task);
    } else {
      this.loadQueue.push(task);
    }
    this.queuedByCssName.set(cssFamily, task);
    this.notifyFaceListeners(cssFamily);
    this.drainLoadQueue();
    return promise;
  }

  private drainLoadQueue(): void {
    while (this.activeLoadCount < MAX_CONCURRENT_FONT_LOADS && this.loadQueue.length > 0) {
      const task = this.loadQueue.shift()!;
      if (task.cancelled) continue;
      this.queuedByCssName.delete(task.cssFamily);

      // Re-check if already loaded while waiting in queue
      if (this.loadedFaceKeys.get(task.cssFamily) === task.url) {
        this.touchLru(task.cssFamily);
        task.resolve(true);
        continue;
      }

      this.activeLoadCount += 1;
      const inFlightRecord = {
        url: task.url,
        purpose: task.purpose,
        promise: task.promise,
      };
      this.inFlightByCssName.set(task.cssFamily, inFlightRecord);

      void this.executeFontFaceLoad(task.cssFamily, task.url)
        .then((ok) => {
          this.inFlightByCssName.delete(task.cssFamily);
          this.activeLoadCount = Math.max(0, this.activeLoadCount - 1);
          this.notifyFaceListeners(task.cssFamily);
          if (ok && (inFlightRecord.purpose === 'active' || this.pinnedCssFamilies.has(task.cssFamily))) {
            this.scheduleActiveEmit(task.cssFamily);
          }
          task.resolve(ok);
          this.drainLoadQueue();
        })
        .catch(() => {
          this.inFlightByCssName.delete(task.cssFamily);
          this.activeLoadCount = Math.max(0, this.activeLoadCount - 1);
          this.notifyFaceListeners(task.cssFamily);
          task.resolve(false);
          this.drainLoadQueue();
        });
    }
  }

  private async executeFontFaceLoad(
    cssFamily: string,
    url: string
  ): Promise<boolean> {
    if (typeof FontFace === 'undefined' || typeof document === 'undefined' || !document.fonts) {
      this.loadedFaceKeys.set(cssFamily, url);
      this.touchLru(cssFamily);
      this.evictPreviewLruIfNeeded();
      return true;
    }

    try {
      const prevFace = this.loadedFaces.get(cssFamily);
      if (prevFace) {
        this.deleteFaceFromDocument(cssFamily, prevFace);
      }

      // Register each individual binary variant under its unique family_name with normal/400 descriptors
      // so RichTextRenderer's explicit variant resolution never triggers synthetic double-bold/italic.
      const face = new FontFace(cssFamily, `url("${url}")`, {
        weight: '400',
        style: 'normal',
      });
      const loaded = await face.load();

      // Guard against font being deleted from library while fetch was in flight
      if (this.libraryLoaded && this.fontByCssName.size > 0 && !this.fontByCssName.has(cssFamily)) {
        return false;
      }

      document.fonts.add(loaded);
      this.loadedFaces.set(cssFamily, loaded);
      this.loadedFaceKeys.set(cssFamily, url);
      this.failedFaceKeys.delete(cssFamily);
      this.touchLru(cssFamily);
      this.evictPreviewLruIfNeeded();
      return true;
    } catch (err) {
      const reason =
        err instanceof Error && err.message ? err.message : 'Browser could not decode font file.';
      this.failedFaceKeys.set(cssFamily, { url, reason });
      return false;
    }
  }

  private touchLru(cssFamily: string): void {
    this.lruTick += 1;
    this.previewLruOrder.set(cssFamily, this.lruTick);
  }

  private rebuildPinnedUnion(): void {
    this.pinnedCssFamilies.clear();
    for (const set of this.pinnedSetsByOwner.values()) {
      for (const cssName of set) {
        this.pinnedCssFamilies.add(cssName);
      }
    }
  }

  private evictPreviewLruIfNeeded(): void {
    // Count only non-pinned loaded faces against the preview LRU budget
    const evictable: Array<{ cssName: string; tick: number }> = [];
    for (const cssName of this.loadedFaceKeys.keys()) {
      if (this.pinnedCssFamilies.has(cssName)) continue;
      evictable.push({
        cssName,
        tick: this.previewLruOrder.get(cssName) ?? 0,
      });
    }

    if (evictable.length <= MAX_PREVIEW_FACES) return;

    evictable.sort((a, b) => a.tick - b.tick);
    const excess = evictable.length - MAX_PREVIEW_FACES;
    for (let i = 0; i < excess; i++) {
      const targetCss = evictable[i].cssName;
      const face = this.loadedFaces.get(targetCss);
      this.deleteFaceFromDocument(targetCss, face);
      this.notifyFaceListeners(targetCss);
    }
  }

  private deleteFaceFromDocument(cssName: string, face?: FontFace): void {
    if (face) {
      try {
        if (typeof document !== 'undefined' && document.fonts) {
          document.fonts.delete(face);
        }
      } catch {
        // Ignore browser FontFaceSet deletion error
      }
    }
    this.loadedFaces.delete(cssName);
    this.loadedFaceKeys.delete(cssName);
    this.previewLruOrder.delete(cssName);
  }

  private notifyFaceListeners(cssFamily: string): void {
    const bucket = this.faceListeners.get(cssFamily);
    if (!bucket || bucket.size === 0) return;
    for (const listener of bucket) {
      listener();
    }
  }

  private scheduleActiveEmit(cssFamily: string): void {
    this.pendingActiveNotifiedFaces.add(cssFamily);
    if (this.activeEmitTimer !== null) return;
    this.activeEmitTimer = setTimeout(() => {
      this.activeEmitTimer = null;
      const batch = new Set(this.pendingActiveNotifiedFaces);
      this.pendingActiveNotifiedFaces.clear();
      this.emitLibrarySnapshotNow();
      if (batch.size > 0) {
        for (const listener of this.activeLoadListeners) {
          listener(batch);
        }
      }
    }, ACTIVE_EMIT_COALESCE_MS);
  }

  private emitLibrarySnapshotNow(): void {
    this.version += 1;
    this.snapshotCache = {
      fonts: this.fonts,
      families: this.families,
      categories: this.categories,
      loadedFamilies: [
        ...SYSTEM_FONT_FAMILIES,
        ...Array.from(this.loadedFaceKeys.keys()),
      ],
      libraryLoaded: this.libraryLoaded,
      version: this.version,
    };
    for (const listener of this.listeners) {
      listener();
    }
  }
}

export const fontRegistry = new FontRegistry();
