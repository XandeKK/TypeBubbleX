import { Router } from 'express';
import { z } from 'zod';
import {
  createLocation,
  deleteLocation,
  listLocations,
  updateLocation,
  uploadLocationImage,
} from '../controllers/locationController.ts';
import { uploadImageMiddleware } from '../middleware/upload.ts';
import { validateBody } from '../middleware/validateRequest.ts';

const createLocationSchema = z.object({
  name: z.string().trim().min(1, 'Location name is required.').max(140),
  original_name: z.string().max(140).optional().default(''),
  alternative_names: z.string().max(500).optional().default(''),
  description: z.string().max(2000).optional().default(''),
  translation_rules: z.string().max(1000).optional().default(''),
  notes: z.string().max(2000).optional().default(''),
});

const updateLocationSchema = createLocationSchema.partial();

export const locationRouter = Router({ mergeParams: true });

locationRouter.get('/', listLocations);
locationRouter.post('/', validateBody(createLocationSchema), createLocation);
locationRouter.patch('/:locationId', validateBody(updateLocationSchema), updateLocation);
locationRouter.post('/:locationId/image', uploadImageMiddleware.single('file'), uploadLocationImage);
locationRouter.delete('/:locationId', deleteLocation);
