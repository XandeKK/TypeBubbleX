import { useState, type ReactNode } from 'react';
import type { ProjectDetail } from '../../../../shared/types/project.ts';
import type { ProjectTab, WorkspaceSection } from '../../../../shared/utils/navigationState.ts';
import { Sidebar } from './Sidebar.tsx';
import { TopToolbar } from './TopToolbar.tsx';

interface AppShellProps {
  activeSection: WorkspaceSection;
  activeProject: ProjectDetail | null;
  activeProjectTab: ProjectTab;
  activeChapterId: string | null;
  returnLabel: string | null;
  onReturnToPreviousWorkspace?: () => void;
  onSelectSection: (section: WorkspaceSection) => void;
  onSelectProjectTab: (tab: ProjectTab) => void;
  onResumeActiveChapter: () => void;
  onNavigateProjectsRoot: () => void;
  onNavigateProjectRoot: () => void;
  onCreateProject: () => void;
  children: ReactNode;
}

const SIDEBAR_COLLAPSED_STORAGE_KEY = 'typebubblex.desktopSidebarCollapsed';

export function AppShell({
  activeSection,
  activeProject,
  activeProjectTab,
  activeChapterId,
  returnLabel,
  onReturnToPreviousWorkspace,
  onSelectSection,
  onSelectProjectTab,
  onResumeActiveChapter,
  onNavigateProjectsRoot,
  onNavigateProjectRoot,
  onCreateProject,
  children,
}: AppShellProps) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [desktopSidebarCollapsed, setDesktopSidebarCollapsed] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(SIDEBAR_COLLAPSED_STORAGE_KEY) === 'true';
    } catch {
      return false;
    }
  });

  const handleToggleDesktopSidebar = () => {
    setDesktopSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(SIDEBAR_COLLAPSED_STORAGE_KEY, String(next));
      } catch {
        // Ignore storage errors in restricted environments
      }
      return next;
    });
  };

  const isChapterStudio = activeSection === 'projects' && Boolean(activeChapterId);

  return (
    <div className="flex h-screen w-full overflow-hidden bg-[#0B0D11] text-[#E6EDF3]">
      <Sidebar
        activeSection={activeSection}
        activeProject={activeProject}
        activeProjectTab={activeProjectTab}
        activeChapterId={activeChapterId}
        onSelectSection={onSelectSection}
        onSelectProjectTab={onSelectProjectTab}
        onResumeActiveChapter={onResumeActiveChapter}
        mobileOpen={mobileOpen}
        onCloseMobile={() => setMobileOpen(false)}
        desktopCollapsed={desktopSidebarCollapsed}
      />

      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <TopToolbar
          activeSection={activeSection}
          activeProject={activeProject}
          activeChapterId={activeChapterId}
          returnLabel={returnLabel}
          onReturnToPreviousWorkspace={onReturnToPreviousWorkspace}
          onNavigateProjectsRoot={onNavigateProjectsRoot}
          onNavigateProjectRoot={onNavigateProjectRoot}
          onCreateProject={onCreateProject}
          onOpenMobileSidebar={() => setMobileOpen(true)}
          desktopSidebarCollapsed={desktopSidebarCollapsed}
          onToggleDesktopSidebar={handleToggleDesktopSidebar}
        />

        <main
          className={
            isChapterStudio
              ? 'flex min-h-0 flex-1 flex-col overflow-hidden p-0'
              : 'flex-1 overflow-y-auto px-4 py-6 lg:px-8'
          }
        >
          {children}
        </main>
      </div>
    </div>
  );
}
