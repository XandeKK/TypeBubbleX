import { Router } from 'express';
import { z } from 'zod';
import {
  bulkDeleteFonts,
  createFontCategory,
  deleteFont,
  deleteFontCategory,
  getFontsByIds,
  getFontsUsage,
  importFonts,
  listFonts,
  listFontsPage,
  serveFontFile,
  updateFont,
} from '../controllers/fontController.ts';
import { uploadFontMiddleware } from '../middleware/upload.ts';
import { validateBody } from '../middleware/validateRequest.ts';

const updateFontSchema = z
  .object({
    display_name: z.string().trim().min(1).max(160).optional(),
    alias: z.string().max(160).optional(),
    category_id: z.string().nullable().optional(),
    is_favorite: z.boolean().optional(),
    notes: z.string().max(2000).optional(),
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one font property must be provided.',
  });

const createCategorySchema = z.object({
  name: z.string().trim().min(1, 'Category name is required.').max(80),
});

const fontIdsSchema = z.object({
  fontIds: z.array(z.string().trim().min(1)).min(1).max(5000),
});

export const fontRouter = Router();

fontRouter.get('/', listFonts);
fontRouter.get('/page', listFontsPage);
fontRouter.post('/by-ids', validateBody(fontIdsSchema), getFontsByIds);
fontRouter.post('/import', uploadFontMiddleware.array('files', 250), (req, res, next) => {
  void importFonts(req, res).catch(next);
});
fontRouter.post('/usage', validateBody(fontIdsSchema), getFontsUsage);
fontRouter.post('/bulk-delete', validateBody(fontIdsSchema), bulkDeleteFonts);
fontRouter.patch('/:fontId', validateBody(updateFontSchema), updateFont);
fontRouter.delete('/:fontId', deleteFont);
fontRouter.get('/:fontId/file', serveFontFile);
fontRouter.post('/categories', validateBody(createCategorySchema), createFontCategory);
fontRouter.delete('/categories/:categoryId', deleteFontCategory);
