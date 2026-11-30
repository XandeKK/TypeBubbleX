import { chaptersApi } from '../api/chaptersApi.ts';
import { charactersApi } from '../api/charactersApi.ts';
import { dashboardApi } from '../api/dashboardApi.ts';
import { fontsApi } from '../api/fontsApi.ts';
import { glossaryApi } from '../api/glossaryApi.ts';
import { resolveAssetUrl, resolveFontFileUrl } from '../api/httpClient.ts';
import { locationsApi } from '../api/locationsApi.ts';
import { modelsApi } from '../api/modelsApi.ts';
import { phase5Api } from '../api/phase5Api.ts';
import { phase6Api } from '../api/phase6Api.ts';
import { phase7aApi } from '../api/phase7aApi.ts';
import { projectsApi } from '../api/projectsApi.ts';
import { settingsApi } from '../api/settingsApi.ts';
import { storageApi } from '../api/storageApi.ts';
import { systemApi } from '../api/systemApi.ts';
import type { IDataService } from './dataService.ts';

export const httpDataService: IDataService = {
  dashboard: dashboardApi,
  projects: projectsApi,
  chapters: chaptersApi,
  characters: charactersApi,
  locations: locationsApi,
  glossary: glossaryApi,
  storage: storageApi,
  settings: settingsApi,
  fonts: fontsApi,
  phase5: phase5Api,
  phase6: phase6Api,
  phase7a: phase7aApi,
  models: modelsApi,
  system: systemApi,
  getAssetUrl: resolveAssetUrl,
  getFontUrl: resolveFontFileUrl,
};

export const dataService: IDataService = httpDataService;
