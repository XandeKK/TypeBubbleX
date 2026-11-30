import type { PageStatus } from '../../../shared/constants/domain.ts';
import type { ProjectAssetEntity, TranslationEntity } from '../../../shared/types/database.ts';
import type {
  EditorDocumentRecord,
  PageBackgroundVersion,
  SaveEditorDocumentInput,
} from '../../../shared/types/editor.ts';
import type {
  ChapterDetail,
  ChapterSummary,
  CreateChapterInput,
  CreateTranslationInput,
  PageDetail,
  UpdateChapterInput,
  UpdateTranslationInput,
} from '../../../shared/types/project.ts';
import type {
  PageDuplicateCandidateInput,
  PageDuplicateCandidateResult,
} from '../../../shared/types/phase6.ts';
import type {
  ChapterStorageCleanupResult,
  ChapterStorageSummary,
  DeleteRecoverableAssetsResult,
  ProjectStorageCleanupCategory,
  RecoverableAssetItem,
} from '../../../shared/types/storage.ts';
import { httpClient } from './httpClient.ts';

export const chaptersApi = {
  listByProject: (projectId: string): Promise<ChapterSummary[]> =>
    httpClient.get<ChapterSummary[]>(`/projects/${encodeURIComponent(projectId)}/chapters`),
  getDetail: (projectId: string, chapterId: string): Promise<ChapterDetail> =>
    httpClient.get<ChapterDetail>(
      `/projects/${encodeURIComponent(projectId)}/chapters/${encodeURIComponent(chapterId)}`
    ),
  create: (projectId: string, input: CreateChapterInput): Promise<ChapterSummary> =>
    httpClient.post<ChapterSummary>(`/projects/${encodeURIComponent(projectId)}/chapters`, input),
  update: (
    projectId: string,
    chapterId: string,
    input: UpdateChapterInput
  ): Promise<ChapterSummary> =>
    httpClient.patch<ChapterSummary>(
      `/projects/${encodeURIComponent(projectId)}/chapters/${encodeURIComponent(chapterId)}`,
      input
    ),
  uploadCover: (projectId: string, chapterId: string, file: File): Promise<ChapterSummary> => {
    const formData = new FormData();
    formData.append('file', file);
    return httpClient.postForm<ChapterSummary>(
      `/projects/${encodeURIComponent(projectId)}/chapters/${encodeURIComponent(chapterId)}/cover`,
      formData
    );
  },
  reorder: (projectId: string, orderedIds: string[]): Promise<ChapterSummary[]> =>
    httpClient.post<ChapterSummary[]>(
      `/projects/${encodeURIComponent(projectId)}/chapters/reorder`,
      { orderedIds }
    ),
  duplicate: (projectId: string, chapterId: string): Promise<ChapterSummary> =>
    httpClient.post<ChapterSummary>(
      `/projects/${encodeURIComponent(projectId)}/chapters/${encodeURIComponent(chapterId)}/duplicate`
    ),
  delete: (projectId: string, chapterId: string): Promise<{ deletedId: string }> =>
    httpClient.delete<{ deletedId: string }>(
      `/projects/${encodeURIComponent(projectId)}/chapters/${encodeURIComponent(chapterId)}`
    ),
  getStorageSummary: (projectId: string, chapterId: string): Promise<ChapterStorageSummary> =>
    httpClient.get<ChapterStorageSummary>(
      `/projects/${encodeURIComponent(projectId)}/chapters/${encodeURIComponent(chapterId)}/storage/summary`
    ),
  cleanupStorage: (
    projectId: string,
    chapterId: string,
    categories: ProjectStorageCleanupCategory[],
    confirmPermanentDeletion: boolean
  ): Promise<ChapterStorageCleanupResult> =>
    httpClient.post<ChapterStorageCleanupResult>(
      `/projects/${encodeURIComponent(projectId)}/chapters/${encodeURIComponent(chapterId)}/storage/cleanup`,
      { categories, confirmPermanentDeletion }
    ),
  checkImportDuplicates: (
    projectId: string,
    chapterId: string,
    candidates: PageDuplicateCandidateInput[]
  ): Promise<PageDuplicateCandidateResult[]> =>
    httpClient.post<PageDuplicateCandidateResult[]>(
      `/projects/${encodeURIComponent(projectId)}/chapters/${encodeURIComponent(chapterId)}/pages/check-duplicates`,
      { candidates }
    ),
  reorderPages: (
    projectId: string,
    chapterId: string,
    orderedIds: string[]
  ): Promise<PageDetail[]> =>
    httpClient.post<PageDetail[]>(
      `/projects/${encodeURIComponent(projectId)}/chapters/${encodeURIComponent(chapterId)}/pages/reorder`,
      { orderedIds }
    ),
  importPages: (
    projectId: string,
    chapterId: string,
    files: File[],
    options?: { preserveOrder?: boolean }
  ): Promise<PageDetail[]> => {
    const formData = new FormData();
    if (options?.preserveOrder) {
      formData.append('preserveOrder', 'true');
    }
    files.forEach((file) => formData.append('files', file));
    return httpClient.postForm<PageDetail[]>(
      `/projects/${encodeURIComponent(projectId)}/chapters/${encodeURIComponent(chapterId)}/pages/import`,
      formData
    );
  },
  uploadEditedPage: (
    projectId: string,
    chapterId: string,
    pageId: string,
    file: File
  ): Promise<PageDetail[]> => {
    const formData = new FormData();
    formData.append('file', file);
    return httpClient.postForm<PageDetail[]>(
      `/projects/${encodeURIComponent(projectId)}/chapters/${encodeURIComponent(chapterId)}/pages/${encodeURIComponent(pageId)}/edited`,
      formData
    );
  },
  updatePageStatus: (
    projectId: string,
    chapterId: string,
    pageId: string,
    status: PageStatus
  ): Promise<PageDetail[]> =>
    httpClient.patch<PageDetail[]>(
      `/projects/${encodeURIComponent(projectId)}/chapters/${encodeURIComponent(chapterId)}/pages/${encodeURIComponent(pageId)}/status`,
      { status }
    ),
  deletePage: (projectId: string, chapterId: string, pageId: string): Promise<PageDetail[]> =>
    httpClient.delete<PageDetail[]>(
      `/projects/${encodeURIComponent(projectId)}/chapters/${encodeURIComponent(chapterId)}/pages/${encodeURIComponent(pageId)}`
    ),
  removePages: (projectId: string, chapterId: string, pageIds: string[]): Promise<PageDetail[]> =>
    httpClient.post<PageDetail[]>(
      `/projects/${encodeURIComponent(projectId)}/chapters/${encodeURIComponent(chapterId)}/pages/remove`,
      { pageIds }
    ),
  listRecoverableAssets: (projectId: string, chapterId: string): Promise<RecoverableAssetItem[]> =>
    httpClient.get<RecoverableAssetItem[]>(
      `/projects/${encodeURIComponent(projectId)}/chapters/${encodeURIComponent(chapterId)}/pages/recoverable-assets`
    ),
  deleteRecoverableAsset: (
    projectId: string,
    chapterId: string,
    assetId: string
  ): Promise<DeleteRecoverableAssetsResult> =>
    httpClient.delete<DeleteRecoverableAssetsResult>(
      `/projects/${encodeURIComponent(projectId)}/chapters/${encodeURIComponent(chapterId)}/pages/recoverable-assets/${encodeURIComponent(assetId)}`
    ),
  deleteRecoverableAssets: (
    projectId: string,
    chapterId: string,
    assetIds: string[]
  ): Promise<DeleteRecoverableAssetsResult> =>
    httpClient.post<DeleteRecoverableAssetsResult>(
      `/projects/${encodeURIComponent(projectId)}/chapters/${encodeURIComponent(chapterId)}/pages/recoverable-assets/delete`,
      { assetIds }
    ),
  restoreAssetAsPage: (
    projectId: string,
    chapterId: string,
    assetId: string
  ): Promise<PageDetail[]> =>
    httpClient.post<PageDetail[]>(
      `/projects/${encodeURIComponent(projectId)}/chapters/${encodeURIComponent(chapterId)}/pages/restore-asset`,
      { assetId }
    ),
  getEditorDocument: (
    projectId: string,
    chapterId: string,
    pageId: string
  ): Promise<EditorDocumentRecord> =>
    httpClient.get<EditorDocumentRecord>(
      `/projects/${encodeURIComponent(projectId)}/chapters/${encodeURIComponent(chapterId)}/pages/${encodeURIComponent(pageId)}/editor`
    ),
  saveEditorDocument: (
    projectId: string,
    chapterId: string,
    pageId: string,
    input: SaveEditorDocumentInput
  ): Promise<EditorDocumentRecord> =>
    httpClient.put<EditorDocumentRecord>(
      `/projects/${encodeURIComponent(projectId)}/chapters/${encodeURIComponent(chapterId)}/pages/${encodeURIComponent(pageId)}/editor`,
      input
    ),
  setEditorBackground: (
    projectId: string,
    chapterId: string,
    pageId: string,
    activeVersion: PageBackgroundVersion
  ): Promise<EditorDocumentRecord> =>
    httpClient.patch<EditorDocumentRecord>(
      `/projects/${encodeURIComponent(projectId)}/chapters/${encodeURIComponent(chapterId)}/pages/${encodeURIComponent(pageId)}/editor/background`,
      { activeVersion }
    ),
  uploadEditorAsset: (
    projectId: string,
    chapterId: string,
    file: File
  ): Promise<ProjectAssetEntity> => {
    const formData = new FormData();
    formData.append('file', file);
    return httpClient.postForm<ProjectAssetEntity>(
      `/projects/${encodeURIComponent(projectId)}/chapters/${encodeURIComponent(chapterId)}/editor/assets`,
      formData
    );
  },
  listTranslations: (
    projectId: string,
    chapterId: string,
    pageId: string
  ): Promise<TranslationEntity[]> =>
    httpClient.get<TranslationEntity[]>(
      `/projects/${encodeURIComponent(projectId)}/chapters/${encodeURIComponent(chapterId)}/pages/${encodeURIComponent(pageId)}/translations`
    ),
  createTranslation: (
    projectId: string,
    chapterId: string,
    pageId: string,
    input: CreateTranslationInput
  ): Promise<TranslationEntity> =>
    httpClient.post<TranslationEntity>(
      `/projects/${encodeURIComponent(projectId)}/chapters/${encodeURIComponent(chapterId)}/pages/${encodeURIComponent(pageId)}/translations`,
      input
    ),
  updateTranslation: (
    projectId: string,
    chapterId: string,
    pageId: string,
    translationId: string,
    input: UpdateTranslationInput
  ): Promise<TranslationEntity> =>
    httpClient.patch<TranslationEntity>(
      `/projects/${encodeURIComponent(projectId)}/chapters/${encodeURIComponent(chapterId)}/pages/${encodeURIComponent(pageId)}/translations/${encodeURIComponent(translationId)}`,
      input
    ),
  deleteTranslation: (
    projectId: string,
    chapterId: string,
    pageId: string,
    translationId: string
  ): Promise<{ deletedId: string }> =>
    httpClient.delete<{ deletedId: string }>(
      `/projects/${encodeURIComponent(projectId)}/chapters/${encodeURIComponent(chapterId)}/pages/${encodeURIComponent(pageId)}/translations/${encodeURIComponent(translationId)}`
    ),
};
