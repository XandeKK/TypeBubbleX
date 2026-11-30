import type { CharacterEntity } from '../../../shared/types/database.ts';
import type { CreateCharacterInput, UpdateCharacterInput } from '../../../shared/types/project.ts';
import { httpClient } from './httpClient.ts';

export const charactersApi = {
  listByProject: (projectId: string): Promise<CharacterEntity[]> =>
    httpClient.get<CharacterEntity[]>(`/projects/${encodeURIComponent(projectId)}/characters`),
  create: (projectId: string, input: CreateCharacterInput): Promise<CharacterEntity> =>
    httpClient.post<CharacterEntity>(`/projects/${encodeURIComponent(projectId)}/characters`, input),
  update: (
    projectId: string,
    characterId: string,
    input: UpdateCharacterInput
  ): Promise<CharacterEntity> =>
    httpClient.patch<CharacterEntity>(
      `/projects/${encodeURIComponent(projectId)}/characters/${encodeURIComponent(characterId)}`,
      input
    ),
  uploadImage: (projectId: string, characterId: string, file: File): Promise<CharacterEntity> => {
    const formData = new FormData();
    formData.append('file', file);
    return httpClient.postForm<CharacterEntity>(
      `/projects/${encodeURIComponent(projectId)}/characters/${encodeURIComponent(characterId)}/image`,
      formData
    );
  },
  delete: (projectId: string, characterId: string): Promise<{ deletedId: string }> =>
    httpClient.delete<{ deletedId: string }>(
      `/projects/${encodeURIComponent(projectId)}/characters/${encodeURIComponent(characterId)}`
    ),
};
