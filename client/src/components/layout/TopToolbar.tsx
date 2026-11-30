import { ArrowLeft, ChevronRight, Menu, PanelLeftClose, PanelLeftOpen, Plus } from 'lucide-react';
import type { ProjectDetail } from '../../../../shared/types/project.ts';
import { isSecondarySection, type WorkspaceSection } from '../../../../shared/utils/navigationState.ts';
import { Button } from '../ui/Button.tsx';

interface TopToolbarProps {
  activeSection: WorkspaceSection;
  activeProject: ProjectDetail | null;
  activeChapterId: string | null;
  returnLabel: string | null;
  onReturnToPreviousWorkspace?: () => void;
  onNavigateProjectsRoot: () => void;
  onNavigateProjectRoot: () => void;
  onCreateProject: () => void;
  onOpenMobileSidebar: () => void;
  desktopSidebarCollapsed?: boolean;
  onToggleDesktopSidebar?: () => void;
}

const SECTION_TITLES: Record<WorkspaceSection, string> = {
  projects: 'Work Manager',
  fonts: 'Font Manager',
  storage: 'Storage & Backups',
  settings: 'Settings',
};

export function TopToolbar({
  activeSection,
  activeProject,
  activeChapterId,
  returnLabel,
  onReturnToPreviousWorkspace,
  onNavigateProjectsRoot,
  onNavigateProjectRoot,
  onCreateProject,
  onOpenMobileSidebar,
  desktopSidebarCollapsed = false,
  onToggleDesktopSidebar,
}: TopToolbarProps) {
  const activeChapter =
    activeProject && activeChapterId
      ? activeProject.chapters.find((c) => c.id === activeChapterId) ?? null
      : null;

  const showReturnButton =
    isSecondarySection(activeSection) && Boolean(returnLabel) && Boolean(onReturnToPreviousWorkspace);

  return (
    <header className="flex h-14 shrink-0 items-center justify-between gap-4 border-b border-[#222A36] bg-[#12161D] px-4 lg:px-5">
      <div className="flex min-w-0 items-center gap-2.5">
        <button
          type="button"
          onClick={onOpenMobileSidebar}
          aria-label="Open navigation menu"
          className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-[#9AA5B4] hover:bg-[#1D2430] hover:text-[#E6EDF3] lg:hidden"
        >
          <Menu className="h-4 w-4" />
        </button>

        {onToggleDesktopSidebar ? (
          <button
            type="button"
            onClick={onToggleDesktopSidebar}
            title={desktopSidebarCollapsed ? 'Show navigation sidebar' : 'Collapse navigation sidebar'}
            aria-label={desktopSidebarCollapsed ? 'Show navigation sidebar' : 'Collapse navigation sidebar'}
            className="hidden h-8 w-8 shrink-0 items-center justify-center rounded-md text-[#9AA5B4] transition-colors hover:bg-[#1D2430] hover:text-[#E6EDF3] lg:inline-flex"
          >
            {desktopSidebarCollapsed ? (
              <PanelLeftOpen className="h-4 w-4" />
            ) : (
              <PanelLeftClose className="h-4 w-4" />
            )}
          </button>
        ) : null}

        {showReturnButton ? (
          <Button
            variant="secondary"
            size="sm"
            onClick={onReturnToPreviousWorkspace}
            className="max-w-[260px] shrink-0"
            title={returnLabel ?? 'Return to previous workspace'}
          >
            <ArrowLeft className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">{returnLabel}</span>
          </Button>
        ) : null}

        <nav className="flex min-w-0 items-center gap-1.5 text-sm" aria-label="Breadcrumb">
          {activeSection === 'projects' && activeProject ? (
            <>
              <button
                type="button"
                onClick={onNavigateProjectsRoot}
                className="text-[#9AA5B4] transition-colors hover:text-[#E6EDF3] whitespace-nowrap shrink-0"
              >
                Work Manager
              </button>
              <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[#6C7787]" aria-hidden="true" />
              {activeChapter ? (
                <>
                  <button
                    type="button"
                    onClick={onNavigateProjectRoot}
                    className="truncate text-[#9AA5B4] transition-colors hover:text-[#E6EDF3] max-w-[200px]"
                  >
                    {activeProject.title}
                  </button>
                  <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[#6C7787]" aria-hidden="true" />
                  <span className="truncate font-medium font-mono-tabular text-[#E6EDF3] max-w-[220px]">
                    Ch. {activeChapter.chapter_number}
                  </span>
                </>
              ) : (
                <span className="truncate font-medium text-[#E6EDF3] max-w-[280px] sm:max-w-[420px]">
                  {activeProject.title}
                </span>
              )}
            </>
          ) : (
            <span className="font-medium text-[#E6EDF3] whitespace-nowrap shrink-0">
              {SECTION_TITLES[activeSection]}
            </span>
          )}
        </nav>
      </div>

      <div className="flex items-center gap-3 shrink-0">
        <Button variant="primary" size="sm" onClick={onCreateProject}>
          <Plus className="h-4 w-4" />
          <span>New Work</span>
        </Button>
      </div>
    </header>
  );
}
