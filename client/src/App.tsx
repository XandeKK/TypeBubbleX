import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  CreateProjectInput,
  ProjectDetail,
  ProjectSummary,
  UpdateProjectInput,
} from '../../shared/types/project.ts';
import type {
  ApplicationSettingsMap,
  CollectionViewMode,
  WorkManagerViewMode,
} from '../../shared/types/storage.ts';
import {
  normalizeCollectionViewMode,
  readCachedCollectionViewMode,
  writeCachedCollectionViewMode,
} from '../../shared/utils/collectionViewMode.ts';
import {
  buildReturnContextLabel,
  isSecondarySection,
  parseHashToNavigationLocation,
  serializeNavigationLocationToHash,
  type ChapterWorkspaceMode,
  type NavigationLocation,
  type ProjectTab,
  type WorkspaceSection,
} from '../../shared/utils/navigationState.ts';
import { FontManagerView } from './components/fonts/FontManagerView.tsx';
import { AppShell } from './components/layout/AppShell.tsx';
import { CreateProjectModal } from './components/projects/CreateProjectModal.tsx';
import { EditProjectModal } from './components/projects/EditProjectModal.tsx';
import { ProjectListView } from './components/projects/ProjectListView.tsx';
import { ProjectWorkspaceView } from './components/projects/ProjectWorkspaceView.tsx';
import { SettingsView } from './components/system/SettingsView.tsx';
import { StorageBackupsView } from './components/system/StorageBackupsView.tsx';
import { ConfirmDialog } from './components/ui/ConfirmDialog.tsx';
import { ErrorBoundary } from './components/ui/ErrorBoundary.tsx';
import { FloatingNotificationViewport } from './components/ui/FloatingNotificationViewport.tsx';
import { fontRegistry } from './editor/FontRegistry.ts';
import { dataService } from './services/httpDataService.ts';

function readCachedViewMode(): WorkManagerViewMode {
  return readCachedCollectionViewMode('work_manager');
}

function writeCachedViewMode(mode: WorkManagerViewMode): void {
  writeCachedCollectionViewMode('work_manager', mode);
}

export default function App() {
  const initialRoute = useMemo(
    () => parseHashToNavigationLocation(window.location.hash),
    []
  );

  const [activeSection, setActiveSection] = useState<WorkspaceSection>(initialRoute.section);
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [projectsLoading, setProjectsLoading] = useState(true);
  const [projectsError, setProjectsError] = useState<string | null>(null);

  const [activeProject, setActiveProject] = useState<ProjectDetail | null>(null);
  const [activeProjectTab, setActiveProjectTab] = useState<ProjectTab>(initialRoute.projectTab);
  const [activeChapterId, setActiveChapterId] = useState<string | null>(initialRoute.chapterId);
  const [activeChapterMode, setActiveChapterMode] = useState<ChapterWorkspaceMode>(
    initialRoute.chapterMode
  );
  const [activePageId, setActivePageId] = useState<string | null>(initialRoute.pageId);

  // Lightweight navigation context captured before entering secondary screens
  const [returnContext, setReturnContext] = useState<NavigationLocation | null>(null);

  const [settings, setSettings] = useState<ApplicationSettingsMap | null>(null);
  const [workManagerViewMode, setWorkManagerViewMode] =
    useState<WorkManagerViewMode>(readCachedViewMode);
  const [chaptersViewMode, setChaptersViewMode] = useState<CollectionViewMode>(() =>
    readCachedCollectionViewMode('chapters')
  );
  const [charactersViewMode, setCharactersViewMode] = useState<CollectionViewMode>(() =>
    readCachedCollectionViewMode('characters')
  );
  const [locationsViewMode, setLocationsViewMode] = useState<CollectionViewMode>(() =>
    readCachedCollectionViewMode('locations')
  );

  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [projectToEdit, setProjectToEdit] = useState<ProjectSummary | null>(null);
  const [projectToDelete, setProjectToDelete] = useState<ProjectSummary | null>(null);
  const [deletingProject, setDeletingProject] = useState(false);

  const applyingPopStateRef = useRef(false);
  const hydratedInitialRouteRef = useRef(false);
  const activeProjectRef = useRef<ProjectDetail | null>(null);
  activeProjectRef.current = activeProject;

  const currentLocation = useMemo<NavigationLocation>(
    () => ({
      section: activeSection,
      projectId: activeProject?.id ?? null,
      projectTab: activeProjectTab,
      chapterId: activeChapterId,
      chapterMode: activeChapterMode,
      pageId: activePageId,
    }),
    [
      activeSection,
      activeProject?.id,
      activeProjectTab,
      activeChapterId,
      activeChapterMode,
      activePageId,
    ]
  );

  const syncHistoryHash = useCallback((location: NavigationLocation, replace = false) => {
    const nextHash = serializeNavigationLocationToHash(location);
    if (window.location.hash === nextHash) return;
    if (replace) {
      window.history.replaceState(null, '', nextHash);
    } else {
      window.history.pushState(null, '', nextHash);
    }
  }, []);

  const loadProjects = useCallback(async () => {
    setProjectsLoading(true);
    setProjectsError(null);
    try {
      const list = await dataService.projects.list();
      setProjects(list);
    } catch (err) {
      setProjectsError(err instanceof Error ? err.message : 'Failed to load works.');
    } finally {
      setProjectsLoading(false);
    }
  }, []);

  const loadSettings = useCallback(async () => {
    try {
      const payload = await dataService.settings.get();
      setSettings(payload.settings);
      const persistedMode = normalizeCollectionViewMode(
        payload.settings.work_manager_view_mode
      );
      const persistedChaptersMode = normalizeCollectionViewMode(
        payload.settings.chapters_view_mode
      );
      const persistedCharactersMode = normalizeCollectionViewMode(
        payload.settings.characters_view_mode
      );
      const persistedLocationsMode = normalizeCollectionViewMode(
        payload.settings.locations_view_mode
      );
      setWorkManagerViewMode(persistedMode);
      writeCachedViewMode(persistedMode);
      setChaptersViewMode(persistedChaptersMode);
      writeCachedCollectionViewMode('chapters', persistedChaptersMode);
      setCharactersViewMode(persistedCharactersMode);
      writeCachedCollectionViewMode('characters', persistedCharactersMode);
      setLocationsViewMode(persistedLocationsMode);
      writeCachedCollectionViewMode('locations', persistedLocationsMode);
    } catch {
      // Non-blocking on initial boot
    }
  }, []);

  const loadFonts = useCallback(async () => {
    try {
      const payload = await dataService.fonts.list();
      fontRegistry.syncFromLibrary(payload, dataService.getFontUrl);
    } catch {
      // Non-blocking on initial boot
    }
  }, []);

  const applyNavigationLocation = useCallback(
    async (target: NavigationLocation, options?: { syncUrl?: 'push' | 'replace' | 'none' }) => {
      const syncMode = options?.syncUrl ?? 'none';

      if (target.section === 'projects' && target.projectId) {
        const current = activeProjectRef.current;
        if (current && current.id === target.projectId) {
          setActiveSection('projects');
          setActiveProjectTab(target.projectTab);
          setActiveChapterId(target.chapterId);
          setActiveChapterMode(target.chapterMode);
          setActivePageId(target.pageId);
          if (syncMode !== 'none') syncHistoryHash(target, syncMode === 'replace');
          return;
        }

        try {
          const detail = await dataService.projects.getById(target.projectId);
          const validChapterId =
            target.chapterId && detail.chapters.some((c) => c.id === target.chapterId)
              ? target.chapterId
              : null;
          setActiveProject(detail);
          setActiveProjectTab(target.projectTab);
          setActiveChapterId(validChapterId);
          setActiveChapterMode(validChapterId ? target.chapterMode : 'pages');
          setActivePageId(validChapterId ? target.pageId : null);
          setActiveSection('projects');
          if (syncMode !== 'none') {
            syncHistoryHash(
              {
                ...target,
                chapterId: validChapterId,
                chapterMode: validChapterId ? target.chapterMode : 'pages',
                pageId: validChapterId ? target.pageId : null,
              },
              syncMode === 'replace'
            );
          }
        } catch {
          // Fallback gracefully to Work Manager if project no longer exists
          setActiveProject(null);
          setActiveChapterId(null);
          setActiveChapterMode('pages');
          setActivePageId(null);
          setActiveSection('projects');
          syncHistoryHash(
            {
              section: 'projects',
              projectId: null,
              projectTab: 'chapters',
              chapterId: null,
              chapterMode: 'pages',
              pageId: null,
            },
            true
          );
        }
        return;
      }

      if (target.section === 'projects') {
        setActiveSection('projects');
        setActiveProject(null);
        setActiveChapterId(null);
        setActiveChapterMode('pages');
        setActivePageId(null);
        if (syncMode !== 'none') syncHistoryHash(target, syncMode === 'replace');
        return;
      }

      setActiveSection(target.section);
      if (syncMode !== 'none') syncHistoryHash(target, syncMode === 'replace');
    },
    [syncHistoryHash]
  );

  useEffect(() => {
    void loadProjects();
    void loadSettings();
    void loadFonts();
  }, [loadProjects, loadSettings, loadFonts]);

  // Guard against silent unhandled promise rejections destabilizing the UI
  useEffect(() => {
    const handleUnhandledRejection = (event: PromiseRejectionEvent) => {
      console.error('[TypeBubbleX] Unhandled promise rejection:', event.reason);
    };
    window.addEventListener('unhandledrejection', handleUnhandledRejection);
    return () => window.removeEventListener('unhandledrejection', handleUnhandledRejection);
  }, []);

  // Hydrate deep-link route or normalize legacy #/dashboard -> #/works on startup
  useEffect(() => {
    if (hydratedInitialRouteRef.current) return;
    hydratedInitialRouteRef.current = true;
    const parsed = parseHashToNavigationLocation(window.location.hash);
    if (parsed.section === 'projects' && parsed.projectId) {
      void applyNavigationLocation(parsed, { syncUrl: 'replace' });
    } else {
      syncHistoryHash(parsed, true);
    }
  }, [applyNavigationLocation, syncHistoryHash]);

  // Browser Back / Forward navigation support
  useEffect(() => {
    const handlePopState = () => {
      applyingPopStateRef.current = true;
      const parsed = parseHashToNavigationLocation(window.location.hash);
      void applyNavigationLocation(parsed, { syncUrl: 'none' }).finally(() => {
        applyingPopStateRef.current = false;
      });
    };

    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [applyNavigationLocation]);

  // Keep lightweight URL hash synced whenever chapter mode or page changes while active
  useEffect(() => {
    if (applyingPopStateRef.current) return;
    if (activeSection === 'projects' && activeProject && activeChapterId) {
      syncHistoryHash(currentLocation, true);
    }
  }, [activeSection, activeProject, activeChapterId, currentLocation, syncHistoryHash]);

  const handleChangeViewMode = useCallback(async (mode: WorkManagerViewMode) => {
    setWorkManagerViewMode(mode);
    writeCachedViewMode(mode);
    try {
      const updated = await dataService.settings.update({ work_manager_view_mode: mode });
      setSettings(updated.settings);
    } catch {
      // Local state and cache already updated; next settings sync will reconcile
    }
  }, []);

  const handleChangeChaptersViewMode = useCallback(async (mode: CollectionViewMode) => {
    setChaptersViewMode(mode);
    writeCachedCollectionViewMode('chapters', mode);
    try {
      const updated = await dataService.settings.update({ chapters_view_mode: mode });
      setSettings(updated.settings);
    } catch {
      // Local state and cache already updated
    }
  }, []);

  const handleChangeCharactersViewMode = useCallback(async (mode: CollectionViewMode) => {
    setCharactersViewMode(mode);
    writeCachedCollectionViewMode('characters', mode);
    try {
      const updated = await dataService.settings.update({ characters_view_mode: mode });
      setSettings(updated.settings);
    } catch {
      // Local state and cache already updated
    }
  }, []);

  const handleChangeLocationsViewMode = useCallback(async (mode: CollectionViewMode) => {
    setLocationsViewMode(mode);
    writeCachedCollectionViewMode('locations', mode);
    try {
      const updated = await dataService.settings.update({ locations_view_mode: mode });
      setSettings(updated.settings);
    } catch {
      // Local state and cache already updated
    }
  }, []);

  const refreshActiveProject = useCallback(async () => {
    if (!activeProject) return;
    const detail = await dataService.projects.getById(activeProject.id);
    setActiveProject(detail);
    await loadProjects();
  }, [activeProject, loadProjects]);

  const handleOpenProject = async (id: string, tab: ProjectTab = 'chapters') => {
    setProjectsError(null);
    try {
      const detail = await dataService.projects.getById(id);
      const nextLoc: NavigationLocation = {
        section: 'projects',
        projectId: detail.id,
        projectTab: tab,
        chapterId: null,
        chapterMode: 'pages',
        pageId: null,
      };
      setActiveProject(detail);
      setActiveProjectTab(tab);
      setActiveChapterId(null);
      setActiveChapterMode('pages');
      setActivePageId(null);
      setActiveSection('projects');
      setReturnContext(null);
      syncHistoryHash(nextLoc);
    } catch (err) {
      setProjectsError(err instanceof Error ? err.message : 'Failed to open work.');
    }
  };

  const handleCreateProject = async (
    input: CreateProjectInput,
    coverFile?: File | null
  ) => {
    let created = await dataService.projects.create(input);
    if (coverFile) {
      created = await dataService.projects.uploadCover(created.id, coverFile);
    }
    await loadProjects();
    const nextLoc: NavigationLocation = {
      section: 'projects',
      projectId: created.id,
      projectTab: 'chapters',
      chapterId: null,
      chapterMode: 'pages',
      pageId: null,
    };
    setActiveProject(created);
    setActiveProjectTab('chapters');
    setActiveChapterId(null);
    setActiveChapterMode('pages');
    setActivePageId(null);
    setActiveSection('projects');
    setReturnContext(null);
    syncHistoryHash(nextLoc);
  };

  const handleEditProject = async (
    id: string,
    input: UpdateProjectInput,
    coverFile?: File | null
  ) => {
    let updated = await dataService.projects.update(id, input);
    if (coverFile) {
      updated = await dataService.projects.uploadCover(id, coverFile);
    }
    await loadProjects();
    if (activeProject?.id === id) {
      setActiveProject(updated);
    }
  };

  const handleDuplicateProject = async (project: ProjectSummary) => {
    setProjectsError(null);
    try {
      const duplicated = await dataService.projects.duplicate(project.id);
      await loadProjects();
      const nextLoc: NavigationLocation = {
        section: 'projects',
        projectId: duplicated.id,
        projectTab: 'chapters',
        chapterId: null,
        chapterMode: 'pages',
        pageId: null,
      };
      setActiveProject(duplicated);
      setActiveProjectTab('chapters');
      setActiveChapterId(null);
      setActiveChapterMode('pages');
      setActivePageId(null);
      setActiveSection('projects');
      setReturnContext(null);
      syncHistoryHash(nextLoc);
    } catch (err) {
      setProjectsError(err instanceof Error ? err.message : 'Failed to duplicate work.');
    }
  };

  const handleToggleArchiveProject = async (project: ProjectSummary) => {
    setProjectsError(null);
    const nextStatus = project.status === 'archived' ? 'active' : 'archived';
    try {
      const updated = await dataService.projects.update(project.id, { status: nextStatus });
      await loadProjects();
      if (activeProject?.id === project.id) {
        setActiveProject(updated);
      }
    } catch (err) {
      setProjectsError(err instanceof Error ? err.message : 'Failed to update archive status.');
    }
  };

  const handleConfirmDeleteProject = async () => {
    if (!projectToDelete) return;
    setDeletingProject(true);
    try {
      await dataService.projects.delete(projectToDelete.id);
      if (activeProject?.id === projectToDelete.id) {
        setActiveProject(null);
        setActiveChapterId(null);
        setActiveChapterMode('pages');
        setActivePageId(null);
        setReturnContext(null);
        syncHistoryHash(
          {
            section: 'projects',
            projectId: null,
            projectTab: 'chapters',
            chapterId: null,
            chapterMode: 'pages',
            pageId: null,
          },
          true
        );
      }
      setProjectToDelete(null);
      await loadProjects();
    } catch (err) {
      setProjectsError(err instanceof Error ? err.message : 'Failed to delete work.');
    } finally {
      setDeletingProject(false);
    }
  };

  const handleDatabaseRestored = async () => {
    setActiveProject(null);
    setActiveChapterId(null);
    setActiveChapterMode('pages');
    setActivePageId(null);
    setReturnContext(null);
    await Promise.all([loadProjects(), loadSettings(), loadFonts()]);
  };

  const navigateToSecondarySection = useCallback(
    (section: Exclude<WorkspaceSection, 'projects'>) => {
      // Preserve the primary workspace context only when entering secondary screens from projects
      if (activeSection === 'projects') {
        setReturnContext(currentLocation);
      } else if (!returnContext) {
        setReturnContext({
          section: 'projects',
          projectId: activeProject?.id ?? null,
          projectTab: activeProjectTab,
          chapterId: activeChapterId,
          chapterMode: activeChapterMode,
          pageId: activePageId,
        });
      }
      setActiveSection(section);
      syncHistoryHash({
        section,
        projectId: null,
        projectTab: 'chapters',
        chapterId: null,
        chapterMode: 'pages',
        pageId: null,
      });
    },
    [
      activeSection,
      currentLocation,
      returnContext,
      activeProject?.id,
      activeProjectTab,
      activeChapterId,
      activeChapterMode,
      activePageId,
      syncHistoryHash,
    ]
  );

  const handleNavigateProjectsRoot = useCallback(() => {
    setActiveSection('projects');
    setActiveProject(null);
    setActiveChapterId(null);
    setActiveChapterMode('pages');
    setActivePageId(null);
    setReturnContext(null);
    syncHistoryHash({
      section: 'projects',
      projectId: null,
      projectTab: 'chapters',
      chapterId: null,
      chapterMode: 'pages',
      pageId: null,
    });
  }, [syncHistoryHash]);

  const handleSelectSection = useCallback(
    (section: WorkspaceSection) => {
      if (section === 'projects') {
        handleNavigateProjectsRoot();
        return;
      }
      navigateToSecondarySection(section);
    },
    [handleNavigateProjectsRoot, navigateToSecondarySection]
  );

  const handleReturnToPreviousWorkspace = useCallback(() => {
    const target: NavigationLocation = returnContext ?? {
      section: 'projects',
      projectId: activeProject?.id ?? null,
      projectTab: activeProjectTab,
      chapterId: activeChapterId,
      chapterMode: activeChapterMode,
      pageId: activePageId,
    };
    setReturnContext(null);
    void applyNavigationLocation(target, { syncUrl: 'push' });
  }, [
    returnContext,
    activeProject?.id,
    activeProjectTab,
    activeChapterId,
    activeChapterMode,
    activePageId,
    applyNavigationLocation,
  ]);

  const handleResumeActiveChapter = useCallback(() => {
    if (!activeProject || !activeChapterId) return;
    setReturnContext(null);
    setActiveSection('projects');
    syncHistoryHash({
      section: 'projects',
      projectId: activeProject.id,
      projectTab: activeProjectTab,
      chapterId: activeChapterId,
      chapterMode: activeChapterMode,
      pageId: activePageId,
    });
  }, [
    activeProject,
    activeProjectTab,
    activeChapterId,
    activeChapterMode,
    activePageId,
    syncHistoryHash,
  ]);

  const handleChapterNavigationChange = useCallback(
    (state: { mode: ChapterWorkspaceMode; pageId: string | null }) => {
      setActiveChapterMode((prev) => (prev === state.mode ? prev : state.mode));
      setActivePageId((prev) => (prev === state.pageId ? prev : state.pageId));
    },
    []
  );

  const handleSettingsUpdated = useCallback((next: ApplicationSettingsMap) => {
    setSettings(next);
    if (next.work_manager_view_mode) {
      setWorkManagerViewMode(next.work_manager_view_mode);
      writeCachedViewMode(next.work_manager_view_mode);
    }
    if (next.chapters_view_mode) {
      setChaptersViewMode(next.chapters_view_mode);
      writeCachedCollectionViewMode('chapters', next.chapters_view_mode);
    }
    if (next.characters_view_mode) {
      setCharactersViewMode(next.characters_view_mode);
      writeCachedCollectionViewMode('characters', next.characters_view_mode);
    }
    if (next.locations_view_mode) {
      setLocationsViewMode(next.locations_view_mode);
      writeCachedCollectionViewMode('locations', next.locations_view_mode);
    }
  }, []);

  const returnLabel = useMemo(() => {
    if (!isSecondarySection(activeSection)) return null;
    const context = returnContext;
    if (!context) {
      return activeProject
        ? buildReturnContextLabel(
            {
              section: 'projects',
              projectId: activeProject.id,
              projectTab: activeProjectTab,
              chapterId: activeChapterId,
              chapterMode: activeChapterMode,
              pageId: activePageId,
            },
            {
              projectTitle: activeProject.title,
              chapterNumber: activeChapterId
                ? activeProject.chapters.find((c) => c.id === activeChapterId)?.chapter_number ??
                  null
                : null,
            }
          )
        : 'Back to Work Manager';
    }

    const matchedProject =
      activeProject && activeProject.id === context.projectId
        ? activeProject
        : projects.find((p) => p.id === context.projectId) ?? null;
    const matchedChapterNumber =
      activeProject && activeProject.id === context.projectId && context.chapterId
        ? activeProject.chapters.find((c) => c.id === context.chapterId)?.chapter_number ?? null
        : null;

    return buildReturnContextLabel(context, {
      projectTitle: matchedProject?.title ?? null,
      chapterNumber: matchedChapterNumber,
    });
  }, [
    activeSection,
    returnContext,
    activeProject,
    activeProjectTab,
    activeChapterId,
    activeChapterMode,
    activePageId,
    projects,
  ]);

  return (
    <AppShell
      activeSection={activeSection}
      activeProject={activeProject}
      activeProjectTab={activeProjectTab}
      activeChapterId={activeChapterId}
      returnLabel={returnLabel}
      onReturnToPreviousWorkspace={handleReturnToPreviousWorkspace}
      onSelectSection={handleSelectSection}
      onSelectProjectTab={(tab) => {
        if (!activeProject) return;
        setReturnContext(null);
        setActiveSection('projects');
        setActiveProjectTab(tab);
        setActiveChapterId(null);
        setActiveChapterMode('pages');
        setActivePageId(null);
        syncHistoryHash({
          section: 'projects',
          projectId: activeProject.id,
          projectTab: tab,
          chapterId: null,
          chapterMode: 'pages',
          pageId: null,
        });
      }}
      onResumeActiveChapter={handleResumeActiveChapter}
      onNavigateProjectsRoot={handleNavigateProjectsRoot}
      onNavigateProjectRoot={() => {
        if (!activeProject) return;
        setReturnContext(null);
        setActiveSection('projects');
        setActiveChapterId(null);
        setActiveChapterMode('pages');
        setActivePageId(null);
        syncHistoryHash({
          section: 'projects',
          projectId: activeProject.id,
          projectTab: activeProjectTab,
          chapterId: null,
          chapterMode: 'pages',
          pageId: null,
        });
      }}
      onCreateProject={() => setCreateModalOpen(true)}
    >
      {/* Keep the active work/chapter workspace mounted while viewing secondary screens
          (Settings, Font Manager, Storage) so editors preserve unsaved state, canvas zoom/pan,
          active tab, and selected page without reinitialization. */}
      {activeProject ? (
        <div
          className={
            activeSection === 'projects'
              ? activeChapterId
                ? 'flex h-full min-h-0 flex-1 flex-col overflow-hidden'
                : 'block'
              : 'hidden'
          }
          aria-hidden={activeSection !== 'projects'}
        >
          <ErrorBoundary key={`proj-eb-${activeProject.id}`} sectionLabel="Project Workspace">
            <ProjectWorkspaceView
              key={activeProject.id}
              project={activeProject}
              activeTab={activeProjectTab}
              activeChapterId={activeChapterId}
              initialChapterMode={activeChapterMode}
              initialPageId={activePageId}
              onChapterNavigationChange={handleChapterNavigationChange}
              onChangeTab={(tab) => {
                setActiveProjectTab(tab);
                setActiveChapterId(null);
                setActiveChapterMode('pages');
                setActivePageId(null);
                syncHistoryHash({
                  section: 'projects',
                  projectId: activeProject.id,
                  projectTab: tab,
                  chapterId: null,
                  chapterMode: 'pages',
                  pageId: null,
                });
              }}
              onOpenChapter={(chapterId) => {
                setActiveChapterId(chapterId);
                setActiveChapterMode('pages');
                setActivePageId(null);
                syncHistoryHash({
                  section: 'projects',
                  projectId: activeProject.id,
                  projectTab: activeProjectTab,
                  chapterId,
                  chapterMode: 'pages',
                  pageId: null,
                });
              }}
              onBack={handleNavigateProjectsRoot}
              onEditProject={() => setProjectToEdit(activeProject)}
              onDuplicateProject={() => void handleDuplicateProject(activeProject)}
              onToggleArchiveProject={() => void handleToggleArchiveProject(activeProject)}
              onDeleteProject={() => setProjectToDelete(activeProject)}
              chaptersViewMode={chaptersViewMode}
              charactersViewMode={charactersViewMode}
              locationsViewMode={locationsViewMode}
              onChangeChaptersViewMode={(mode) => void handleChangeChaptersViewMode(mode)}
              onChangeCharactersViewMode={(mode) => void handleChangeCharactersViewMode(mode)}
              onChangeLocationsViewMode={(mode) => void handleChangeLocationsViewMode(mode)}
              onRefreshProject={refreshActiveProject}
              onOpenAiSettings={() => navigateToSecondarySection('settings')}
            />
          </ErrorBoundary>
        </div>
      ) : null}

      {activeSection === 'projects' && !activeProject ? (
        <ErrorBoundary key="works-list-eb" sectionLabel="Work Manager">
          <ProjectListView
            projects={projects}
            loading={projectsLoading}
            error={projectsError}
            viewMode={workManagerViewMode}
            onChangeViewMode={(mode) => void handleChangeViewMode(mode)}
            onRetry={() => void loadProjects()}
            onCreateProject={() => setCreateModalOpen(true)}
            onOpenProject={(id) => void handleOpenProject(id)}
            onEditProject={(project) => setProjectToEdit(project)}
            onDuplicateProject={(project) => void handleDuplicateProject(project)}
            onToggleArchiveProject={(project) => void handleToggleArchiveProject(project)}
            onDeleteProject={(project) => setProjectToDelete(project)}
          />
        </ErrorBoundary>
      ) : null}

      {activeSection === 'fonts' ? (
        <ErrorBoundary key="fonts-eb" sectionLabel="Font Manager">
          <FontManagerView />
        </ErrorBoundary>
      ) : null}
      {activeSection === 'storage' ? (
        <ErrorBoundary key="storage-eb" sectionLabel="Storage & Backups">
          <StorageBackupsView onDatabaseRestored={handleDatabaseRestored} />
        </ErrorBoundary>
      ) : null}
      {activeSection === 'settings' ? (
        <ErrorBoundary key="settings-eb" sectionLabel="Settings">
          <SettingsView settings={settings} onSettingsUpdated={handleSettingsUpdated} />
        </ErrorBoundary>
      ) : null}

      <CreateProjectModal
        open={createModalOpen}
        onClose={() => setCreateModalOpen(false)}
        onSubmit={handleCreateProject}
        defaults={settings}
      />

      <EditProjectModal
        open={Boolean(projectToEdit)}
        project={projectToEdit}
        onClose={() => setProjectToEdit(null)}
        onSubmit={handleEditProject}
      />

      <ConfirmDialog
        open={Boolean(projectToDelete)}
        onClose={() => setProjectToDelete(null)}
        onConfirm={handleConfirmDeleteProject}
        title="Delete Work"
        message={
          projectToDelete
            ? `Permanently delete "${projectToDelete.title}"? This removes the SQLite project record, its chapters, characters, locations, glossary entries, and all stored files.`
            : ''
        }
        confirmLabel="Delete Work"
        destructive
        busy={deletingProject}
      />

      <FloatingNotificationViewport />
    </AppShell>
  );
}
