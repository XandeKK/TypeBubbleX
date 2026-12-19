import {
  AlertCircle,
  ArrowLeft,
  BookOpen,
  Check,
  Download,
  Grid2x2,
  HardDrive,
  Image as ImageIcon,
  Languages,
  Layers,
  Loader2,
  Pencil,
  Scissors,
  Sparkles,
  Upload,
} from 'lucide-react';
import {
  CHAPTER_STATUSES,
  CHAPTER_STATUS_LABELS,
  READING_DIRECTION_LABELS,
  type ChapterStatus,
} from '../../../../../shared/constants/domain.ts';
import type { ChapterDetail, ProjectDetail } from '../../../../../shared/types/project.ts';
import type { ChapterWorkspaceMode } from '../../../../../shared/utils/navigationState.ts';
import { Button } from '../../ui/Button.tsx';
import { ToolbarDivider, type WorkspaceSaveStatus } from './ChapterWorkspacePrimitives.tsx';

interface ChapterWorkspaceHeaderProps {
  project: ProjectDetail;
  chapter: ChapterDetail;
  workspaceMode: ChapterWorkspaceMode;
  saveStatus: WorkspaceSaveStatus | null;
  onSelectMode: (mode: ChapterWorkspaceMode) => void;
  onBack: () => void;
  onStatusChange: (status: ChapterStatus) => void;
  onImportPages: () => void;
  onOpenMerge: () => void;
  onOpenExport: () => void;
  onOpenStorageCleanup: () => void;
  onOpenEditChapter: () => void;
}

const WORKSPACE_SECTIONS: ReadonlyArray<{
  id: ChapterWorkspaceMode;
  label: string;
  icon: typeof Grid2x2;
}> = [
  { id: 'pages', label: 'Page Manager', icon: Grid2x2 },
  { id: 'cleaning', label: 'Cleaning', icon: Sparkles },
  { id: 'translation', label: 'Translation', icon: Languages },
  { id: 'editing', label: 'Image Editing', icon: ImageIcon },
  { id: 'reading', label: 'Reading / Preview', icon: BookOpen },
  { id: 'splitting', label: 'Stitch & Split', icon: Scissors },
];

export function ChapterWorkspaceHeader({
  project,
  chapter,
  workspaceMode,
  saveStatus,
  onSelectMode,
  onBack,
  onStatusChange,
  onImportPages,
  onOpenMerge,
  onOpenExport,
  onOpenStorageCleanup,
  onOpenEditChapter,
}: ChapterWorkspaceHeaderProps) {
  const pageCount = chapter.pages.length;

  return (
    <header className="shrink-0 border-b border-[#1E2532] bg-[#11151C]">
      {/* Row 1: Chapter context, live save status, and chapter-level actions */}
      <div className="flex h-[44px] flex-nowrap items-center justify-between gap-2 overflow-hidden px-3.5">
        <div className="flex min-w-0 items-center gap-2">
          <button
            type="button"
            onClick={onBack}
            title={`Back to ${project.title}`}
            className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded px-1.5 text-xs font-medium text-[#8B97A8] transition-colors duration-150 hover:bg-[#1A212D] hover:text-[#E6EDF3]"
          >
            <ArrowLeft className="h-3.5 w-3.5 shrink-0" />
            <span className="max-w-[150px] truncate">{project.title}</span>
          </button>

          <span className="text-[#2D3748] select-none" aria-hidden="true">
            /
          </span>

          <div className="flex min-w-0 items-baseline gap-2">
            <span className="shrink-0 font-mono-tabular text-xs font-semibold text-[#60A5FA]">
              Ch. {chapter.chapter_number}
            </span>
            <h1
              className="truncate font-display text-sm font-semibold text-[#E6EDF3]"
              title={chapter.title}
            >
              {chapter.title}
            </h1>
          </div>

          <div className="hidden xl:flex shrink-0 items-center gap-1.5 pl-2 text-[11px] text-[#7B8797]">
            <span className="font-mono-tabular">
              {pageCount} {pageCount === 1 ? 'page' : 'pages'}
            </span>
            <span aria-hidden="true">·</span>
            <span className="whitespace-nowrap">
              {READING_DIRECTION_LABELS[project.reading_direction]}
            </span>
          </div>
        </div>

        <div className="flex shrink-0 flex-nowrap items-center gap-1.5">
          <div
            data-testid="workspace-save-status"
            className="flex w-[142px] shrink-0 items-center justify-end overflow-hidden"
          >
            {saveStatus ? (
              <div
                className={`inline-flex items-center gap-1.5 px-1.5 text-[11px] whitespace-nowrap ${
                  saveStatus.tone === 'saving'
                    ? 'text-[#93C5FD]'
                    : saveStatus.tone === 'dirty'
                      ? 'text-[#FCD34D]'
                      : saveStatus.tone === 'saved'
                        ? 'text-[#86EFAC]'
                        : saveStatus.tone === 'error'
                          ? 'text-[#FCA5A5]'
                          : 'text-[#8B97A8]'
                }`}
              >
                {saveStatus.tone === 'saving' ? (
                  <Loader2 className="h-3 w-3 animate-spin shrink-0" />
                ) : saveStatus.tone === 'saved' ? (
                  <Check className="h-3 w-3 shrink-0" />
                ) : saveStatus.tone === 'error' ? (
                  <AlertCircle className="h-3 w-3 shrink-0" />
                ) : null}
                <span className="truncate">{saveStatus.label}</span>
              </div>
            ) : null}
          </div>
          <ToolbarDivider />

          <select
            value={chapter.status}
            aria-label="Chapter status"
            onChange={(e) => onStatusChange(e.target.value as ChapterStatus)}
            className="h-7 rounded border border-[#222A36] bg-[#0B0E14] px-2 text-[11px] font-medium text-[#E6EDF3] transition-colors hover:border-[#323E52] focus:border-[#3B82F6] focus:outline-none"
          >
            {CHAPTER_STATUSES.map((st) => (
              <option key={st} value={st}>
                {CHAPTER_STATUS_LABELS[st]}
              </option>
            ))}
          </select>

          <ToolbarDivider />

          <Button variant="secondary" size="xs" onClick={onImportPages}>
            <Upload className="h-3.5 w-3.5" />
            <span>Import</span>
          </Button>

          {pageCount >= 2 ? (
            <Button variant="secondary" size="xs" onClick={onOpenMerge}>
              <Layers className="h-3.5 w-3.5" />
              <span>Merge</span>
            </Button>
          ) : null}

          {pageCount > 0 ? (
            <Button variant="secondary" size="xs" onClick={onOpenExport}>
              <Download className="h-3.5 w-3.5" />
              <span>Export</span>
            </Button>
          ) : null}

          <Button
            variant="ghost"
            size="xs"
            onClick={onOpenStorageCleanup}
            title="Storage Cleanup"
          >
            <HardDrive className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Storage</span>
          </Button>

          <Button variant="ghost" size="xs" onClick={onOpenEditChapter} title="Edit Chapter">
            <Pencil className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Edit</span>
          </Button>
        </div>
      </div>

      {/* Row 2: Unified 6-section navigation strip */}
      <nav
        role="tablist"
        aria-label="Chapter workspace sections"
        className="flex h-9 items-center gap-1 overflow-x-auto border-t border-[#1A202B] bg-[#0F131A] px-3.5"
      >
        {WORKSPACE_SECTIONS.map((section) => {
          const Icon = section.icon;
          const isActive = workspaceMode === section.id;
          return (
            <button
              key={section.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              onClick={() => onSelectMode(section.id)}
              className={`relative inline-flex h-full shrink-0 items-center gap-1.5 border-b-2 px-2.5 text-xs font-medium whitespace-nowrap transition-colors duration-150 ${
                isActive
                  ? 'border-[#3B82F6] text-[#E6EDF3]'
                  : 'border-transparent text-[#8B97A8] hover:text-[#E6EDF3]'
              }`}
            >
              <Icon
                className={`h-3.5 w-3.5 shrink-0 ${isActive ? 'text-[#60A5FA]' : 'text-[#6C7787]'}`}
              />
              <span>{section.label}</span>
            </button>
          );
        })}
      </nav>
    </header>
  );
}
