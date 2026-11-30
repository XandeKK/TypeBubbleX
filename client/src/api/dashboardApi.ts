import type { DashboardSummary } from '../../../shared/types/project.ts';
import { httpClient } from './httpClient.ts';

export const dashboardApi = {
  getSummary: (): Promise<DashboardSummary> => httpClient.get<DashboardSummary>('/dashboard'),
};
