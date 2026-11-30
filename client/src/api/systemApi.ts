import type { HealthStatus } from '../../../shared/types/api.ts';
import { httpClient } from './httpClient.ts';

export const systemApi = {
  getHealth: (): Promise<HealthStatus> => httpClient.get<HealthStatus>('/health'),
};
