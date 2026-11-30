import type { ApplicationSettingEntity } from '../../../shared/types/database.ts';
import type { ApplicationSettingsMap } from '../../../shared/types/storage.ts';
import { httpClient } from './httpClient.ts';

export interface SettingsPayload {
  settings: ApplicationSettingsMap;
  entries: ApplicationSettingEntity[];
}

export const settingsApi = {
  get: (): Promise<SettingsPayload> => httpClient.get<SettingsPayload>('/settings'),
  update: (patch: Partial<ApplicationSettingsMap>): Promise<SettingsPayload> =>
    httpClient.patch<SettingsPayload>('/settings', patch),
};
