import type { LocationEntity } from '../../../shared/types/database.ts';
import type { CreateLocationInput, UpdateLocationInput } from '../../../shared/types/project.ts';
import { httpClient } from './httpClient.ts';

export const locationsApi = {
  listByProject: (projectId: string): Promise<LocationEntity[]> =>
    httpClient.get<LocationEntity[]>(`/projects/${encodeURIComponent(projectId)}/locations`),
  create: (projectId: string, input: CreateLocationInput): Promise<LocationEntity> =>
    httpClient.post<LocationEntity>(`/projects/${encodeURIComponent(projectId)}/locations`, input),
  update: (
    projectId: string,
    locationId: string,
    input: UpdateLocationInput
  ): Promise<LocationEntity> =>
    httpClient.patch<LocationEntity>(
      `/projects/${encodeURIComponent(projectId)}/locations/${encodeURIComponent(locationId)}`,
      input
    ),
  uploadImage: (projectId: string, locationId: string, file: File): Promise<LocationEntity> => {
    const formData = new FormData();
    formData.append('file', file);
    return httpClient.postForm<LocationEntity>(
      `/projects/${encodeURIComponent(projectId)}/locations/${encodeURIComponent(locationId)}/image`,
      formData
    );
  },
  delete: (projectId: string, locationId: string): Promise<{ deletedId: string }> =>
    httpClient.delete<{ deletedId: string }>(
      `/projects/${encodeURIComponent(projectId)}/locations/${encodeURIComponent(locationId)}`
    ),
};
