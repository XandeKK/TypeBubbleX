import crypto from 'node:crypto';
import type Database from 'better-sqlite3';
import type { ProjectAssetEntity, ProjectEntity } from '../../shared/types/database.ts';
import type {
  CreateProjectInput,
  ProjectDetail,
  ProjectSummary,
  UpdateProjectInput,
} from '../../shared/types/project.ts';
import { withTransaction } from '../db/connection.ts';
import { AppError } from '../middleware/errorHandler.ts';
import { assetRepository } from '../repositories/assetRepository.ts';
import { chapterRepository } from '../repositories/chapterRepository.ts';
import { characterRepository } from '../repositories/characterRepository.ts';
import { glossaryRepository } from '../repositories/glossaryRepository.ts';
import { locationRepository } from '../repositories/locationRepository.ts';
import { pageRepository } from '../repositories/pageRepository.ts';
import { projectRepository } from '../repositories/projectRepository.ts';
import { assetService } from './assetService.ts';
import { editorDocumentService } from './editorDocumentService.ts';
import { fileStorageService } from './fileStorageService.ts';
import { glossaryService } from './glossaryService.ts';

function slugifyTitle(title: string): string {
  const base = title
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return base || 'project';
}

export class ProjectService {
  public listProjects(): ProjectSummary[] {
    return projectRepository.findAll();
  }

  public getProjectById(id: string): ProjectDetail {
    const project = projectRepository.findById(id);
    if (!project) {
      throw new AppError(404, 'PROJECT_NOT_FOUND', `Project with id '${id}' was not found.`);
    }

    const chapters = chapterRepository.findByProjectId(id);
    const directories = fileStorageService.getProjectDirectories(id);

    return {
      ...project,
      chapters,
      directories,
    };
  }

  public createProject(input: CreateProjectInput): ProjectDetail {
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const baseSlug = slugifyTitle(input.title);
    const slug = `${baseSlug}-${id.slice(0, 6)}`;
    const storagePath = fileStorageService.getProjectRelativeStoragePath(id);

    const entity: ProjectEntity = {
      id,
      title: input.title.trim(),
      slug,
      description: (input.description ?? '').trim(),
      author: (input.author ?? '').trim(),
      genre: (input.genre ?? '').trim(),
      format: input.format,
      source_language: input.source_language.trim(),
      target_language: input.target_language.trim(),
      reading_direction: input.reading_direction,
      status: 'active',
      storage_path: storagePath,
      cover_asset_id: null,
      created_at: now,
      updated_at: now,
    };

    const directories = fileStorageService.provisionProjectDirectories(id);

    try {
      const created = withTransaction((db) => {
        const proj = projectRepository.create(entity, db);
        glossaryService.ensureDefaultCategories(id, db);
        return proj;
      });
      return {
        ...created,
        chapters: [],
        directories,
      };
    } catch (error) {
      fileStorageService.removeProjectDirectories(id);
      throw error;
    }
  }

  public updateProject(id: string, input: UpdateProjectInput): ProjectDetail {
    const updated = withTransaction((db) => {
      const existing = projectRepository.findById(id, db);
      if (!existing) {
        return null;
      }

      const nextSlug =
        input.title && input.title.trim() !== existing.title
          ? `${slugifyTitle(input.title)}-${id.slice(0, 6)}`
          : existing.slug;

      return projectRepository.update(
        id,
        {
          ...input,
          title: input.title !== undefined ? input.title.trim() : undefined,
          description: input.description !== undefined ? input.description.trim() : undefined,
          author: input.author !== undefined ? input.author.trim() : undefined,
          genre: input.genre !== undefined ? input.genre.trim() : undefined,
          slug: nextSlug,
        },
        db
      );
    });

    if (!updated) {
      throw new AppError(404, 'PROJECT_NOT_FOUND', `Project with id '${id}' was not found.`);
    }

    return this.getProjectById(id);
  }

  public uploadCoverImage(
    id: string,
    file: { originalname: string; mimetype: string; buffer: Buffer }
  ): ProjectDetail {
    withTransaction((db) => {
      const existing = projectRepository.findById(id, db);
      if (!existing) {
        throw new AppError(404, 'PROJECT_NOT_FOUND', `Project '${id}' was not found.`);
      }

      const previousCoverId = existing.cover_asset_id;
      const asset = assetService.saveImageAsset(
        {
          projectId: id,
          assetType: 'reference_image',
          originalName: file.originalname,
          mimeType: file.mimetype,
          buffer: file.buffer,
          subFolder: 'covers',
        },
        db
      );

      projectRepository.update(id, { cover_asset_id: asset.id }, db);
      if (previousCoverId) {
        assetService.deleteAsset(previousCoverId, db);
      }
    });

    return this.getProjectById(id);
  }

  public duplicateProject(id: string, newTitle?: string): ProjectDetail {
    const source = projectRepository.findById(id);
    if (!source) {
      throw new AppError(404, 'PROJECT_NOT_FOUND', `Project '${id}' was not found.`);
    }

    const newProjectId = crypto.randomUUID();
    const now = new Date().toISOString();
    const finalTitle = (newTitle?.trim() || `${source.title} (Copy)`).slice(0, 140);
    const slug = `${slugifyTitle(finalTitle)}-${newProjectId.slice(0, 6)}`;
    const storagePath = fileStorageService.getProjectRelativeStoragePath(newProjectId);

    const directories = fileStorageService.provisionProjectDirectories(newProjectId);

    const cloneAssetIfExists = (
      sourceAssetId: string | null,
      destChapterId: string | null,
      db: Database.Database
    ): string | null => {
      if (!sourceAssetId) return null;
      const srcAsset = assetRepository.findById(sourceAssetId, db);
      if (!srcAsset) return null;
      const copied = fileStorageService.copyAssetFile(
        srcAsset.relative_path,
        newProjectId,
        srcAsset.asset_type,
        srcAsset.file_name
      );
      if (!copied) return null;

      const clonedAsset: ProjectAssetEntity = {
        id: crypto.randomUUID(),
        project_id: newProjectId,
        chapter_id: destChapterId,
        asset_type: srcAsset.asset_type,
        file_name: srcAsset.file_name,
        relative_path: copied.relativePath,
        mime_type: srcAsset.mime_type,
        size_bytes: copied.sizeBytes,
        checksum_sha256: copied.checksumSha256,
        metadata_json: srcAsset.metadata_json,
        created_at: now,
      };
      assetRepository.create(clonedAsset, db);
      return clonedAsset.id;
    };

    try {
      withTransaction((db) => {
        projectRepository.create(
          {
            id: newProjectId,
            title: finalTitle,
            slug,
            description: source.description,
            author: source.author,
            genre: source.genre,
            format: source.format,
            source_language: source.source_language,
            target_language: source.target_language,
            reading_direction: source.reading_direction,
            status: 'active',
            storage_path: storagePath,
            cover_asset_id: null,
            created_at: now,
            updated_at: now,
          },
          db
        );

        const clonedCoverId = cloneAssetIfExists(source.cover_asset_id, null, db);
        if (clonedCoverId) {
          projectRepository.update(newProjectId, { cover_asset_id: clonedCoverId }, db);
        }

        // Clone characters and track old->new IDs for translations
        const characterIdMap = new Map<string, string>();
        for (const ch of characterRepository.findByProjectId(id, db)) {
          const newCharId = crypto.randomUUID();
          characterIdMap.set(ch.id, newCharId);
          const clonedCharAsset = cloneAssetIfExists(ch.reference_asset_id, null, db);
          characterRepository.create(
            {
              ...ch,
              id: newCharId,
              project_id: newProjectId,
              reference_asset_id: clonedCharAsset,
              created_at: now,
              updated_at: now,
            },
            db
          );
        }

        // Clone locations
        for (const loc of locationRepository.findByProjectId(id, db)) {
          const clonedLocAsset = cloneAssetIfExists(loc.reference_asset_id, null, db);
          locationRepository.create(
            {
              ...loc,
              id: crypto.randomUUID(),
              project_id: newProjectId,
              reference_asset_id: clonedLocAsset,
              created_at: now,
              updated_at: now,
            },
            db
          );
        }

        // Clone glossary categories
        const categories = glossaryRepository.findCategoriesByProjectId(id, db);
        if (categories.length > 0) {
          for (const cat of categories) {
            glossaryRepository.createCategory(
              {
                id: crypto.randomUUID(),
                project_id: newProjectId,
                name: cat.name,
                created_at: now,
              },
              db
            );
          }
        } else {
          glossaryService.ensureDefaultCategories(newProjectId, db);
        }

        // Clone chapters, pages, translations, and track old->new chapter IDs for glossary
        const chapterIdMap = new Map<string, string>();
        for (const chap of chapterRepository.findByProjectId(id, db)) {
          const newChapId = crypto.randomUUID();
          chapterIdMap.set(chap.id, newChapId);
          chapterRepository.create(
            {
              id: newChapId,
              project_id: newProjectId,
              chapter_number: chap.chapter_number,
              title: chap.title,
              description: chap.description,
              cover_asset_id: null,
              sort_order: chap.sort_order,
              status: chap.status,
              notes: chap.notes,
              created_at: now,
              updated_at: now,
            },
            db
          );
          const clonedChapCover = cloneAssetIfExists(chap.cover_asset_id, newChapId, db);
          if (clonedChapCover) {
            chapterRepository.update(newChapId, { cover_asset_id: clonedChapCover }, db);
          }

          for (const page of pageRepository.findByChapterId(chap.id, db)) {
            const newPageId = crypto.randomUUID();
            const clonedOrig = cloneAssetIfExists(page.original_asset_id, newChapId, db);
            const clonedEdit = cloneAssetIfExists(page.edited_asset_id, newChapId, db);
            pageRepository.create(
              {
                id: newPageId,
                chapter_id: newChapId,
                page_number: page.page_number,
                original_asset_id: clonedOrig,
                edited_asset_id: clonedEdit,
                width: page.width,
                height: page.height,
                status: page.status,
                created_at: now,
                updated_at: now,
              },
              db
            );

            for (const tr of pageRepository.findTranslationsByPageId(page.id, db)) {
              pageRepository.createTranslation(
                {
                  ...tr,
                  id: crypto.randomUUID(),
                  page_id: newPageId,
                  speaker_character_id: tr.speaker_character_id
                    ? (characterIdMap.get(tr.speaker_character_id) ?? null)
                    : null,
                  created_at: now,
                  updated_at: now,
                },
                db
              );
            }

            const pageAssetMap = new Map<string, string>();
            if (page.original_asset_id && clonedOrig) pageAssetMap.set(page.original_asset_id, clonedOrig);
            if (page.edited_asset_id && clonedEdit) pageAssetMap.set(page.edited_asset_id, clonedEdit);
            editorDocumentService.cloneDocumentForDuplicatedPage(
              page.id,
              newProjectId,
              newChapId,
              newPageId,
              pageAssetMap,
              db
            );
          }
        }

        // Clone glossary entries
        for (const entry of glossaryRepository.findByProjectId(id, db)) {
          glossaryRepository.create(
            {
              ...entry,
              id: crypto.randomUUID(),
              project_id: newProjectId,
              reference_chapter_id: entry.reference_chapter_id
                ? (chapterIdMap.get(entry.reference_chapter_id) ?? null)
                : null,
              created_at: now,
              updated_at: now,
            },
            db
          );
        }
      });

      const detail = this.getProjectById(newProjectId);
      return {
        ...detail,
        directories,
      };
    } catch (error) {
      fileStorageService.removeProjectDirectories(newProjectId);
      throw error;
    }
  }

  public deleteProject(id: string): { deletedId: string } {
    const deleted = withTransaction((db) => {
      const existing = projectRepository.findById(id, db);
      if (!existing) {
        return false;
      }
      return projectRepository.delete(id, db);
    });

    if (!deleted) {
      throw new AppError(404, 'PROJECT_NOT_FOUND', `Project with id '${id}' was not found.`);
    }

    fileStorageService.removeProjectDirectories(id);
    return { deletedId: id };
  }
}

export const projectService = new ProjectService();
