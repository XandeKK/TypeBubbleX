import { Router } from 'express';
import { z } from 'zod';
import { PROJECT_FORMATS, PROJECT_STATUSES, READING_DIRECTIONS } from '../../shared/constants/domain.ts';
import {
  cleanupProjectStorage,
  createProject,
  deleteProject,
  duplicateProject,
  getProject,
  getProjectStorageSummary,
  listProjects,
  updateProject,
  uploadProjectCover,
} from '../controllers/projectController.ts';
import { uploadImageMiddleware } from '../middleware/upload.ts';
import { validateBody } from '../middleware/validateRequest.ts';

const createProjectSchema = z.object({
  title: z.string().trim().min(1, 'Project title is required.').max(140),
  description: z.string().max(2000).optional().default(''),
  author: z.string().max(160).optional().default(''),
  genre: z.string().max(160).optional().default(''),
  format: z.enum(PROJECT_FORMATS),
  source_language: z.string().trim().min(2).max(16),
  target_language: z.string().trim().min(2).max(16),
  reading_direction: z.enum(READING_DIRECTIONS),
});

const updateProjectSchema = z
  .object({
    title: z.string().trim().min(1, 'Project title cannot be empty.').max(140).optional(),
    description: z.string().max(2000).optional(),
    author: z.string().max(160).optional(),
    genre: z.string().max(160).optional(),
    format: z.enum(PROJECT_FORMATS).optional(),
    source_language: z.string().trim().min(2).max(16).optional(),
    target_language: z.string().trim().min(2).max(16).optional(),
    reading_direction: z.enum(READING_DIRECTIONS).optional(),
    status: z.enum(PROJECT_STATUSES).optional(),
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one field must be provided for update.',
  });

const duplicateProjectSchema = z.object({
  title: z.string().trim().min(1).max(140).optional(),
});

const cleanupProjectStorageSchema = z.object({
  categories: z
    .array(
      z.enum([
        'original_images',
        'clean_versions',
        'masks_and_segmentation',
        'temporary_generated',
      ])
    )
    .min(1, 'Select at least one file category to delete.'),
  confirmPermanentDeletion: z.literal(true),
});

export const projectRouter = Router();

projectRouter.get('/', listProjects);
projectRouter.get('/:id', getProject);
projectRouter.get('/:id/storage/summary', getProjectStorageSummary);
projectRouter.post(
  '/:id/storage/cleanup',
  validateBody(cleanupProjectStorageSchema),
  cleanupProjectStorage
);
projectRouter.post('/', validateBody(createProjectSchema), createProject);
projectRouter.patch('/:id', validateBody(updateProjectSchema), updateProject);
projectRouter.post('/:id/cover', uploadImageMiddleware.single('file'), uploadProjectCover);
projectRouter.post('/:id/duplicate', validateBody(duplicateProjectSchema), duplicateProject);
projectRouter.delete('/:id', deleteProject);
