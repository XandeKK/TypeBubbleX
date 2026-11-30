import {
  Archive,
  ArchiveRestore,
  BookOpen,
  Copy,
  FolderOpen,
  LayoutGrid,
  List,
  MoreVertical,
  Pencil,
  Plus,
  Search,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import {
  PROJECT_FORMATS,
  PROJECT_FORMAT_LABELS,
  PROJECT_STATUSES,
  PROJECT_STATUS_LABELS,
  type ProjectFormat,
  type ProjectStatus,
} from '../../../../shared/constants/domain.ts';
import type { ProjectSummary } from '../../../../shared/types/project.ts';
import type { WorkManagerViewMode } from '../../../../shared/types/storage.ts';
import { dataService } from '../../services/httpDataService.ts';
import { formatDateTime } from '../../utils/formatters.ts';
import { Button } from '../ui/Button.tsx';
import { ContextMenu, type ContextMenuItem } from '../ui/ContextMenu.tsx';

type SortOption = 'updated_desc' | 'created_desc' | 'title_asc' | 'chapters_desc';

interface ProjectListViewProps {
  projects: ProjectSummary[];
  loading: boolean;
  error: string | null;
  viewMode: WorkManagerViewMode;
  onChangeViewMode: (mode: WorkManagerViewMode) => void;
  onRetry: () => void;
  onCreateProject: () => void;
  onOpenProject: (id: string) => void;
  onEditProject: (project: ProjectSummary) => void;
  onDuplicateProject: (project: ProjectSummary) => void;
  onToggleArchiveProject: (project: ProjectSummary) => void;
  onDeleteProject: (project: ProjectSummary) => void;
}

const STATUS_DOT_COLOR: Record<ProjectStatus, string> = {
  active: 'bg-[#22C55E]',
  completed: 'bg-[#3B82F6]',
  archived: 'bg-[#6C7787]',
};

function getProjectSubtitle(project: ProjectSummary): string {
  const authorGenre = [project.author, project.genre].filter(Boolean).join(' · ');
  if (authorGenre) return authorGenre;
  if (project.description) return project.description;
  return 'No author or genre set';
}

interface CoverFrameProps {
  project: ProjectSummary;
  coverUrl: string | null;
  variant: 'grid' | 'list';
}

function WorkCoverThumbnail({ project, coverUrl, variant }: CoverFrameProps) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const showImage = Boolean(coverUrl) && failedUrl !== coverUrl;

  if (variant === 'list') {
    return (
      <div className="flex h-12 w-9 shrink-0 items-center justify-center overflow-hidden rounded border border-[#222A36] bg-[#0B0D11]">
        {showImage && coverUrl ? (
          <img
            src={coverUrl}
            alt={project.title}
            loading="lazy"
            referrerPolicy="no-referrer"
            onError={() => setFailedUrl(coverUrl)}
            className="h-full w-full object-cover"
          />
        ) : (
          <BookOpen className="h-4 w-4 text-[#6C7787]" />
        )}
      </div>
    );
  }

  return (
    <div className="relative aspect-[3/4] w-full overflow-hidden border-b border-[#222A36] bg-[#0B0D11]">
      {showImage && coverUrl ? (
        <img
          src={coverUrl}
          alt={project.title}
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => setFailedUrl(coverUrl)}
          className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.02]"
        />
      ) : (
        <div className="flex h-full w-full flex-col items-center justify-center gap-2.5 bg-gradient-to-b from-[#151A23] to-[#0B0D11] px-5 text-center">
          <div className="flex h-11 w-11 items-center justify-center rounded-lg border border-[#222A36] bg-[#12161D] text-[#6C7787]">
            <BookOpen className="h-5 w-5" />
          </div>
          <span className="line-clamp-2 font-display text-xs font-medium text-[#9AA5B4]">
            {project.title}
          </span>
          <span className="font-mono-tabular text-[11px] uppercase tracking-wide text-[#6C7787]">
            {PROJECT_FORMAT_LABELS[project.format]}
          </span>
        </div>
      )}
    </div>
  );
}

export function ProjectListView({
  projects,
  loading,
  error,
  viewMode,
  onChangeViewMode,
  onRetry,
  onCreateProject,
  onOpenProject,
  onEditProject,
  onDuplicateProject,
  onToggleArchiveProject,
  onDeleteProject,
}: ProjectListViewProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [formatFilter, setFormatFilter] = useState<'all' | ProjectFormat>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | ProjectStatus>('all');
  const [sortBy, setSortBy] = useState<SortOption>('updated_desc');

  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    project: ProjectSummary;
  } | null>(null);

  const filteredAndSorted = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    const list = projects.filter((project) => {
      if (formatFilter !== 'all' && project.format !== formatFilter) return false;
      if (statusFilter !== 'all' && project.status !== statusFilter) return false;
      if (!query) return true;
      return (
        project.title.toLowerCase().includes(query) ||
        project.author.toLowerCase().includes(query) ||
        project.genre.toLowerCase().includes(query) ||
        project.description.toLowerCase().includes(query) ||
        project.slug.toLowerCase().includes(query)
      );
    });

    return [...list].sort((a, b) => {
      if (sortBy === 'title_asc') return a.title.localeCompare(b.title);
      if (sortBy === 'created_desc') return b.created_at.localeCompare(a.created_at);
      if (sortBy === 'chapters_desc') return b.chapter_count - a.chapter_count;
      return b.updated_at.localeCompare(a.updated_at);
    });
  }, [projects, searchQuery, formatFilter, statusFilter, sortBy]);

  const openContextMenu = (x: number, y: number, project: ProjectSummary) => {
    setContextMenu({ x, y, project });
  };

  const contextMenuItems: ContextMenuItem[] = contextMenu
    ? [
        {
          id: 'open',
          label: 'Open Work',
          onSelect: () => onOpenProject(contextMenu.project.id),
        },
        {
          id: 'edit',
          label: 'Edit / Rename',
          onSelect: () => onEditProject(contextMenu.project),
        },
        {
          id: 'duplicate',
          label: 'Duplicate Work',
          onSelect: () => onDuplicateProject(contextMenu.project),
        },
        {
          id: 'archive',
          label:
            contextMenu.project.status === 'archived' ? 'Restore from Archive' : 'Archive Work',
          onSelect: () => onToggleArchiveProject(contextMenu.project),
        },
        {
          id: 'delete',
          label: 'Delete Work',
          danger: true,
          dividerBefore: true,
          onSelect: () => onDeleteProject(contextMenu.project),
        },
      ]
    : [];

  return (
    <div className="mx-auto max-w-7xl space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight text-[#E6EDF3]">
            Work Manager
          </h1>
          <p className="mt-1 text-sm text-[#9AA5B4]">
            Browse and manage your manga, manhwa, manhua, and comic series.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <span className="font-mono-tabular text-xs text-[#9AA5B4]">
            {filteredAndSorted.length} of {projects.length} work{projects.length === 1 ? '' : 's'}
          </span>

          <div
            role="group"
            aria-label="Work Manager layout view"
            className="inline-flex items-center rounded-md border border-[#222A36] bg-[#12161D] p-0.5"
          >
            <button
              type="button"
              onClick={() => onChangeViewMode('grid')}
              aria-pressed={viewMode === 'grid'}
              title="Grid view"
              className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-medium whitespace-nowrap transition-colors ${
                viewMode === 'grid'
                  ? 'bg-[#1D2430] text-[#E6EDF3]'
                  : 'text-[#9AA5B4] hover:text-[#E6EDF3]'
              }`}
            >
              <LayoutGrid className="h-3.5 w-3.5" />
              <span>Grid</span>
            </button>
            <button
              type="button"
              onClick={() => onChangeViewMode('list')}
              aria-pressed={viewMode === 'list'}
              title="List view"
              className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-medium whitespace-nowrap transition-colors ${
                viewMode === 'list'
                  ? 'bg-[#1D2430] text-[#E6EDF3]'
                  : 'text-[#9AA5B4] hover:text-[#E6EDF3]'
              }`}
            >
              <List className="h-3.5 w-3.5" />
              <span>List</span>
            </button>
          </div>

          <Button variant="primary" size="sm" onClick={onCreateProject}>
            <Plus className="h-3.5 w-3.5" />
            <span>New Work</span>
          </Button>
        </div>
      </div>

      <div className="flex flex-col gap-3 border-b border-[#222A36] pb-4 xl:flex-row xl:items-center xl:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative w-full sm:w-64">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6C7787]" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search title, author, genre..."
              aria-label="Search works"
              className="h-9 w-full rounded-md border border-[#222A36] bg-[#12161D] pl-9 pr-3 text-sm text-[#E6EDF3] placeholder-[#6C7787] focus:border-[#3B82F6] focus:outline-none"
            />
          </div>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'all' | ProjectStatus)}
            aria-label="Filter by status"
            className="h-9 rounded-md border border-[#222A36] bg-[#12161D] px-3 text-xs font-medium text-[#E6EDF3] focus:border-[#3B82F6] focus:outline-none"
          >
            <option value="all">All Statuses</option>
            {PROJECT_STATUSES.map((st) => (
              <option key={st} value={st}>
                {PROJECT_STATUS_LABELS[st]}
              </option>
            ))}
          </select>

          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as SortOption)}
            aria-label="Sort works"
            className="h-9 rounded-md border border-[#222A36] bg-[#12161D] px-3 text-xs font-medium text-[#E6EDF3] focus:border-[#3B82F6] focus:outline-none"
          >
            <option value="updated_desc">Sort: Recently Modified</option>
            <option value="created_desc">Sort: Newly Created</option>
            <option value="title_asc">Sort: Title (A–Z)</option>
            <option value="chapters_desc">Sort: Most Chapters</option>
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-1 rounded-md border border-[#222A36] bg-[#12161D] p-1">
          <button
            type="button"
            onClick={() => setFormatFilter('all')}
            className={`rounded px-2.5 py-1 text-xs font-medium whitespace-nowrap transition-colors ${
              formatFilter === 'all'
                ? 'bg-[#1D2430] text-[#E6EDF3]'
                : 'text-[#9AA5B4] hover:text-[#E6EDF3]'
            }`}
          >
            All
          </button>
          {PROJECT_FORMATS.map((fmt) => (
            <button
              key={fmt}
              type="button"
              onClick={() => setFormatFilter(fmt)}
              className={`rounded px-2.5 py-1 text-xs font-medium whitespace-nowrap transition-colors ${
                formatFilter === fmt
                  ? 'bg-[#1D2430] text-[#E6EDF3]'
                  : 'text-[#9AA5B4] hover:text-[#E6EDF3]'
              }`}
            >
              {PROJECT_FORMAT_LABELS[fmt]}
            </button>
          ))}
        </div>
      </div>

      {error ? (
        <div className="flex items-center justify-between gap-4 rounded-lg border border-[#DC2626]/40 bg-[#DC2626]/10 px-4 py-3 text-sm text-[#FCA5A5]">
          <span>{error}</span>
          <Button variant="secondary" size="sm" onClick={onRetry}>
            Retry
          </Button>
        </div>
      ) : null}

      {loading ? (
        viewMode === 'grid' ? (
          <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {[1, 2, 3, 4].map((card) => (
              <div
                key={card}
                className="overflow-hidden rounded-lg border border-[#222A36] bg-[#12161D]"
              >
                <div className="aspect-[3/4] w-full animate-pulse bg-[#171C25]" />
                <div className="space-y-2 p-4">
                  <div className="h-4 w-3/4 animate-pulse rounded bg-[#1D2430]" />
                  <div className="h-3 w-1/2 animate-pulse rounded bg-[#1D2430]" />
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="overflow-hidden rounded-lg border border-[#222A36] bg-[#12161D]">
            <div className="divide-y divide-[#222A36]">
              {[1, 2, 3, 4].map((row) => (
                <div key={row} className="flex h-16 items-center justify-between px-4">
                  <div className="h-4 w-56 animate-pulse rounded bg-[#1D2430]" />
                  <div className="h-4 w-32 animate-pulse rounded bg-[#1D2430]" />
                </div>
              ))}
            </div>
          </div>
        )
      ) : projects.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-lg border border-[#222A36] bg-[#12161D] px-6 py-16 text-center">
          <h2 className="font-display text-base font-semibold text-[#E6EDF3]">
            No works created yet
          </h2>
          <p className="mt-1.5 max-w-md text-sm text-[#9AA5B4]">
            Create your first manga, manhwa, manhua, or comic project to initialize its SQLite
            workspace and local storage folders.
          </p>
          <div className="mt-6">
            <Button variant="primary" onClick={onCreateProject}>
              <Plus className="h-4 w-4" />
              <span>Create First Work</span>
            </Button>
          </div>
        </div>
      ) : filteredAndSorted.length === 0 ? (
        <div className="rounded-lg border border-[#222A36] bg-[#12161D] px-6 py-12 text-center">
          <p className="text-sm text-[#9AA5B4]">No works match the current search or filters.</p>
          <button
            type="button"
            onClick={() => {
              setSearchQuery('');
              setFormatFilter('all');
              setStatusFilter('all');
            }}
            className="mt-2 text-xs font-medium text-[#3B82F6] hover:underline"
          >
            Reset filters
          </button>
        </div>
      ) : viewMode === 'grid' ? (
        <div
          className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4"
          data-view-mode="grid"
        >
          {filteredAndSorted.map((project) => {
            const coverUrl = dataService.getAssetUrl(project.cover_asset_id);
            return (
              <article
                key={project.id}
                onContextMenu={(e) => {
                  e.preventDefault();
                  openContextMenu(e.clientX, e.clientY, project);
                }}
                className="group flex flex-col overflow-hidden rounded-lg border border-[#222A36] bg-[#12161D] transition-colors duration-150 hover:border-[#334155]"
              >
                <button
                  type="button"
                  onClick={() => onOpenProject(project.id)}
                  className="flex flex-1 flex-col text-left focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[#3B82F6]"
                >
                  <WorkCoverThumbnail project={project} coverUrl={coverUrl} variant="grid" />

                  <div className="flex flex-1 flex-col p-4 pb-3">
                    <div className="flex items-center gap-1.5 text-xs text-[#9AA5B4]">
                      <span
                        className={`h-1.5 w-1.5 shrink-0 rounded-full ${STATUS_DOT_COLOR[project.status]}`}
                        aria-hidden="true"
                      />
                      <span>{PROJECT_STATUS_LABELS[project.status]}</span>
                      <span className="text-[#6C7787]" aria-hidden="true">
                        ·
                      </span>
                      <span>{PROJECT_FORMAT_LABELS[project.format]}</span>
                      <span className="text-[#6C7787]" aria-hidden="true">
                        ·
                      </span>
                      <span className="font-mono-tabular uppercase">
                        {project.source_language}→{project.target_language}
                      </span>
                    </div>

                    <h2 className="mt-1.5 line-clamp-2 font-display text-base font-semibold leading-snug text-[#E6EDF3] transition-colors group-hover:text-[#3B82F6]">
                      {project.title}
                    </h2>

                    <p className="mt-1 line-clamp-1 text-xs text-[#6C7787]">
                      {getProjectSubtitle(project)}
                    </p>
                  </div>
                </button>

                <div className="flex items-center justify-between gap-2 border-t border-[#222A36] px-4 py-2.5">
                  <div className="min-w-0 font-mono-tabular text-xs text-[#9AA5B4]">
                    <span>
                      {project.completed_chapter_count}/{project.chapter_count} ch
                    </span>
                    <span className="mx-1.5 text-[#6C7787]" aria-hidden="true">
                      ·
                    </span>
                    <span>{project.page_count}p</span>
                  </div>

                  <div className="flex items-center gap-0.5 shrink-0">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onEditProject(project);
                      }}
                      aria-label={`Edit ${project.title}`}
                      title="Edit / Rename"
                      className="inline-flex h-7 w-7 items-center justify-center rounded-md text-[#9AA5B4] transition-colors hover:bg-[#1D2430] hover:text-[#E6EDF3]"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onDuplicateProject(project);
                      }}
                      aria-label={`Duplicate ${project.title}`}
                      title="Duplicate work"
                      className="inline-flex h-7 w-7 items-center justify-center rounded-md text-[#9AA5B4] transition-colors hover:bg-[#1D2430] hover:text-[#E6EDF3]"
                    >
                      <Copy className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onToggleArchiveProject(project);
                      }}
                      aria-label={
                        project.status === 'archived'
                          ? `Restore ${project.title}`
                          : `Archive ${project.title}`
                      }
                      title={
                        project.status === 'archived' ? 'Restore from Archive' : 'Archive work'
                      }
                      className="inline-flex h-7 w-7 items-center justify-center rounded-md text-[#9AA5B4] transition-colors hover:bg-[#1D2430] hover:text-[#E6EDF3]"
                    >
                      {project.status === 'archived' ? (
                        <ArchiveRestore className="h-3.5 w-3.5" />
                      ) : (
                        <Archive className="h-3.5 w-3.5" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        openContextMenu(e.clientX, e.clientY, project);
                      }}
                      aria-label={`More actions for ${project.title}`}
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
                <th className="px-4 py-3">Work</th>
                <th className="px-4 py-3">Specification</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3 text-right">Chapters</th>
                <th className="px-4 py-3 text-right">Pages</th>
                <th className="px-4 py-3">Modified</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#222A36]">
              {filteredAndSorted.map((project) => {
                const coverUrl = dataService.getAssetUrl(project.cover_asset_id);
                return (
                  <tr
                    key={project.id}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      openContextMenu(e.clientX, e.clientY, project);
                    }}
                    className="group transition-colors duration-150 hover:bg-[#171C25]"
                  >
                    <td className="px-4 py-3">
                      <button
                        type="button"
                        onClick={() => onOpenProject(project.id)}
                        className="flex items-center gap-3 text-left focus-visible:outline-2 focus-visible:outline-[#3B82F6]"
                      >
                        <WorkCoverThumbnail project={project} coverUrl={coverUrl} variant="list" />
                        <div className="min-w-0">
                          <div className="font-medium text-[#E6EDF3] transition-colors group-hover:text-[#3B82F6]">
                            {project.title}
                          </div>
                          <div className="mt-0.5 max-w-sm truncate text-xs text-[#6C7787]">
                            {getProjectSubtitle(project)}
                          </div>
                        </div>
                      </button>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-xs text-[#9AA5B4]">
                      <span>{PROJECT_FORMAT_LABELS[project.format]}</span>
                      <span className="mx-1.5 text-[#6C7787]" aria-hidden="true">
                        ·
                      </span>
                      <span className="font-mono-tabular uppercase">
                        {project.source_language} → {project.target_language}
                      </span>
                      <span className="mx-1.5 text-[#6C7787]" aria-hidden="true">
                        ·
                      </span>
                      <span className="uppercase">{project.reading_direction}</span>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-xs text-[#E6EDF3]">
                      <span className="inline-flex items-center gap-1.5">
                        <span
                          className={`h-1.5 w-1.5 shrink-0 rounded-full ${STATUS_DOT_COLOR[project.status]}`}
                          aria-hidden="true"
                        />
                        <span>{PROJECT_STATUS_LABELS[project.status]}</span>
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right font-mono-tabular text-xs text-[#E6EDF3]">
                      {project.completed_chapter_count}/{project.chapter_count}
                    </td>
                    <td className="px-4 py-3 text-right font-mono-tabular text-xs text-[#E6EDF3]">
                      {project.page_count}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 font-mono-tabular text-xs text-[#9AA5B4]">
                      {formatDateTime(project.updated_at)}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-right">
                      <div className="inline-flex items-center gap-1">
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => onOpenProject(project.id)}
                          title="Open work"
                        >
                          <FolderOpen className="h-3.5 w-3.5" />
                          <span>Open</span>
                        </Button>
                        <button
                          type="button"
                          onClick={() => onEditProject(project)}
                          aria-label={`Edit ${project.title}`}
                          title="Edit / Rename"
                          className="inline-flex h-8 w-8 items-center justify-center rounded-md text-[#9AA5B4] transition-colors hover:bg-[#1D2430] hover:text-[#E6EDF3]"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onDuplicateProject(project)}
                          aria-label={`Duplicate ${project.title}`}
                          title="Duplicate work"
                          className="inline-flex h-8 w-8 items-center justify-center rounded-md text-[#9AA5B4] transition-colors hover:bg-[#1D2430] hover:text-[#E6EDF3]"
                        >
                          <Copy className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={(e) => openContextMenu(e.clientX, e.clientY, project)}
                          aria-label={`More actions for ${project.title}`}
                          className="inline-flex h-8 w-8 items-center justify-center rounded-md text-[#9AA5B4] transition-colors hover:bg-[#1D2430] hover:text-[#E6EDF3]"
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

      <ContextMenu
        open={Boolean(contextMenu)}
        x={contextMenu?.x ?? 0}
        y={contextMenu?.y ?? 0}
        items={contextMenuItems}
        onClose={() => setContextMenu(null)}
      />
    </div>
  );
}
