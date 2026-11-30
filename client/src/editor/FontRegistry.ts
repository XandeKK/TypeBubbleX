import type { EditorDocumentData, TextLayer } from '../../../shared/types/editor.ts';
import type { FontCategoryEntity, FontEntity, FontListPayload } from '../../../shared/types/font.ts';
import {
  BUILTIN_SYSTEM_FONT_FAMILIES,
  detectMissingFontsInDocument,
  groupFontsIntoFamilies,
  resolveFontForTextLayer,
  type FontFamilyGroup,
  type MissingFontReportItem,
  type ResolvedTextFont,
} from '../../../shared/utils/fontFamilies.ts';

export const SYSTEM_FONT_FAMILIES = BUILTIN_SYSTEM_FONT_FAMILIES;

export interface FontRegistrySnapshot {
  fonts: FontEntity[];
  families: FontFamilyGroup[];
  categories: FontCategoryEntity[];
  loadedFamilies: string[];
  libraryLoaded: boolean;
  version: number;
}

/**
 * Coordinates custom font registration via browser FontFace API + SQLite library state
 * with full OpenType family grouping, real Bold/Italic variant resolution, and missing font detection
 * so PixiJS preview and exported images always use the exact same resolved font binary.
 */
class FontRegistry {
  private fonts: FontEntity[] = [];
  private families: FontFamilyGroup[] = [];
  private categories: FontCategoryEntity[] = [];
  private libraryLoaded = false;
  private loadedFaceKeys = new Map<string, string>(); // family_name -> loaded URL/hash signature
  private loadedFaces = new Map<string, FontFace>();
  private pendingLoads = new Map<string, Promise<void>>();
  private listeners = new Set<() => void>();
  private version = 1;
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

  public isLoaded(familyName: string): boolean {
    if ((SYSTEM_FONT_FAMILIES as readonly string[]).includes(familyName)) return true;
    return this.loadedFaceKeys.has(familyName);
  }

  public resolveTextLayerFont(
    layer: Pick<TextLayer, 'fontFamily' | 'fontWeight' | 'italic' | 'fontVariantId' | 'fontDisplayName'>
  ): ResolvedTextFont {
    return resolveFontForTextLayer(layer, this.fonts, this.families);
  }

  public detectMissingFonts(document: EditorDocumentData | null | undefined): MissingFontReportItem[] {
    if (!this.libraryLoaded) return [];
    return detectMissingFontsInDocument(document, this.fonts, this.families);
  }

  public getAllSelectableFamilies(): Array<{
    family: string;
    label: string;
    isCustom: boolean;
    group?: FontFamilyGroup;
    font?: FontEntity;
  }> {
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
    return [...custom, ...system];
  }

  public syncFromLibrary(
    payload: FontListPayload,
    resolveFontUrl: (fontId: string) => string | null
  ): void {
    this.fonts = payload.fonts;
    this.families = groupFontsIntoFamilies(payload.fonts);
    this.categories = payload.categories;
    this.libraryLoaded = true;

    // Unregister removed font faces from document.fonts so deleted fonts immediately reflect as unavailable
    const activeCssNames = new Set(payload.fonts.map((f) => f.family_name));
    for (const [cssName, face] of this.loadedFaces.entries()) {
      if (!activeCssNames.has(cssName)) {
        try {
          if (typeof document !== 'undefined' && document.fonts) {
            document.fonts.delete(face);
          }
        } catch {
          // Ignore browser FontFaceSet deletion error
        }
        this.loadedFaces.delete(cssName);
        this.loadedFaceKeys.delete(cssName);
      }
    }

    this.bumpAndEmit();

    for (const font of payload.fonts) {
      const baseUrl = resolveFontUrl(font.id);
      if (baseUrl) {
        const versionTag = font.content_hash ? font.content_hash.slice(0, 10) : font.updated_at;
        const url = `${baseUrl}?v=${encodeURIComponent(versionTag)}`;
        void this.registerFontFace(font.family_name, url);
      }
    }
  }

  public async waitForAllLoaded(): Promise<void> {
    if (this.pendingLoads.size > 0) {
      await Promise.allSettled(Array.from(this.pendingLoads.values()));
    }
  }

  public async registerFontFace(familyName: string, url: string): Promise<void> {
    if (this.loadedFaceKeys.get(familyName) === url) return;
    const inflight = this.pendingLoads.get(`${familyName}::${url}`);
    if (inflight) return inflight;

    if (typeof FontFace === 'undefined' || typeof document === 'undefined' || !document.fonts) {
      this.loadedFaceKeys.set(familyName, url);
      this.bumpAndEmit();
      return;
    }

    const taskKey = `${familyName}::${url}`;
    const task = (async () => {
      try {
        // Remove previous FontFace if font binary was replaced in place
        const prevFace = this.loadedFaces.get(familyName);
        if (prevFace) {
          try {
            document.fonts.delete(prevFace);
          } catch {
            // Ignore
          }
        }

        // Register each individual binary variant under its unique family_name with normal/400 descriptors
        // so RichTextRenderer's explicit variant resolution never triggers synthetic double-bold/italic!
        const face = new FontFace(familyName, `url("${url}")`, {
          weight: '400',
          style: 'normal',
        });
        const loaded = await face.load();
        document.fonts.add(loaded);
        this.loadedFaces.set(familyName, loaded);
        this.loadedFaceKeys.set(familyName, url);
        this.bumpAndEmit();
      } catch {
        // Keep font metadata even if browser cannot decode synthetic test bytes
      } finally {
        this.pendingLoads.delete(taskKey);
      }
    })();

    this.pendingLoads.set(taskKey, task);
    return task;
  }

  private bumpAndEmit(): void {
    this.version += 1;
    this.snapshotCache = {
      fonts: [...this.fonts],
      families: [...this.families],
      categories: [...this.categories],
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
