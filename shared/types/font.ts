export type FontFormat = 'ttf' | 'otf' | 'woff' | 'woff2';

export type FontFormatFilter = 'all' | FontFormat;

export type FontStyleType = 'normal' | 'italic' | 'oblique';

export type FontConflictStrategy = 'skip' | 'keep_both' | 'replace';

export type FontPageSize = 25 | 50 | 100 | 200;

export type FontSortOption =
  | 'favorites_name'
  | 'name_asc'
  | 'name_desc'
  | 'newest'
  | 'oldest'
  | 'variants_desc'
  | 'format';

export interface FontCategoryEntity {
  id: string;
  name: string;
  sort_order: number;
  created_at: string;
}

export interface FontEntity {
  id: string;
  /** Unique internal CSS FontFace identifier (TBX_...) preserved for backward compatibility */
  family_name: string;
  /** User-editable display label */
  display_name: string;
  /** Optional user-defined custom alias */
  alias: string;
  /** True OpenType typographic family name extracted from font binary metadata */
  metadata_family_name: string;
  /** True OpenType subfamily/variant name (e.g. Regular, Medium, Bold, Italic, Bold Italic) */
  subfamily_name: string;
  /** Full font name from OpenType name table (ID 4) */
  full_name: string;
  /** PostScript name from OpenType name table (ID 6) */
  postscript_name: string;
  /** Numeric weight class from OS/2 table (100-900) */
  weight_value: number;
  /** Style classification from OS/2 / head tables */
  font_style: FontStyleType;
  /** SHA-256 content hash for reliable duplicate detection */
  content_hash: string;
  file_name: string;
  relative_path: string;
  mime_type: string;
  format: FontFormat;
  size_bytes: number;
  category_id: string | null;
  is_favorite: number; // 0 | 1 in SQLite
  notes: string;
  created_at: string;
  updated_at: string;
}

export interface FontFamilyGroup {
  /** Stable lowercase key derived from metadata_family_name */
  familyKey: string;
  /** Canonical family display name from OpenType metadata */
  familyName: string;
  /** Preferred label including custom alias when defined */
  displayLabel: string;
  /** All distinct user aliases assigned across variants of this family */
  aliases: string[];
  /** Sorted variants belonging to this family */
  variants: FontEntity[];
  /** Preferred base variant (Regular 400 normal if present, otherwise closest) */
  defaultVariant: FontEntity;
  hasRealBold: boolean;
  hasRealItalic: boolean;
  hasRealBoldItalic: boolean;
  isFavorite: boolean;
  categoryIds: string[];
  formats: string[];
}

export interface FontListPayload {
  fonts: FontEntity[];
  categories: FontCategoryEntity[];
}

export interface FontPageQuery {
  page?: number;
  pageSize?: FontPageSize;
  search?: string;
  categoryId?: string;
  format?: FontFormatFilter;
  sortBy?: FontSortOption;
}

export interface FontFormatCounts {
  ttf: number;
  otf: number;
  woff: number;
  woff2: number;
}

export interface FontPagePayload {
  families: FontFamilyGroup[];
  categories: FontCategoryEntity[];
  pagination: {
    page: number;
    pageSize: FontPageSize;
    totalPages: number;
    totalFamilies: number;
    totalFonts: number;
    pageFamilyCount: number;
    pageFontCount: number;
    rangeStart: number;
    rangeEnd: number;
    hasPrevious: boolean;
    hasNext: boolean;
  };
  summary: {
    libraryTotalFonts: number;
    libraryTotalFamilies: number;
    favoriteFamilyCount: number;
    uncategorizedFamilyCount: number;
    formatCounts: FontFormatCounts;
  };
}

export interface CreateFontCategoryInput {
  name: string;
}

export interface UpdateFontInput {
  display_name?: string;
  alias?: string;
  category_id?: string | null;
  is_favorite?: boolean;
  notes?: string;
}

export interface FontImportDuplicateItem {
  sourceName: string;
  reason: string;
  existingFontId: string;
  existingDisplayName: string;
}

export interface FontImportIssueItem {
  sourceName: string;
  reason: string;
}

export interface FontImportReport {
  imported: FontEntity[];
  replaced: FontEntity[];
  skippedDuplicates: FontImportDuplicateItem[];
  failed: FontImportIssueItem[];
  ignoredUnsupported: FontImportIssueItem[];
  summary: {
    totalScanned: number;
    importedCount: number;
    replacedCount: number;
    duplicateCount: number;
    failedCount: number;
    ignoredCount: number;
  };
}

export interface FontUsageEntry {
  fontId: string;
  displayName: string;
  familyName: string;
  documentCount: number;
  layerCount: number;
  projectIds: string[];
  projectTitles: string[];
}

export interface FontUsageReport {
  usageByFontId: Record<string, FontUsageEntry>;
  totalReferencedFonts: number;
  totalAffectedDocuments: number;
  totalAffectedLayers: number;
}

export interface BulkDeleteFontsResult {
  deletedIds: string[];
  failed: Array<{
    fontId: string;
    reason: string;
  }>;
}
