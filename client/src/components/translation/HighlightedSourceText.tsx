import { BookMarked, ExternalLink, MapPin, User, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import type {
  CharacterEntity,
  GlossaryEntryEntity,
  LocationEntity,
} from '../../../../shared/types/database.ts';
import type {
  HighlightedSegment,
  ReferenceMatch,
  ReferenceMatchCategory,
} from '../../../../shared/types/phase5.ts';
import {
  buildReferenceMatcherIndex,
  matchTextReferences,
} from '../../../../shared/utils/referenceMatcher.ts';

interface HighlightedSourceTextProps {
  text: string;
  glossary: GlossaryEntryEntity[];
  characters: CharacterEntity[];
  locations: LocationEntity[];
  onOpenProjectTab?: (tab: 'characters' | 'locations' | 'glossary') => void;
}

const CATEGORY_STYLE: Record<
  ReferenceMatchCategory,
  { badge: string; highlight: string; label: string }
> = {
  glossary: {
    badge: 'bg-[#F59E0B]/15 text-[#FCD34D] border-[#F59E0B]/40',
    highlight: 'bg-[#F59E0B]/20 text-[#FDE68A] border-b-2 border-[#F59E0B] hover:bg-[#F59E0B]/30',
    label: 'Glossary',
  },
  character: {
    badge: 'bg-[#3B82F6]/15 text-[#93C5FD] border-[#3B82F6]/40',
    highlight: 'bg-[#3B82F6]/20 text-[#BFDBFE] border-b-2 border-[#3B82F6] hover:bg-[#3B82F6]/30',
    label: 'Character',
  },
  location: {
    badge: 'bg-[#10B981]/15 text-[#6EE7B7] border-[#10B981]/40',
    highlight: 'bg-[#10B981]/20 text-[#A7F3D0] border-b-2 border-[#10B981] hover:bg-[#10B981]/30',
    label: 'Location',
  },
};

function CategoryIcon({ category }: { category: ReferenceMatchCategory }) {
  if (category === 'character') return <User className="h-3 w-3" />;
  if (category === 'location') return <MapPin className="h-3 w-3" />;
  return <BookMarked className="h-3 w-3" />;
}

export function HighlightedSourceText({
  text,
  glossary,
  characters,
  locations,
  onOpenProjectTab,
}: HighlightedSourceTextProps) {
  const [selectedSegment, setSelectedSegment] = useState<HighlightedSegment | null>(null);
  const [activeMatchId, setActiveMatchId] = useState<string | null>(null);

  const index = useMemo(
    () => buildReferenceMatcherIndex({ glossary, characters, locations }),
    [glossary, characters, locations]
  );

  const { matches, segments } = useMemo(() => matchTextReferences(text, index), [text, index]);

  const activeMatch: ReferenceMatch | null = useMemo(() => {
    if (!selectedSegment?.primaryMatch) return null;
    if (activeMatchId) {
      const found = selectedSegment.overlappingMatches.find((m) => m.id === activeMatchId);
      if (found) return found;
    }
    return selectedSegment.primaryMatch;
  }, [selectedSegment, activeMatchId]);

  const counts = useMemo(() => {
    let glossaryCount = 0;
    let characterCount = 0;
    let locationCount = 0;
    for (const m of matches) {
      if (m.category === 'glossary') glossaryCount++;
      else if (m.category === 'character') characterCount++;
      else if (m.category === 'location') locationCount++;
    }
    return { glossaryCount, characterCount, locationCount };
  }, [matches]);

  if (!text.trim()) {
    return (
      <div className="rounded border border-dashed border-[#222A36] bg-[#0B0D11] px-3 py-2 text-xs text-[#6C7787]">
        No extracted or corrected source text yet. Run OCR or type source text above to match Glossary, Characters, and Locations.
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <span className="font-medium text-[#9AA5B4]">
          Live Reference Matches ({matches.length})
        </span>
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1 rounded border border-[#F59E0B]/40 bg-[#F59E0B]/10 px-1.5 py-0.5 text-[10px] text-[#FCD34D]">
            Glossary: {counts.glossaryCount}
          </span>
          <span className="inline-flex items-center gap-1 rounded border border-[#3B82F6]/40 bg-[#3B82F6]/10 px-1.5 py-0.5 text-[10px] text-[#93C5FD]">
            Characters: {counts.characterCount}
          </span>
          <span className="inline-flex items-center gap-1 rounded border border-[#10B981]/40 bg-[#10B981]/10 px-1.5 py-0.5 text-[10px] text-[#6EE7B7]">
            Locations: {counts.locationCount}
          </span>
        </div>
      </div>

      <div className="rounded border border-[#222A36] bg-[#0B0D11] px-3 py-2 text-sm leading-relaxed text-[#E6EDF3] whitespace-pre-wrap break-words">
        {segments.map((seg, i) => {
          if (!seg.primaryMatch) {
            return <span key={`${seg.start}-${i}`}>{seg.text}</span>;
          }
          const style = CATEGORY_STYLE[seg.primaryMatch.category];
          const isSelected =
            selectedSegment?.start === seg.start && selectedSegment?.end === seg.end;
          return (
            <button
              key={`${seg.start}-${seg.end}-${i}`}
              type="button"
              onClick={() => {
                setSelectedSegment(seg);
                setActiveMatchId(seg.primaryMatch!.id);
              }}
              title={`${style.label}: ${seg.primaryMatch.registeredName}${
                seg.primaryMatch.approvedTranslation
                  ? ` -> ${seg.primaryMatch.approvedTranslation}`
                  : ''
              }`}
              className={`inline rounded-sm px-0.5 text-left transition-colors ${style.highlight} ${
                isSelected ? 'ring-1 ring-white' : ''
              }`}
            >
              {seg.text}
            </button>
          );
        })}
      </div>

      {selectedSegment && activeMatch ? (
        <div className="rounded-md border border-[#2B3544] bg-[#12161D] p-3 text-xs space-y-2">
          <div className="flex items-start justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-medium ${
                  CATEGORY_STYLE[activeMatch.category].badge
                }`}
              >
                <CategoryIcon category={activeMatch.category} />
                <span>{CATEGORY_STYLE[activeMatch.category].label}</span>
              </span>
              <span className="font-semibold text-[#E6EDF3]">{activeMatch.registeredName}</span>
              {activeMatch.approvedTranslation ? (
                <span className="rounded bg-[#1D2430] px-1.5 py-0.5 font-medium text-[#93C5FD]">
                  Approved: {activeMatch.approvedTranslation}
                </span>
              ) : null}
            </div>
            <button
              type="button"
              onClick={() => setSelectedSegment(null)}
              aria-label="Close reference card"
              className="rounded p-0.5 text-[#9AA5B4] hover:bg-[#1D2430] hover:text-[#E6EDF3]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          {selectedSegment.overlappingMatches.length > 1 ? (
            <div className="flex flex-wrap items-center gap-1.5 border-t border-[#222A36] pt-2">
              <span className="text-[10px] text-[#9AA5B4]">Overlapping matches:</span>
              {selectedSegment.overlappingMatches.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setActiveMatchId(m.id)}
                  className={`rounded border px-1.5 py-0.5 text-[10px] ${
                    m.id === activeMatch.id
                      ? 'border-[#3B82F6] bg-[#3B82F6]/20 text-[#E6EDF3]'
                      : 'border-[#222A36] bg-[#0B0D11] text-[#9AA5B4] hover:text-[#E6EDF3]'
                  }`}
                >
                  {CATEGORY_STYLE[m.category].label}: {m.matchedTerm}
                </button>
              ))}
            </div>
          ) : null}

          {activeMatch.alternativeForms.length > 0 ? (
            <div className="text-[11px] text-[#9AA5B4]">
              Aliases / Forms: {activeMatch.alternativeForms.join(', ')}
            </div>
          ) : null}

          {activeMatch.description ? (
            <div className="text-[11px] text-[#CBD5E1]">{activeMatch.description}</div>
          ) : null}

          {activeMatch.notes ? (
            <div className="rounded border border-[#222A36] bg-[#0B0D11] px-2 py-1 text-[11px] text-[#9AA5B4]">
              Notes: {activeMatch.notes}
            </div>
          ) : null}

          {onOpenProjectTab ? (
            <div className="flex justify-end pt-1">
              <button
                type="button"
                onClick={() =>
                  onOpenProjectTab(
                    activeMatch.category === 'character'
                      ? 'characters'
                      : activeMatch.category === 'location'
                      ? 'locations'
                      : 'glossary'
                  )
                }
                className="inline-flex items-center gap-1 text-[11px] font-medium text-[#60A5FA] hover:text-[#93C5FD]"
              >
                <span>Open {CATEGORY_STYLE[activeMatch.category].label} Record</span>
                <ExternalLink className="h-3 w-3" />
              </button>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
