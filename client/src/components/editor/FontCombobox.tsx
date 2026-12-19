import { AlertTriangle, ChevronDown, Search, Star } from 'lucide-react';
import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { createPortal } from 'react-dom';
import type { FontEntity } from '../../../../shared/types/font.ts';
import {
  computeFloatingPopoverPosition,
  type ComputedFloatingPosition,
} from '../../../../shared/utils/floatingPosition.ts';
import {
  getVariantDisplayLabel,
  type FontFamilyGroup,
  type ResolvedTextFont,
} from '../../../../shared/utils/fontFamilies.ts';
import { fontRegistry, SYSTEM_FONT_FAMILIES } from '../../editor/FontRegistry.ts';

export interface FontComboboxSelection {
  fontFamily: string;
  fontDisplayName: string;
  fontVariantId?: string;
  isCustom: boolean;
  group?: FontFamilyGroup;
  matchedVariant?: FontEntity;
}

interface FontComboboxOption {
  key: string;
  fontFamily: string;
  displayLabel: string;
  subtitle: string;
  searchHaystack: string;
  previewCssFamily: string;
  isCustom: boolean;
  isFavorite: boolean;
  group?: FontFamilyGroup;
  matchedVariant?: FontEntity;
}

interface FontComboboxProps {
  currentFontFamily: string;
  resolved: ResolvedTextFont;
  families: FontFamilyGroup[];
  onSelect: (selection: FontComboboxSelection) => void;
  onOpenFontManager: () => void;
}

const DROPDOWN_MAX_HEIGHT = 280;
const DROPDOWN_MIN_WIDTH = 240;
const OPTION_ROW_HEIGHT = 44;
const OVERSCAN_ROWS = 5;

const VirtualFontOptionRow = memo(function VirtualFontOptionRow({
  option,
  index,
  isSelected,
  isHighlighted,
  onHover,
  onCommit,
}: {
  option: FontComboboxOption;
  index: number;
  isSelected: boolean;
  isHighlighted: boolean;
  onHover: (idx: number) => void;
  onCommit: (option: FontComboboxOption) => void;
}) {
  // Subscribe ONLY to this individual option's FontFace load state
  const subscribeFace = useCallback(
    (cb: () => void) =>
      option.isCustom ? fontRegistry.subscribeFace(option.previewCssFamily, cb) : () => {},
    [option.isCustom, option.previewCssFamily]
  );
  const getLoadState = useCallback(
    () => (option.isCustom ? fontRegistry.getFaceLoadState(option.previewCssFamily) : 'loaded'),
    [option.isCustom, option.previewCssFamily]
  );
  const loadState = useSyncExternalStore(subscribeFace, getLoadState);

  return (
    <button
      type="button"
      role="option"
      aria-selected={isSelected}
      data-option-index={index}
      onMouseEnter={() => onHover(index)}
      onMouseDown={(e) => {
        e.preventDefault();
        onCommit(option);
      }}
      style={{
        position: 'absolute',
        top: `${index * OPTION_ROW_HEIGHT}px`,
        left: 0,
        right: 0,
        height: `${OPTION_ROW_HEIGHT}px`,
      }}
      className={`flex w-full items-center justify-between gap-2 px-2.5 py-1.5 text-left transition-colors ${
        isHighlighted
          ? 'bg-[#1D2430] text-[#E6EDF3]'
          : isSelected
            ? 'bg-[#3B82F6]/12 text-[#E6EDF3]'
            : 'text-[#E6EDF3] hover:bg-[#171C25]'
      }`}
    >
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          {option.isFavorite ? (
            <Star className="h-3 w-3 shrink-0 text-[#F59E0B]" fill="currentColor" />
          ) : null}
          <span
            className="truncate text-xs font-medium"
            style={
              loadState === 'loaded'
                ? { fontFamily: `"${option.previewCssFamily}", "DM Sans", sans-serif` }
                : undefined
            }
          >
            {option.displayLabel}
          </span>
        </div>
        <div className="truncate text-[10px] text-[#9AA5B4]">{option.subtitle}</div>
      </div>
      {isSelected ? (
        <span className="shrink-0 text-[10px] font-medium text-[#60A5FA]">Active</span>
      ) : null}
    </button>
  );
});

export function FontCombobox({
  currentFontFamily,
  resolved,
  families,
  onSelect,
  onOpenFontManager,
}: FontComboboxProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [highlightedIndex, setHighlightedIndex] = useState(0);
  const [scrollTop, setScrollTop] = useState(0);
  const [dropdownPos, setDropdownPos] = useState<ComputedFloatingPosition | null>(null);

  const currentDisplayValue =
    resolved.status === 'missing'
      ? `${resolved.missingLabel ?? currentFontFamily} (Missing)`
      : resolved.familyLabel;

  // Build searchable options across installed custom families + system fonts
  const allOptions = useMemo<FontComboboxOption[]>(() => {
    const customOptions: FontComboboxOption[] = families.map((group) => {
      const variantNames = group.variants.map((v) => getVariantDisplayLabel(v));
      const haystackParts = [
        group.familyName,
        group.displayLabel,
        ...group.aliases,
        ...variantNames,
        ...group.variants.map((v) => v.display_name),
        ...group.variants.map((v) => v.full_name),
        ...group.variants.map((v) => v.file_name),
      ];

      const variantSummary =
        group.variants.length === 1
          ? getVariantDisplayLabel(group.variants[0])
          : `${group.variants.length} variants`;
      const styleHints: string[] = [];
      if (group.hasRealBold) styleHints.push('Bold');
      if (group.hasRealItalic) styleHints.push('Italic');
      if (group.hasRealBoldItalic) styleHints.push('Bold Italic');

      const subtitle = [
        variantSummary,
        styleHints.length > 0 ? styleHints.join(', ') : null,
      ]
        .filter(Boolean)
        .join(' · ');

      return {
        key: `custom:${group.familyKey}`,
        fontFamily: group.familyName,
        displayLabel: group.displayLabel,
        subtitle,
        searchHaystack: haystackParts.join(' ').toLowerCase(),
        previewCssFamily: group.defaultVariant.family_name,
        isCustom: true,
        isFavorite: group.isFavorite,
        group,
        matchedVariant: group.defaultVariant,
      };
    });

    const systemOptions: FontComboboxOption[] = SYSTEM_FONT_FAMILIES.map((family) => ({
      key: `system:${family.toLowerCase()}`,
      fontFamily: family,
      displayLabel: family,
      subtitle: 'System Font',
      searchHaystack: `${family} system`.toLowerCase(),
      previewCssFamily: family,
      isCustom: false,
      isFavorite: false,
    }));

    return [...customOptions, ...systemOptions];
  }, [families]);

  const filteredOptions = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return allOptions;
    const tokens = q.split(/\s+/).filter(Boolean);
    return allOptions.filter((opt) => tokens.every((tok) => opt.searchHaystack.includes(tok)));
  }, [allOptions, query]);

  useEffect(() => {
    setHighlightedIndex(0);
    setScrollTop(0);
    if (listRef.current) {
      listRef.current.scrollTop = 0;
    }
  }, [query, open]);

  // Compute virtualized slice (renders only ~14-18 DOM rows even for 3,570+ fonts)
  const visibleViewportHeight = dropdownPos ? dropdownPos.maxHeight : DROPDOWN_MAX_HEIGHT;
  const totalListHeight = filteredOptions.length * OPTION_ROW_HEIGHT;
  const startIndex = Math.max(0, Math.floor(scrollTop / OPTION_ROW_HEIGHT) - OVERSCAN_ROWS);
  const visibleCount = Math.ceil(visibleViewportHeight / OPTION_ROW_HEIGHT) + OVERSCAN_ROWS * 2;
  const endIndex = Math.min(filteredOptions.length, startIndex + visibleCount);

  const visibleSlice = useMemo(
    () => filteredOptions.slice(startIndex, endIndex),
    [filteredOptions, startIndex, endIndex]
  );

  // Lazily load FontFace previews ONLY for options currently inside the visible dropdown window
  useEffect(() => {
    if (!open || visibleSlice.length === 0) return;
    const timer = window.setTimeout(() => {
      for (const option of visibleSlice) {
        if (option.isCustom && option.matchedVariant) {
          void fontRegistry.ensureFontLoaded(option.matchedVariant, { purpose: 'preview' });
        }
      }
    }, 60);
    return () => window.clearTimeout(timer);
  }, [open, visibleSlice]);

  // Cancel queued preview loads when dropdown closes
  useEffect(() => {
    if (!open) {
      fontRegistry.cancelQueuedPreviews();
    }
  }, [open]);

  const updateDropdownPosition = useCallback(() => {
    const trigger = triggerRef.current ?? containerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const estimatedContentHeight =
      filteredOptions.length === 0
        ? 84
        : Math.min(DROPDOWN_MAX_HEIGHT, Math.max(96, filteredOptions.length * OPTION_ROW_HEIGHT + 12));

    const nextPos = computeFloatingPopoverPosition(
      {
        top: rect.top,
        bottom: rect.bottom,
        left: rect.left,
        right: rect.right,
        width: rect.width,
        height: rect.height,
      },
      { width: window.innerWidth, height: window.innerHeight },
      {
        width: Math.max(rect.width, DROPDOWN_MIN_WIDTH),
        preferredHeight: estimatedContentHeight,
        maxHeight: DROPDOWN_MAX_HEIGHT,
        preferredPlacement: 'bottom-start',
        gap: 4,
        margin: 10,
        constrainHeightToSide: true,
      }
    );
    setDropdownPos(nextPos);
  }, [filteredOptions.length]);

  useLayoutEffect(() => {
    if (!open) return;
    updateDropdownPosition();
    const rafId = window.requestAnimationFrame(() => updateDropdownPosition());
    window.addEventListener('resize', updateDropdownPosition);
    window.addEventListener('scroll', updateDropdownPosition, true);
    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', updateDropdownPosition);
      window.removeEventListener('scroll', updateDropdownPosition, true);
    };
  }, [open, updateDropdownPosition]);

  // Close on outside click (checking both the trigger container and the portaled listbox)
  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (containerRef.current?.contains(target)) return;
      if (listRef.current?.contains(target)) return;
      setOpen(false);
      setQuery('');
    };
    document.addEventListener('mousedown', handlePointerDown);
    return () => document.removeEventListener('mousedown', handlePointerDown);
  }, [open]);

  // Keep highlighted option visible in virtualized container when navigating via keyboard
  useEffect(() => {
    if (!open || !listRef.current) return;
    const listEl = listRef.current;
    const itemTop = highlightedIndex * OPTION_ROW_HEIGHT;
    const itemBottom = itemTop + OPTION_ROW_HEIGHT;
    if (itemTop < listEl.scrollTop) {
      listEl.scrollTop = itemTop;
      setScrollTop(itemTop);
    } else if (itemBottom > listEl.scrollTop + listEl.clientHeight) {
      const nextScroll = Math.max(0, itemBottom - listEl.clientHeight);
      listEl.scrollTop = nextScroll;
      setScrollTop(nextScroll);
    }
  }, [highlightedIndex, open]);

  const commitOption = useCallback(
    (option: FontComboboxOption) => {
      let pickedVariant: FontEntity | undefined = undefined;
      const q = query.trim().toLowerCase();
      if (option.group && q) {
        const exactVariant = option.group.variants.find((v) =>
          getVariantDisplayLabel(v).toLowerCase().includes(q)
        );
        if (exactVariant && !option.group.familyName.toLowerCase().includes(q)) {
          pickedVariant = exactVariant;
        }
      }

      onSelect({
        fontFamily: option.fontFamily,
        fontDisplayName: option.displayLabel,
        fontVariantId: pickedVariant?.id,
        isCustom: option.isCustom,
        group: option.group,
        matchedVariant: pickedVariant,
      });
      setOpen(false);
      setQuery('');
      inputRef.current?.blur();
    },
    [query, onSelect]
  );

  const dropdownPortal =
    open && typeof document !== 'undefined'
      ? createPortal(
          <div
            ref={listRef}
            role="listbox"
            data-testid="floating-font-dropdown"
            onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
            style={{
              position: 'fixed',
              top: dropdownPos ? `${dropdownPos.top}px` : '-9999px',
              left: dropdownPos ? `${dropdownPos.left}px` : '-9999px',
              width: dropdownPos ? `${dropdownPos.width}px` : `${DROPDOWN_MIN_WIDTH}px`,
              maxHeight: dropdownPos ? `${dropdownPos.maxHeight}px` : `${DROPDOWN_MAX_HEIGHT}px`,
              visibility: dropdownPos ? 'visible' : 'hidden',
            }}
            className="z-[9999] overflow-y-auto rounded-md border border-[#2B3544] bg-[#12161D] py-1 shadow-2xl shadow-black/60"
          >
            {filteredOptions.length === 0 ? (
              <div className="space-y-2 px-3 py-3 text-center">
                <div className="text-[11px] text-[#9AA5B4]">
                  No installed fonts match &ldquo;{query.trim()}&rdquo;
                </div>
                <button
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    setOpen(false);
                    setQuery('');
                    onOpenFontManager();
                  }}
                  className="text-[11px] font-medium text-[#60A5FA] hover:underline"
                >
                  Open Font Manager to import fonts
                </button>
              </div>
            ) : (
              <div style={{ position: 'relative', height: `${totalListHeight}px`, width: '100%' }}>
                {visibleSlice.map((option, offset) => {
                  const idx = startIndex + offset;
                  const isSelected =
                    (option.isCustom &&
                      resolved.familyGroup?.familyKey === option.group?.familyKey) ||
                    (!option.isCustom &&
                      resolved.status === 'system' &&
                      resolved.cssFamily.toLowerCase() === option.fontFamily.toLowerCase());
                  return (
                    <VirtualFontOptionRow
                      key={option.key}
                      option={option}
                      index={idx}
                      isSelected={isSelected}
                      isHighlighted={idx === highlightedIndex}
                      onHover={setHighlightedIndex}
                      onCommit={commitOption}
                    />
                  );
                })}
              </div>
            )}
          </div>,
          document.body
        )
      : null;

  return (
    <div ref={containerRef} className="relative">
      <div ref={triggerRef} className="relative flex items-center">
        {resolved.status === 'missing' && !open ? (
          <AlertTriangle className="pointer-events-none absolute left-2 h-3.5 w-3.5 text-[#F59E0B]" />
        ) : (
          <Search className="pointer-events-none absolute left-2 h-3 w-3 text-[#6C7787]" />
        )}

        <input
          ref={inputRef}
          type="text"
          role="combobox"
          aria-expanded={open}
          aria-autocomplete="list"
          aria-label="Search or select font family"
          value={open ? query : currentDisplayValue}
          placeholder={open ? `Search ${allOptions.length.toLocaleString()} fonts...` : 'Select font...'}
          onFocus={() => {
            setOpen(true);
            setQuery('');
          }}
          onClick={() => {
            if (!open) {
              setOpen(true);
              setQuery('');
            }
          }}
          onChange={(e) => {
            if (!open) setOpen(true);
            setQuery(e.target.value);
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              if (!open) {
                setOpen(true);
                return;
              }
              setHighlightedIndex((prev) =>
                filteredOptions.length === 0 ? 0 : (prev + 1) % filteredOptions.length
              );
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              if (!open) {
                setOpen(true);
                return;
              }
              setHighlightedIndex((prev) =>
                filteredOptions.length === 0
                  ? 0
                  : (prev - 1 + filteredOptions.length) % filteredOptions.length
              );
            } else if (e.key === 'Enter') {
              if (open && filteredOptions[highlightedIndex]) {
                e.preventDefault();
                commitOption(filteredOptions[highlightedIndex]);
              }
            } else if (e.key === 'Escape') {
              e.preventDefault();
              setOpen(false);
              setQuery('');
              inputRef.current?.blur();
            }
          }}
          className={`h-7 w-full rounded border bg-[#0B0D11] pr-6 pl-7 text-xs focus:border-[#3B82F6] focus:outline-none ${
            resolved.status === 'missing' && !open
              ? 'border-[#F59E0B]/60 text-[#FCD34D]'
              : 'border-[#2B3544] text-[#E6EDF3]'
          }`}
        />

        <button
          type="button"
          tabIndex={-1}
          aria-label="Toggle font list"
          onClick={() => {
            if (open) {
              setOpen(false);
              setQuery('');
            } else {
              setOpen(true);
              setQuery('');
              inputRef.current?.focus();
            }
          }}
          className="absolute right-1 inline-flex h-5 w-5 items-center justify-center rounded text-[#6C7787] hover:text-[#E6EDF3]"
        >
          <ChevronDown className={`h-3.5 w-3.5 transition-transform ${open ? 'rotate-180' : ''}`} />
        </button>
      </div>

      {dropdownPortal}
    </div>
  );
}
