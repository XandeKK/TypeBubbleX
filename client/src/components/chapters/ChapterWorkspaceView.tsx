import {
  ArrowLeft,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Download,
  Grid2x2,
  HardDrive,
  Image as ImageIcon,
  Languages,
  Layers,
  Pencil,
  Scissors,
  Sparkles,
  Upload,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CHAPTER_STATUSES,
  CHAPTER_STATUS_LABELS,
  READING_DIRECTION_LABELS,
  type ChapterStatus,
  type PageStatus,
} from '../../../../shared/constants/domain.ts';
import type {
  CharacterEntity,
  GlossaryEntryEntity,
  LocationEntity,
  TranslationEntity,
} from '../../../../shared/types/database.ts';
import type { PageBackgroundVersion } from '../../../../shared/types/editor.ts';
import type { ChapterDetail, PageDetail, ProjectDetail } from '../../../../shared/types/project.ts';
import { useAutoDismissNotice } from '../../hooks/useAutoDismissNotice.ts';
import { dataService } from '../../services/httpDataService.ts';
import { PixiImageEditor } from '../editor/PixiImageEditor.tsx';
import { Phase5TranslationWorkspace } from '../translation/Phase5TranslationWorkspace.tsx';
import { Button } from '../ui/Button.tsx';
import { ConfirmDialog } from '../ui/ConfirmDialog.tsx';
import { NoticeBanner } from '../ui/NoticeBanner.tsx';
import { ChapterExportModal } from './ChapterExportModal.tsx';
import { ChapterStorageCleanupModal } from './ChapterStorageCleanupModal.tsx';
import { CleaningWorkspaceView } from './CleaningWorkspaceView.tsx';
import { EditChapterModal } from './EditChapterModal.tsx';
import { ExternalCleanImportModal } from './ExternalCleanImportModal.tsx';
import { LongPageSplitterView } from './LongPageSplitterView.tsx';
import { PageImportModal } from './PageImportModal.tsx';
import { PageManagerView } from './PageManagerView.tsx';
import { PageMergeModal } from './PageMergeModal.tsx';

import type { ChapterWorkspaceMode } from '../../../../shared/utils/navigationState.ts';

export type { ChapterWorkspaceMode };

interface ChapterWorkspaceViewProps {
  project: ProjectDetail;
  chapterId: string;
  initialMode?: ChapterWorkspaceMode;
  initialPageId?: string | null;
  onNavigationStateChange?: (state: {
    mode: ChapterWorkspaceMode;
    pageId: string | null;
  }) => void;
  onBack: () => void;
  onProjectUpdated: () => Promise<void>;
  onOpenProjectTab?: (tab: 'characters' | 'locations' | 'glossary') => void;
  onOpenAiSettings?: () => void;
}

export function ChapterWorkspaceView({
  project,
  chapterId,
  initialMode,
  initialPageId,
  onNavigationStateChange,
  onBack,
  onProjectUpdated,
  onOpenProjectTab,
  onOpenAiSettings,
}: ChapterWorkspaceViewProps) {
  const [chapter, setChapter] = useState<ChapterDetail | null>(null);
  const [characters, setCharacters] = useState<CharacterEntity[]>([]);
  const [locations, setLocations] = useState<LocationEntity[]>([]);
  const [glossary, setGlossary] = useState<GlossaryEntryEntity[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice, clearNotice] = useAutoDismissNotice();

  // Preserved state across workspace tabs
  const [workspaceMode, setWorkspaceMode] = useState<ChapterWorkspaceMode>(initialMode ?? 'pages');
  const [selectedPageId, setSelectedPageId] = useState<string | null>(initialPageId ?? null);
  const [preferredEditorBg, setPreferredEditorBg] = useState<PageBackgroundVersion | null>(null);
  const [showEditedInReader, setShowEditedInReader] = useState(true);

  const [translationsByPage, setTranslationsByPage] = useState<Record<string, TranslationEntity[]>>({});

  // Visual Page Manager & Phase 6 workflow state
  const [managerSelectedPageIds, setManagerSelectedPageIds] = useState<string[]>([]);
  const [mergeInitialPageIds, setMergeInitialPageIds] = useState<string[]>([]);
  const [stitchInitialPageIds, setStitchInitialPageIds] = useState<string[]>([]);
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [droppedImportFiles, setDroppedImportFiles] = useState<File[]>([]);
  const [mergeModalOpen, setMergeModalOpen] = useState(false);
  const [exportModalOpen, setExportModalOpen] = useState(false);
  const [externalCleanImportOpen, setExternalCleanImportOpen] = useState(false);
  const [externalCleanInitialPageId, setExternalCleanInitialPageId] = useState<string | null>(null);

  const [editModalOpen, setEditModalOpen] = useState(false);
  const [cleanupModalOpen, setCleanupModalOpen] = useState(false);
  const [pageToDelete, setPageToDelete] = useState<PageDetail | null>(null);
  const [deletingPage, setDeletingPage] = useState(false);

  const loadSeqRef = useRef(0);

  const loadWorkspaceData = useCallback(async () => {
    const seq = ++loadSeqRef.current;
    setLoading(true);
    setError(null);
    try {
      const [detail, charList, locationList, glossaryPayload] = await Promise.all([
        dataService.chapters.getDetail(project.id, chapterId),
        dataService.characters.listByProject(project.id),
        dataService.locations.listByProject(project.id),
        dataService.glossary.listByProject(project.id),
      ]);
      if (seq !== loadSeqRef.current) return;
      setChapter(detail);
      setCharacters(charList);
      setLocations(locationList);
      setGlossary(glossaryPayload.entries);
      setSelectedPageId((prev) => {
        if (prev && detail.pages.some((p) => p.id === prev)) return prev;
        if (initialPageId && detail.pages.some((p) => p.id === initialPageId)) return initialPageId;
        return detail.pages[0]?.id ?? null;
      });
    } catch (err) {
      if (seq !== loadSeqRef.current) return;
      setError(err instanceof Error ? err.message : 'Failed to load chapter workspace.');
    } finally {
      if (seq === loadSeqRef.current) {
        setLoading(false);
      }
    }
  }, [project.id, chapterId, initialPageId]);

  useEffect(() => {
    void loadWorkspaceData();
  }, [loadWorkspaceData]);

  useEffect(() => {
    onNavigationStateChange?.({ mode: workspaceMode, pageId: selectedPageId });
  }, [workspaceMode, selectedPageId, onNavigationStateChange]);

  const selectedPage = useMemo(() => {
    if (!chapter || !selectedPageId) return null;
    return chapter.pages.find((p) => p.id === selectedPageId) ?? null;
  }, [chapter, selectedPageId]);

  const selectedPageIndex = useMemo(() => {
    if (!chapter || !selectedPage) return -1;
    return chapter.pages.findIndex((p) => p.id === selectedPage.id);
  }, [chapter, selectedPage]);

  const loadPageTranslations = useCallback(
    async (pageId: string) => {
      try {
        const list = await dataService.chapters.listTranslations(project.id, chapterId, pageId);
        setTranslationsByPage((prev) => ({ ...prev, [pageId]: list }));
      } catch {
        // Ignore transient fetch errors
      }
    },
    [project.id, chapterId]
  );

  useEffect(() => {
    if (selectedPageId && !translationsByPage[selectedPageId]) {
      void loadPageTranslations(selectedPageId);
    }
  }, [selectedPageId, translationsByPage, loadPageTranslations]);

  // Keyboard navigation in Reading / Preview workspace
  useEffect(() => {
    if (workspaceMode !== 'reading' || !chapter || chapter.pages.length === 0) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (project.reading_direction === 'vertical') return;
      const isRtl = project.reading_direction === 'rtl';
      if (event.key === 'ArrowRight') {
        const nextIdx = isRtl ? selectedPageIndex - 1 : selectedPageIndex + 1;
        if (nextIdx >= 0 && nextIdx < chapter.pages.length) {
          setSelectedPageId(chapter.pages[nextIdx].id);
        }
      } else if (event.key === 'ArrowLeft') {
        const nextIdx = isRtl ? selectedPageIndex + 1 : selectedPageIndex - 1;
        if (nextIdx >= 0 && nextIdx < chapter.pages.length) {
          setSelectedPageId(chapter.pages[nextIdx].id);
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [workspaceMode, chapter, selectedPageIndex, project.reading_direction]);

  const handleStatusChange = async (status: ChapterStatus) => {
    if (!chapter) return;
    setError(null);
    try {
      const updated = await dataService.chapters.update(project.id, chapter.id, { status });
      setChapter((prev) => (prev ? { ...prev, ...updated } : prev));
      await onProjectUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update chapter status.');
    }
  };

  const handlePagesUpdated = async (pages: PageDetail[], message?: string) => {
    setChapter((prev) => (prev ? { ...prev, pages, page_count: pages.length } : prev));
    if (pages.length > 0 && (!selectedPageId || !pages.some((p) => p.id === selectedPageId))) {
      setSelectedPageId(pages[0].id);
    }
    if (message) setNotice(message);
    await onProjectUpdated();
  };

  const refreshChapterDetail = useCallback(async () => {
    try {
      const detail = await dataService.chapters.getDetail(project.id, chapterId);
      setChapter(detail);
      await onProjectUpdated();
    } catch {
      // Non-blocking refresh
    }
  }, [project.id, chapterId, onProjectUpdated]);

  const handlePageStatusChange = async (pageId: string, status: PageStatus) => {
    setError(null);
    try {
      const pages = await dataService.chapters.updatePageStatus(project.id, chapterId, pageId, status);
      setChapter((prev) => (prev ? { ...prev, pages } : prev));
      await onProjectUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update page status.');
    }
  };

  const handleConfirmDeletePage = async () => {
    if (!pageToDelete) return;
    setDeletingPage(true);
    setError(null);
    try {
      const pages = await dataService.chapters.deletePage(project.id, chapterId, pageToDelete.id);
      setChapter((prev) => (prev ? { ...prev, pages, page_count: pages.length } : prev));
      if (selectedPageId === pageToDelete.id) {
        setSelectedPageId(pages[0]?.id ?? null);
      }
      setManagerSelectedPageIds((prev) => prev.filter((id) => id !== pageToDelete.id));
      setPageToDelete(null);
      setNotice('Page removed from chapter sequence. Underlying image asset preserved.');
      await onProjectUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to remove page from chapter.');
    } finally {
      setDeletingPage(false);
    }
  };

  if (loading && !chapter) {
    return (
      <div className="mx-auto max-w-6xl space-y-4">
        <div className="h-10 w-64 animate-pulse rounded bg-[#12161D]" />
        <div className="h-[520px] animate-pulse rounded-lg border border-[#222A36] bg-[#12161D]" />
      </div>
    );
  }

  if (!chapter) {
    return (
      <div className="mx-auto max-w-4xl rounded-lg border border-[#222A36] bg-[#12161D] p-8 text-center">
        <p className="text-sm text-[#FCA5A5]">{error ?? 'Chapter not found.'}</p>
        <Button variant="secondary" size="sm" className="mt-4" onClick={onBack}>
          Back to Project
        </Button>
      </div>
    );
  }

  const pageTranslations = selectedPage ? (translationsByPage[selectedPage.id] ?? []) : [];

  return (
    <div
      className="mx-auto max-w-7xl space-y-4"
      onDragOver={(e) => {
        if (workspaceMode !== 'editing' && e.dataTransfer.types.includes('Files')) {
          e.preventDefault();
        }
      }}
      onDrop={(e) => {
        if (workspaceMode !== 'editing' && e.dataTransfer.files?.length > 0) {
          e.preventDefault();
          setDroppedImportFiles(Array.from(e.dataTransfer.files));
          setImportModalOpen(true);
        }
      }}
    >
      <div className="space-y-3 border-b border-[#222A36] pb-4">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-[#9AA5B4] transition-colors hover:text-[#E6EDF3]"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          <span>Back to {project.title}</span>
        </button>

        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono-tabular text-sm font-semibold text-[#3B82F6]">
                Chapter {chapter.chapter_number}
              </span>
              <h1 className="font-display text-xl font-semibold text-[#E6EDF3] truncate">
                {chapter.title}
              </h1>
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-[#9AA5B4]">
              <span className="font-mono-tabular">{chapter.pages.length} page(s)</span>
              <span aria-hidden="true">·</span>
              <span>{READING_DIRECTION_LABELS[project.reading_direction]}</span>
              {chapter.description ? (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="truncate max-w-md">{chapter.description}</span>
                </>
              ) : null}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={chapter.status}
              aria-label="Chapter status"
              onChange={(e) => void handleStatusChange(e.target.value as ChapterStatus)}
              className="h-8 rounded border border-[#2B3544] bg-[#12161D] px-2.5 text-xs font-medium text-[#E6EDF3] focus:border-[#3B82F6] focus:outline-none"
            >
              {CHAPTER_STATUSES.map((st) => (
                <option key={st} value={st}>
                  {CHAPTER_STATUS_LABELS[st]}
                </option>
              ))}
            </select>

            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                setDroppedImportFiles([]);
                setImportModalOpen(true);
              }}
            >
              <Upload className="h-3.5 w-3.5" />
              <span>Import Pages</span>
            </Button>

            {chapter.pages.length >= 2 ? (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  setMergeInitialPageIds(
                    managerSelectedPageIds.length >= 2 ? managerSelectedPageIds : []
                  );
                  setMergeModalOpen(true);
                }}
              >
                <Layers className="h-3.5 w-3.5" />
                <span>Merge Pages</span>
              </Button>
            ) : null}

            {chapter.pages.length > 0 ? (
              <Button variant="secondary" size="sm" onClick={() => setExportModalOpen(true)}>
                <Download className="h-3.5 w-3.5" />
                <span>Export</span>
              </Button>
            ) : null}

            <Button variant="secondary" size="sm" onClick={() => setCleanupModalOpen(true)}>
              <HardDrive className="h-3.5 w-3.5" />
              <span>Storage Cleanup</span>
            </Button>

            <Button variant="secondary" size="sm" onClick={() => setEditModalOpen(true)}>
              <Pencil className="h-3.5 w-3.5" />
              <span>Edit Chapter</span>
            </Button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1 rounded-md border border-[#222A36] bg-[#12161D] p-1 w-fit">
          <button
            type="button"
            onClick={() => setWorkspaceMode('pages')}
            className={`inline-flex items-center gap-1.5 rounded px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
              workspaceMode === 'pages'
                ? 'bg-[#1D2430] text-[#E6EDF3]'
                : 'text-[#9AA5B4] hover:text-[#E6EDF3]'
            }`}
          >
            <Grid2x2 className="h-3.5 w-3.5" />
            <span>Page Manager</span>
          </button>
          <button
            type="button"
            onClick={() => setWorkspaceMode('cleaning')}
            className={`inline-flex items-center gap-1.5 rounded px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
              workspaceMode === 'cleaning'
                ? 'bg-[#1D2430] text-[#E6EDF3]'
                : 'text-[#9AA5B4] hover:text-[#E6EDF3]'
            }`}
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span>1. Cleaning</span>
          </button>
          <button
            type="button"
            onClick={() => setWorkspaceMode('translation')}
            className={`inline-flex items-center gap-1.5 rounded px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
              workspaceMode === 'translation'
                ? 'bg-[#1D2430] text-[#E6EDF3]'
                : 'text-[#9AA5B4] hover:text-[#E6EDF3]'
            }`}
          >
            <Languages className="h-3.5 w-3.5" />
            <span>2. Translation</span>
          </button>
          <button
            type="button"
            onClick={() => setWorkspaceMode('editing')}
            className={`inline-flex items-center gap-1.5 rounded px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
              workspaceMode === 'editing'
                ? 'bg-[#1D2430] text-[#E6EDF3]'
                : 'text-[#9AA5B4] hover:text-[#E6EDF3]'
            }`}
          >
            <ImageIcon className="h-3.5 w-3.5" />
            <span>3. Image Editing</span>
          </button>
          <button
            type="button"
            onClick={() => setWorkspaceMode('reading')}
            className={`inline-flex items-center gap-1.5 rounded px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
              workspaceMode === 'reading'
                ? 'bg-[#1D2430] text-[#E6EDF3]'
                : 'text-[#9AA5B4] hover:text-[#E6EDF3]'
            }`}
          >
            <BookOpen className="h-3.5 w-3.5" />
            <span>4. Reading / Preview</span>
          </button>
          <button
            type="button"
            onClick={() => setWorkspaceMode('splitting')}
            className={`inline-flex items-center gap-1.5 rounded px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
              workspaceMode === 'splitting'
                ? 'bg-[#1D2430] text-[#E6EDF3]'
                : 'text-[#9AA5B4] hover:text-[#E6EDF3]'
            }`}
          >
            <Scissors className="h-3.5 w-3.5" />
            <span>5. Stitch &amp; Split</span>
          </button>
        </div>
      </div>

      <NoticeBanner
        variant="error"
        message={error}
        onDismiss={() => setError(null)}
      />
      <NoticeBanner message={notice} onDismiss={clearNotice} />

      {workspaceMode === 'splitting' ? (
        <LongPageSplitterView
          projectId={project.id}
          chapterId={chapter.id}
          pages={chapter.pages}
          initialSelectedPageIds={stitchInitialPageIds}
          onPagesCreated={async (pages) => {
            await handlePagesUpdated(
              pages,
              `Split pages applied cleanly (${pages.length} total chapter pages). Original assets preserved.`
            );
          }}
        />
      ) : workspaceMode === 'pages' ? (
        <PageManagerView
          projectId={project.id}
          chapterId={chapter.id}
          pages={chapter.pages}
          selectedPageIds={managerSelectedPageIds}
          onSelectedPageIdsChange={setManagerSelectedPageIds}
          onImportPages={() => {
            setDroppedImportFiles([]);
            setImportModalOpen(true);
          }}
          onOpenStitchAndSplit={(ids) => {
            setStitchInitialPageIds(ids);
            setWorkspaceMode('splitting');
          }}
          onOpenMergeSelected={(ids) => {
            setMergeInitialPageIds(ids);
            setMergeModalOpen(true);
          }}
          onOpenPageInTranslation={(pageId) => {
            setSelectedPageId(pageId);
            setWorkspaceMode('translation');
          }}
          onOpenPageInEditor={(pageId, preferredBackground) => {
            setSelectedPageId(pageId);
            setPreferredEditorBg(preferredBackground ?? null);
            setWorkspaceMode('editing');
          }}
          onOpenPageInCleaning={(pageId) => {
            if (pageId) setSelectedPageId(pageId);
            setWorkspaceMode('cleaning');
          }}
          onOpenExternalCleanImport={(pageId) => {
            setExternalCleanInitialPageId(pageId ?? selectedPageId);
            setExternalCleanImportOpen(true);
          }}
          onPagesUpdated={handlePagesUpdated}
        />
      ) : chapter.pages.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center rounded-lg border border-[#222A36] bg-[#12161D] px-6 py-16 text-center">
          <h2 className="font-display text-base font-semibold text-[#E6EDF3]">
            No pages imported in this chapter
          </h2>
          <p className="mt-1 max-w-md text-xs text-[#9AA5B4]">
            Import raw manga/comic page images (PNG, JPG, JPEG, WebP), drop a folder here, or switch to{' '}
            <button
              type="button"
              onClick={() => setWorkspaceMode('pages')}
              className="text-[#60A5FA] hover:underline"
            >
              Page Manager
            </button>{' '}
            to manage or recover assets, or open{' '}
            <button
              type="button"
              onClick={() => setWorkspaceMode('splitting')}
              className="text-[#60A5FA] hover:underline"
            >
              5. Stitch &amp; Split
            </button>
            .
          </p>
          <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
            <Button
              variant="primary"
              size="sm"
              onClick={() => {
                setDroppedImportFiles([]);
                setImportModalOpen(true);
              }}
            >
              <Upload className="h-3.5 w-3.5" />
              <span>Import Chapter Images</span>
            </Button>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setWorkspaceMode('splitting')}
            >
              <Scissors className="h-3.5 w-3.5" />
              <span>Open Stitch &amp; Split</span>
            </Button>
          </div>
        </div>
      ) : workspaceMode === 'cleaning' ? (
        <CleaningWorkspaceView
          projectId={project.id}
          chapterId={chapter.id}
          pages={chapter.pages}
          selectedPage={selectedPage}
          onSelectPage={setSelectedPageId}
          onOpenExternalImport={() => {
            setExternalCleanInitialPageId(selectedPageId);
            setExternalCleanImportOpen(true);
          }}
          onOpenSettings={onOpenAiSettings}
          onOpenImageEditor={() => {
            setPreferredEditorBg(null);
            void refreshChapterDetail();
            setWorkspaceMode('editing');
          }}
          onCleaningStateChanged={refreshChapterDetail}
        />
      ) : workspaceMode === 'translation' ? (
        <Phase5TranslationWorkspace
          project={project}
          chapterId={chapter.id}
          pages={chapter.pages}
          selectedPage={selectedPage}
          onSelectPage={setSelectedPageId}
          characters={characters}
          locations={locations}
          glossary={glossary}
          legacyTranslations={pageTranslations}
          onOpenProjectTab={onOpenProjectTab}
          onOpenAiSettings={onOpenAiSettings}
          onOpenImageEditor={() => {
            setPreferredEditorBg(null);
            setWorkspaceMode('editing');
          }}
        />
      ) : workspaceMode === 'editing' ? (
        <PixiImageEditor
          projectId={project.id}
          chapterId={chapter.id}
          pages={chapter.pages}
          selectedPage={selectedPage}
          onSelectPage={(pageId) => {
            setPreferredEditorBg(null);
            setSelectedPageId(pageId);
          }}
          initialBackgroundVersion={preferredEditorBg}
          onBackgroundVersionApplied={() => setPreferredEditorBg(null)}
          onImportChapterPages={() => {
            setDroppedImportFiles([]);
            setImportModalOpen(true);
          }}
          onPageStatusChange={handlePageStatusChange}
          onDeletePage={(page) => setPageToDelete(page)}
          onEditedPageUploaded={(pages) => {
            setChapter((prev) => (prev ? { ...prev, pages } : prev));
            void onProjectUpdated();
          }}
        />
      ) : (
        <div className="overflow-hidden rounded-lg border border-[#222A36] bg-[#12161D]">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#222A36] px-4 py-2.5">
            <div className="flex items-center gap-3 text-xs text-[#9AA5B4]">
              <span>Mode: {READING_DIRECTION_LABELS[project.reading_direction]}</span>
              <span aria-hidden="true">·</span>
              <label className="inline-flex items-center gap-1.5 text-[#E6EDF3]">
                <input
                  type="checkbox"
                  checked={showEditedInReader}
                  onChange={(e) => setShowEditedInReader(e.target.checked)}
                  className="h-3.5 w-3.5 accent-[#3B82F6]"
                />
                <span>Prefer edited pages</span>
              </label>
            </div>

            {project.reading_direction !== 'vertical' && selectedPage ? (
              <div className="flex items-center gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={selectedPageIndex <= 0}
                  onClick={() => {
                    const prev = chapter.pages[selectedPageIndex - 1];
                    if (prev) setSelectedPageId(prev.id);
                  }}
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                  <span>Prev</span>
                </Button>
                <span className="font-mono-tabular text-xs text-[#E6EDF3]">
                  Page {selectedPageIndex + 1} / {chapter.pages.length}
                </span>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={selectedPageIndex >= chapter.pages.length - 1}
                  onClick={() => {
                    const next = chapter.pages[selectedPageIndex + 1];
                    if (next) setSelectedPageId(next.id);
                  }}
                >
                  <span>Next</span>
                  <ChevronRight className="h-3.5 w-3.5" />
                </Button>
              </div>
            ) : null}
          </div>

          <div className="max-h-[640px] overflow-y-auto bg-[#0B0D11] p-4">
            {project.reading_direction === 'vertical' ? (
              <div className="mx-auto max-w-3xl space-y-2">
                {chapter.pages.map((page) => {
                  const assetId = showEditedInReader
                    ? (page.edited_asset_id ?? page.original_asset_id)
                    : page.original_asset_id;
                  const url = dataService.getAssetUrl(assetId);
                  return url ? (
                    <img
                      key={page.id}
                      src={url}
                      alt={`Page ${page.page_number}`}
                      className="w-full block"
                    />
                  ) : (
                    <div
                      key={page.id}
                      className="flex flex-col items-center justify-center gap-2 rounded border border-dashed border-[#2A3342] bg-[#12161D] px-6 py-10 text-center"
                    >
                      <div className="text-sm font-medium text-[#E6EDF3]">
                        Page {page.page_number} — Image no longer available
                      </div>
                      <p className="max-w-md text-xs text-[#9AA5B4]">
                        This page&apos;s image file was removed (for example, via Project Storage
                        Cleanup). All saved translations, text layers, fonts, and styling remain
                        preserved.
                      </p>
                      <div className="mt-1 flex flex-wrap items-center justify-center gap-2">
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => {
                            setSelectedPageId(page.id);
                            setWorkspaceMode('translation');
                          }}
                        >
                          Open Translation
                        </Button>
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => {
                            setSelectedPageId(page.id);
                            setWorkspaceMode('editing');
                          }}
                        >
                          Open Typeset Editor
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : selectedPage ? (
              <div className="flex flex-col items-center">
                {(() => {
                  const assetId = showEditedInReader
                    ? (selectedPage.edited_asset_id ?? selectedPage.original_asset_id)
                    : selectedPage.original_asset_id;
                  const url = dataService.getAssetUrl(assetId);
                  return url ? (
                    <img
                      src={url}
                      alt={`Page ${selectedPage.page_number}`}
                      className="max-h-[590px] w-auto rounded border border-[#222A36]"
                    />
                  ) : (
                    <div className="flex max-w-lg flex-col items-center justify-center gap-2 rounded border border-dashed border-[#2A3342] bg-[#12161D] px-8 py-14 text-center">
                      <div className="text-sm font-medium text-[#E6EDF3]">
                        Page {selectedPage.page_number} — Image no longer available
                      </div>
                      <p className="text-xs text-[#9AA5B4]">
                        This page&apos;s image file was removed (for example, via Project Storage
                        Cleanup). All saved translations, text layers, fonts, and styling remain
                        preserved.
                      </p>
                      <div className="mt-2 flex flex-wrap items-center justify-center gap-2">
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => setWorkspaceMode('translation')}
                        >
                          Open Translation
                        </Button>
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => setWorkspaceMode('editing')}
                        >
                          Open Typeset Editor
                        </Button>
                      </div>
                    </div>
                  );
                })()}
              </div>
            ) : null}
          </div>
        </div>
      )}

      <PageImportModal
        open={importModalOpen}
        projectId={project.id}
        chapterId={chapter.id}
        initialFiles={droppedImportFiles}
        onClose={() => {
          setImportModalOpen(false);
          setDroppedImportFiles([]);
        }}
        onImported={async (pages) => {
          await handlePagesUpdated(pages, `Chapter now has ${pages.length} page(s).`);
        }}
      />

      <PageMergeModal
        open={mergeModalOpen}
        projectId={project.id}
        chapterId={chapter.id}
        pages={chapter.pages}
        initialSelectedPageIds={mergeInitialPageIds}
        onClose={() => setMergeModalOpen(false)}
        onMerged={async (pages, deletedSummary) => {
          const deletedCount = deletedSummary?.deletedCount ?? 0;
          const skippedCount = deletedSummary?.skippedReferences.length ?? 0;
          const msg = deletedSummary?.requested
            ? deletedCount > 0
              ? `Merged page saved and replaced originals. Deleted ${deletedCount} original source file(s)${skippedCount > 0 ? ` (${skippedCount} kept because still referenced elsewhere)` : ''}.`
              : skippedCount > 0
                ? `Merged page saved. Original files were preserved because they are still referenced elsewhere (${skippedCount}).`
                : 'Merged page saved cleanly.'
            : 'Merged page saved cleanly. Original source assets preserved.';
          await handlePagesUpdated(pages, msg);
        }}
      />

      <ChapterExportModal
        open={exportModalOpen}
        projectId={project.id}
        chapterId={chapter.id}
        chapterNumber={chapter.chapter_number}
        chapterTitle={chapter.title}
        pages={chapter.pages}
        onClose={() => setExportModalOpen(false)}
      />

      <ExternalCleanImportModal
        open={externalCleanImportOpen}
        projectId={project.id}
        chapterId={chapter.id}
        pages={chapter.pages}
        initialPageId={externalCleanInitialPageId}
        onClose={() => setExternalCleanImportOpen(false)}
        onImported={async (res) => {
          await refreshChapterDetail();
          if (res.succeeded > 0) {
            setNotice(
              `Imported ${res.succeeded} externally cleaned page version(s). Original chapter pages preserved.`
            );
          }
        }}
      />

      <EditChapterModal
        open={editModalOpen}
        projectId={project.id}
        chapter={chapter}
        onClose={() => setEditModalOpen(false)}
        onUpdated={async (updated) => {
          setChapter((prev) => (prev ? { ...prev, ...updated } : prev));
          await onProjectUpdated();
        }}
      />

      <ChapterStorageCleanupModal
        open={cleanupModalOpen}
        projectId={project.id}
        chapter={chapter}
        onClose={() => setCleanupModalOpen(false)}
        onCleanupComplete={async () => {
          await refreshChapterDetail();
          await onProjectUpdated();
        }}
      />

      <ConfirmDialog
        open={Boolean(pageToDelete)}
        onClose={() => setPageToDelete(null)}
        onConfirm={handleConfirmDeletePage}
        title="Remove Page from Chapter"
        message={
          pageToDelete
            ? `Remove Page ${pageToDelete.page_number} from this chapter's sequence? Its underlying image asset stays preserved on disk and can be recovered from Page Manager.`
            : ''
        }
        confirmLabel="Remove from Chapter"
        destructive
        busy={deletingPage}
      />
    </div>
  );
}
