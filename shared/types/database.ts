import type {
  AssetType,
  ChapterStatus,
  PageStatus,
  ProjectFormat,
  ProjectStatus,
  ReadingDirection,
} from '../constants/domain.ts';

export interface ProjectEntity {
  id: string;
  title: string;
  slug: string;
  description: string;
  author: string;
  genre: string;
  format: ProjectFormat;
  source_language: string;
  target_language: string;
  reading_direction: ReadingDirection;
  status: ProjectStatus;
  storage_path: string;
  cover_asset_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface ChapterEntity {
  id: string;
  project_id: string;
  chapter_number: number;
  title: string;
  description: string;
  cover_asset_id: string | null;
  sort_order: number;
  status: ChapterStatus;
  notes: string;
  created_at: string;
  updated_at: string;
}

export interface CharacterEntity {
  id: string;
  project_id: string;
  name: string;
  original_name: string;
  aliases: string;
  gender: string;
  pronouns: string;
  role: string;
  description: string;
  speech_style: string;
  translation_preferences: string;
  notes: string;
  reference_asset_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface LocationEntity {
  id: string;
  project_id: string;
  name: string;
  original_name: string;
  alternative_names: string;
  description: string;
  translation_rules: string;
  notes: string;
  reference_asset_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface GlossaryCategoryEntity {
  id: string;
  project_id: string;
  name: string;
  created_at: string;
}

export interface GlossaryEntryEntity {
  id: string;
  project_id: string;
  source_term: string;
  translated_term: string;
  alternative_translations: string;
  definition: string;
  context: string;
  category: string;
  notes: string;
  reference_chapter_id: string | null;
  case_sensitive: number;
  created_at: string;
  updated_at: string;
}

export interface PageEntity {
  id: string;
  chapter_id: string;
  page_number: number;
  original_asset_id: string | null;
  edited_asset_id: string | null;
  width: number | null;
  height: number | null;
  status: PageStatus;
  created_at: string;
  updated_at: string;
}

export interface TranslationEntity {
  id: string;
  page_id: string;
  region_index: number;
  source_text: string;
  translated_text: string;
  speaker_character_id: string | null;
  font_family: string | null;
  font_size: number | null;
  position_json: string;
  notes: string;
  created_at: string;
  updated_at: string;
}

export interface ApplicationSettingEntity {
  key: string;
  value: string;
  value_type: 'string' | 'number' | 'boolean' | 'json';
  description: string;
  updated_at: string;
}

export interface ProjectAssetEntity {
  id: string;
  project_id: string | null;
  chapter_id: string | null;
  asset_type: AssetType;
  file_name: string;
  relative_path: string;
  mime_type: string;
  size_bytes: number;
  checksum_sha256: string | null;
  metadata_json: string;
  created_at: string;
}
