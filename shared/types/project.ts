import type {
  ChapterStatus,
  PageStatus,
  ProjectFormat,
  ProjectStatus,
  ReadingDirection,
} from '../constants/domain.ts';
import type {
  ChapterEntity,
  CharacterEntity,
  GlossaryCategoryEntity,
  GlossaryEntryEntity,
  LocationEntity,
  PageEntity,
  ProjectAssetEntity,
  ProjectEntity,
  TranslationEntity,
} from './database.ts';
import type { PageCleaningSummary } from './phase7a.ts';

export interface ProjectSummary extends ProjectEntity {
  chapter_count: number;
  completed_chapter_count: number;
  page_count: number;
  character_count: number;
  location_count: number;
  glossary_count: number;
  asset_count: number;
}

export interface ChapterSummary extends ChapterEntity {
  page_count: number;
  translated_page_count: number;
  edited_page_count: number;
  preview_asset_id?: string | null;
}

export interface ProjectDirectoryInfo {
  root: string;
  originalPages: string;
  editedPages: string;
  referenceImages: string;
  exports: string;
  fonts: string;
}

export interface ProjectDetail extends ProjectSummary {
  chapters: ChapterSummary[];
  directories: ProjectDirectoryInfo;
}

export interface CreateProjectInput {
  title: string;
  description?: string;
  author?: string;
  genre?: string;
  format: ProjectFormat;
  source_language: string;
  target_language: string;
  reading_direction: ReadingDirection;
}

export interface UpdateProjectInput {
  title?: string;
  description?: string;
  author?: string;
  genre?: string;
  format?: ProjectFormat;
  source_language?: string;
  target_language?: string;
  reading_direction?: ReadingDirection;
  status?: ProjectStatus;
  cover_asset_id?: string | null;
}

export interface CreateChapterInput {
  chapter_number: number;
  title: string;
  description?: string;
  status?: ChapterStatus;
  notes?: string;
}

export interface UpdateChapterInput {
  chapter_number?: number;
  title?: string;
  description?: string;
  status?: ChapterStatus;
  notes?: string;
  cover_asset_id?: string | null;
  sort_order?: number;
}

export interface CreateCharacterInput {
  name: string;
  original_name?: string;
  aliases?: string;
  gender?: string;
  pronouns?: string;
  role?: string;
  description?: string;
  speech_style?: string;
  translation_preferences?: string;
  notes?: string;
}

export interface UpdateCharacterInput extends Partial<CreateCharacterInput> {
  reference_asset_id?: string | null;
}

export interface CreateLocationInput {
  name: string;
  original_name?: string;
  alternative_names?: string;
  description?: string;
  translation_rules?: string;
  notes?: string;
}

export interface UpdateLocationInput extends Partial<CreateLocationInput> {
  reference_asset_id?: string | null;
}

export interface CreateGlossaryInput {
  source_term: string;
  translated_term: string;
  alternative_translations?: string;
  definition?: string;
  context?: string;
  category: string;
  notes?: string;
  reference_chapter_id?: string | null;
  case_sensitive?: boolean;
}

export interface UpdateGlossaryInput extends Partial<CreateGlossaryInput> {}

export interface GlossaryDuplicateCheckResult {
  hasExactMatch: boolean;
  exactMatch: GlossaryEntryEntity | null;
  similarMatches: GlossaryEntryEntity[];
}

export interface GlossaryImportResult {
  imported: number;
  skipped: number;
  updated: number;
  errors: Array<{ row: number; reason: string }>;
}

export interface PageDetail extends PageEntity {
  original_asset: ProjectAssetEntity | null;
  edited_asset: ProjectAssetEntity | null;
  translation_count: number;
  cleaning_summary?: PageCleaningSummary;
}

export interface ChapterDetail extends ChapterSummary {
  pages: PageDetail[];
}

export interface CreateTranslationInput {
  region_index?: number;
  source_text: string;
  translated_text: string;
  speaker_character_id?: string | null;
  font_family?: string | null;
  font_size?: number | null;
  position_json?: string;
  notes?: string;
}

export interface UpdateTranslationInput extends Partial<CreateTranslationInput> {}

export interface RecentChapterItem extends ChapterSummary {
  project_title: string;
  project_format: ProjectFormat;
}

export interface DashboardSummary {
  stats: {
    totalProjects: number;
    projectsInProgress: number;
    archivedProjects: number;
    totalChapters: number;
    completedChapters: number;
    pendingTranslationsCount: number;
    pendingImageEditingCount: number;
    totalCharacters: number;
    totalLocations: number;
    totalGlossaryEntries: number;
  };
  recentProjects: ProjectSummary[];
  projectsInProgress: ProjectSummary[];
  recentChapters: RecentChapterItem[];
  completedChapters: RecentChapterItem[];
  pendingTranslationChapters: RecentChapterItem[];
  pendingEditingChapters: RecentChapterItem[];
}

export type { CharacterEntity, LocationEntity, GlossaryCategoryEntity, GlossaryEntryEntity, TranslationEntity };
