import { Image as ImageIcon, Scissors, Upload } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ChapterStatus, PageStatus } from '../../../../shared/constants/domain.ts';
import type {
  CharacterEntity,
  GlossaryEntryEntity,
  LocationEntity,
  TranslationEntity,
} from '../../../../shared/types/database.ts';
import type { PageBackgroundVersion } from '../../../../shared/types/editor.ts';
import type { ChapterDetail, PageDetail, ProjectDetail } from '../../../../shared/types/project.ts';
import type { ChapterWorkspaceMode } from '../../../../shared/utils/navigationState.ts';
import { useAutoDismissNotice } from '../../hooks/useAutoDismissNotice.ts';
import { dataService } from '../../services/httpDataService.ts';
import { PixiImageEditor } from '../editor/PixiImageEditor.tsx';
import { Phase5TranslationWorkspace } from '../translation/Phase5TranslationWorkspace.tsx';
import { Button } from '../ui/Button.tsx';
import { ConfirmDialog } from '../ui/ConfirmDialog.tsx';
import { NoticeBanner } from '../ui/NoticeBanner.tsx';
import { ChapterExportModal } from './ChapterExportModal.tsx';
import { ChapterReadingPreviewView } from './ChapterReadingPreviewView.tsx';
import { ChapterStorageCleanupModal } from './ChapterStorageCleanupModal.tsx';
import { CleaningWorkspaceView } from './CleaningWorkspaceView.tsx';
import { EditChapterModal } from './EditChapterModal.tsx';
import { ExternalCleanImportModal } from './ExternalCleanImportModal.tsx';
import { LongPageSplitterView } from './LongPageSplitterView.tsx';
import { PageImportModal } from './PageImportModal.tsx';
import { PageManagerView } from './PageManagerView.tsx';
import { PageMergeModal } from './PageMergeModal.tsx';
import { ChapterWorkspaceHeader } from './workspace/ChapterWorkspaceHeader.tsx';
import {
  WorkspaceEmptyState,
  WorkspaceLoadingState,
  type WorkspaceSaveStatus,
} from './workspace/ChapterWorkspacePrimitives.tsx';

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
  const [saveStatus, setSaveStatus] = useState<WorkspaceSaveStatus | null>(null);

  const [translationsByPage, setTranslationsByPage] = useState<Record<string, TranslationEntity[]>>(
    {}
  );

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
  const initialPageIdRef = useRef(initialPageId);
  initialPageIdRef.current = initialPageId;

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
        const requestedInitial = initialPageIdRef.current;
        if (requestedInitial && detail.pages.some((p) => p.id === requestedInitial)) {
          return requestedInitial;
        }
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
  }, [project.id, chapterId]);

  useEffect(() => {
    void loadWorkspaceData();
  }, [loadWorkspaceData]);

  useEffect(() => {
    onNavigationStateChange?.({ mode: workspaceMode, pageId: selectedPageId });
  }, [workspaceMode, selectedPageId, onNavigationStateChange]);

  // Reset contextual save status when switching between workspace sections
  useEffect(() => {
    setSaveStatus(null);
  }, [workspaceMode]);

  const handleSaveStatusChange = useCallback((next: WorkspaceSaveStatus | null) => {
    setSaveStatus((prev) => {
      if (prev === next) return prev;
      if (prev && next && prev.tone === next.tone && prev.label === next.label) {
        return prev;
      }
      return next;
    });
  }, []);

  const handleClearPreferredEditorBg = useCallback(() => {
    setPreferredEditorBg(null);
  }, []);

  const handleEditorSelectPage = useCallback((pageId: string) => {
    setPreferredEditorBg(null);
    setSelectedPageId(pageId);
  }, []);

  const handleOpenImportModal = useCallback(() => {
    setDroppedImportFiles([]);
    setImportModalOpen(true);
  }, []);

  const handleRequestDeletePage = useCallback((page: PageDetail) => {
    setPageToDelete(page);
  }, []);

  const handleEditedPageUploaded = useCallback(
    (pages: PageDetail[]) => {
      setChapter((prev) => (prev ? { ...prev, pages } : prev));
      void onProjectUpdated();
    },
    [onProjectUpdated]
  );

  const selectedPage = useMemo(() => {
    if (!chapter || !selectedPageId) return null;
    return chapter.pages.find((p) => p.id === selectedPageId) ?? null;
  }, [chapter, selectedPageId]);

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

  const handlePageStatusChange = useCallback(
    async (pageId: string, status: PageStatus) => {
      setError(null);
      try {
        const pages = await dataService.chapters.updatePageStatus(
          project.id,
          chapterId,
          pageId,
          status
        );
        setChapter((prev) => (prev ? { ...prev, pages } : prev));
        await onProjectUpdated();
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to update page status.');
      }
    },
    [project.id, chapterId, onProjectUpdated]
  );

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
      <div className="flex h-full min-h-0 flex-1 flex-col bg-[#090B0F]">
        <WorkspaceLoadingState label="Loading chapter workspace..." />
      </div>
    );
  }

  if (!chapter) {
    return (
      <div className="flex h-full min-h-0 flex-1 flex-col bg-[#090B0F]">
        <WorkspaceEmptyState
          title={error ?? 'Chapter not found.'}
          description="The requested chapter could not be loaded or may have been deleted."
          actions={
            <Button variant="secondary" size="sm" onClick={onBack}>
              Back to Project
            </Button>
          }
        />
      </div>
    );
  }

  const pageTranslations = selectedPage ? (translationsByPage[selectedPage.id] ?? []) : [];

  return (
    <div
      className="flex h-full min-h-0 flex-1 flex-col overflow-hidden bg-[#090B0F]"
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
      <ChapterWorkspaceHeader
        project={project}
        chapter={chapter}
        workspaceMode={workspaceMode}
        saveStatus={saveStatus}
        onSelectMode={setWorkspaceMode}
        onBack={onBack}
        onStatusChange={(st) => void handleStatusChange(st)}
        onImportPages={() => {
          setDroppedImportFiles([]);
          setImportModalOpen(true);
        }}
        onOpenMerge={() => {
          setMergeInitialPageIds(
            managerSelectedPageIds.length >= 2 ? managerSelectedPageIds : []
          );
          setMergeModalOpen(true);
        }}
        onOpenExport={() => setExportModalOpen(true)}
        onOpenStorageCleanup={() => setCleanupModalOpen(true)}
        onOpenEditChapter={() => setEditModalOpen(true)}
      />

      <NoticeBanner variant="error" message={error} onDismiss={() => setError(null)} />
      <NoticeBanner message={notice} onDismiss={clearNotice} />

      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        {workspaceMode === 'splitting' ? (
          <LongPageSplitterView
            projectId={project.id}
            chapterId={chapter.id}
            pages={chapter.pages}
            initialSelectedPageIds={stitchInitialPageIds}
            onSaveStatusChange={setSaveStatus}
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
            onSaveStatusChange={setSaveStatus}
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
          <WorkspaceEmptyState
            icon={<ImageIcon className="h-5 w-5" />}
            title="No pages imported in this chapter"
            description={
              <>
                Import raw manga or comic page images (PNG, JPG, WebP), drop files anywhere here,
                recover assets in{' '}
                <button
                  type="button"
                  onClick={() => setWorkspaceMode('pages')}
                  className="text-[#60A5FA] hover:underline"
                >
                  Page Manager
                </button>
                , or prepare long strips in{' '}
                <button
                  type="button"
                  onClick={() => setWorkspaceMode('splitting')}
                  className="text-[#60A5FA] hover:underline"
                >
                  Stitch &amp; Split
                </button>
                .
              </>
            }
            actions={
              <>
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
              </>
            }
          />
        ) : workspaceMode === 'cleaning' ? (
          <CleaningWorkspaceView
            projectId={project.id}
            chapterId={chapter.id}
            pages={chapter.pages}
            selectedPage={selectedPage}
            onSelectPage={setSelectedPageId}
            onSaveStatusChange={setSaveStatus}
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
            onSaveStatusChange={handleSaveStatusChange}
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
            onSelectPage={handleEditorSelectPage}
            initialBackgroundVersion={preferredEditorBg}
            onBackgroundVersionApplied={handleClearPreferredEditorBg}
            onSaveStatusChange={handleSaveStatusChange}
            onImportChapterPages={handleOpenImportModal}
            onPageStatusChange={handlePageStatusChange}
            onDeletePage={handleRequestDeletePage}
            onEditedPageUploaded={handleEditedPageUploaded}
          />
        ) : (
          <ChapterReadingPreviewView
            pages={chapter.pages}
            selectedPage={selectedPage}
            readingDirection={project.reading_direction}
            showEditedInReader={showEditedInReader}
            onChangeShowEditedInReader={setShowEditedInReader}
            onSelectPage={setSelectedPageId}
            onOpenTranslation={(pageId) => {
              setSelectedPageId(pageId);
              setWorkspaceMode('translation');
            }}
            onOpenEditor={(pageId) => {
              setSelectedPageId(pageId);
              setPreferredEditorBg(null);
              setWorkspaceMode('editing');
            }}
          />
        )}
      </div>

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
