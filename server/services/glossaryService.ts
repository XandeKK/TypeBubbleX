import crypto from 'node:crypto';
import type Database from 'better-sqlite3';
import { DEFAULT_GLOSSARY_CATEGORIES } from '../../shared/constants/domain.ts';
import type { GlossaryCategoryEntity, GlossaryEntryEntity } from '../../shared/types/database.ts';
import type {
  CreateGlossaryInput,
  GlossaryDuplicateCheckResult,
  GlossaryImportResult,
  UpdateGlossaryInput,
} from '../../shared/types/project.ts';
import { withTransaction } from '../db/connection.ts';
import { AppError } from '../middleware/errorHandler.ts';
import { glossaryRepository } from '../repositories/glossaryRepository.ts';
import { projectRepository } from '../repositories/projectRepository.ts';

export class GlossaryService {
  public ensureDefaultCategories(projectId: string, db?: Database.Database): GlossaryCategoryEntity[] {
    const existing = glossaryRepository.findCategoriesByProjectId(projectId, db);
    if (existing.length > 0) {
      return existing;
    }

    const now = new Date().toISOString();
    const created: GlossaryCategoryEntity[] = [];
    for (const name of DEFAULT_GLOSSARY_CATEGORIES) {
      created.push(
        glossaryRepository.createCategory(
          {
            id: crypto.randomUUID(),
            project_id: projectId,
            name,
            created_at: now,
          },
          db
        )
      );
    }
    return created;
  }

  public listByProject(projectId: string): {
    entries: GlossaryEntryEntity[];
    categories: GlossaryCategoryEntity[];
  } {
    const project = projectRepository.findById(projectId);
    if (!project) {
      throw new AppError(404, 'PROJECT_NOT_FOUND', `Project '${projectId}' was not found.`);
    }

    const categories = this.ensureDefaultCategories(projectId);
    const entries = glossaryRepository.findByProjectId(projectId);
    return { entries, categories };
  }

  public checkDuplicates(
    projectId: string,
    sourceTerm: string,
    excludeId?: string
  ): GlossaryDuplicateCheckResult {
    const exactMatch = glossaryRepository.findBySourceTerm(projectId, sourceTerm, excludeId);
    const similarMatches = glossaryRepository
      .findSimilarTerms(projectId, sourceTerm, excludeId)
      .filter((item) => item.id !== exactMatch?.id);

    return {
      hasExactMatch: Boolean(exactMatch),
      exactMatch,
      similarMatches,
    };
  }

  public createEntry(projectId: string, input: CreateGlossaryInput): GlossaryEntryEntity {
    return withTransaction((db) => {
      const project = projectRepository.findById(projectId, db);
      if (!project) {
        throw new AppError(404, 'PROJECT_NOT_FOUND', `Project '${projectId}' was not found.`);
      }

      const trimmedTerm = input.source_term.trim();
      const duplicate = glossaryRepository.findBySourceTerm(projectId, trimmedTerm, undefined, db);
      if (duplicate) {
        throw new AppError(
          409,
          'GLOSSARY_DUPLICATE',
          `Glossary term "${trimmedTerm}" already exists in this project.`
        );
      }

      const categoryName = input.category.trim() || 'Special Terminology';
      if (!glossaryRepository.findCategoryByName(projectId, categoryName, db)) {
        glossaryRepository.createCategory(
          {
            id: crypto.randomUUID(),
            project_id: projectId,
            name: categoryName,
            created_at: new Date().toISOString(),
          },
          db
        );
      }

      const now = new Date().toISOString();
      const entity: GlossaryEntryEntity = {
        id: crypto.randomUUID(),
        project_id: projectId,
        source_term: trimmedTerm,
        translated_term: input.translated_term.trim(),
        alternative_translations: (input.alternative_translations ?? '').trim(),
        definition: (input.definition ?? '').trim(),
        context: (input.context ?? '').trim(),
        category: categoryName,
        notes: (input.notes ?? '').trim(),
        reference_chapter_id: input.reference_chapter_id ?? null,
        case_sensitive: input.case_sensitive ? 1 : 0,
        created_at: now,
        updated_at: now,
      };

      const created = glossaryRepository.create(entity, db);
      projectRepository.update(projectId, {}, db);
      return created;
    });
  }

  public updateEntry(
    projectId: string,
    entryId: string,
    input: UpdateGlossaryInput
  ): GlossaryEntryEntity {
    return withTransaction((db) => {
      const existing = glossaryRepository.findById(entryId, db);
      if (!existing || existing.project_id !== projectId) {
        throw new AppError(404, 'GLOSSARY_NOT_FOUND', `Glossary entry '${entryId}' was not found.`);
      }

      if (input.source_term !== undefined) {
        const trimmed = input.source_term.trim();
        const duplicate = glossaryRepository.findBySourceTerm(projectId, trimmed, entryId, db);
        if (duplicate) {
          throw new AppError(
            409,
            'GLOSSARY_DUPLICATE',
            `Glossary term "${trimmed}" already exists in this project.`
          );
        }
      }

      if (input.category && !glossaryRepository.findCategoryByName(projectId, input.category, db)) {
        glossaryRepository.createCategory(
          {
            id: crypto.randomUUID(),
            project_id: projectId,
            name: input.category.trim(),
            created_at: new Date().toISOString(),
          },
          db
        );
      }

      const updated = glossaryRepository.update(
        entryId,
        {
          ...input,
          source_term: input.source_term !== undefined ? input.source_term.trim() : undefined,
          translated_term:
            input.translated_term !== undefined ? input.translated_term.trim() : undefined,
          category: input.category !== undefined ? input.category.trim() : undefined,
        },
        db
      );

      if (!updated) {
        throw new AppError(404, 'GLOSSARY_NOT_FOUND', `Glossary entry '${entryId}' was not found.`);
      }
      projectRepository.update(projectId, {}, db);
      return updated;
    });
  }

  public deleteEntry(projectId: string, entryId: string): { deletedId: string } {
    return withTransaction((db) => {
      const existing = glossaryRepository.findById(entryId, db);
      if (!existing || existing.project_id !== projectId) {
        throw new AppError(404, 'GLOSSARY_NOT_FOUND', `Glossary entry '${entryId}' was not found.`);
      }
      glossaryRepository.delete(entryId, db);
      projectRepository.update(projectId, {}, db);
      return { deletedId: entryId };
    });
  }

  public createCategory(projectId: string, name: string): GlossaryCategoryEntity {
    return withTransaction((db) => {
      const project = projectRepository.findById(projectId, db);
      if (!project) {
        throw new AppError(404, 'PROJECT_NOT_FOUND', `Project '${projectId}' was not found.`);
      }
      const trimmed = name.trim();
      const existing = glossaryRepository.findCategoryByName(projectId, trimmed, db);
      if (existing) {
        throw new AppError(409, 'CATEGORY_EXISTS', `Category "${trimmed}" already exists.`);
      }
      return glossaryRepository.createCategory(
        {
          id: crypto.randomUUID(),
          project_id: projectId,
          name: trimmed,
          created_at: new Date().toISOString(),
        },
        db
      );
    });
  }

  public deleteCategory(projectId: string, categoryId: string): { deletedId: string } {
    return withTransaction((db) => {
      const deleted = glossaryRepository.deleteCategory(categoryId, projectId, db);
      if (!deleted) {
        throw new AppError(404, 'CATEGORY_NOT_FOUND', `Category '${categoryId}' was not found.`);
      }
      return { deletedId: categoryId };
    });
  }

  public importEntries(
    projectId: string,
    items: Array<Partial<CreateGlossaryInput>>,
    mode: 'skip' | 'overwrite' = 'skip'
  ): GlossaryImportResult {
    return withTransaction((db) => {
      const project = projectRepository.findById(projectId, db);
      if (!project) {
        throw new AppError(404, 'PROJECT_NOT_FOUND', `Project '${projectId}' was not found.`);
      }

      this.ensureDefaultCategories(projectId, db);

      let imported = 0;
      let skipped = 0;
      let updated = 0;
      const errors: Array<{ row: number; reason: string }> = [];

      items.forEach((raw, index) => {
        const sourceTerm = (raw.source_term ?? '').trim();
        const translatedTerm = (raw.translated_term ?? '').trim();
        if (!sourceTerm || !translatedTerm) {
          errors.push({ row: index + 1, reason: 'Missing original term or translated term.' });
          return;
        }

        const categoryName = (raw.category ?? '').trim() || 'Special Terminology';
        if (!glossaryRepository.findCategoryByName(projectId, categoryName, db)) {
          glossaryRepository.createCategory(
            {
              id: crypto.randomUUID(),
              project_id: projectId,
              name: categoryName,
              created_at: new Date().toISOString(),
            },
            db
          );
        }

        const existing = glossaryRepository.findBySourceTerm(projectId, sourceTerm, undefined, db);
        if (existing) {
          if (mode === 'overwrite') {
            glossaryRepository.update(
              existing.id,
              {
                translated_term: translatedTerm,
                alternative_translations: raw.alternative_translations ?? existing.alternative_translations,
                definition: raw.definition ?? existing.definition,
                context: raw.context ?? existing.context,
                category: categoryName,
                notes: raw.notes ?? existing.notes,
              },
              db
            );
            updated += 1;
          } else {
            skipped += 1;
          }
          return;
        }

        const now = new Date().toISOString();
        glossaryRepository.create(
          {
            id: crypto.randomUUID(),
            project_id: projectId,
            source_term: sourceTerm,
            translated_term: translatedTerm,
            alternative_translations: (raw.alternative_translations ?? '').trim(),
            definition: (raw.definition ?? '').trim(),
            context: (raw.context ?? '').trim(),
            category: categoryName,
            notes: (raw.notes ?? '').trim(),
            reference_chapter_id: raw.reference_chapter_id ?? null,
            case_sensitive: raw.case_sensitive ? 1 : 0,
            created_at: now,
            updated_at: now,
          },
          db
        );
        imported += 1;
      });

      projectRepository.update(projectId, {}, db);
      return { imported, skipped, updated, errors };
    });
  }
}

export const glossaryService = new GlossaryService();
