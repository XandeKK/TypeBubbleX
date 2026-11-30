import { Router } from 'express';
import { z } from 'zod';
import {
  createCharacter,
  deleteCharacter,
  listCharacters,
  updateCharacter,
  uploadCharacterImage,
} from '../controllers/characterController.ts';
import { uploadImageMiddleware } from '../middleware/upload.ts';
import { validateBody } from '../middleware/validateRequest.ts';

const createCharacterSchema = z.object({
  name: z.string().trim().min(1, 'Character name is required.').max(140),
  original_name: z.string().max(140).optional().default(''),
  aliases: z.string().max(500).optional().default(''),
  gender: z.string().max(64).optional().default(''),
  pronouns: z.string().max(64).optional().default(''),
  role: z.string().max(120).optional().default(''),
  description: z.string().max(2000).optional().default(''),
  speech_style: z.string().max(500).optional().default(''),
  translation_preferences: z.string().max(1000).optional().default(''),
  notes: z.string().max(2000).optional().default(''),
});

const updateCharacterSchema = createCharacterSchema.partial();

export const characterRouter = Router({ mergeParams: true });

characterRouter.get('/', listCharacters);
characterRouter.post('/', validateBody(createCharacterSchema), createCharacter);
characterRouter.patch('/:characterId', validateBody(updateCharacterSchema), updateCharacter);
characterRouter.post('/:characterId/image', uploadImageMiddleware.single('file'), uploadCharacterImage);
characterRouter.delete('/:characterId', deleteCharacter);
