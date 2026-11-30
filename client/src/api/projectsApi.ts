import type {
  CreateProjectInput,
  ProjectDetail,
  ProjectSummary,
  UpdateProjectInput,
} from '../../../shared/types/project.ts';
import type {
  ProjectStorageCleanupCategory,
  ProjectStorageCleanupResult,
  ProjectStorageSummary,
} from '../../../shared/types/storage.ts';
import { httpClient } from './httpClient.ts';

export const projectsApi = {
  list: (): Promise<ProjectSummary[]> => httpClient.get<ProjectSummary[]>('/projects'),
  getById: (id: string): Promise<ProjectDetail> =>
    httpClient.get<ProjectDetail>(`/projects/${encodeURIComponent(id)}`),
  getStorageSummary: (id: string): Promise<ProjectStorageSummary> =>
    httpClient.get<ProjectStorageSummary>(`/projects/${encodeURIComponent(id)}/storage/summary`),
  cleanupStorage: (
    id: string,
    categories: ProjectStorageCleanupCategory[],
    confirmPermanentDeletion: true
  ): Promise<ProjectStorageCleanupResult> =>
    httpClient.post<ProjectStorageCleanupResult>(
      `/projects/${encodeURIComponent(id)}/storage/cleanup`,
      { categories, confirmPermanentDeletion }
    ),
  create: (input: CreateProjectInput): Promise<ProjectDetail> =>
    httpClient.post<ProjectDetail>('/projects', input),
  update: (id: string, input: UpdateProjectInput): Promise<ProjectDetail> =>
    httpClient.patch<ProjectDetail>(`/projects/${encodeURIComponent(id)}`, input),
  uploadCover: (id: string, file: File): Promise<ProjectDetail> => {
    const formData = new FormData();
    formData.append('file', file);
    return httpClient.postForm<ProjectDetail>(`/projects/${encodeURIComponent(id)}/cover`, formData);
  },
  duplicate: (id: string, title?: string): Promise<ProjectDetail> =>
    httpClient.post<ProjectDetail>(`/projects/${encodeURIComponent(id)}/duplicate`, { title }),
  delete: (id: string): Promise<{ deletedId: string }> =>
    httpClient.delete<{ deletedId: string }>(`/projects/${encodeURIComponent(id)}`),
};
