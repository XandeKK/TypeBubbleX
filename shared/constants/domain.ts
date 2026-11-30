export const PROJECT_FORMATS = ['manga', 'manhwa', 'manhua', 'webtoon', 'comic'] as const;
export type ProjectFormat = (typeof PROJECT_FORMATS)[number];

export const READING_DIRECTIONS = ['rtl', 'ltr', 'vertical'] as const;
export type ReadingDirection = (typeof READING_DIRECTIONS)[number];

export const PROJECT_STATUSES = ['active', 'completed', 'archived'] as const;
export type ProjectStatus = (typeof PROJECT_STATUSES)[number];

export const CHAPTER_STATUSES = [
  'not_started',
  'translating',
  'translation_completed',
  'editing',
  'completed',
] as const;
export type ChapterStatus = (typeof CHAPTER_STATUSES)[number];

export const PAGE_STATUSES = ['pending', 'translating', 'translated', 'editing', 'completed'] as const;
export type PageStatus = (typeof PAGE_STATUSES)[number];

export const ASSET_TYPES = ['original_page', 'edited_page', 'font', 'reference_image', 'export', 'temp'] as const;
export type AssetType = (typeof ASSET_TYPES)[number];

export const DEFAULT_GLOSSARY_CATEGORIES = [
  'Skills',
  'Abilities',
  'Titles',
  'Organizations',
  'Weapons',
  'Items',
  'Techniques',
  'Special Terminology',
] as const;

export const SUPPORTED_LANGUAGES = [
  { code: 'ja', label: 'Japanese' },
  { code: 'ko', label: 'Korean' },
  { code: 'zh', label: 'Chinese' },
  { code: 'en', label: 'English' },
  { code: 'es', label: 'Spanish' },
  { code: 'fr', label: 'French' },
  { code: 'de', label: 'German' },
  { code: 'pt', label: 'Portuguese' },
] as const;

export const PROJECT_FORMAT_LABELS: Record<ProjectFormat, string> = {
  manga: 'Manga',
  manhwa: 'Manhwa',
  manhua: 'Manhua',
  webtoon: 'Webtoon',
  comic: 'Comic',
};

export const PROJECT_STATUS_LABELS: Record<ProjectStatus, string> = {
  active: 'In Progress',
  completed: 'Completed',
  archived: 'Archived',
};

export const CHAPTER_STATUS_LABELS: Record<ChapterStatus, string> = {
  not_started: 'Not Started',
  translating: 'Translating',
  translation_completed: 'Translation Completed',
  editing: 'Editing',
  completed: 'Completed',
};

export const PAGE_STATUS_LABELS: Record<PageStatus, string> = {
  pending: 'Pending',
  translating: 'Translating',
  translated: 'Translated',
  editing: 'Editing',
  completed: 'Completed',
};

export const READING_DIRECTION_LABELS: Record<ReadingDirection, string> = {
  rtl: 'Right to Left (RTL)',
  ltr: 'Left to Right (LTR)',
  vertical: 'Vertical Scroll',
};

export const TEXT_REGION_CLASSES = [
  'speech_bubble',
  'thought_bubble',
  'narration_box',
  'sfx',
  'general_text',
  'text_outside_bubble',
  'unknown_text',
] as const;
export type TextRegionClass = (typeof TEXT_REGION_CLASSES)[number];

export const TEXT_REGION_CLASS_LABELS: Record<TextRegionClass, string> = {
  speech_bubble: 'Speech Bubble',
  thought_bubble: 'Thought Bubble',
  narration_box: 'Narration / Caption Box',
  sfx: 'Sound Effect / Onomatopoeia',
  general_text: 'General Text Region',
  text_outside_bubble: 'Text Outside Bubble',
  unknown_text: 'Unknown Text Region',
};

export const TEXT_ATTRIBUTION_TYPES = [
  'character',
  'narrator',
  'internal_monologue',
  'unknown_speaker',
  'environmental_text',
  'sfx',
  'other',
] as const;
export type TextAttributionType = (typeof TEXT_ATTRIBUTION_TYPES)[number];

export const TEXT_ATTRIBUTION_LABELS: Record<TextAttributionType, string> = {
  character: 'Character',
  narrator: 'Narrator',
  internal_monologue: 'Internal Monologue',
  unknown_speaker: 'Unknown Speaker',
  environmental_text: 'Environmental Text',
  sfx: 'Sound Effect / Onomatopoeia',
  other: 'Other',
};

export const TEXT_WRITING_DIRECTIONS = [
  'auto',
  'horizontal_ltr',
  'horizontal_rtl',
  'vertical_rtl',
  'vertical_ltr',
] as const;
export type TextWritingDirection = (typeof TEXT_WRITING_DIRECTIONS)[number];

export const TEXT_WRITING_DIRECTION_LABELS: Record<TextWritingDirection, string> = {
  auto: 'Auto',
  horizontal_ltr: 'Horizontal (LTR)',
  horizontal_rtl: 'Horizontal (RTL)',
  vertical_rtl: 'Vertical (Top-to-Bottom, RTL)',
  vertical_ltr: 'Vertical (Top-to-Bottom, LTR)',
};

export const OCR_ORIENTATION_MODES = ['horizontal', 'vertical', 'free'] as const;
export type OcrOrientationMode = (typeof OCR_ORIENTATION_MODES)[number];

export const OCR_ORIENTATION_MODE_LABELS: Record<OcrOrientationMode, string> = {
  horizontal: 'Horizontal',
  vertical: 'Vertical',
  free: 'Free Rotation',
};

export const REGION_TRANSLATION_STATUSES = [
  'pending',
  'in_progress',
  'reviewed',
  'approved',
] as const;
export type RegionTranslationStatus = (typeof REGION_TRANSLATION_STATUSES)[number];

export const REGION_TRANSLATION_STATUS_LABELS: Record<RegionTranslationStatus, string> = {
  pending: 'Pending',
  in_progress: 'In Progress',
  reviewed: 'Reviewed',
  approved: 'Approved',
};

