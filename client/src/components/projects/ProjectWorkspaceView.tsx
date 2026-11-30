import {
  Archive,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  BookOpen,
  Copy,
  FileArchive,
  Folder,
  FolderOpen,
  HardDrive,
  MoreVertical,
  Pencil,
  Plus,
  Search,
  Trash2,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import {
  CHAPTER_STATUSES,
  CHAPTER_STATUS_LABELS,
  PROJECT_FORMAT_LABELS,
  PROJECT_STATUS_LABELS,
  READING_DIRECTION_LABELS,
  type ChapterStatus,
} from '../../../../shared/constants/domain.ts';
import type { ChapterSummary, ProjectDetail } from '../../../../shared/types/project.ts';
import { useAutoDismissNotice } from '../../hooks/useAutoDismissNotice.ts';
import { dataService } from '../../services/httpDataService.ts';
import { formatDateTime, getLanguageLabel } from '../../utils/formatters.ts';
import { ChapterStorageCleanupModal } from '../chapters/ChapterStorageCleanupModal.tsx';
import { ChapterWorkspaceView } from '../chapters/ChapterWorkspaceView.tsx';
import { EditChapterModal } from '../chapters/EditChapterModal.tsx';
import { CharacterManager } from '../content/CharacterManager.tsx';
import { GlossaryManager } from '../content/GlossaryManager.tsx';
import { LocationManager } from '../content/LocationManager.tsx';
import { Button } from '../ui/Button.tsx';
import { ConfirmDialog } from '../ui/ConfirmDialog.tsx';
import { ContextMenu, type ContextMenuItem } from '../ui/ContextMenu.tsx';
import { NoticeBanner } from '../ui/NoticeBanner.tsx';
import { ViewModeToggle } from '../ui/ViewModeToggle.tsx';
import { ProjectStorageCleanupPanel } from './ProjectStorageCleanupPanel.tsx';

import {
  readCachedCollectionViewMode,
  resolveChapterPreviewAssetId,
  writeCachedCollectionViewMode,
  type CollectionViewMode,
} from '../../../../shared/utils/collectionViewMode.ts';
import type {
  ChapterWorkspaceMode,
  ProjectTab,
} from '../../../../shared/utils/navigationState.ts';

export type { ProjectTab };

interface ChapterThumbnailProps {
  chapter: ChapterSummary;
  imageUrl: string | null;
  variant: 'grid' | 'list';
}

function ChapterCoverThumbnail({ chapter, imageUrl, variant }: ChapterThumbnailProps) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const showImage = Boolean(imageUrl) && failedUrl !== imageUrl;

  if (variant === 'list') {
    if (!showImage || !imageUrl) return null;
    return (
      <img
        src={imageUrl}
        alt={chapter.title}
        loading="lazy"
        referrerPolicy="no-referrer"
        onError={() => setFailedUrl(imageUrl)}
        className="h-8 w-6 shrink-0 rounded border border-[#222A36] object-cover object-top"
      />
    );
  }

  return (
    <div className="relative aspect-[3/4] w-full overflow-hidden border-b border-[#222A36] bg-[#0B0D11]">
      {showImage && imageUrl ? (
        <img
          src={imageUrl}
          alt={`Chapter ${chapter.chapter_number}: ${chapter.title}`}
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => setFailedUrl(imageUrl)}
          className="h-full w-full object-cover object-top transition-transform duration-200 group-hover:scale-[1.02]"
        />
      ) : (
        <div className="flex h-full w-full flex-col items-center justify-center gap-2.5 bg-gradient-to-b from-[#151A23] to-[#0B0D11] px-5 text-center">
          <div className="flex h-11 w-11 items-center justify-center rounded-lg border border-[#222A36] bg-[#12161D] text-[#6C7787]">
            <BookOpen className="h-5 w-5" />
          </div>
          <span className="font-mono-tabular text-xs font-semibold text-[#3B82F6]">
            Ch. {chapter.chapter_number}
          </span>
          <span className="line-clamp-2 font-display text-xs font-medium text-[#9AA5B4]">
            {chapter.title}
          </span>
        </div>
      )}
    </div>
  );
}

interface ProjectWorkspaceViewProps {
  project: ProjectDetail;
  activeTab: ProjectTab;
  activeChapterId: string | null;
  initialChapterMode?: ChapterWorkspaceMode;
  initialPageId?: string | null;
  onChapterNavigationChange?: (state: {
    mode: ChapterWorkspaceMode;
    pageId: string | null;
  }) => void;
  onChangeTab: (tab: ProjectTab) => void;
  onOpenChapter: (chapterId: string | null) => void;
  onBack: () => void;
  onEditProject: () => void;
  onDuplicateProject: () => void;
  onToggleArchiveProject: () => void;
  onDeleteProject: () => void;
  chaptersViewMode?: CollectionViewMode;
  charactersViewMode?: CollectionViewMode;
  locationsViewMode?: CollectionViewMode;
  onChangeChaptersViewMode?: (mode: CollectionViewMode) => void;
  onChangeCharactersViewMode?: (mode: CollectionViewMode) => void;
  onChangeLocationsViewMode?: (mode: CollectionViewMode) => void;
  onRefreshProject: () => Promise<void>;
  onOpenAiSettings?: () => void;
}

export function ProjectWorkspaceView({
  project,
  activeTab,
  activeChapterId,
  initialChapterMode,
  initialPageId,
  onChapterNavigationChange,
  onChangeTab,
  onOpenChapter,
  onBack,
  onEditProject,
  onDuplicateProject,
  onToggleArchiveProject,
  onDeleteProject,
  chaptersViewMode: controlledChaptersViewMode,
  charactersViewMode,
  locationsViewMode,
  onChangeChaptersViewMode,
  onChangeCharactersViewMode,
  onChangeLocationsViewMode,
  onRefreshProject,
  onOpenAiSettings,
}: ProjectWorkspaceViewProps) {
  const [uncontrolledChaptersViewMode, setUncontrolledChaptersViewMode] =
    useState<CollectionViewMode>(() => readCachedCollectionViewMode('chapters'));
  const chaptersViewMode = controlledChaptersViewMode ?? uncontrolledChaptersViewMode;

  const handleChaptersViewModeChange = (nextMode: CollectionViewMode) => {
    if (onChangeChaptersViewMode) {
      onChangeChaptersViewMode(nextMode);
    } else {
      setUncontrolledChaptersViewMode(nextMode);
      writeCachedCollectionViewMode('chapters', nextMode);
    }
  };

  const [chapterSearch, setChapterSearch] = useState('');
  const [chapterStatusFilter, setChapterStatusFilter] = useState<'all' | ChapterStatus>('all');
  const [chapterModalOpen, setChapterModalOpen] = useState(false);
  const [editingChapter, setEditingChapter] = useState<ChapterSummary | null>(null);
  const [chapterForCleanup, setChapterForCleanup] = useState<ChapterSummary | null>(null);
  const [chapterToDelete, setChapterToDelete] = useState<ChapterSummary | null>(null);
  const [deletingChapter, setDeletingChapter] = useState(false);
  const [chapterError, setChapterError] = useState<string | null>(null);
  const [reordering, setReordering] = useState(false);
  const [creatingBackup, setCreatingBackup] = useState(false);
  const [backupNotice, setBackupNotice, clearBackupNotice] = useAutoDismissNotice();

  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    chapter: ChapterSummary;
  } | null>(null);

  const filteredChapters = useMemo(() => {
    const q = chapterSearch.trim().toLowerCase();
    return project.chapters.filter((ch) => {
      if (chapterStatusFilter !== 'all' && ch.status !== chapterStatusFilter) return false;
      if (!q) return true;
      return (
        ch.title.toLowerCase().includes(q) ||
        String(ch.chapter_number).includes(q) ||
        ch.description.toLowerCase().includes(q)
      );
    });
  }, [project.chapters, chapterSearch, chapterStatusFilter]);

  const suggestedNextNumber = useMemo(() => {
    if (project.chapters.length === 0) return 1;
    const maxNum = Math.max(...project.chapters.map((c) => c.chapter_number));
    return Math.floor(maxNum) + 1;
  }, [project.chapters]);

  const [failedCoverUrl, setFailedCoverUrl] = useState<string | null>(null);

  if (activeChapterId) {
    return (
      <ChapterWorkspaceView
        key={activeChapterId}
        project={project}
        chapterId={activeChapterId}
        initialMode={initialChapterMode}
        initialPageId={initialPageId}
        onNavigationStateChange={onChapterNavigationChange}
        onBack={() => onOpenChapter(null)}
        onProjectUpdated={onRefreshProject}
        onOpenProjectTab={(tab) => {
          onChangeTab(tab);
          onOpenChapter(null);
        }}
        onOpenAiSettings={onOpenAiSettings}
      />
    );
  }

  const handleUpdateChapterStatus = async (chapterId: string, status: ChapterStatus) => {
    setChapterError(null);
    try {
      await dataService.chapters.update(project.id, chapterId, { status });
      await onRefreshProject();
    } catch (err) {
      setChapterError(err instanceof Error ? err.message : 'Failed to update chapter status.');
    }
  };

  const handleDuplicateChapter = async (chapterId: string) => {
    setChapterError(null);
    try {
      await dataService.chapters.duplicate(project.id, chapterId);
      await onRefreshProject();
    } catch (err) {
      setChapterError(err instanceof Error ? err.message : 'Failed to duplicate chapter.');
    }
  };

  const handleMoveChapter = async (index: number, direction: -1 | 1) => {
    const targetIdx = index + direction;
    if (targetIdx < 0 || targetIdx >= project.chapters.length) return;
    const nextOrder = [...project.chapters];
    const [moved] = nextOrder.splice(index, 1);
    nextOrder.splice(targetIdx, 0, moved);

    setReordering(true);
    setChapterError(null);
    try {
      await dataService.chapters.reorder(
        project.id,
        nextOrder.map((c) => c.id)
      );
      await onRefreshProject();
    } catch (err) {
      setChapterError(err instanceof Error ? err.message : 'Failed to reorder chapters.');
    } finally {
      setReordering(false);
    }
  };

  const handleConfirmDeleteChapter = async () => {
    if (!chapterToDelete) return;
    setDeletingChapter(true);
    setChapterError(null);
    try {
      await dataService.chapters.delete(project.id, chapterToDelete.id);
      setChapterToDelete(null);
      await onRefreshProject();
    } catch (err) {
      setChapterError(err instanceof Error ? err.message : 'Failed to delete chapter.');
    } finally {
      setDeletingChapter(false);
    }
  };

  const handleCreateProjectBackup = async () => {
    setCreatingBackup(true);
    setChapterError(null);
    setBackupNotice(null);
    try {
      const archive = await dataService.storage.createProjectArchiveBackup(project.id);
      setBackupNotice(`Complete project backup created: ${archive.fileName}`);
      const link = document.createElement('a');
      link.href = dataService.storage.getArchiveDownloadUrl(archive.fileName);
      link.download = archive.fileName;
      document.body.appendChild(link);
      link.click();
      link.remove();
    } catch (err) {
      setChapterError(
        err instanceof Error ? err.message : 'Failed to create complete project backup archive.'
      );
    } finally {
      setCreatingBackup(false);
    }
  };

  const coverUrl = dataService.getAssetUrl(project.cover_asset_id);

  const directoryEntries = [
    { label: 'Project Root', path: project.directories.root },
    { label: 'Original Pages', path: project.directories.originalPages },
    { label: 'Edited Pages', path: project.directories.editedPages },
    { label: 'Reference Images', path: project.directories.referenceImages },
    { label: 'Project Fonts', path: project.directories.fonts },
    { label: 'Exports', path: project.directories.exports },
  ];

  const contextMenuItems: ContextMenuItem[] = contextMenu
    ? [
        {
          id: 'open',
          label: 'Open Chapter Workspace',
          onSelect: () => onOpenChapter(contextMenu.chapter.id),
        },
        {
          id: 'edit',
          label: 'Edit / Rename Chapter',
          onSelect: () => {
            setEditingChapter(contextMenu.chapter);
            setChapterModalOpen(true);
          },
        },
        {
          id: 'duplicate',
          label: 'Duplicate Chapter',
          onSelect: () => void handleDuplicateChapter(contextMenu.chapter.id),
        },
        {
          id: 'storage-cleanup',
          label: 'Storage Cleanup...',
          onSelect: () => setChapterForCleanup(contextMenu.chapter),
        },
        {
          id: 'delete',
          label: 'Delete Chapter',
          danger: true,
          dividerBefore: true,
          onSelect: () => setChapterToDelete(contextMenu.chapter),
        },
      ]
    : [];

  const showCoverImage = Boolean(coverUrl) && failedCoverUrl !== coverUrl;

  return (
    <div className="mx-auto max-w-7xl space-y-6">
      <div className="space-y-5 border-b border-[#222A36] pb-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-[#9AA5B4] transition-colors hover:text-[#E6EDF3]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>Back to Work Manager</span>
          </button>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => onChangeTab('info')}
            >
              <HardDrive className="h-3.5 w-3.5" />
              <span>Storage Cleanup</span>
            </Button>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void handleCreateProjectBackup()}
              disabled={creatingBackup}
            >
              <FileArchive className="h-3.5 w-3.5" />
              <span>{creatingBackup ? 'Backing up...' : 'Backup (.zip)'}</span>
            </Button>
            <Button variant="secondary" size="sm" onClick={onEditProject}>
              <Pencil className="h-3.5 w-3.5" />
              <span>Edit / Rename</span>
            </Button>
            <Button variant="secondary" size="sm" onClick={onDuplicateProject}>
              <Copy className="h-3.5 w-3.5" />
              <span>Duplicate</span>
            </Button>
            <Button variant="secondary" size="sm" onClick={onToggleArchiveProject}>
              <Archive className="h-3.5 w-3.5" />
              <span>{project.status === 'archived' ? 'Unarchive' : 'Archive'}</span>
            </Button>
            <Button variant="danger" size="sm" onClick={onDeleteProject}>
              <Trash2 className="h-3.5 w-3.5" />
              <span>Delete</span>
            </Button>
          </div>
        </div>

        <div className="flex flex-col gap-6 sm:flex-row sm:items-start">
          <div className="relative aspect-[3/4] w-44 shrink-0 overflow-hidden rounded-lg border border-[#2B3544] bg-[#12161D] sm:w-48 lg:w-56">
            {showCoverImage && coverUrl ? (
              <img
                src={coverUrl}
                alt={project.title}
                referrerPolicy="no-referrer"
                onError={() => setFailedCoverUrl(coverUrl)}
                className="h-full w-full object-cover"
              />
            ) : (
              <div className="flex h-full w-full flex-col items-center justify-center gap-2.5 bg-gradient-to-b from-[#151A23] to-[#0B0D11] px-4 text-center">
                <div className="flex h-12 w-12 items-center justify-center rounded-lg border border-[#222A36] bg-[#12161D] text-[#6C7787]">
                  <BookOpen className="h-6 w-6" />
                </div>
                <span className="font-mono-tabular text-[11px] uppercase tracking-wide text-[#6C7787]">
                  No Cover Image
                </span>
              </div>
            )}
          </div>

          <div className="flex min-w-0 flex-1 flex-col gap-3.5">
            <div className="space-y-2">
              <h1 className="font-display text-2xl font-semibold tracking-tight text-[#E6EDF3] text-balance sm:text-3xl">
                {project.title}
              </h1>

              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#9AA5B4]">
                <span className="font-medium text-[#E6EDF3]">
                  {PROJECT_STATUS_LABELS[project.status]}
                </span>
                <span className="text-[#6C7787]" aria-hidden="true">
                  ·
                </span>
                <span>{PROJECT_FORMAT_LABELS[project.format]}</span>
                <span className="text-[#6C7787]" aria-hidden="true">
                  ·
                </span>
                <span>
                  {getLanguageLabel(project.source_language)} →{' '}
                  {getLanguageLabel(project.target_language)}
                </span>
                <span className="text-[#6C7787]" aria-hidden="true">
                  ·
                </span>
                <span>{READING_DIRECTION_LABELS[project.reading_direction]}</span>
                {project.author ? (
                  <>
                    <span className="text-[#6C7787]" aria-hidden="true">
                      ·
                    </span>
                    <span>Author: {project.author}</span>
                  </>
                ) : null}
                {project.genre ? (
                  <>
                    <span className="text-[#6C7787]" aria-hidden="true">
                      ·
                    </span>
                    <span>{project.genre}</span>
                  </>
                ) : null}
              </div>

              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 font-mono-tabular text-xs text-[#6C7787]">
                <span>
                  {project.completed_chapter_count}/{project.chapter_count} chapters completed
                </span>
                <span aria-hidden="true">·</span>
                <span>{project.page_count} pages</span>
                <span aria-hidden="true">·</span>
                <span>Updated {formatDateTime(project.updated_at)}</span>
              </div>
            </div>

            {project.description ? (
              <p className="w-full text-sm leading-relaxed text-[#C4CDD8] whitespace-pre-line sm:text-[15px]">
                {project.description}
              </p>
            ) : (
              <p className="text-sm text-[#6C7787]">
                No synopsis or description added yet.{' '}
                <button
                  type="button"
                  onClick={onEditProject}
                  className="font-medium text-[#3B82F6] hover:underline"
                >
                  Add description
                </button>
              </p>
            )}
          </div>
        </div>

        <NoticeBanner message={backupNotice} onDismiss={clearBackupNotice} />

        <div className="flex flex-wrap items-center gap-1 rounded-md border border-[#222A36] bg-[#12161D] p-1 w-fit">
          {(
            [
              { id: 'chapters', label: `Chapters (${project.chapter_count})` },
              { id: 'characters', label: `Characters (${project.character_count})` },
              { id: 'locations', label: `Locations (${project.location_count})` },
              { id: 'glossary', label: `Glossary (${project.glossary_count})` },
              { id: 'info', label: 'Storage & Info' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => onChangeTab(tab.id)}
              className={`rounded px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                activeTab === tab.id
                  ? 'bg-[#1D2430] text-[#E6EDF3]'
                  : 'text-[#9AA5B4] hover:text-[#E6EDF3]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {activeTab === 'chapters' ? (
        <section className="space-y-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative w-56">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#6C7787]" />
                <input
                  type="search"
                  value={chapterSearch}
                  onChange={(e) => setChapterSearch(e.target.value)}
                  placeholder="Search chapters..."
                  aria-label="Search chapters"
                  className="h-8 w-full rounded border border-[#222A36] bg-[#12161D] pl-8 pr-2.5 text-xs text-[#E6EDF3] placeholder-[#6C7787] focus:border-[#3B82F6] focus:outline-none"
                />
              </div>

              <select
                value={chapterStatusFilter}
                onChange={(e) => setChapterStatusFilter(e.target.value as 'all' | ChapterStatus)}
                aria-label="Filter chapters by status"
                className="h-8 rounded border border-[#222A36] bg-[#12161D] px-2.5 text-xs text-[#E6EDF3] focus:border-[#3B82F6] focus:outline-none"
              >
                <option value="all">All Statuses</option>
                {CHAPTER_STATUSES.map((st) => (
                  <option key={st} value={st}>
                    {CHAPTER_STATUS_LABELS[st]}
                  </option>
                ))}
              </select>

              <span className="font-mono-tabular text-xs text-[#9AA5B4]">
                {project.completed_chapter_count}/{project.chapter_count} completed
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <ViewModeToggle
                value={chaptersViewMode}
                onChange={handleChaptersViewModeChange}
                ariaLabel="Chapters layout view"
              />
              <Button
                variant="primary"
                size="sm"
                onClick={() => {
                  setEditingChapter(null);
                  setChapterModalOpen(true);
                }}
              >
                <Plus className="h-3.5 w-3.5" />
                <span>New Chapter</span>
              </Button>
            </div>
          </div>

          {chapterError ? (
            <div className="rounded-md border border-[#DC2626]/40 bg-[#DC2626]/10 px-3 py-2 text-xs text-[#FCA5A5]">
              {chapterError}
            </div>
          ) : null}

          {project.chapters.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-lg border border-[#222A36] bg-[#12161D] px-6 py-12 text-center">
              <p className="text-sm text-[#9AA5B4]">No chapters created in this work yet.</p>
              <Button
                variant="primary"
                size="sm"
                className="mt-4"
                onClick={() => {
                  setEditingChapter(null);
                  setChapterModalOpen(true);
                }}
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Create First Chapter</span>
              </Button>
            </div>
          ) : filteredChapters.length === 0 ? (
            <div className="rounded-lg border border-[#222A36] bg-[#12161D] px-6 py-10 text-center text-xs text-[#9AA5B4]">
              No chapters match your search or status filter.
            </div>
          ) : chaptersViewMode === 'grid' ? (
            <div
              className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4"
              data-view-mode="grid"
            >
              {filteredChapters.map((chapter) => {
                const realIdx = project.chapters.findIndex((c) => c.id === chapter.id);
                const previewUrl = dataService.getAssetUrl(
                  resolveChapterPreviewAssetId(chapter)
                );
                return (
                  <article
                    key={chapter.id}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      setContextMenu({ x: e.clientX, y: e.clientY, chapter });
                    }}
                    className="group flex flex-col overflow-hidden rounded-lg border border-[#222A36] bg-[#12161D] transition-colors duration-150 hover:border-[#334155]"
                  >
                    <button
                      type="button"
                      onClick={() => onOpenChapter(chapter.id)}
                      className="flex flex-1 flex-col text-left focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[#3B82F6]"
                    >
                      <ChapterCoverThumbnail
                        chapter={chapter}
                        imageUrl={previewUrl}
                        variant="grid"
                      />

                      <div className="flex flex-1 flex-col p-4 pb-3">
                        <div className="flex items-center gap-1.5 font-mono-tabular text-xs text-[#9AA5B4]">
                          <span className="font-semibold text-[#3B82F6]">
                            Ch. {chapter.chapter_number}
                          </span>
                          <span className="text-[#6C7787]" aria-hidden="true">
                            ·
                          </span>
                          <span>
                            {chapter.page_count} page{chapter.page_count === 1 ? '' : 's'}
                          </span>
                          {chapter.edited_page_count > 0 ? (
                            <>
                              <span className="text-[#6C7787]" aria-hidden="true">
                                ·
                              </span>
                              <span>{chapter.edited_page_count} edited</span>
                            </>
                          ) : null}
                        </div>

                        <h3 className="mt-1.5 line-clamp-2 font-display text-base font-semibold leading-snug text-[#E6EDF3] transition-colors group-hover:text-[#3B82F6]">
                          {chapter.title}
                        </h3>

                        <p className="mt-1 line-clamp-1 text-xs text-[#6C7787]">
                          {chapter.description || `Updated ${formatDateTime(chapter.updated_at)}`}
                        </p>
                      </div>
                    </button>

                    <div className="flex items-center justify-between gap-2 border-t border-[#222A36] px-3 py-2">
                      <select
                        value={chapter.status}
                        aria-label={`Status for chapter ${chapter.chapter_number}`}
                        onClick={(e) => e.stopPropagation()}
                        onChange={(e) =>
                          void handleUpdateChapterStatus(
                            chapter.id,
                            e.target.value as ChapterStatus
                          )
                        }
                        className="h-7 min-w-0 max-w-[148px] flex-1 rounded border border-[#2B3544] bg-[#0B0D11] px-2 text-xs text-[#E6EDF3] focus:border-[#3B82F6] focus:outline-none"
                      >
                        {CHAPTER_STATUSES.map((st) => (
                          <option key={st} value={st}>
                            {CHAPTER_STATUS_LABELS[st]}
                          </option>
                        ))}
                      </select>

                      <div className="flex items-center gap-0.5 shrink-0">
                        <button
                          type="button"
                          disabled={reordering || realIdx <= 0}
                          onClick={(e) => {
                            e.stopPropagation();
                            void handleMoveChapter(realIdx, -1);
                          }}
                          aria-label="Move chapter up"
                          title="Move earlier"
                          className="inline-flex h-7 w-7 items-center justify-center rounded-md text-[#9AA5B4] transition-colors hover:bg-[#1D2430] hover:text-[#E6EDF3] disabled:opacity-30"
                        >
                          <ArrowUp className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={reordering || realIdx >= project.chapters.length - 1}
                          onClick={(e) => {
                            e.stopPropagation();
                            void handleMoveChapter(realIdx, 1);
                          }}
                          aria-label="Move chapter down"
                          title="Move later"
                          className="inline-flex h-7 w-7 items-center justify-center rounded-md text-[#9AA5B4] transition-colors hover:bg-[#1D2430] hover:text-[#E6EDF3] disabled:opacity-30"
                        >
                          <ArrowDown className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setChapterForCleanup(chapter);
                          }}
                          aria-label={`Storage cleanup for chapter ${chapter.chapter_number}`}
                          title="Chapter storage cleanup"
                          className="inline-flex h-7 w-7 items-center justify-center rounded-md text-[#9AA5B4] transition-colors hover:bg-[#1D2430] hover:text-[#E6EDF3]"
                        >
                          <HardDrive className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setContextMenu({ x: e.clientX, y: e.clientY, chapter });
                          }}
                          aria-label={`More actions for chapter ${chapter.chapter_number}`}
                          title="More actions"
                          className="inline-flex h-7 w-7 items-center justify-center rounded-md text-[#9AA5B4] transition-colors hover:bg-[#1D2430] hover:text-[#E6EDF3]"
                        >
                          <MoreVertical className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          ) : (
            <div
              className="overflow-x-auto rounded-lg border border-[#222A36] bg-[#12161D]"
              data-view-mode="list"
            >
              <table className="w-full border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-[#222A36] text-xs font-medium text-[#9AA5B4]">
                    <th className="px-4 py-2.5 w-20">Ch.</th>
                    <th className="px-4 py-2.5">Title</th>
                    <th className="px-4 py-2.5 w-48">Progress Status</th>
                    <th className="px-4 py-2.5 text-right">Pages</th>
                    <th className="px-4 py-2.5">Modified</th>
                    <th className="px-4 py-2.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#222A36]">
                  {filteredChapters.map((chapter) => {
                    const realIdx = project.chapters.findIndex((c) => c.id === chapter.id);
                    const chapCoverUrl = dataService.getAssetUrl(
                      resolveChapterPreviewAssetId(chapter)
                    );
                    return (
                      <tr
                        key={chapter.id}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          setContextMenu({ x: e.clientX, y: e.clientY, chapter });
                        }}
                        className="group hover:bg-[#171C25]"
                      >
                        <td className="px-4 py-2.5 font-mono-tabular text-xs font-semibold text-[#3B82F6]">
                          {chapter.chapter_number}
                        </td>
                        <td className="px-4 py-2.5">
                          <button
                            type="button"
                            onClick={() => onOpenChapter(chapter.id)}
                            className="flex items-center gap-2.5 text-left"
                          >
                            <ChapterCoverThumbnail
                              chapter={chapter}
                              imageUrl={chapCoverUrl}
                              variant="list"
                            />
                            <div className="min-w-0">
                              <div className="font-medium text-[#E6EDF3] group-hover:text-[#3B82F6] transition-colors">
                                {chapter.title}
                              </div>
                              {chapter.description ? (
                                <div className="truncate max-w-xs text-xs text-[#6C7787]">
                                  {chapter.description}
                                </div>
                              ) : null}
                            </div>
                          </button>
                        </td>
                        <td className="px-4 py-2.5">
                          <select
                            value={chapter.status}
                            aria-label={`Status for chapter ${chapter.chapter_number}`}
                            onChange={(e) =>
                              void handleUpdateChapterStatus(
                                chapter.id,
                                e.target.value as ChapterStatus
                              )
                            }
                            className="h-8 rounded border border-[#2B3544] bg-[#0B0D11] px-2 text-xs text-[#E6EDF3] focus:border-[#3B82F6] focus:outline-none"
                          >
                            {CHAPTER_STATUSES.map((st) => (
                              <option key={st} value={st}>
                                {CHAPTER_STATUS_LABELS[st]}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono-tabular text-xs text-[#E6EDF3]">
                          {chapter.page_count}
                        </td>
                        <td className="px-4 py-2.5 font-mono-tabular text-xs text-[#9AA5B4] whitespace-nowrap">
                          {formatDateTime(chapter.updated_at)}
                        </td>
                        <td className="px-4 py-2.5 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => onOpenChapter(chapter.id)}
                            >
                              <FolderOpen className="h-3.5 w-3.5" />
                              <span>Workspace</span>
                            </Button>
                            <button
                              type="button"
                              disabled={reordering || realIdx <= 0}
                              onClick={() => void handleMoveChapter(realIdx, -1)}
                              aria-label="Move chapter up"
                              title="Move up"
                              className="inline-flex h-7 w-7 items-center justify-center rounded text-[#9AA5B4] hover:bg-[#1D2430] hover:text-[#E6EDF3] disabled:opacity-30"
                            >
                              <ArrowUp className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={reordering || realIdx >= project.chapters.length - 1}
                              onClick={() => void handleMoveChapter(realIdx, 1)}
                              aria-label="Move chapter down"
                              title="Move down"
                              className="inline-flex h-7 w-7 items-center justify-center rounded text-[#9AA5B4] hover:bg-[#1D2430] hover:text-[#E6EDF3] disabled:opacity-30"
                            >
                              <ArrowDown className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setChapterForCleanup(chapter)}
                              aria-label={`Storage cleanup for chapter ${chapter.chapter_number}`}
                              title="Chapter storage cleanup"
                              className="inline-flex h-7 w-7 items-center justify-center rounded text-[#9AA5B4] hover:bg-[#1D2430] hover:text-[#E6EDF3]"
                            >
                              <HardDrive className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={(e) =>
                                setContextMenu({ x: e.clientX, y: e.clientY, chapter })
                              }
                              aria-label={`More actions for chapter ${chapter.chapter_number}`}
                              className="inline-flex h-7 w-7 items-center justify-center rounded text-[#9AA5B4] hover:bg-[#1D2430] hover:text-[#E6EDF3]"
                            >
                              <MoreVertical className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      ) : activeTab === 'characters' ? (
        <CharacterManager
          projectId={project.id}
          viewMode={charactersViewMode}
          onChangeViewMode={onChangeCharactersViewMode}
          onProjectDataChanged={() => void onRefreshProject()}
        />
      ) : activeTab === 'locations' ? (
        <LocationManager
          projectId={project.id}
          viewMode={locationsViewMode}
          onChangeViewMode={onChangeLocationsViewMode}
          onProjectDataChanged={() => void onRefreshProject()}
        />
      ) : activeTab === 'glossary' ? (
        <GlossaryManager
          projectId={project.id}
          chapters={project.chapters}
          onProjectDataChanged={() => void onRefreshProject()}
        />
      ) : (
        <section className="space-y-6">
          <ProjectStorageCleanupPanel
            projectId={project.id}
            onCleanupComplete={() => void onRefreshProject()}
          />

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <div className="rounded-lg border border-[#222A36] bg-[#12161D] p-5">
            <h2 className="font-display text-sm font-semibold text-[#E6EDF3]">
              Local Storage Directories
            </h2>
            <p className="mt-1 text-xs text-[#9AA5B4]">
              Provisioned directories under <span className="font-mono-tabular">data/storage</span> for this project.
            </p>
            <dl className="mt-4 divide-y divide-[#222A36]">
              {directoryEntries.map((entry) => (
                <div key={entry.label} className="flex items-center justify-between gap-4 py-2.5">
                  <dt className="flex items-center gap-2 text-xs text-[#9AA5B4]">
                    <Folder className="h-3.5 w-3.5 text-[#6C7787]" />
                    <span>{entry.label}</span>
                  </dt>
                  <dd className="truncate font-mono-tabular text-xs text-[#E6EDF3]">
                    data/storage/{entry.path}
                  </dd>
                </div>
              ))}
            </dl>
          </div>

          <div className="rounded-lg border border-[#222A36] bg-[#12161D] p-5">
            <h2 className="font-display text-sm font-semibold text-[#E6EDF3]">
              SQLite Record Metadata
            </h2>
            <p className="mt-1 text-xs text-[#9AA5B4]">
              Persistent relational metadata stored in SQLite.
            </p>
            <dl className="mt-4 divide-y divide-[#222A36]">
              <div className="flex items-center justify-between gap-4 py-2.5">
                <dt className="text-xs text-[#9AA5B4]">Project ID</dt>
                <dd className="truncate font-mono-tabular text-xs text-[#E6EDF3]">{project.id}</dd>
              </div>
              <div className="flex items-center justify-between gap-4 py-2.5">
                <dt className="text-xs text-[#9AA5B4]">Slug</dt>
                <dd className="truncate font-mono-tabular text-xs text-[#E6EDF3]">{project.slug}</dd>
              </div>
              <div className="flex items-center justify-between gap-4 py-2.5">
                <dt className="text-xs text-[#9AA5B4]">Created</dt>
                <dd className="font-mono-tabular text-xs text-[#E6EDF3]">
                  {formatDateTime(project.created_at)}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-4 py-2.5">
                <dt className="text-xs text-[#9AA5B4]">Last Modified</dt>
                <dd className="font-mono-tabular text-xs text-[#E6EDF3]">
                  {formatDateTime(project.updated_at)}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-4 py-2.5">
                <dt className="text-xs text-[#9AA5B4]">Linked Assets</dt>
                <dd className="font-mono-tabular text-xs text-[#E6EDF3]">{project.asset_count}</dd>
              </div>
            </dl>
          </div>
          </div>
        </section>
      )}

      <EditChapterModal
        open={chapterModalOpen}
        projectId={project.id}
        chapter={editingChapter}
        suggestedNumber={suggestedNextNumber}
        onClose={() => {
          setChapterModalOpen(false);
          setEditingChapter(null);
        }}
        onCreated={async () => {
          await onRefreshProject();
        }}
        onUpdated={async () => {
          await onRefreshProject();
        }}
      />

      <ContextMenu
        open={Boolean(contextMenu)}
        x={contextMenu?.x ?? 0}
        y={contextMenu?.y ?? 0}
        items={contextMenuItems}
        onClose={() => setContextMenu(null)}
      />

      <ChapterStorageCleanupModal
        open={Boolean(chapterForCleanup)}
        projectId={project.id}
        chapter={chapterForCleanup}
        onClose={() => setChapterForCleanup(null)}
        onCleanupComplete={() => void onRefreshProject()}
      />

      <ConfirmDialog
        open={Boolean(chapterToDelete)}
        onClose={() => setChapterToDelete(null)}
        onConfirm={handleConfirmDeleteChapter}
        title="Delete Chapter"
        message={
          chapterToDelete
            ? `Delete Chapter ${chapterToDelete.chapter_number} ("${chapterToDelete.title}")? Any linked pages, images, and translations will also be removed.`
            : ''
        }
        confirmLabel="Delete Chapter"
        destructive
        busy={deletingChapter}
      />
    </div>
  );
}
