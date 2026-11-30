import { AlertTriangle, Download, FolderPlus, MoreVertical, Plus, Search, Trash2, Upload } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import type { GlossaryCategoryEntity, GlossaryEntryEntity } from '../../../../shared/types/database.ts';
import type {
  ChapterSummary,
  CreateGlossaryInput,
  GlossaryDuplicateCheckResult,
} from '../../../../shared/types/project.ts';
import { useAutoDismissNotice } from '../../hooks/useAutoDismissNotice.ts';
import { dataService } from '../../services/httpDataService.ts';
import { Button } from '../ui/Button.tsx';
import { ConfirmDialog } from '../ui/ConfirmDialog.tsx';
import { ContextMenu, type ContextMenuItem } from '../ui/ContextMenu.tsx';
import { Modal } from '../ui/Modal.tsx';
import { NoticeBanner } from '../ui/NoticeBanner.tsx';
import { ResizableSplitPane } from '../ui/ResizableSplitPane.tsx';

interface GlossaryManagerProps {
  projectId: string;
  chapters: ChapterSummary[];
  onProjectDataChanged: () => void;
}

interface GlossaryFormState {
  source_term: string;
  translated_term: string;
  alternative_translations: string;
  category: string;
  definition: string;
  context: string;
  notes: string;
  reference_chapter_id: string;
  case_sensitive: boolean;
}

const EMPTY_FORM: GlossaryFormState = {
  source_term: '',
  translated_term: '',
  alternative_translations: '',
  category: 'Skills',
  definition: '',
  context: '',
  notes: '',
  reference_chapter_id: '',
  case_sensitive: false,
};

function parseCsvRow(line: string): string[] {
  const result: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];
    if (char === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (char === ',' && !inQuotes) {
      result.push(current);
      current = '';
    } else {
      current += char;
    }
  }
  result.push(current);
  return result.map((col) => col.trim());
}

export function GlossaryManager({
  projectId,
  chapters,
  onProjectDataChanged,
}: GlossaryManagerProps) {
  const [entries, setEntries] = useState<GlossaryEntryEntity[]>([]);
  const [categories, setCategories] = useState<GlossaryCategoryEntity[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice, clearNotice] = useAutoDismissNotice();

  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');

  const [selectedId, setSelectedId] = useState<string | 'new' | null>(null);
  const [form, setForm] = useState<GlossaryFormState>(EMPTY_FORM);
  const [duplicateInfo, setDuplicateInfo] = useState<GlossaryDuplicateCheckResult | null>(null);
  const [saving, setSaving] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState<GlossaryEntryEntity | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    item: GlossaryEntryEntity;
  } | null>(null);

  const [categoryModalOpen, setCategoryModalOpen] = useState(false);
  const [newCategoryName, setNewCategoryName] = useState('');
  const [categoryBusy, setCategoryBusy] = useState(false);

  const [importModalOpen, setImportModalOpen] = useState(false);
  const [importMode, setImportMode] = useState<'skip' | 'overwrite'>('skip');
  const [importText, setImportText] = useState('');
  const [importing, setImporting] = useState(false);

  const importFileRef = useRef<HTMLInputElement | null>(null);

  const loadGlossary = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await dataService.glossary.listByProject(projectId);
      setEntries(data.entries);
      setCategories(data.categories);
      setSelectedId((prev) => {
        if (prev === 'new') return 'new';
        if (prev && data.entries.some((e) => e.id === prev)) return prev;
        return data.entries[0]?.id ?? null;
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load glossary.');
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    void loadGlossary();
  }, [loadGlossary]);

  const selectedEntry = useMemo(
    () => (selectedId && selectedId !== 'new' ? entries.find((e) => e.id === selectedId) ?? null : null),
    [entries, selectedId]
  );

  useEffect(() => {
    setDuplicateInfo(null);
    if (selectedId === 'new') {
      setForm({
        ...EMPTY_FORM,
        category: categories[0]?.name ?? 'Skills',
      });
    } else if (selectedEntry) {
      setForm({
        source_term: selectedEntry.source_term,
        translated_term: selectedEntry.translated_term,
        alternative_translations: selectedEntry.alternative_translations,
        category: selectedEntry.category,
        definition: selectedEntry.definition,
        context: selectedEntry.context,
        notes: selectedEntry.notes,
        reference_chapter_id: selectedEntry.reference_chapter_id ?? '',
        case_sensitive: selectedEntry.case_sensitive === 1,
      });
    }
  }, [selectedId, selectedEntry, categories]);

  // Live duplicate detection against SQLite
  useEffect(() => {
    const term = form.source_term.trim();
    if (!term || selectedId === null) {
      setDuplicateInfo(null);
      return;
    }

    const timer = window.setTimeout(async () => {
      try {
        const res = await dataService.glossary.checkDuplicates(
          projectId,
          term,
          selectedId === 'new' ? undefined : selectedId
        );
        setDuplicateInfo(res);
      } catch {
        // Ignore transient check errors
      }
    }, 220);

    return () => window.clearTimeout(timer);
  }, [form.source_term, projectId, selectedId]);

  const filteredEntries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return entries.filter((entry) => {
      if (categoryFilter !== 'all' && entry.category !== categoryFilter) {
        return false;
      }
      if (!q) return true;
      return (
        entry.source_term.toLowerCase().includes(q) ||
        entry.translated_term.toLowerCase().includes(q) ||
        entry.alternative_translations.toLowerCase().includes(q) ||
        entry.definition.toLowerCase().includes(q)
      );
    });
  }, [entries, searchQuery, categoryFilter]);

  const chapterMap = useMemo(
    () => new Map(chapters.map((ch) => [ch.id, ch])),
    [chapters]
  );

  const handleStartNew = () => {
    setSelectedId('new');
    setForm({
      ...EMPTY_FORM,
      category: categoryFilter !== 'all' ? categoryFilter : (categories[0]?.name ?? 'Skills'),
    });
    setNotice(null);
    setError(null);
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!form.source_term.trim() || !form.translated_term.trim()) {
      setError('Both original term and translated term are required.');
      return;
    }

    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const payload: CreateGlossaryInput = {
        source_term: form.source_term.trim(),
        translated_term: form.translated_term.trim(),
        alternative_translations: form.alternative_translations.trim(),
        category: form.category.trim() || 'Special Terminology',
        definition: form.definition.trim(),
        context: form.context.trim(),
        notes: form.notes.trim(),
        reference_chapter_id: form.reference_chapter_id || null,
        case_sensitive: form.case_sensitive,
      };

      let saved: GlossaryEntryEntity;
      if (selectedId === 'new' || !selectedEntry) {
        saved = await dataService.glossary.create(projectId, payload);
        setNotice(`Term "${saved.source_term}" added to glossary.`);
      } else {
        saved = await dataService.glossary.update(projectId, selectedEntry.id, payload);
        setNotice(`Term "${saved.source_term}" updated.`);
      }

      await loadGlossary();
      setSelectedId(saved.id);
      onProjectDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save glossary entry.');
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    setError(null);
    try {
      await dataService.glossary.delete(projectId, deleteTarget.id);
      if (selectedId === deleteTarget.id) {
        setSelectedId(null);
      }
      setDeleteTarget(null);
      setNotice('Glossary entry deleted.');
      await loadGlossary();
      onProjectDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete glossary entry.');
    } finally {
      setDeleting(false);
    }
  };

  const handleAddCategory = async (event: FormEvent) => {
    event.preventDefault();
    if (!newCategoryName.trim()) return;
    setCategoryBusy(true);
    setError(null);
    try {
      await dataService.glossary.createCategory(projectId, newCategoryName.trim());
      setNewCategoryName('');
      await loadGlossary();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create category.');
    } finally {
      setCategoryBusy(false);
    }
  };

  const handleDeleteCategory = async (categoryId: string) => {
    setCategoryBusy(true);
    setError(null);
    try {
      await dataService.glossary.deleteCategory(projectId, categoryId);
      await loadGlossary();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete category.');
    } finally {
      setCategoryBusy(false);
    }
  };

  const handleExport = (format: 'json' | 'csv') => {
    let content = '';
    let mime = 'application/json';
    let ext = 'json';

    if (format === 'json') {
      content = JSON.stringify(
        entries.map((e) => ({
          source_term: e.source_term,
          translated_term: e.translated_term,
          alternative_translations: e.alternative_translations,
          category: e.category,
          definition: e.definition,
          context: e.context,
          notes: e.notes,
          case_sensitive: e.case_sensitive === 1,
        })),
        null,
        2
      );
    } else {
      mime = 'text/csv;charset=utf-8';
      ext = 'csv';
      const esc = (val: string) => `"${val.replace(/"/g, '""')}"`;
      const header = [
        'source_term',
        'translated_term',
        'alternative_translations',
        'category',
        'definition',
        'context',
        'notes',
      ].join(',');
      const rows = entries.map((e) =>
        [
          esc(e.source_term),
          esc(e.translated_term),
          esc(e.alternative_translations),
          esc(e.category),
          esc(e.definition),
          esc(e.context),
          esc(e.notes),
        ].join(',')
      );
      content = [header, ...rows].join('\n');
    }

    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `typebubblex-glossary.${ext}`;
    anchor.click();
    URL.revokeObjectURL(url);
  };

  const handleRunImport = async (event: FormEvent) => {
    event.preventDefault();
    const raw = importText.trim();
    if (!raw) return;

    setImporting(true);
    setError(null);
    setNotice(null);

    try {
      let parsedEntries: Array<Partial<CreateGlossaryInput>> = [];
      if (raw.startsWith('[') || raw.startsWith('{')) {
        const json = JSON.parse(raw);
        parsedEntries = Array.isArray(json) ? json : [json];
      } else {
        const lines = raw.split(/\r?\n/).filter((l) => l.trim().length > 0);
        if (lines.length === 0) throw new Error('No CSV rows found.');
        const firstCols = parseCsvRow(lines[0]).map((h) => h.toLowerCase());
        const hasHeader =
          firstCols.includes('source_term') ||
          firstCols.includes('original_term') ||
          firstCols.includes('translated_term');
        const dataLines = hasHeader ? lines.slice(1) : lines;

        parsedEntries = dataLines.map((line) => {
          const cols = parseCsvRow(line);
          if (hasHeader) {
            const getCol = (names: string[]) => {
              const idx = firstCols.findIndex((c) => names.includes(c));
              return idx >= 0 ? (cols[idx] ?? '') : '';
            };
            return {
              source_term: getCol(['source_term', 'original_term', 'original']),
              translated_term: getCol(['translated_term', 'translation', 'translated']),
              alternative_translations: getCol(['alternative_translations', 'alternatives']),
              category: getCol(['category']) || 'Special Terminology',
              definition: getCol(['definition']),
              context: getCol(['context']),
              notes: getCol(['notes']),
            };
          }
          return {
            source_term: cols[0] ?? '',
            translated_term: cols[1] ?? '',
            alternative_translations: cols[2] ?? '',
            category: cols[3] || 'Special Terminology',
            definition: cols[4] ?? '',
            context: cols[5] ?? '',
            notes: cols[6] ?? '',
          };
        });
      }

      const result = await dataService.glossary.importEntries(projectId, parsedEntries, importMode);
      setImportModalOpen(false);
      setImportText('');
      setNotice(
        `Import complete: ${result.imported} imported, ${result.updated} updated, ${result.skipped} skipped${
          result.errors.length > 0 ? `, ${result.errors.length} invalid row(s)` : ''
        }.`
      );
      await loadGlossary();
      onProjectDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to parse or import glossary data.');
    } finally {
      setImporting(false);
    }
  };

  const contextMenuItems: ContextMenuItem[] = contextMenu
    ? [
        {
          id: 'open',
          label: 'Edit Term',
          onSelect: () => setSelectedId(contextMenu.item.id),
        },
        {
          id: 'delete',
          label: 'Delete Term',
          danger: true,
          dividerBefore: true,
          onSelect: () => setDeleteTarget(contextMenu.item),
        },
      ]
    : [];

  const leftPane = (
    <div className="flex h-full flex-col">
      <div className="space-y-2 border-b border-[#222A36] p-3">
        <div className="flex items-center gap-2">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#6C7787]" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search terms..."
              aria-label="Search glossary terms"
              className="h-8 w-full rounded border border-[#222A36] bg-[#0B0D11] pl-8 pr-2.5 text-xs text-[#E6EDF3] placeholder-[#6C7787] focus:border-[#3B82F6] focus:outline-none"
            />
          </div>
          <Button variant="primary" size="sm" onClick={handleStartNew}>
            <Plus className="h-3.5 w-3.5" />
            <span>Add</span>
          </Button>
        </div>

        <select
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value)}
          aria-label="Filter glossary by category"
          className="h-8 w-full rounded border border-[#222A36] bg-[#0B0D11] px-2.5 text-xs text-[#E6EDF3] focus:border-[#3B82F6] focus:outline-none"
        >
          <option value="all">All Categories ({entries.length})</option>
          {categories.map((cat) => (
            <option key={cat.id} value={cat.name}>
              {cat.name}
            </option>
          ))}
        </select>
      </div>

      <div className="flex-1 overflow-y-auto divide-y divide-[#222A36]">
        {loading ? (
          <div className="p-4 text-xs text-[#9AA5B4]">Loading glossary...</div>
        ) : filteredEntries.length === 0 ? (
          <div className="p-6 text-center text-xs text-[#9AA5B4]">
            {entries.length === 0
              ? 'No terminology entries recorded yet.'
              : 'No terms match the current search or category.'}
          </div>
        ) : (
          filteredEntries.map((entry) => {
            const active = selectedId === entry.id;
            const refChapter = entry.reference_chapter_id
              ? chapterMap.get(entry.reference_chapter_id)
              : null;
            return (
              <div
                key={entry.id}
                onContextMenu={(e) => {
                  e.preventDefault();
                  setContextMenu({ x: e.clientX, y: e.clientY, item: entry });
                }}
                className={`flex items-center justify-between gap-2 px-3 py-2.5 transition-colors ${
                  active ? 'bg-[#1D2430]' : 'hover:bg-[#171C25]'
                }`}
              >
                <button
                  type="button"
                  onClick={() => setSelectedId(entry.id)}
                  className="min-w-0 flex-1 text-left"
                >
                  <div className="flex items-center gap-1.5 text-sm font-medium text-[#E6EDF3]">
                    <span className="truncate">{entry.source_term}</span>
                    <span className="text-[#6C7787]">→</span>
                    <span className="truncate text-[#93C5FD]">{entry.translated_term}</span>
                  </div>
                  <div className="mt-0.5 truncate text-xs text-[#9AA5B4]">
                    {entry.category}
                    {refChapter ? ` · Ch.${refChapter.chapter_number}` : ''}
                  </div>
                </button>
                <button
                  type="button"
                  onClick={(e) => setContextMenu({ x: e.clientX, y: e.clientY, item: entry })}
                  aria-label={`Actions for ${entry.source_term}`}
                  className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded text-[#9AA5B4] hover:bg-[#222B3A] hover:text-[#E6EDF3]"
                >
                  <MoreVertical className="h-3.5 w-3.5" />
                </button>
              </div>
            );
          })
        )}
      </div>
    </div>
  );

  const rightPane =
    selectedId === null ? (
      <div className="flex h-full min-h-[360px] flex-col items-center justify-center p-8 text-center">
        <h3 className="font-display text-sm font-semibold text-[#E6EDF3]">
          Select or Add a Glossary Term
        </h3>
        <p className="mt-1 max-w-sm text-xs text-[#9AA5B4]">
          Standardize skills, titles, organizations, weapons, and special terminology across all chapters.
        </p>
        <Button variant="primary" size="sm" className="mt-4" onClick={handleStartNew}>
          <Plus className="h-3.5 w-3.5" />
          <span>New Glossary Entry</span>
        </Button>
      </div>
    ) : (
      <form onSubmit={handleSubmit} className="space-y-4 p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#222A36] pb-3">
          <h3 className="font-display text-sm font-semibold text-[#E6EDF3]">
            {selectedId === 'new' ? 'New Glossary Entry' : selectedEntry?.source_term}
          </h3>
          <div className="flex items-center gap-2">
            {selectedEntry ? (
              <Button variant="danger" size="sm" onClick={() => setDeleteTarget(selectedEntry)}>
                <Trash2 className="h-3.5 w-3.5" />
                <span>Delete</span>
              </Button>
            ) : null}
            <Button type="submit" variant="primary" size="sm" disabled={saving}>
              <span>{saving ? 'Saving...' : selectedId === 'new' ? 'Create Entry' : 'Save Changes'}</span>
            </Button>
          </div>
        </div>

        {duplicateInfo && (duplicateInfo.hasExactMatch || duplicateInfo.similarMatches.length > 0) ? (
          <div
            className={`rounded-md border px-3 py-2 text-xs ${
              duplicateInfo.hasExactMatch
                ? 'border-[#DC2626]/40 bg-[#DC2626]/10 text-[#FCA5A5]'
                : 'border-[#F59E0B]/40 bg-[#F59E0B]/10 text-[#FCD34D]'
            }`}
          >
            <div className="flex items-center gap-1.5 font-medium">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              <span>
                {duplicateInfo.hasExactMatch
                  ? `Duplicate detected: "${duplicateInfo.exactMatch?.source_term}" is already mapped to "${duplicateInfo.exactMatch?.translated_term}".`
                  : `Similar term(s) found: ${duplicateInfo.similarMatches
                      .slice(0, 3)
                      .map((m) => `${m.source_term} → ${m.translated_term}`)
                      .join(', ')}`}
              </span>
            </div>
          </div>
        ) : null}

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="gl-source" className="block text-xs font-medium text-[#9AA5B4]">
              Original Term
            </label>
            <input
              id="gl-source"
              type="text"
              value={form.source_term}
              onChange={(e) => setForm((p) => ({ ...p, source_term: e.target.value }))}
              placeholder="Source language term"
              className="mt-1 h-9 w-full rounded border border-[#2B3544] bg-[#0B0D11] px-3 text-sm text-[#E6EDF3] focus:border-[#3B82F6] focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="gl-trans" className="block text-xs font-medium text-[#9AA5B4]">
              Translated Term
            </label>
            <input
              id="gl-trans"
              type="text"
              value={form.translated_term}
              onChange={(e) => setForm((p) => ({ ...p, translated_term: e.target.value }))}
              placeholder="Official translation"
              className="mt-1 h-9 w-full rounded border border-[#2B3544] bg-[#0B0D11] px-3 text-sm text-[#E6EDF3] focus:border-[#3B82F6] focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="gl-alt" className="block text-xs font-medium text-[#9AA5B4]">
              Alternative Translations
            </label>
            <input
              id="gl-alt"
              type="text"
              value={form.alternative_translations}
              onChange={(e) => setForm((p) => ({ ...p, alternative_translations: e.target.value }))}
              placeholder="Variants or literal translations"
              className="mt-1 h-9 w-full rounded border border-[#2B3544] bg-[#0B0D11] px-3 text-sm text-[#E6EDF3] focus:border-[#3B82F6] focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="gl-cat" className="block text-xs font-medium text-[#9AA5B4]">
              Category
            </label>
            <select
              id="gl-cat"
              value={form.category}
              onChange={(e) => setForm((p) => ({ ...p, category: e.target.value }))}
              className="mt-1 h-9 w-full rounded border border-[#2B3544] bg-[#0B0D11] px-3 text-sm text-[#E6EDF3] focus:border-[#3B82F6] focus:outline-none"
            >
              {categories.map((cat) => (
                <option key={cat.id} value={cat.name}>
                  {cat.name}
                </option>
              ))}
              {!categories.some((c) => c.name === form.category) && form.category ? (
                <option value={form.category}>{form.category}</option>
              ) : null}
            </select>
          </div>

          <div>
            <label htmlFor="gl-chap" className="block text-xs font-medium text-[#9AA5B4]">
              Reference Chapter
            </label>
            <select
              id="gl-chap"
              value={form.reference_chapter_id}
              onChange={(e) => setForm((p) => ({ ...p, reference_chapter_id: e.target.value }))}
              className="mt-1 h-9 w-full rounded border border-[#2B3544] bg-[#0B0D11] px-3 text-sm text-[#E6EDF3] focus:border-[#3B82F6] focus:outline-none"
            >
              <option value="">None specified</option>
              {chapters.map((ch) => (
                <option key={ch.id} value={ch.id}>
                  Ch. {ch.chapter_number} — {ch.title}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-end pb-2">
            <label className="flex items-center gap-2 text-xs text-[#E6EDF3]">
              <input
                type="checkbox"
                checked={form.case_sensitive}
                onChange={(e) => setForm((p) => ({ ...p, case_sensitive: e.target.checked }))}
                className="h-4 w-4 rounded border-[#2B3544] bg-[#0B0D11] accent-[#3B82F6]"
              />
              <span>Case-sensitive term matching</span>
            </label>
          </div>
        </div>

        <div>
          <label htmlFor="gl-def" className="block text-xs font-medium text-[#9AA5B4]">
            Definition
          </label>
          <textarea
            id="gl-def"
            rows={2}
            value={form.definition}
            onChange={(e) => setForm((p) => ({ ...p, definition: e.target.value }))}
            className="mt-1 w-full rounded border border-[#2B3544] bg-[#0B0D11] px-3 py-2 text-sm text-[#E6EDF3] focus:border-[#3B82F6] focus:outline-none"
          />
        </div>

        <div>
          <label htmlFor="gl-ctx" className="block text-xs font-medium text-[#9AA5B4]">
            Context / Usage Example
          </label>
          <textarea
            id="gl-ctx"
            rows={2}
            value={form.context}
            onChange={(e) => setForm((p) => ({ ...p, context: e.target.value }))}
            className="mt-1 w-full rounded border border-[#2B3544] bg-[#0B0D11] px-3 py-2 text-sm text-[#E6EDF3] focus:border-[#3B82F6] focus:outline-none"
          />
        </div>

        <div>
          <label htmlFor="gl-notes" className="block text-xs font-medium text-[#9AA5B4]">
            Notes
          </label>
          <textarea
            id="gl-notes"
            rows={2}
            value={form.notes}
            onChange={(e) => setForm((p) => ({ ...p, notes: e.target.value }))}
            className="mt-1 w-full rounded border border-[#2B3544] bg-[#0B0D11] px-3 py-2 text-sm text-[#E6EDF3] focus:border-[#3B82F6] focus:outline-none"
          />
        </div>
      </form>
    );

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-xs text-[#9AA5B4] font-mono-tabular">
          {entries.length} term(s) · {categories.length} categories
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="secondary" size="sm" onClick={() => setCategoryModalOpen(true)}>
            <FolderPlus className="h-3.5 w-3.5" />
            <span>Categories</span>
          </Button>
          <Button variant="secondary" size="sm" onClick={() => setImportModalOpen(true)}>
            <Upload className="h-3.5 w-3.5" />
            <span>Import</span>
          </Button>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => handleExport('json')}
            disabled={entries.length === 0}
          >
            <Download className="h-3.5 w-3.5" />
            <span>Export JSON</span>
          </Button>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => handleExport('csv')}
            disabled={entries.length === 0}
          >
            <Download className="h-3.5 w-3.5" />
            <span>Export CSV</span>
          </Button>
        </div>
      </div>

      <NoticeBanner variant="error" message={error} onDismiss={() => setError(null)} />
      <NoticeBanner message={notice} onDismiss={clearNotice} />

      <ResizableSplitPane
        left={leftPane}
        right={rightPane}
        initialLeftPercent={36}
        className="min-h-[540px]"
      />

      <ContextMenu
        open={Boolean(contextMenu)}
        x={contextMenu?.x ?? 0}
        y={contextMenu?.y ?? 0}
        items={contextMenuItems}
        onClose={() => setContextMenu(null)}
      />

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleConfirmDelete}
        title="Delete Glossary Entry"
        message={
          deleteTarget
            ? `Delete term "${deleteTarget.source_term}" (${deleteTarget.translated_term})?`
            : ''
        }
        confirmLabel="Delete Term"
        destructive
        busy={deleting}
      />

      <Modal
        open={categoryModalOpen}
        onClose={() => setCategoryModalOpen(false)}
        title="Glossary Categories"
        description="Manage terminology categories for this project."
        maxWidthClass="max-w-md"
      >
        <div className="space-y-4">
          <form onSubmit={handleAddCategory} className="flex items-center gap-2">
            <input
              type="text"
              value={newCategoryName}
              onChange={(e) => setNewCategoryName(e.target.value)}
              placeholder="New category name"
              className="h-9 flex-1 rounded border border-[#2B3544] bg-[#0B0D11] px-3 text-sm text-[#E6EDF3] focus:border-[#3B82F6] focus:outline-none"
            />
            <Button type="submit" variant="primary" size="sm" disabled={categoryBusy}>
              Add
            </Button>
          </form>

          <div className="max-h-64 overflow-y-auto divide-y divide-[#222A36] rounded border border-[#222A36] bg-[#0B0D11]">
            {categories.map((cat) => (
              <div key={cat.id} className="flex items-center justify-between px-3 py-2 text-sm">
                <span className="text-[#E6EDF3]">{cat.name}</span>
                <button
                  type="button"
                  disabled={categoryBusy}
                  onClick={() => void handleDeleteCategory(cat.id)}
                  aria-label={`Delete category ${cat.name}`}
                  className="inline-flex h-7 w-7 items-center justify-center rounded text-[#9AA5B4] hover:bg-[#DC2626]/15 hover:text-[#FCA5A5]"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
        </div>
      </Modal>

      <Modal
        open={importModalOpen}
        onClose={() => setImportModalOpen(false)}
        title="Import Glossary Entries"
        description="Upload or paste JSON array or CSV (source_term,translated_term,alternative_translations,category,definition,context,notes)."
      >
        <form onSubmit={handleRunImport} className="space-y-4">
          <div className="flex items-center justify-between gap-3">
            <input
              ref={importFileRef}
              type="file"
              accept=".json,.csv,.txt"
              className="hidden"
              onChange={async (e) => {
                const file = e.target.files?.[0];
                if (file) {
                  setImportText(await file.text());
                }
                e.target.value = '';
              }}
            />
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => importFileRef.current?.click()}
            >
              <Upload className="h-3.5 w-3.5" />
              <span>Load JSON / CSV File</span>
            </Button>

            <select
              value={importMode}
              onChange={(e) => setImportMode(e.target.value as 'skip' | 'overwrite')}
              aria-label="Duplicate handling mode"
              className="h-8 rounded border border-[#2B3544] bg-[#0B0D11] px-2.5 text-xs text-[#E6EDF3]"
            >
              <option value="skip">Skip duplicates</option>
              <option value="overwrite">Overwrite duplicates</option>
            </select>
          </div>

          <textarea
            rows={8}
            value={importText}
            onChange={(e) => setImportText(e.target.value)}
            placeholder='[{"source_term":"魔力","translated_term":"Mana","category":"Abilities"}] or CSV rows...'
            className="w-full rounded border border-[#2B3544] bg-[#0B0D11] p-3 font-mono-tabular text-xs text-[#E6EDF3] focus:border-[#3B82F6] focus:outline-none"
          />

          <div className="flex items-center justify-end gap-2 border-t border-[#222A36] pt-3">
            <Button variant="secondary" onClick={() => setImportModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={importing || !importText.trim()}>
              {importing ? 'Importing...' : 'Import Entries'}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
