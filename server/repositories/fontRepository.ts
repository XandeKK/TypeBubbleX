import type Database from 'better-sqlite3';
import type {
  FontCategoryEntity,
  FontEntity,
  FontFormat,
  FontFormatCounts,
  FontFormatFilter,
  FontPageSize,
  FontSortOption,
  FontStyleType,
} from '../../shared/types/font.ts';
import { getDatabase } from '../db/connection.ts';

export interface CreateFontCategoryRecord {
  id: string;
  name: string;
  sort_order: number;
  created_at: string;
}

export interface CreateFontRecord {
  id: string;
  family_name: string;
  display_name: string;
  alias: string;
  metadata_family_name: string;
  subfamily_name: string;
  full_name: string;
  postscript_name: string;
  weight_value: number;
  font_style: FontStyleType;
  content_hash: string;
  file_name: string;
  relative_path: string;
  mime_type: string;
  format: FontFormat;
  size_bytes: number;
  category_id: string | null;
  is_favorite: number;
  notes: string;
  created_at: string;
  updated_at: string;
}

export interface PaginatedFontFamilyKeysResult {
  familyKeys: string[];
  fonts: FontEntity[];
  page: number;
  pageSize: FontPageSize;
  totalPages: number;
  totalFamilies: number;
  totalFonts: number;
  summary: {
    libraryTotalFonts: number;
    libraryTotalFamilies: number;
    favoriteFamilyCount: number;
    uncategorizedFamilyCount: number;
    formatCounts: FontFormatCounts;
  };
}

function computeFamilyKey(
  metadataFamilyName: string,
  displayName: string,
  familyName: string
): string {
  const meta = (metadataFamilyName || '').trim();
  if (meta) return meta.toLowerCase();
  const disp = (displayName || '').trim();
  if (disp) return disp.toLowerCase();
  return (familyName || '').trim().toLowerCase();
}

function escapeLikePattern(raw: string): string {
  return raw.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

const VALID_PAGE_SIZES = new Set<number>([25, 50, 100, 200]);

export function normalizeFontPageSize(value: unknown): FontPageSize {
  const n = Number(value);
  if (VALID_PAGE_SIZES.has(n)) return n as FontPageSize;
  return 50;
}

export function normalizeFontFormatFilter(value: unknown): FontFormatFilter {
  const v = typeof value === 'string' ? value.trim().toLowerCase() : 'all';
  if (v === 'ttf' || v === 'otf' || v === 'woff' || v === 'woff2') return v;
  return 'all';
}

export function normalizeFontSortOption(value: unknown): FontSortOption {
  const v = typeof value === 'string' ? value.trim() : 'favorites_name';
  switch (v) {
    case 'name_asc':
    case 'name_desc':
    case 'newest':
    case 'oldest':
    case 'variants_desc':
    case 'format':
    case 'favorites_name':
      return v;
    default:
      return 'favorites_name';
  }
}

function getOrderByClause(sortBy: FontSortOption): string {
  switch (sortBy) {
    case 'name_asc':
      return 'sort_label COLLATE NOCASE ASC, family_key ASC';
    case 'name_desc':
      return 'sort_label COLLATE NOCASE DESC, family_key DESC';
    case 'newest':
      return 'latest_created_at DESC, sort_label COLLATE NOCASE ASC';
    case 'oldest':
      return 'earliest_created_at ASC, sort_label COLLATE NOCASE ASC';
    case 'variants_desc':
      return 'variant_count DESC, sort_label COLLATE NOCASE ASC';
    case 'format':
      return 'primary_format ASC, sort_label COLLATE NOCASE ASC';
    case 'favorites_name':
    default:
      return 'is_fav DESC, sort_label COLLATE NOCASE ASC, family_key ASC';
  }
}

export class FontRepository {
  public listCategories(db: Database.Database = getDatabase()): FontCategoryEntity[] {
    return db
      .prepare('SELECT * FROM font_categories ORDER BY sort_order ASC, name ASC')
      .all() as FontCategoryEntity[];
  }

  public findCategoryById(
    id: string,
    db: Database.Database = getDatabase()
  ): FontCategoryEntity | null {
    const row = db
      .prepare('SELECT * FROM font_categories WHERE id = ?')
      .get(id) as FontCategoryEntity | undefined;
    return row ?? null;
  }

  public findCategoryByName(
    name: string,
    db: Database.Database = getDatabase()
  ): FontCategoryEntity | null {
    const row = db
      .prepare('SELECT * FROM font_categories WHERE LOWER(name) = LOWER(?)')
      .get(name) as FontCategoryEntity | undefined;
    return row ?? null;
  }

  public createCategory(
    record: CreateFontCategoryRecord,
    db: Database.Database = getDatabase()
  ): FontCategoryEntity {
    db.prepare(
      'INSERT INTO font_categories (id, name, sort_order, created_at) VALUES (?, ?, ?, ?)'
    ).run(record.id, record.name, record.sort_order, record.created_at);
    return this.findCategoryById(record.id, db)!;
  }

  public deleteCategory(id: string, db: Database.Database = getDatabase()): boolean {
    const res = db.prepare('DELETE FROM font_categories WHERE id = ?').run(id);
    return res.changes > 0;
  }

  public listLegacyUnenrichedFonts(
    limit = 50,
    db: Database.Database = getDatabase()
  ): FontEntity[] {
    return db
      .prepare(`SELECT * FROM fonts WHERE content_hash = '' OR content_hash IS NULL LIMIT ?`)
      .all(limit) as FontEntity[];
  }

  public listFonts(db: Database.Database = getDatabase()): FontEntity[] {
    return db
      .prepare(
        `SELECT * FROM fonts
         ORDER BY is_favorite DESC,
                  family_key ASC,
                  weight_value ASC,
                  font_style ASC,
                  COALESCE(NULLIF(alias, ''), display_name) ASC`
      )
      .all() as FontEntity[];
  }

  public findFontById(id: string, db: Database.Database = getDatabase()): FontEntity | null {
    const row = db.prepare('SELECT * FROM fonts WHERE id = ?').get(id) as FontEntity | undefined;
    return row ?? null;
  }

  public findFontsByIds(
    ids: string[],
    db: Database.Database = getDatabase()
  ): FontEntity[] {
    const unique = Array.from(new Set(ids.filter(Boolean)));
    if (unique.length === 0) return [];
    const results: FontEntity[] = [];
    const CHUNK = 400;
    for (let i = 0; i < unique.length; i += CHUNK) {
      const slice = unique.slice(i, i + CHUNK);
      const placeholders = slice.map(() => '?').join(', ');
      const rows = db
        .prepare(`SELECT * FROM fonts WHERE id IN (${placeholders})`)
        .all(...slice) as FontEntity[];
      results.push(...rows);
    }
    return results;
  }

  public findFontByContentHash(
    contentHash: string,
    db: Database.Database = getDatabase()
  ): FontEntity | null {
    if (!contentHash) return null;
    const row = db
      .prepare('SELECT * FROM fonts WHERE content_hash = ? LIMIT 1')
      .get(contentHash) as FontEntity | undefined;
    return row ?? null;
  }

  public findFontByFamilyVariantFormat(
    metadataFamilyName: string,
    subfamilyName: string,
    format: FontFormat,
    db: Database.Database = getDatabase()
  ): FontEntity | null {
    const row = db
      .prepare(
        `SELECT * FROM fonts
         WHERE metadata_family_name = ? COLLATE NOCASE
           AND subfamily_name = ? COLLATE NOCASE
           AND format = ? COLLATE NOCASE
         LIMIT 1`
      )
      .get(metadataFamilyName, subfamilyName, format) as FontEntity | undefined;
    return row ?? null;
  }

  public queryFontFamiliesPage(
    options: {
      page?: number;
      pageSize?: FontPageSize;
      search?: string;
      categoryId?: string;
      format?: FontFormatFilter;
      sortBy?: FontSortOption;
    },
    db: Database.Database = getDatabase()
  ): PaginatedFontFamilyKeysResult {
    const pageSize = normalizeFontPageSize(options.pageSize);
    const requestedPage = Math.max(1, Math.floor(Number(options.page) || 1));
    const searchRaw = (options.search ?? '').trim();
    const categoryId = (options.categoryId ?? 'all').trim() || 'all';
    const format = normalizeFontFormatFilter(options.format);
    const sortBy = normalizeFontSortOption(options.sortBy);

    // 1. Fast library-wide summary aggregates (uses indexed columns)
    const totalsRow = db
      .prepare(
        `SELECT
           COUNT(*) AS total_fonts,
           COUNT(DISTINCT family_key) AS total_families,
           SUM(CASE WHEN format = 'ttf' THEN 1 ELSE 0 END) AS fmt_ttf,
           SUM(CASE WHEN format = 'otf' THEN 1 ELSE 0 END) AS fmt_otf,
           SUM(CASE WHEN format = 'woff' THEN 1 ELSE 0 END) AS fmt_woff,
           SUM(CASE WHEN format = 'woff2' THEN 1 ELSE 0 END) AS fmt_woff2
         FROM fonts`
      )
      .get() as {
      total_fonts: number;
      total_families: number;
      fmt_ttf: number | null;
      fmt_otf: number | null;
      fmt_woff: number | null;
      fmt_woff2: number | null;
    };

    const favFamRow = db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM (
           SELECT family_key FROM fonts WHERE is_favorite = 1 GROUP BY family_key
         )`
      )
      .get() as { cnt: number };

    const uncatFamRow = db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM (
           SELECT family_key FROM fonts WHERE category_id IS NULL GROUP BY family_key
         )`
      )
      .get() as { cnt: number };

    // 2. Build parameterized family-level HAVING clauses so families stay intact across pages
    const havingClauses: string[] = [];
    const params: unknown[] = [];

    if (categoryId === 'favorites') {
      havingClauses.push('MAX(is_favorite) = 1');
    } else if (categoryId === 'uncategorized') {
      havingClauses.push('SUM(CASE WHEN category_id IS NULL THEN 1 ELSE 0 END) > 0');
    } else if (categoryId !== 'all') {
      havingClauses.push('SUM(CASE WHEN category_id = ? THEN 1 ELSE 0 END) > 0');
      params.push(categoryId);
    }

    if (format !== 'all') {
      havingClauses.push('SUM(CASE WHEN format = ? THEN 1 ELSE 0 END) > 0');
      params.push(format);
    }

    if (searchRaw.length > 0) {
      const tokens = searchRaw
        .split(/\s+/)
        .map((t) => t.trim())
        .filter(Boolean)
        .slice(0, 6);
      for (const token of tokens) {
        const pattern = `%${escapeLikePattern(token)}%`;
        havingClauses.push(
          `SUM(CASE WHEN
             metadata_family_name LIKE ? ESCAPE '\\' COLLATE NOCASE
             OR display_name LIKE ? ESCAPE '\\' COLLATE NOCASE
             OR alias LIKE ? ESCAPE '\\' COLLATE NOCASE
             OR file_name LIKE ? ESCAPE '\\' COLLATE NOCASE
             OR subfamily_name LIKE ? ESCAPE '\\' COLLATE NOCASE
             OR full_name LIKE ? ESCAPE '\\' COLLATE NOCASE
             OR notes LIKE ? ESCAPE '\\' COLLATE NOCASE
           THEN 1 ELSE 0 END) > 0`
        );
        params.push(pattern, pattern, pattern, pattern, pattern, pattern, pattern);
      }
    }

    const havingSql = havingClauses.length > 0 ? `HAVING ${havingClauses.join(' AND ')}` : '';
    const orderBySql = getOrderByClause(sortBy);

    const familyCte = `
      WITH filtered_families AS (
        SELECT
          family_key,
          MAX(is_favorite) AS is_fav,
          COUNT(*) AS variant_count,
          MIN(
            COALESCE(
              NULLIF(TRIM(alias), ''),
              NULLIF(TRIM(metadata_family_name), ''),
              display_name
            )
          ) AS sort_label,
          MAX(created_at) AS latest_created_at,
          MIN(created_at) AS earliest_created_at,
          MIN(format) AS primary_format
        FROM fonts
        GROUP BY family_key
        ${havingSql}
      )
    `;

    // 3. Exact matching totals across the entire collection
    const countRow = db
      .prepare(
        `${familyCte}
         SELECT
           COUNT(*) AS total_families,
           COALESCE(SUM(variant_count), 0) AS total_fonts
         FROM filtered_families`
      )
      .get(...params) as { total_families: number; total_fonts: number };

    const totalFamilies = countRow.total_families ?? 0;
    const totalFonts = countRow.total_fonts ?? 0;
    const totalPages = Math.max(1, Math.ceil(totalFamilies / pageSize));
    const safePage = Math.min(requestedPage, totalPages);
    const offset = (safePage - 1) * pageSize;

    // 4. Fetch ONLY the current page's family keys via LIMIT/OFFSET
    const pageKeyRows =
      totalFamilies > 0
        ? (db
            .prepare(
              `${familyCte}
               SELECT family_key
               FROM filtered_families
               ORDER BY ${orderBySql}
               LIMIT ? OFFSET ?`
            )
            .all(...params, pageSize, offset) as Array<{ family_key: string }>)
        : [];

    const familyKeys = pageKeyRows.map((r) => r.family_key);

    // 5. Fetch full variant rows ONLY for the families on the current page (indexed IN scan)
    let fonts: FontEntity[] = [];
    if (familyKeys.length > 0) {
      const placeholders = familyKeys.map(() => '?').join(', ');
      fonts = db
        .prepare(
          `SELECT * FROM fonts
           WHERE family_key IN (${placeholders})
           ORDER BY family_key ASC, weight_value ASC, font_style ASC, display_name ASC`
        )
        .all(...familyKeys) as FontEntity[];
    }

    return {
      familyKeys,
      fonts,
      page: safePage,
      pageSize,
      totalPages,
      totalFamilies,
      totalFonts,
      summary: {
        libraryTotalFonts: totalsRow.total_fonts ?? 0,
        libraryTotalFamilies: totalsRow.total_families ?? 0,
        favoriteFamilyCount: favFamRow.cnt ?? 0,
        uncategorizedFamilyCount: uncatFamRow.cnt ?? 0,
        formatCounts: {
          ttf: totalsRow.fmt_ttf ?? 0,
          otf: totalsRow.fmt_otf ?? 0,
          woff: totalsRow.fmt_woff ?? 0,
          woff2: totalsRow.fmt_woff2 ?? 0,
        },
      },
    };
  }

  public createFont(record: CreateFontRecord, db: Database.Database = getDatabase()): FontEntity {
    const familyKey = computeFamilyKey(
      record.metadata_family_name,
      record.display_name,
      record.family_name
    );

    db.prepare(
      `INSERT INTO fonts (
        id, family_name, display_name, alias,
        metadata_family_name, subfamily_name, full_name, postscript_name,
        weight_value, font_style, content_hash, family_key,
        file_name, relative_path, mime_type, format, size_bytes,
        category_id, is_favorite, notes, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      record.id,
      record.family_name,
      record.display_name,
      record.alias,
      record.metadata_family_name,
      record.subfamily_name,
      record.full_name,
      record.postscript_name,
      record.weight_value,
      record.font_style,
      record.content_hash,
      familyKey,
      record.file_name,
      record.relative_path,
      record.mime_type,
      record.format,
      record.size_bytes,
      record.category_id,
      record.is_favorite,
      record.notes,
      record.created_at,
      record.updated_at
    );
    return this.findFontById(record.id, db)!;
  }

  public updateFont(
    id: string,
    patch: Partial<{
      display_name: string;
      alias: string;
      metadata_family_name: string;
      subfamily_name: string;
      full_name: string;
      postscript_name: string;
      weight_value: number;
      font_style: FontStyleType;
      content_hash: string;
      file_name: string;
      relative_path: string;
      mime_type: string;
      format: FontFormat;
      size_bytes: number;
      category_id: string | null;
      is_favorite: number;
      notes: string;
      updated_at: string;
    }>,
    db: Database.Database = getDatabase()
  ): FontEntity | null {
    const existing = this.findFontById(id, db);
    if (!existing) return null;

    const next = {
      display_name: patch.display_name ?? existing.display_name,
      alias: patch.alias ?? existing.alias,
      metadata_family_name: patch.metadata_family_name ?? existing.metadata_family_name,
      subfamily_name: patch.subfamily_name ?? existing.subfamily_name,
      full_name: patch.full_name ?? existing.full_name,
      postscript_name: patch.postscript_name ?? existing.postscript_name,
      weight_value: patch.weight_value ?? existing.weight_value,
      font_style: patch.font_style ?? existing.font_style,
      content_hash: patch.content_hash ?? existing.content_hash,
      file_name: patch.file_name ?? existing.file_name,
      relative_path: patch.relative_path ?? existing.relative_path,
      mime_type: patch.mime_type ?? existing.mime_type,
      format: patch.format ?? existing.format,
      size_bytes: patch.size_bytes ?? existing.size_bytes,
      category_id: patch.category_id !== undefined ? patch.category_id : existing.category_id,
      is_favorite: patch.is_favorite ?? existing.is_favorite,
      notes: patch.notes ?? existing.notes,
      updated_at: patch.updated_at ?? new Date().toISOString(),
    };

    const nextFamilyKey = computeFamilyKey(
      next.metadata_family_name,
      next.display_name,
      existing.family_name
    );

    db.prepare(
      `UPDATE fonts
       SET display_name = ?,
           alias = ?,
           metadata_family_name = ?,
           subfamily_name = ?,
           full_name = ?,
           postscript_name = ?,
           weight_value = ?,
           font_style = ?,
           content_hash = ?,
           family_key = ?,
           file_name = ?,
           relative_path = ?,
           mime_type = ?,
           format = ?,
           size_bytes = ?,
           category_id = ?,
           is_favorite = ?,
           notes = ?,
           updated_at = ?
       WHERE id = ?`
    ).run(
      next.display_name,
      next.alias,
      next.metadata_family_name,
      next.subfamily_name,
      next.full_name,
      next.postscript_name,
      next.weight_value,
      next.font_style,
      next.content_hash,
      nextFamilyKey,
      next.file_name,
      next.relative_path,
      next.mime_type,
      next.format,
      next.size_bytes,
      next.category_id,
      next.is_favorite,
      next.notes,
      next.updated_at,
      id
    );

    return this.findFontById(id, db);
  }

  public deleteFont(id: string, db: Database.Database = getDatabase()): boolean {
    const res = db.prepare('DELETE FROM fonts WHERE id = ?').run(id);
    return res.changes > 0;
  }
}

export const fontRepository = new FontRepository();
