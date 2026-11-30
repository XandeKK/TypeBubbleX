import {
  BookOpen,
  FileText,
  FolderKanban,
  HardDrive,
  MapPin,
  Settings,
  Type,
  Users,
  X,
} from 'lucide-react';
import type { ProjectDetail } from '../../../../shared/types/project.ts';
import type { ProjectTab, WorkspaceSection } from '../../../../shared/utils/navigationState.ts';

export type { WorkspaceSection };

interface SidebarProps {
  activeSection: WorkspaceSection;
  activeProject: ProjectDetail | null;
  activeProjectTab: ProjectTab;
  activeChapterId: string | null;
  onSelectSection: (section: WorkspaceSection) => void;
  onSelectProjectTab: (tab: ProjectTab) => void;
  onResumeActiveChapter: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  desktopCollapsed?: boolean;
}

interface NavItem {
  id: WorkspaceSection;
  label: string;
  icon: typeof FolderKanban;
}

const NAV_ITEMS: NavItem[] = [
  { id: 'projects', label: 'Work Manager', icon: FolderKanban },
  { id: 'fonts', label: 'Font Manager', icon: Type },
  { id: 'storage', label: 'Storage & Backups', icon: HardDrive },
  { id: 'settings', label: 'Settings', icon: Settings },
];

export function Sidebar({
  activeSection,
  activeProject,
  activeProjectTab,
  activeChapterId,
  onSelectSection,
  onSelectProjectTab,
  onResumeActiveChapter,
  mobileOpen,
  onCloseMobile,
  desktopCollapsed = false,
}: SidebarProps) {
  const handleSectionClick = (section: WorkspaceSection) => {
    onSelectSection(section);
    onCloseMobile();
  };

  const activeChapter =
    activeProject && activeChapterId
      ? activeProject.chapters.find((chapter) => chapter.id === activeChapterId) ?? null
      : null;

  const sidebarBody = (
    <div className="flex h-full w-60 flex-col border-r border-[#222A36] bg-[#12161D]">
      <div className="flex h-14 items-center justify-between border-b border-[#222A36] px-4">
        <button
          type="button"
          onClick={() => handleSectionClick('projects')}
          className="font-display text-base font-semibold tracking-tight text-[#E6EDF3] whitespace-nowrap shrink-0 transition-colors hover:text-[#3B82F6]"
        >
          TypeBubbleX
        </button>
        <button
          type="button"
          onClick={onCloseMobile}
          aria-label="Close navigation"
          className="inline-flex h-8 w-8 items-center justify-center rounded-md text-[#9AA5B4] hover:bg-[#1D2430] hover:text-[#E6EDF3] lg:hidden"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <nav className="flex-1 space-y-6 overflow-y-auto px-3 py-4" aria-label="Primary navigation">
        <div className="space-y-1">
          <div className="px-2 pb-1.5 text-xs font-medium text-[#6C7787]">Workspace</div>
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const highlighted =
              item.id === 'projects'
                ? activeSection === 'projects' && !activeProject
                : activeSection === item.id;

            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleSectionClick(item.id)}
                className={`flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left text-sm font-medium whitespace-nowrap transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-[#3B82F6] ${
                  highlighted
                    ? 'bg-[#1D2430] text-[#E6EDF3]'
                    : 'text-[#9AA5B4] hover:bg-[#171C25] hover:text-[#E6EDF3]'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </div>

        {activeProject ? (
          <div className="space-y-1 border-t border-[#222A36] pt-4">
            <div className="truncate px-2 pb-1.5 text-xs font-medium text-[#6C7787]">
              {activeProject.title}
            </div>
            {activeChapter ? (
              <button
                type="button"
                onClick={() => {
                  onResumeActiveChapter();
                  onCloseMobile();
                }}
                className={`flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left text-sm font-medium whitespace-nowrap transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-[#3B82F6] ${
                  activeSection === 'projects'
                    ? 'bg-[#1D2430] text-[#E6EDF3]'
                    : 'text-[#93C5FD] hover:bg-[#171C25] hover:text-[#E6EDF3]'
                }`}
              >
                <FileText className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate font-mono-tabular">
                  Ch. {activeChapter.chapter_number} Workspace
                </span>
              </button>
            ) : null}
            {(
              [
                { id: 'chapters', label: 'Chapters', icon: FolderKanban },
                { id: 'characters', label: 'Characters', icon: Users },
                { id: 'locations', label: 'Locations', icon: MapPin },
                { id: 'glossary', label: 'Glossary', icon: BookOpen },
              ] as const
            ).map((sub) => {
              const SubIcon = sub.icon;
              const isCurrent =
                activeSection === 'projects' && !activeChapter && activeProjectTab === sub.id;
              return (
                <button
                  key={sub.id}
                  type="button"
                  onClick={() => {
                    onSelectProjectTab(sub.id);
                    onCloseMobile();
                  }}
                  className={`flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left text-sm font-medium whitespace-nowrap transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-[#3B82F6] ${
                    isCurrent
                      ? 'bg-[#1D2430] text-[#E6EDF3]'
                      : 'text-[#9AA5B4] hover:bg-[#171C25] hover:text-[#E6EDF3]'
                  }`}
                >
                  <SubIcon className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">{sub.label}</span>
                </button>
              );
            })}
          </div>
        ) : null}
      </nav>
    </div>
  );

  return (
    <>
      {!desktopCollapsed ? (
        <aside className="hidden h-full shrink-0 lg:block">{sidebarBody}</aside>
      ) : null}

      {mobileOpen ? (
        <div className="fixed inset-0 z-40 flex lg:hidden">
          <div
            className="fixed inset-0 bg-black/60"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <aside className="relative z-50 h-full">{sidebarBody}</aside>
        </div>
      ) : null}
    </>
  );
}
