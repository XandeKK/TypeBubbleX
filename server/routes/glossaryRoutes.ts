import { Router } from 'express';
import { z } from 'zod';
import {
  checkGlossaryDuplicates,
  createGlossaryCategory,
  createGlossaryEntry,
  deleteGlossaryCategory,
  deleteGlossaryEntry,
  importGlossaryEntries,
  listGlossary,
  updateGlossaryEntry,
} from '../controllers/glossaryController.ts';
import { validateBody } from '../middleware/validateRequest.ts';

const createGlossarySchema = z.object({
  source_term: z.string().trim().min(1, 'Original term is required.').max(200),
  translated_term: z.string().trim().min(1, 'Translated term is required.').max(200),
  alternative_translations: z.string().max(500).optional().default(''),
  definition: z.string().max(2000).optional().default(''),
  context: z.string().max(1000).optional().default(''),
  category: z.string().trim().min(1).max(80),
  notes: z.string().max(2000).optional().default(''),
  reference_chapter_id: z.string().nullable().optional(),
  case_sensitive: z.boolean().optional(),
});

const updateGlossarySchema = createGlossarySchema.partial();

const createCategorySchema = z.object({
  name: z.string().trim().min(1, 'Category name is required.').max(80),
});

const importGlossarySchema = z.object({
  mode: z.enum(['skip', 'overwrite']).optional().default('skip'),
  entries: z.array(
    z.object({
      source_term: z.string().optional(),
      translated_term: z.string().optional(),
      alternative_translations: z.string().optional(),
      definition: z.string().optional(),
      context: z.string().optional(),
      category: z.string().optional(),
      notes: z.string().optional(),
      case_sensitive: z.boolean().optional(),
    })
  ),
});

export const glossaryRouter = Router({ mergeParams: true });

glossaryRouter.get('/', listGlossary);
glossaryRouter.get('/duplicates', checkGlossaryDuplicates);
glossaryRouter.post('/', validateBody(createGlossarySchema), createGlossaryEntry);
glossaryRouter.post('/import', validateBody(importGlossarySchema), importGlossaryEntries);
glossaryRouter.post('/categories', validateBody(createCategorySchema), createGlossaryCategory);
glossaryRouter.delete('/categories/:categoryId', deleteGlossaryCategory);
glossaryRouter.patch('/:entryId', validateBody(updateGlossarySchema), updateGlossaryEntry);
glossaryRouter.delete('/:entryId', deleteGlossaryEntry);
