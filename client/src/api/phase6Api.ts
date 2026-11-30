import type {
  CreateLongPageSplitInput,
  CreateStitchSplitInput,
  DeletedOriginalAssetsSummary,
  ExecuteLongPageSplitInput,
  ExportImageFormat,
  ExportSavedFileResult,
  LongPageSplitRecord,
  PageMergeConfig,
  PageMergePreviewResult,
  PageMergeRecord,
  UpdateLongPageSplitInput,
} from '../../../shared/types/phase6.ts';
import type { ProjectAssetEntity } from '../../../shared/types/database.ts';
import type { PageDetail } from '../../../shared/types/project.ts';
import { ApiClientError, httpClient } from './httpClient.ts';

const API_BASE = (import.meta.env.VITE_API_BASE_URL as string | undefined)?.replace(/\/+$/, '') ?? '';

export const phase6Api = {
  // Long Page Splitter
  listSplits: (projectId: string, chapterId: string): Promise<LongPageSplitRecord[]> =>
    httpClient.get<LongPageSplitRecord[]>(
      `/projects/${encodeURIComponent(projectId)}/chapters/${encodeURIComponent(chapterId)}/splits`
    ),

  getSplit: (projectId: string, chapterId: string, splitId: string): Promise<LongPageSplitRecord> =>
    httpClient.get<LongPageSplitRecord>(
      `/projects/${encodeURIComponent(projectId)}/chapters/${encodeURIComponent(chapterId)}/splits/${encodeURIComponent(splitId)}`
    ),

  createSplitFromAsset: (
    projectId: string,
    chapterId: string,
    input: CreateLongPageSplitInput
  ): Promise<LongPageSplitRecord> =>
    httpClient.post<LongPageSplitRecord>(
      `/projects/${encodeURIComponent(projectId)}/chapters/${encodeURIComponent(chapterId)}/splits`,
      input
    ),

  createStitchSplit: (
    projectId: string,
    chapterId: string,
    input: CreateStitchSplitInput
  ): Promise<LongPageSplitRecord> =>
    httpClient.post<LongPageSplitRecord>(
      `/projects/${encodeURIComponent(projectId)}/chapters/${encodeURIComponent(chapterId)}/splits/stitch`,
      input
    ),

  restitchSplit: (
    projectId: string,
    chapterId: string,
    splitId: string,
    input: CreateStitchSplitInput
  ): Promise<LongPageSplitRecord> =>
    httpClient.post<LongPageSplitRecord>(
      `/projects/${encodeURIComponent(projectId)}/chapters/${encodeURIComponent(chapterId)}/splits/${encodeURIComponent(splitId)}/restitch`,
      input
    ),

  createSplitFromUpload: (
    projectId: string,
    chapterId: string,
    file: File,
    options?: {
      name?: string;
      target_page_height?: number;
      final_page_height?: number | null;
      adaptive_spacing?: boolean;
    }
  ): Promise<LongPageSplitRecord> => {
    const formData = new FormData();
    formData.append('file', file);
    if (options?.name) formData.append('name', options.name);
    if (options?.target_page_height !== undefined) {
      formData.append('target_page_height', String(options.target_page_height));
    }
    if (options?.final_page_height !== undefined && options.final_page_height !== null) {
      formData.append('final_page_height', String(options.final_page_height));
    }
    if (options?.adaptive_spacing !== undefined) {
      formData.append('adaptive_spacing', String(options.adaptive_spacing));
    }
    return httpClient.postForm<LongPageSplitRecord>(
      `/projects/${encodeURIComponent(projectId)}/chapters/${encodeURIComponent(chapterId)}/splits/upload`,
      formData
    );
  },

  updateSplit: (
    projectId: string,
    chapterId: string,
    splitId: string,
    input: UpdateLongPageSplitInput
  ): Promise<LongPageSplitRecord> =>
    httpClient.patch<LongPageSplitRecord>(
      `/projects/${encodeURIComponent(projectId)}/chapters/${encodeURIComponent(chapterId)}/splits/${encodeURIComponent(splitId)}`,
      input
    ),

  deleteSplit: (
    projectId: string,
    chapterId: string,
    splitId: string
  ): Promise<{ deletedId: string }> =>
    httpClient.delete<{ deletedId: string }>(
      `/projects/${encodeURIComponent(projectId)}/chapters/${encodeURIComponent(chapterId)}/splits/${encodeURIComponent(splitId)}`
    ),

  getSplitOverviewUrl: (
    projectId: string,
    chapterId: string,
    splitId: string,
    maxWidth = 180
  ): string =>
    `${API_BASE}/api/projects/${encodeURIComponent(projectId)}/chapters/${encodeURIComponent(chapterId)}/splits/${encodeURIComponent(splitId)}/overview?maxWidth=${maxWidth}`,

  getSplitSliceUrl: (
    projectId: string,
    chapterId: string,
    splitId: string,
    top: number,
    height: number,
    maxWidth = 1200
  ): string =>
    `${API_BASE}/api/projects/${encodeURIComponent(projectId)}/chapters/${encodeURIComponent(chapterId)}/splits/${encodeURIComponent(splitId)}/slice?top=${Math.round(top)}&height=${Math.round(height)}&maxWidth=${Math.round(maxWidth)}`,

  getCutInspectionUrl: (
    projectId: string,
    chapterId: string,
    splitId: string,
    y: number,
    radius = 220,
    maxWidth = 1400
  ): string =>
    `${API_BASE}/api/projects/${encodeURIComponent(projectId)}/chapters/${encodeURIComponent(chapterId)}/splits/${encodeURIComponent(splitId)}/inspect-cut?y=${Math.round(y)}&radius=${Math.round(radius)}&maxWidth=${Math.round(maxWidth)}`,

  getSegmentPreviewUrl: (
    projectId: string,
    chapterId: string,
    splitId: string,
    yStart: number,
    yEnd: number,
    maxWidth = 640
  ): string =>
    `${API_BASE}/api/projects/${encodeURIComponent(projectId)}/chapters/${encodeURIComponent(chapterId)}/splits/${encodeURIComponent(splitId)}/preview-segment?yStart=${Math.round(yStart)}&yEnd=${Math.round(yEnd)}&maxWidth=${Math.round(maxWidth)}`,

  executeSplit: (
    projectId: string,
    chapterId: string,
    splitId: string,
    input: ExecuteLongPageSplitInput
  ): Promise<{
    split: LongPageSplitRecord;
    createdPages: PageDetail[];
    allChapterPages: PageDetail[];
    deletedOriginalAssets?: DeletedOriginalAssetsSummary;
  }> =>
    httpClient.post(
      `/projects/${encodeURIComponent(projectId)}/chapters/${encodeURIComponent(chapterId)}/splits/${encodeURIComponent(splitId)}/execute`,
      input
    ),

  // Page Merging
  listMerges: (projectId: string, chapterId: string): Promise<PageMergeRecord[]> =>
    httpClient.get<PageMergeRecord[]>(
      `/projects/${encodeURIComponent(projectId)}/chapters/${encodeURIComponent(chapterId)}/merges`
    ),

  previewMerge: (
    projectId: string,
    chapterId: string,
    config: PageMergeConfig
  ): Promise<PageMergePreviewResult> =>
    httpClient.post<PageMergePreviewResult>(
      `/projects/${encodeURIComponent(projectId)}/chapters/${encodeURIComponent(chapterId)}/merges/preview`,
      config
    ),

  executeMerge: (
    projectId: string,
    chapterId: string,
    config: PageMergeConfig
  ): Promise<{
    merge: PageMergeRecord;
    asset: ProjectAssetEntity;
    page: PageDetail | null;
    pages: PageDetail[];
    deletedOriginalAssets?: DeletedOriginalAssetsSummary;
  }> =>
    httpClient.post(
      `/projects/${encodeURIComponent(projectId)}/chapters/${encodeURIComponent(chapterId)}/merges/execute`,
      config
    ),

  // Exports
  saveRenderedPageExport: (
    projectId: string,
    chapterId: string,
    pageId: string,
    file: File,
    options: { format: ExportImageFormat; outputSubfolder?: string }
  ): Promise<ExportSavedFileResult> => {
    const formData = new FormData();
    formData.append('file', file);
    formData.append('format', options.format);
    if (options.outputSubfolder) {
      formData.append('outputSubfolder', options.outputSubfolder);
    }
    return httpClient.postForm<ExportSavedFileResult>(
      `/projects/${encodeURIComponent(projectId)}/chapters/${encodeURIComponent(chapterId)}/pages/${encodeURIComponent(pageId)}/export/save`,
      formData
    );
  },

  exportRawPageBlob: async (
    projectId: string,
    chapterId: string,
    pageId: string,
    options: {
      format: ExportImageFormat;
      quality: number;
      targetWidth?: number;
      targetHeight?: number;
      transparentBackground?: boolean;
      backgroundColor?: string;
      useEditedIfAvailable?: boolean;
    }
  ): Promise<{ blob: Blob; fileName: string; width: number; height: number }> => {
    const url = `${API_BASE}/api/projects/${encodeURIComponent(projectId)}/chapters/${encodeURIComponent(chapterId)}/pages/${encodeURIComponent(pageId)}/export/raw`;
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(options),
    });
    if (!response.ok) {
      let msg = `Raw export failed with status ${response.status}`;
      try {
        const json = await response.json();
        if (json?.error?.message) msg = json.error.message;
      } catch {
        // Ignore
      }
      throw new ApiClientError(response.status, 'EXPORT_FAILED', msg);
    }
    const blob = await response.blob();
    const fileName = response.headers.get('X-Export-Filename') || `page-${pageId}.${options.format === 'jpeg' ? 'jpg' : options.format}`;
    const width = Number(response.headers.get('X-Export-Width') || '0');
    const height = Number(response.headers.get('X-Export-Height') || '0');
    return { blob, fileName, width, height };
  },
};
