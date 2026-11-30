export type WorkspaceSection = 'projects' | 'fonts' | 'storage' | 'settings';

export type ProjectTab = 'chapters' | 'characters' | 'locations' | 'glossary' | 'info';

export type ChapterWorkspaceMode =
  | 'pages'
  | 'cleaning'
  | 'translation'
  | 'editing'
  | 'reading'
  | 'splitting';

export interface NavigationLocation {
  section: WorkspaceSection;
  projectId: string | null;
  projectTab: ProjectTab;
  chapterId: string | null;
  chapterMode: ChapterWorkspaceMode;
  pageId: string | null;
}

const VALID_PROJECT_TABS = new Set<ProjectTab>([
  'chapters',
  'characters',
  'locations',
  'glossary',
  'info',
]);

const VALID_CHAPTER_MODES = new Set<ChapterWorkspaceMode>([
  'pages',
  'cleaning',
  'translation',
  'editing',
  'reading',
  'splitting',
]);

const CHAPTER_MODE_LABELS: Record<ChapterWorkspaceMode, string> = {
  pages: 'Pages',
  cleaning: 'Cleaning',
  translation: 'Translation',
  editing: 'Typeset Editor',
  reading: 'Reader',
  splitting: 'Splitter',
};

export const DEFAULT_NAVIGATION_LOCATION: NavigationLocation = {
  section: 'projects',
  projectId: null,
  projectTab: 'chapters',
  chapterId: null,
  chapterMode: 'pages',
  pageId: null,
};

export function isSecondarySection(section: WorkspaceSection): boolean {
  return section === 'fonts' || section === 'storage' || section === 'settings';
}

export function normalizeProjectTab(value: string | null | undefined): ProjectTab {
  if (value && VALID_PROJECT_TABS.has(value as ProjectTab)) {
    return value as ProjectTab;
  }
  return 'chapters';
}

export function normalizeChapterMode(value: string | null | undefined): ChapterWorkspaceMode {
  if (value && VALID_CHAPTER_MODES.has(value as ChapterWorkspaceMode)) {
    return value as ChapterWorkspaceMode;
  }
  return 'pages';
}

export function parseHashToNavigationLocation(rawHash: string): NavigationLocation {
  const cleaned = rawHash.trim().replace(/^#/, '');
  if (!cleaned || cleaned === '/') {
    return { ...DEFAULT_NAVIGATION_LOCATION };
  }

  const [pathPart, queryPart = ''] = cleaned.split('?');
  const segments = pathPart
    .split('/')
    .map((segment) => {
      try {
        return decodeURIComponent(segment);
      } catch {
        return segment;
      }
    })
    .filter(Boolean);

  const params = new URLSearchParams(queryPart);
  const head = segments[0]?.toLowerCase() ?? '';

  // Legacy dashboard routes gracefully resolve to Work Manager
  if (!head || head === 'dashboard') {
    return { ...DEFAULT_NAVIGATION_LOCATION };
  }

  if (head === 'fonts' || head === 'storage' || head === 'settings') {
    return {
      ...DEFAULT_NAVIGATION_LOCATION,
      section: head,
    };
  }

  if (head === 'works' || head === 'projects') {
    const projectId = segments[1] ?? null;
    if (!projectId) {
      return { ...DEFAULT_NAVIGATION_LOCATION };
    }

    if (segments[2]?.toLowerCase() === 'chapters' && segments[3]) {
      return {
        section: 'projects',
        projectId,
        projectTab: 'chapters',
        chapterId: segments[3],
        chapterMode: normalizeChapterMode(params.get('mode')),
        pageId: params.get('page') || null,
      };
    }

    return {
      section: 'projects',
      projectId,
      projectTab: normalizeProjectTab(params.get('tab')),
      chapterId: null,
      chapterMode: 'pages',
      pageId: null,
    };
  }

  return { ...DEFAULT_NAVIGATION_LOCATION };
}

export function serializeNavigationLocationToHash(location: NavigationLocation): string {
  if (location.section === 'fonts') return '#/fonts';
  if (location.section === 'storage') return '#/storage';
  if (location.section === 'settings') return '#/settings';

  if (!location.projectId) {
    return '#/works';
  }

  const encodedProjectId = encodeURIComponent(location.projectId);

  if (location.chapterId) {
    const encodedChapterId = encodeURIComponent(location.chapterId);
    const params = new URLSearchParams();
    if (location.chapterMode && location.chapterMode !== 'pages') {
      params.set('mode', location.chapterMode);
    }
    if (location.pageId) {
      params.set('page', location.pageId);
    }
    const query = params.toString();
    return `#/works/${encodedProjectId}/chapters/${encodedChapterId}${query ? `?${query}` : ''}`;
  }

  if (location.projectTab && location.projectTab !== 'chapters') {
    const params = new URLSearchParams({ tab: location.projectTab });
    return `#/works/${encodedProjectId}?${params.toString()}`;
  }

  return `#/works/${encodedProjectId}`;
}

export function buildReturnContextLabel(
  location: NavigationLocation | null,
  options?: {
    projectTitle?: string | null;
    chapterNumber?: number | null;
  }
): string {
  if (!location || location.section !== 'projects') {
    return 'Back to Work Manager';
  }

  if (!location.projectId) {
    return 'Back to Work Manager';
  }

  if (location.chapterId) {
    const chapterPart =
      options?.chapterNumber !== undefined && options?.chapterNumber !== null
        ? `Ch. ${options.chapterNumber}`
        : 'Chapter';
    const modePart = CHAPTER_MODE_LABELS[location.chapterMode] ?? 'Workspace';
    return `Back to ${chapterPart} · ${modePart}`;
  }

  if (options?.projectTitle) {
    return `Back to ${options.projectTitle}`;
  }

  return 'Back to Work';
}
