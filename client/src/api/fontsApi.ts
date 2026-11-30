import type {
  BulkDeleteFontsResult,
  FontCategoryEntity,
  FontConflictStrategy,
  FontEntity,
  FontImportReport,
  FontListPayload,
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
