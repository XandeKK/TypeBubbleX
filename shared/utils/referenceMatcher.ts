import type {
  CharacterEntity,
  GlossaryEntryEntity,
  LocationEntity,
} from '../types/database.ts';
import type {
  HighlightedSegment,
  ReferenceMatch,
  ReferenceMatchCategory,
} from '../types/phase5.ts';

interface IndexedTermEntry {
  key: string;
  category: ReferenceMatchCategory;
  recordId: string;
  term: string;
  termLower: string;
  caseSensitive: boolean;
  registeredName: string;
  approvedTranslation: string | null;
  alternativeForms: string[];
  notes: string;
  description: string;
  record: GlossaryEntryEntity | CharacterEntity | LocationEntity;
  isMultiWord: boolean;
  multiWordRegex: RegExp | null;
  requireLeftBoundary: boolean;
  requireRightBoundary: boolean;
}

export interface ReferenceMatcherIndex {
  entries: IndexedTermEntry[];
  fingerprint: string;
}

const LATIN_WORD_CHAR_RE = /^[A-Za-z0-9_\u00C0-\u024F\u1E00-\u1EFF]$/;

function isLatinWordChar(ch: string | undefined): boolean {
  if (!ch) return false;
  return LATIN_WORD_CHAR_RE.test(ch);
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function splitAliases(raw: string): string[] {
  if (!raw || !raw.trim()) return [];
  return raw
    .split(/[,;\n/|、，；]+/)
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

function hasValidBoundaries(
  text: string,
  start: number,
  end: number,
  requireLeftBoundary: boolean,
  requireRightBoundary: boolean
): boolean {
  if (requireLeftBoundary && start > 0 && isLatinWordChar(text[start - 1])) {
    return false;
  }
  if (requireRightBoundary && end < text.length && isLatinWordChar(text[end])) {
    return false;
  }
  return true;
}

function createMultiWordRegex(term: string, caseSensitive: boolean): RegExp | null {
  const parts = term.trim().split(/\s+/).filter(Boolean);
  if (parts.length < 2) return null;
  const pattern = parts.map(escapeRegExp).join('\\s+');
  return new RegExp(pattern, caseSensitive ? 'g' : 'gi');
}

const CATEGORY_PRIORITY: Record<ReferenceMatchCategory, number> = {
  glossary: 3,
  character: 2,
  location: 1,
};

export function buildReferenceMatcherIndex(params: {
  glossary: GlossaryEntryEntity[];
  characters: CharacterEntity[];
  locations: LocationEntity[];
}): ReferenceMatcherIndex {
  const entries: IndexedTermEntry[] = [];
  const seenKeys = new Set<string>();

  const pushTerm = (item: {
    category: ReferenceMatchCategory;
    recordId: string;
    rawTerm: string;
    caseSensitive: boolean;
    registeredName: string;
    approvedTranslation: string | null;
    alternativeForms: string[];
    notes: string;
    description: string;
    record: GlossaryEntryEntity | CharacterEntity | LocationEntity;
  }) => {
    const term = item.rawTerm.trim();
    if (!term) return;
    if (term.length === 1 && isLatinWordChar(term) && !item.caseSensitive) {
      return;
    }

    const termLower = term.toLowerCase();
    const dedupKey = `${item.category}:${item.recordId}:${item.caseSensitive ? term : termLower}`;
    if (seenKeys.has(dedupKey)) return;
    seenKeys.add(dedupKey);

    const multiWordRegex = createMultiWordRegex(term, item.caseSensitive);
    entries.push({
      key: dedupKey,
      category: item.category,
      recordId: item.recordId,
      term,
      termLower,
      caseSensitive: item.caseSensitive,
      registeredName: item.registeredName,
      approvedTranslation: item.approvedTranslation,
      alternativeForms: item.alternativeForms,
      notes: item.notes,
      description: item.description,
      record: item.record,
      isMultiWord: multiWordRegex !== null,
      multiWordRegex,
      requireLeftBoundary: isLatinWordChar(term[0]),
      requireRightBoundary: isLatinWordChar(term[term.length - 1]),
    });
  };

  for (const g of params.glossary) {
    const altTranslations = splitAliases(g.alternative_translations);
    const notesParts = [g.notes, g.context ? `Context: ${g.context}` : ''].filter(Boolean);
    pushTerm({
      category: 'glossary',
      recordId: g.id,
      rawTerm: g.source_term,
      caseSensitive: g.case_sensitive === 1,
      registeredName: g.source_term,
      approvedTranslation: g.translated_term || null,
      alternativeForms: altTranslations,
      notes: notesParts.join(' · '),
      description: g.definition || '',
      record: g,
    });
  }

  for (const c of params.characters) {
    const aliasForms = splitAliases(c.aliases);
    const candidateTerms = [c.name, c.original_name, ...aliasForms];
    const extraNotes = [
      c.role ? `Role: ${c.role}` : '',
      c.speech_style ? `Speech: ${c.speech_style}` : '',
      c.translation_preferences ? `Prefs: ${c.translation_preferences}` : '',
      c.notes,
    ]
      .filter(Boolean)
      .join(' · ');

    for (const term of candidateTerms) {
      pushTerm({
        category: 'character',
        recordId: c.id,
        rawTerm: term,
        caseSensitive: false,
        registeredName: c.name,
        approvedTranslation: c.name || null,
        alternativeForms: [c.original_name, ...aliasForms].filter((v) => Boolean(v && v.trim())),
        notes: extraNotes,
        description: c.description || '',
        record: c,
      });
    }
  }

  for (const l of params.locations) {
    const altNames = splitAliases(l.alternative_names);
    const candidateTerms = [l.name, l.original_name, ...altNames];
    const extraNotes = [
      l.translation_rules ? `Rules: ${l.translation_rules}` : '',
      l.notes,
    ]
      .filter(Boolean)
      .join(' · ');

    for (const term of candidateTerms) {
      pushTerm({
        category: 'location',
        recordId: l.id,
        rawTerm: term,
        caseSensitive: false,
        registeredName: l.name,
        approvedTranslation: l.name || null,
        alternativeForms: [l.original_name, ...altNames].filter((v) => Boolean(v && v.trim())),
        notes: extraNotes,
        description: l.description || '',
        record: l,
      });
    }
  }

  // Longer / more specific expressions first
  entries.sort((a, b) => {
    if (b.term.length !== a.term.length) return b.term.length - a.term.length;
    if (CATEGORY_PRIORITY[b.category] !== CATEGORY_PRIORITY[a.category]) {
      return CATEGORY_PRIORITY[b.category] - CATEGORY_PRIORITY[a.category];
    }
    return a.recordId.localeCompare(b.recordId);
  });

  const fingerprint = [
    params.glossary.map((g) => `${g.id}:${g.updated_at}`).join(','),
    params.characters.map((c) => `${c.id}:${c.updated_at}`).join(','),
    params.locations.map((l) => `${l.id}:${l.updated_at}`).join(','),
  ].join('|');

  return { entries, fingerprint };
}

export function matchTextReferences(
  text: string,
  index: ReferenceMatcherIndex
): { matches: ReferenceMatch[]; segments: HighlightedSegment[] } {
  if (!text || index.entries.length === 0) {
    return {
      matches: [],
      segments: text ? [{ text, start: 0, end: text.length, primaryMatch: null, overlappingMatches: [] }] : [],
    };
  }

  const textLower = text.toLowerCase();
  const rawMatches: ReferenceMatch[] = [];

  for (const entry of index.entries) {
    if (entry.isMultiWord && entry.multiWordRegex) {
      const re = new RegExp(entry.multiWordRegex.source, entry.multiWordRegex.flags);
      let m: RegExpExecArray | null;
      while ((m = re.exec(text)) !== null) {
        const start = m.index;
        const end = start + m[0].length;
        if (
          hasValidBoundaries(
            text,
            start,
            end,
            entry.requireLeftBoundary,
            entry.requireRightBoundary
          )
        ) {
          rawMatches.push({
            id: `${entry.category}:${entry.recordId}:${start}:${end}`,
            category: entry.category,
            recordId: entry.recordId,
            matchedTerm: m[0],
            registeredName: entry.registeredName,
            approvedTranslation: entry.approvedTranslation,
            alternativeForms: entry.alternativeForms,
            notes: entry.notes,
            description: entry.description,
            start,
            end,
            record: entry.record,
          });
        }
        if (m[0].length === 0) re.lastIndex += 1;
      }
      continue;
    }

    const haystack = entry.caseSensitive ? text : textLower;
    const needle = entry.caseSensitive ? entry.term : entry.termLower;
    if (!needle) continue;

    let searchFrom = 0;
    while (searchFrom <= haystack.length - needle.length) {
      const found = haystack.indexOf(needle, searchFrom);
      if (found === -1) break;
      const start = found;
      const end = found + needle.length;
      if (
        hasValidBoundaries(
          text,
          start,
          end,
          entry.requireLeftBoundary,
          entry.requireRightBoundary
        )
      ) {
        rawMatches.push({
          id: `${entry.category}:${entry.recordId}:${start}:${end}`,
          category: entry.category,
          recordId: entry.recordId,
          matchedTerm: text.slice(start, end),
          registeredName: entry.registeredName,
          approvedTranslation: entry.approvedTranslation,
          alternativeForms: entry.alternativeForms,
          notes: entry.notes,
          description: entry.description,
          start,
          end,
          record: entry.record,
        });
      }
      searchFrom = found + Math.max(1, needle.length);
    }
  }

  if (rawMatches.length === 0) {
    return {
      matches: [],
      segments: [{ text, start: 0, end: text.length, primaryMatch: null, overlappingMatches: [] }],
    };
  }

  // Deduplicate identical (category, recordId, start, end) and sort deterministically:
  // earlier start -> longer span -> higher category priority -> recordId
  const uniqueMap = new Map<string, ReferenceMatch>();
  for (const match of rawMatches) {
    uniqueMap.set(match.id, match);
  }
  const allMatches = Array.from(uniqueMap.values()).sort((a, b) => {
    if (a.start !== b.start) return a.start - b.start;
    const lenDiff = (b.end - b.start) - (a.end - a.start);
    if (lenDiff !== 0) return lenDiff;
    const prioDiff = CATEGORY_PRIORITY[b.category] - CATEGORY_PRIORITY[a.category];
    if (prioDiff !== 0) return prioDiff;
    return a.recordId.localeCompare(b.recordId);
  });

  // Select non-overlapping primary spans preferring longest/most specific match when overlaps occur
  const rankedForPlacement = [...allMatches].sort((a, b) => {
    const lenDiff = (b.end - b.start) - (a.end - a.start);
    if (lenDiff !== 0) return lenDiff;
    if (a.start !== b.start) return a.start - b.start;
    const prioDiff = CATEGORY_PRIORITY[b.category] - CATEGORY_PRIORITY[a.category];
    if (prioDiff !== 0) return prioDiff;
    return a.recordId.localeCompare(b.recordId);
  });

  const chosenPrimary: ReferenceMatch[] = [];
  for (const candidate of rankedForPlacement) {
    const overlapsExisting = chosenPrimary.some(
      (existing) => candidate.start < existing.end && candidate.end > existing.start
    );
    if (!overlapsExisting) {
      chosenPrimary.push(candidate);
    }
  }
  chosenPrimary.sort((a, b) => a.start - b.start);

  const segments: HighlightedSegment[] = [];
  let cursor = 0;

  for (const primary of chosenPrimary) {
    if (primary.start > cursor) {
      segments.push({
        text: text.slice(cursor, primary.start),
        start: cursor,
        end: primary.start,
        primaryMatch: null,
        overlappingMatches: [],
      });
    }

    const overlapping = allMatches.filter(
      (m) => m.start < primary.end && m.end > primary.start
    );
    segments.push({
      text: text.slice(primary.start, primary.end),
      start: primary.start,
      end: primary.end,
      primaryMatch: primary,
      overlappingMatches: overlapping,
    });
    cursor = primary.end;
  }

  if (cursor < text.length) {
    segments.push({
      text: text.slice(cursor),
      start: cursor,
      end: text.length,
      primaryMatch: null,
      overlappingMatches: [],
    });
  }

  return { matches: allMatches, segments };
}
