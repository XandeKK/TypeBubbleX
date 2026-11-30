import type { GlossaryCategoryEntity, GlossaryEntryEntity } from '../../../shared/types/database.ts';
import type {
  CreateGlossaryInput,
  GlossaryDuplicateCheckResult,
  GlossaryImportResult,
  UpdateGlossaryInput,
} from '../../../shared/types/project.ts';
import { httpClient } from './httpClient.ts';

export interface GlossaryListPayload {
  entries: GlossaryEntryEntity[];
  categories: GlossaryCategoryEntity[];
}

export const glossaryApi = {
  listByProject: (projectId: string): Promise<GlossaryListPayload> =>
    httpClient.get<GlossaryListPayload>(`/projects/${encodeURIComponent(projectId)}/glossary`),
  checkDuplicates: (
    projectId: string,
    term: string,
    excludeId?: string
  ): Promise<GlossaryDuplicateCheckResult> => {
    const params = new URLSearchParams({ term });
    if (excludeId) params.set('excludeId', excludeId);
    return httpClient.get<GlossaryDuplicateCheckResult>(
      `/projects/${encodeURIComponent(projectId)}/glossary/duplicates?${params.toString()}`
    );
  },
  create: (projectId: string, input: CreateGlossaryInput): Promise<GlossaryEntryEntity> =>
    httpClient.post<GlossaryEntryEntity>(`/projects/${encodeURIComponent(projectId)}/glossary`, input),
  update: (
    projectId: string,
    entryId: string,
    input: UpdateGlossaryInput
  ): Promise<GlossaryEntryEntity> =>
    httpClient.patch<GlossaryEntryEntity>(
      `/projects/${encodeURIComponent(projectId)}/glossary/${encodeURIComponent(entryId)}`,
      input
    ),
  delete: (projectId: string, entryId: string): Promise<{ deletedId: string }> =>
    httpClient.delete<{ deletedId: string }>(
      `/projects/${encodeURIComponent(projectId)}/glossary/${encodeURIComponent(entryId)}`
    ),
  createCategory: (projectId: string, name: string): Promise<GlossaryCategoryEntity> =>
    httpClient.post<GlossaryCategoryEntity>(
      `/projects/${encodeURIComponent(projectId)}/glossary/categories`,
      { name }
    ),
  deleteCategory: (projectId: string, categoryId: string): Promise<{ deletedId: string }> =>
    httpClient.delete<{ deletedId: string }>(
      `/projects/${encodeURIComponent(projectId)}/glossary/categories/${encodeURIComponent(categoryId)}`
    ),
  importEntries: (
    projectId: string,
    entries: Array<Partial<CreateGlossaryInput>>,
    mode: 'skip' | 'overwrite'
  ): Promise<GlossaryImportResult> =>
    httpClient.post<GlossaryImportResult>(
      `/projects/${encodeURIComponent(projectId)}/glossary/import`,
      { entries, mode }
    ),
};
