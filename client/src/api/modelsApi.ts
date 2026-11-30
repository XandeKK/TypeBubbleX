import type {
  AiModelStatusRecord,
  UnifiedModelsOverview,
} from '../../../shared/types/models.ts';
import { httpClient } from './httpClient.ts';

export const modelsApi = {
  getOverview: (): Promise<UnifiedModelsOverview> =>
    httpClient.get<UnifiedModelsOverview>('/models'),

  getModel: (modelId: string): Promise<AiModelStatusRecord> =>
    httpClient.get<AiModelStatusRecord>(`/models/${encodeURIComponent(modelId)}`),

  startDownload: (modelId: string): Promise<AiModelStatusRecord> =>
    httpClient.post<AiModelStatusRecord>(
      `/models/${encodeURIComponent(modelId)}/download`,
      {}
    ),

  pauseDownload: (modelId: string): Promise<AiModelStatusRecord> =>
    httpClient.post<AiModelStatusRecord>(
      `/models/${encodeURIComponent(modelId)}/pause`,
      {}
    ),

  cancelDownload: (modelId: string): Promise<AiModelStatusRecord> =>
    httpClient.post<AiModelStatusRecord>(
      `/models/${encodeURIComponent(modelId)}/cancel`,
      {}
    ),

  validateModel: (modelId: string): Promise<AiModelStatusRecord> =>
    httpClient.post<AiModelStatusRecord>(
      `/models/${encodeURIComponent(modelId)}/validate`,
      {}
    ),

  activateModel: (modelId: string): Promise<UnifiedModelsOverview> =>
    httpClient.post<UnifiedModelsOverview>(
      `/models/${encodeURIComponent(modelId)}/activate`,
      {}
    ),

  removeModel: (modelId: string): Promise<AiModelStatusRecord> =>
    httpClient.delete<AiModelStatusRecord>(`/models/${encodeURIComponent(modelId)}`),
};
