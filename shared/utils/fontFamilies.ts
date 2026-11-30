import type { EditorDocumentData, TextFontWeight, TextLayer } from '../types/editor.ts';
import type { FontEntity } from '../types/font.ts';

export const BUILTIN_SYSTEM_FONT_FAMILIES = [
  'DM Sans',
  'Plus Jakarta Sans',
  'JetBrains Mono',
  'Arial',
  'Georgia',
  'Impact',
  'Trebuchet MS',
  'Comic Sans MS',
] as const;

const KNOWN_GENERIC_OR_BUILTIN_FAMILIES = new Set<string>([
  ...BUILTIN_SYSTEM_FONT_FAMILIES.map((f) => f.toLowerCase()),
  'inter',
  'sans-serif',
  'serif',
  'monospace',
  'system-ui',
]);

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

export interface ResolvedTextFont {
  status: 'installed' | 'system' | 'missing';
  /** The CSS font-family name passed to Canvas2D / CSS (uses TBX_... for custom variants, fallback DM Sans if missing) */
  cssFamily: string;
  /** CSS font-weight passed to Canvas2D / CSS ('400' when real variant already encodes the weight, so browser never double-bolds) */
  cssWeight: string;
  /** CSS font-style passed to Canvas2D / CSS ('normal' when real variant already encodes italic, so browser never double-slants) */
  cssStyle: 'normal' | 'italic';
  /** Canonical family group if resolved to an installed custom family */
  familyGroup: FontFamilyGroup | null;
  /** Exact installed FontEntity variant used for rendering */
  matchedVariant: FontEntity | null;
  /** Human-readable family label */
  familyLabel: string;
  /** Human-readable variant/style status label */
  variantStatusLabel: string;
  isBoldRequested: boolean;
  isItalicRequested: boolean;
  isRealBold: boolean;
  isSyntheticBold: boolean;
  isRealItalic: boolean;
  isSyntheticItalic: boolean;
  isFallback: boolean;
  missingLabel: string | null;
}

export interface MissingFontReportItem {
  /** Stored layer.fontFamily identifier */
  fontFamily: string;
  /** Best human-readable name/alias available from layers */
  storedLabel: string;
  layerIds: string[];
  layerCount: number;
}

export function isItalicStyle(style: string | null | undefined, subfamily?: string | null): boolean {
  if (style === 'italic' || style === 'oblique') return true;
  if (!subfamily) return false;
  return /\b(italic|oblique|slanted)\b/i.test(subfamily);
}

export function normalizeWeightValue(weight: string | number | undefined | null): number {
  const n = typeof weight === 'number' ? weight : Number(weight);
  if (!Number.isFinite(n)) return 400;
  const clamped = Math.max(100, Math.min(900, Math.round(n / 100) * 100));
  return clamped;
}

export function toTextFontWeight(weight: number): TextFontWeight {
  const snapped = normalizeWeightValue(weight);
  return String(snapped) as TextFontWeight;
}

export function getCanonicalFamilyName(font: FontEntity): string {
  const meta = font.metadata_family_name?.trim();
  if (meta) return meta;
  return font.display_name?.trim() || font.family_name;
}

export function getVariantDisplayLabel(font: FontEntity): string {
  const sub = font.subfamily_name?.trim();
  if (sub) return sub;
  const weight = normalizeWeightValue(font.weight_value);
  const italic = isItalicStyle(font.font_style, font.subfamily_name);
  const weightName =
    weight <= 100
      ? 'Thin'
      : weight <= 200
        ? 'ExtraLight'
        : weight <= 300
          ? 'Light'
          : weight <= 400
            ? 'Regular'
            : weight <= 500
              ? 'Medium'
              : weight <= 600
                ? 'SemiBold'
                : weight <= 700
                  ? 'Bold'
                  : weight <= 800
                    ? 'ExtraBold'
                    : 'Black';
  if (italic) {
    return weight === 400 ? 'Italic' : `${weightName} Italic`;
  }
  return weightName;
}

function variantSortScore(font: FontEntity): number {
  const weight = normalizeWeightValue(font.weight_value);
  const italic = isItalicStyle(font.font_style, font.subfamily_name) ? 1 : 0;
  // Regular (400 normal) sorts first
  if (weight === 400 && italic === 0) return -1000;
  return weight * 10 + italic;
}

function pickDefaultVariant(variants: FontEntity[]): FontEntity {
  const exactRegular = variants.find(
    (v) => normalizeWeightValue(v.weight_value) === 400 && !isItalicStyle(v.font_style, v.subfamily_name)
  );
  if (exactRegular) return exactRegular;

  const nonItalic = variants
    .filter((v) => !isItalicStyle(v.font_style, v.subfamily_name))
    .sort((a, b) => Math.abs(normalizeWeightValue(a.weight_value) - 400) - Math.abs(normalizeWeightValue(b.weight_value) - 400));
  if (nonItalic.length > 0) return nonItalic[0];

  return variants[0];
}

export function groupFontsIntoFamilies(fonts: FontEntity[]): FontFamilyGroup[] {
  const byKey = new Map<string, FontEntity[]>();

  for (const font of fonts) {
    const canonical = getCanonicalFamilyName(font);
    const key = canonical.toLowerCase();
    const list = byKey.get(key);
    if (list) {
      list.push(font);
    } else {
      byKey.set(key, [font]);
    }
  }

  const groups: FontFamilyGroup[] = [];
  for (const [familyKey, members] of byKey.entries()) {
    const sorted = [...members].sort((a, b) => {
      const diff = variantSortScore(a) - variantSortScore(b);
      if (diff !== 0) return diff;
      return a.display_name.localeCompare(b.display_name);
    });
    const defaultVariant = pickDefaultVariant(sorted);
    const familyName = getCanonicalFamilyName(defaultVariant);

    const aliases = Array.from(
      new Set(
        sorted
          .map((v) => v.alias?.trim())
          .filter((a): a is string => Boolean(a))
      )
    );
    const primaryAlias = defaultVariant.alias?.trim() || aliases[0] || '';
    const displayLabel = primaryAlias ? `${primaryAlias} (${familyName})` : familyName;

    const hasRealBold = sorted.some(
      (v) => normalizeWeightValue(v.weight_value) >= 600 && !isItalicStyle(v.font_style, v.subfamily_name)
    );
    const hasRealItalic = sorted.some(
      (v) => normalizeWeightValue(v.weight_value) < 600 && isItalicStyle(v.font_style, v.subfamily_name)
    );
    const hasRealBoldItalic = sorted.some(
      (v) => normalizeWeightValue(v.weight_value) >= 600 && isItalicStyle(v.font_style, v.subfamily_name)
    );

    const categoryIds = Array.from(
      new Set(sorted.map((v) => v.category_id).filter((id): id is string => Boolean(id)))
    );
    const formats = Array.from(new Set(sorted.map((v) => v.format)));

    groups.push({
      familyKey,
      familyName,
      displayLabel,
      aliases,
      variants: sorted,
      defaultVariant,
      hasRealBold,
      hasRealItalic,
      hasRealBoldItalic,
      isFavorite: sorted.some((v) => v.is_favorite === 1),
      categoryIds,
      formats,
    });
  }

  return groups.sort((a, b) => {
    if (a.isFavorite !== b.isFavorite) return a.isFavorite ? -1 : 1;
    return a.displayLabel.localeCompare(b.displayLabel);
  });
}

export function findFamilyGroupForFontRef(
  fontRef: string,
  groups: FontFamilyGroup[],
  explicitVariantId?: string
): { group: FontFamilyGroup; directVariant: FontEntity | null } | null {
  if (explicitVariantId) {
    for (const group of groups) {
      const hit = group.variants.find((v) => v.id === explicitVariantId);
      if (hit) return { group, directVariant: hit };
    }
  }

  const trimmed = fontRef.trim();
  if (!trimmed) return null;
  const lower = trimmed.toLowerCase();

  // 1. Exact internal CSS family_name match (TBX_... legacy & variant references)
  for (const group of groups) {
    const exactCss = group.variants.find((v) => v.family_name === trimmed);
    if (exactCss) return { group, directVariant: exactCss };
  }

  // 2. Exact OpenType metadata family name match (primary family-level reference)
  for (const group of groups) {
    if (group.familyKey === lower) {
      return { group, directVariant: null };
    }
  }

  // 3. Match custom alias, display_name, full_name, or postscript_name
  for (const group of groups) {
    if (group.aliases.some((a) => a.toLowerCase() === lower)) {
      return { group, directVariant: null };
    }
    const byName = group.variants.find(
      (v) =>
        v.display_name.toLowerCase() === lower ||
        v.full_name?.toLowerCase() === lower ||
        v.postscript_name?.toLowerCase() === lower
    );
    if (byName) return { group, directVariant: byName };
  }

  return null;
}

export function selectBestVariantInFamily(
  group: FontFamilyGroup,
  options: {
    targetWeight: number;
    targetItalic: boolean;
    explicitVariantId?: string;
  }
): {
  variant: FontEntity;
  isRealBold: boolean;
  isSyntheticBold: boolean;
  isRealItalic: boolean;
  isSyntheticItalic: boolean;
} {
  const { targetWeight, targetItalic, explicitVariantId } = options;
  const wantsBold = targetWeight >= 600;

  // If user explicitly picked a specific variant (e.g. Medium / ExtraBold / Light) and its italic/weight still matches, honor it
  if (explicitVariantId) {
    const explicit = group.variants.find((v) => v.id === explicitVariantId);
    if (explicit) {
      const expWeight = normalizeWeightValue(explicit.weight_value);
      const expItalic = isItalicStyle(explicit.font_style, explicit.subfamily_name);
      if (expWeight === targetWeight && expItalic === targetItalic) {
        return {
          variant: explicit,
          isRealBold: wantsBold && expWeight >= 600,
          isSyntheticBold: false,
          isRealItalic: targetItalic && expItalic,
          isSyntheticItalic: false,
        };
      }
    }
  }

  // 1. Exact weight + exact italic match
  const exact = group.variants.find(
    (v) =>
      normalizeWeightValue(v.weight_value) === targetWeight &&
      isItalicStyle(v.font_style, v.subfamily_name) === targetItalic
  );
  if (exact) {
    return {
      variant: exact,
      isRealBold: wantsBold,
      isSyntheticBold: false,
      isRealItalic: targetItalic,
      isSyntheticItalic: false,
    };
  }

  // 2. Match target italic first when bold range is requested (e.g. Bold 700 -> SemiBold 600 / ExtraBold 800)
  const sameItalic = group.variants.filter(
    (v) => isItalicStyle(v.font_style, v.subfamily_name) === targetItalic
  );
  if (sameItalic.length > 0) {
    if (wantsBold) {
      const boldCandidates = sameItalic
        .filter((v) => normalizeWeightValue(v.weight_value) >= 600)
        .sort(
          (a, b) =>
            Math.abs(normalizeWeightValue(a.weight_value) - targetWeight) -
            Math.abs(normalizeWeightValue(b.weight_value) - targetWeight)
        );
      if (boldCandidates.length > 0) {
        return {
          variant: boldCandidates[0],
          isRealBold: true,
          isSyntheticBold: false,
          isRealItalic: targetItalic,
          isSyntheticItalic: false,
        };
      }
    } else {
      const regularCandidates = sameItalic
        .filter((v) => normalizeWeightValue(v.weight_value) < 600)
        .sort(
          (a, b) =>
            Math.abs(normalizeWeightValue(a.weight_value) - targetWeight) -
            Math.abs(normalizeWeightValue(b.weight_value) - targetWeight)
        );
      if (regularCandidates.length > 0) {
        return {
          variant: regularCandidates[0],
          isRealBold: false,
          isSyntheticBold: false,
          isRealItalic: targetItalic,
          isSyntheticItalic: false,
        };
      }
    }
  }

  // 3. When BOTH Bold + Italic are requested, prefer real Bold + synthetic Italic if real Bold exists,
  //    else real Italic + synthetic Bold if real Italic exists.
  if (wantsBold && targetItalic) {
    const realBoldOnly = group.variants
      .filter(
        (v) =>
          normalizeWeightValue(v.weight_value) >= 600 &&
          !isItalicStyle(v.font_style, v.subfamily_name)
      )
      .sort(
        (a, b) =>
          Math.abs(normalizeWeightValue(a.weight_value) - targetWeight) -
          Math.abs(normalizeWeightValue(b.weight_value) - targetWeight)
      );
    if (realBoldOnly.length > 0) {
      return {
        variant: realBoldOnly[0],
        isRealBold: true,
        isSyntheticBold: false,
        isRealItalic: false,
        isSyntheticItalic: true,
      };
    }

    const realItalicOnly = group.variants
      .filter((v) => isItalicStyle(v.font_style, v.subfamily_name))
      .sort(
        (a, b) =>
          Math.abs(normalizeWeightValue(a.weight_value) - 400) -
          Math.abs(normalizeWeightValue(b.weight_value) - 400)
      );
    if (realItalicOnly.length > 0) {
      return {
        variant: realItalicOnly[0],
        isRealBold: false,
        isSyntheticBold: true,
        isRealItalic: true,
        isSyntheticItalic: false,
      };
    }
  }

  // 4. Fallback to closest non-italic or default variant in the family + synthetic styling only for missing axes
  const fallback = group.defaultVariant;
  const fbWeight = normalizeWeightValue(fallback.weight_value);
  const fbItalic = isItalicStyle(fallback.font_style, fallback.subfamily_name);
  const isRealBold = wantsBold && fbWeight >= 600;
  const isSyntheticBold = wantsBold && fbWeight < 600;
  const isRealItalic = targetItalic && fbItalic;
  const isSyntheticItalic = targetItalic && !fbItalic;

  return {
    variant: fallback,
    isRealBold,
    isSyntheticBold,
    isRealItalic,
    isSyntheticItalic,
  };
}

export function resolveFontForTextLayer(
  layer: Pick<TextLayer, 'fontFamily' | 'fontWeight' | 'italic' | 'fontVariantId' | 'fontDisplayName'>,
  fonts: FontEntity[],
  familyGroups?: FontFamilyGroup[]
): ResolvedTextFont {
  const groups = familyGroups ?? groupFontsIntoFamilies(fonts);
  const targetWeight = normalizeWeightValue(layer.fontWeight || '400');
  const targetItalic = Boolean(layer.italic);
  const wantsBold = targetWeight >= 600;

  const customMatch = findFamilyGroupForFontRef(layer.fontFamily, groups, layer.fontVariantId);
  if (customMatch) {
    const { group } = customMatch;
    const selection = selectBestVariantInFamily(group, {
      targetWeight,
      targetItalic,
      explicitVariantId: layer.fontVariantId,
    });

    const variant = selection.variant;
    const variantLabel = getVariantDisplayLabel(variant);

    // Crucial: When the chosen FontFace binary ALREADY encodes Bold or Italic, pass normal/400
    // to Canvas2D so the browser renders exact native outlines without synthetic double-bolding/slanting!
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

    return {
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
  }

  const normalizedRef = (layer.fontFamily || '').trim();
  if (!normalizedRef || KNOWN_GENERIC_OR_BUILTIN_FAMILIES.has(normalizedRef.toLowerCase())) {
    const systemName = normalizedRef || 'DM Sans';
    return {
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
  }

  // Font is genuinely missing — preserve original reference, render with temporary fallback
  const missingLabel = layer.fontDisplayName?.trim() || normalizedRef;
  return {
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

export function detectMissingFontsInDocument(
  document: EditorDocumentData | null | undefined,
  fonts: FontEntity[],
  familyGroups?: FontFamilyGroup[]
): MissingFontReportItem[] {
  if (!document || !Array.isArray(document.layers)) return [];
  const groups = familyGroups ?? groupFontsIntoFamilies(fonts);
  const byFamily = new Map<string, MissingFontReportItem>();

  for (const layer of document.layers) {
    if (layer.type !== 'text') continue;
    const resolved = resolveFontForTextLayer(layer, fonts, groups);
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

  return Array.from(byFamily.values()).sort((a, b) => a.storedLabel.localeCompare(b.storedLabel));
}
