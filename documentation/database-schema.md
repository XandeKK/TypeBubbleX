# TypeBubbleX — SQLite Database Schema (Migrations 001–004)

Driver: `better-sqlite3` (WAL journal mode, `PRAGMA foreign_keys = ON`, `busy_timeout = 5000`).

## Tables

1. **`projects`**
   - `id` (TEXT PK), `title`, `slug` (UNIQUE), `description`, `author`, `genre`, `format`, `source_language`, `target_language`, `reading_direction`, `status`, `storage_path`, `cover_asset_id`, `created_at`, `updated_at`
   - Indexes: `idx_projects_status`, `idx_projects_format`, `idx_projects_updated_at`, `idx_projects_author`, `idx_projects_title`

2. **`chapters`**
   - `id` (TEXT PK), `project_id` (FK -> `projects.id` ON DELETE CASCADE), `chapter_number`, `title`, `description`, `cover_asset_id` (FK -> `project_assets.id` ON DELETE SET NULL), `sort_order`, `status` (`not_started`, `translating`, `translation_completed`, `editing`, `completed`), `notes`, `created_at`, `updated_at`
   - Unique constraint: `(project_id, chapter_number)`
   - Indexes: `idx_chapters_project_id`, `idx_chapters_sort_order`, `idx_chapters_status`

3. **`project_assets`**
   - `id` (TEXT PK), `project_id` (FK -> `projects.id` ON DELETE CASCADE), `chapter_id` (FK -> `chapters.id` ON DELETE CASCADE), `asset_type`, `file_name`, `relative_path` (UNIQUE), `mime_type`, `size_bytes`, `checksum_sha256`, `metadata_json`, `created_at`
   - Indexes: `idx_project_assets_project_id`, `idx_project_assets_chapter_id`, `idx_project_assets_type`

4. **`characters`**
   - `id` (TEXT PK), `project_id` (FK -> `projects.id` ON DELETE CASCADE), `name`, `original_name`, `aliases`, `gender`, `pronouns`, `role`, `description`, `speech_style`, `translation_preferences`, `notes`, `reference_asset_id` (FK -> `project_assets.id` ON DELETE SET NULL), `created_at`, `updated_at`
   - Indexes: `idx_characters_project_id`, `idx_characters_name`

5. **`locations`**
   - `id` (TEXT PK), `project_id` (FK -> `projects.id` ON DELETE CASCADE), `name`, `original_name`, `alternative_names`, `description`, `translation_rules`, `notes`, `reference_asset_id` (FK -> `project_assets.id` ON DELETE SET NULL), `created_at`, `updated_at`
   - Indexes: `idx_locations_project_id`, `idx_locations_name`

6. **`glossary_categories`**
   - `id` (TEXT PK), `project_id` (FK -> `projects.id` ON DELETE CASCADE), `name`, `created_at`
   - Unique constraint: `(project_id, name)`
   - Indexes: `idx_glossary_categories_project_id`

7. **`glossary_entries`**
   - `id` (TEXT PK), `project_id` (FK -> `projects.id` ON DELETE CASCADE), `source_term`, `translated_term`, `alternative_translations`, `definition`, `context`, `category`, `notes`, `reference_chapter_id` (FK -> `chapters.id` ON DELETE SET NULL), `case_sensitive`, `created_at`, `updated_at`
   - Unique constraint: `(project_id, source_term)`
   - Indexes: `idx_glossary_project_id`, `idx_glossary_category`, `idx_glossary_reference_chapter`

8. **`pages`**
   - `id` (TEXT PK), `chapter_id` (FK -> `chapters.id` ON DELETE CASCADE), `page_number`, `original_asset_id` (FK -> `project_assets.id` ON DELETE SET NULL), `edited_asset_id` (FK -> `project_assets.id` ON DELETE SET NULL), `width`, `height`, `status`, `created_at`, `updated_at`
   - Unique constraint: `(chapter_id, page_number)`
   - Indexes: `idx_pages_chapter_id`, `idx_pages_number`

9. **`translations`**
   - `id` (TEXT PK), `page_id` (FK -> `pages.id` ON DELETE CASCADE), `region_index`, `source_text`, `translated_text`, `speaker_character_id` (FK -> `characters.id` ON DELETE SET NULL), `font_family`, `font_size`, `position_json`, `notes`, `created_at`, `updated_at`
   - Indexes: `idx_translations_page_id`, `idx_translations_speaker`

10. **`editor_documents`**
    - `id` (TEXT PK), `project_id` (FK -> `projects.id` ON DELETE CASCADE), `chapter_id` (FK -> `chapters.id` ON DELETE CASCADE), `page_id` (UNIQUE FK -> `pages.id` ON DELETE CASCADE), `version`, `width`, `height`, `document_json`, `created_at`, `updated_at`
    - Indexes: `idx_editor_documents_project_id`, `idx_editor_documents_chapter_id`, `idx_editor_documents_page_id`

11. **`application_settings`**
    - `key` (TEXT PK), `value`, `value_type`, `description`, `updated_at`

12. **`schema_migrations`**
    - `version` (INTEGER PK), `name`, `applied_at`

13. **`font_categories`**
    - `id` (TEXT PK), `name` (UNIQUE), `sort_order`, `created_at`
    - Default seeded categories: `Dialogue`, `SFX & Action`, `Narration`, `Titles & Credits`

14. **`fonts`**
    - `id` (TEXT PK), `family_name` (UNIQUE), `display_name`, `alias`, `file_name`, `relative_path` (UNIQUE), `mime_type`, `format` (`ttf`, `otf`, `woff`), `size_bytes`, `category_id` (FK -> `font_categories.id` ON DELETE SET NULL), `is_favorite` (0 | 1), `notes`, `created_at`, `updated_at`
    - Indexes: `idx_fonts_category_id`, `idx_fonts_favorite`, `idx_fonts_display_name`
