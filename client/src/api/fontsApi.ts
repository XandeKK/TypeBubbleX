import type {
  BulkDeleteFontsResult,
  FontCategoryEntity,
  FontConflictStrategy,
  FontEntity,
  FontImportReport,
  FontListPayload,
  FontPagePayload,
  FontPageQuery,
  FontUsageReport,
  UpdateFontInput,
} from '../../../shared/types/font.ts';
import { httpClient } from './httpClient.ts';

export interface ImportFontsOptions {
  categoryId?: string | null;
  conflictStrategy?: FontConflictStrategy;
  onProgress?: (percent: number) => void;
}

export const fontsApi = {
  list: () => httpClient.get<FontListPayload>('/fonts'),
  listPage: (query: FontPageQuery = {}) => {
    const params = new URLSearchParams();
    if (query.page !== undefined) params.set('page', String(query.page));
    if (query.pageSize !== undefined) params.set('pageSize', String(query.pageSize));
    if (query.search && query.search.trim().length > 0) params.set('search', query.search.trim());
    if (query.categoryId && query.categoryId !== 'all') params.set('categoryId', query.categoryId);
    if (query.format && query.format !== 'all') params.set('format', query.format);
    if (query.sortBy) params.set('sortBy', query.sortBy);
    const qs = params.toString();
    return httpClient.get<FontPagePayload>(qs ? `/fonts/page?${qs}` : '/fonts/page');
  },
  getByIds: (fontIds: string[]) =>
    httpClient.post<{ fonts: FontEntity[] }>('/fonts/by-ids', { fontIds }),
  importFiles: (files: File[], optionsOrCategory?: string | null | ImportFontsOptions) => {
    const options: ImportFontsOptions =
      typeof optionsOrCategory === 'string' || optionsOrCategory === null || optionsOrCategory === undefined
        ? { categoryId: optionsOrCategory }
        : optionsOrCategory;

    const formData = new FormData();
    if (options.categoryId) {
      formData.append('category_id', options.categoryId);
    }
    if (options.conflictStrategy) {
      formData.append('conflict_strategy', options.conflictStrategy);
    }
    for (const file of files) {
      formData.append('files', file, file.name);
    }
    if (options.onProgress) {
      return httpClient.postFormWithProgress<FontImportReport>(
        '/fonts/import',
        formData,
        options.onProgress
      );
    }
    return httpClient.postForm<FontImportReport>('/fonts/import', formData);
  },
  getUsage: (fontIds: string[]) =>
    httpClient.post<FontUsageReport>('/fonts/usage', { fontIds }),
  bulkDelete: (fontIds: string[]) =>
    httpClient.post<BulkDeleteFontsResult>('/fonts/bulk-delete', { fontIds }),
  update: (fontId: string, input: UpdateFontInput) =>
    httpClient.patch<FontEntity>(`/fonts/${fontId}`, input),
  delete: (fontId: string) => httpClient.delete<{ deletedId: string }>(`/fonts/${fontId}`),
  createCategory: (name: string) =>
    httpClient.post<FontCategoryEntity>('/fonts/categories', { name }),
  deleteCategory: (categoryId: string) =>
    httpClient.delete<{ deletedId: string }>(`/fonts/${categoryId}`),
};
