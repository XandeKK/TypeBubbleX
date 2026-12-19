import type { ApiResponse } from '../../../shared/types/api.ts';

export class ApiClientError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly details?: Array<{ field?: string; message: string }>;

  constructor(
    status: number,
    code: string,
    message: string,
    details?: Array<{ field?: string; message: string }>
  ) {
    super(message);
    this.name = 'ApiClientError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

const API_BASE = (import.meta.env?.VITE_API_BASE_URL as string | undefined)?.replace(/\/+$/, '') ?? '';

async function parseResponse<T>(response: Response): Promise<T> {
  let payload: ApiResponse<T> | null = null;
  try {
    payload = (await response.json()) as ApiResponse<T>;
  } catch {
    throw new ApiClientError(response.status, 'INVALID_RESPONSE', 'Server returned a non-JSON response.');
  }

  if (!response.ok || !payload.success) {
    const err = !payload.success ? payload.error : null;
    throw new ApiClientError(
      response.status,
      err?.code ?? 'REQUEST_FAILED',
      err?.message ?? `Request failed with status ${response.status}`,
      err?.details
    );
  }

  return payload.data;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const url = `${API_BASE}/api${path}`;
  const response = await fetch(url, {
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
    ...init,
  });

  return parseResponse<T>(response);
}

async function requestFormData<T>(path: string, formData: FormData): Promise<T> {
  const url = `${API_BASE}/api${path}`;
  const response = await fetch(url, {
    method: 'POST',
    body: formData,
  });

  return parseResponse<T>(response);
}

function requestFormDataWithProgress<T>(
  path: string,
  formData: FormData,
  onProgress?: (percent: number) => void
): Promise<T> {
  const url = `${API_BASE}/api${path}`;
  return new Promise<T>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', url, true);
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && onProgress) {
        onProgress(Math.min(100, Math.round((event.loaded / event.total) * 100)));
      }
    };
    xhr.onerror = () => {
      reject(new ApiClientError(0, 'NETWORK_ERROR', 'Network error while uploading files.'));
    };
    xhr.onload = () => {
      let payload: ApiResponse<T> | null = null;
      try {
        payload = JSON.parse(xhr.responseText) as ApiResponse<T>;
      } catch {
        reject(
          new ApiClientError(xhr.status, 'INVALID_RESPONSE', 'Server returned a non-JSON response.')
        );
        return;
      }

      if (xhr.status < 200 || xhr.status >= 300 || !payload.success) {
        const err = !payload.success ? payload.error : null;
        reject(
          new ApiClientError(
            xhr.status,
            err?.code ?? 'REQUEST_FAILED',
            err?.message ?? `Request failed with status ${xhr.status}`,
            err?.details
          )
        );
        return;
      }
      resolve(payload.data);
    };
    xhr.send(formData);
  });
}

export function resolveAssetUrl(assetId: string | null | undefined): string | null {
  if (!assetId) return null;
  return `${API_BASE}/api/assets/${encodeURIComponent(assetId)}/file`;
}

export function resolveFontFileUrl(fontId: string | null | undefined): string | null {
  if (!fontId) return null;
  return `${API_BASE}/api/fonts/${encodeURIComponent(fontId)}/file`;
}

export const httpClient = {
  get: <T>(path: string) => request<T>(path, { method: 'GET' }),
  post: <T>(path: string, body?: unknown) =>
    request<T>(path, {
      method: 'POST',
      body: body !== undefined ? JSON.stringify(body) : JSON.stringify({}),
    }),
  postForm: <T>(path: string, formData: FormData) => requestFormData<T>(path, formData),
  postFormWithProgress: <T>(
    path: string,
    formData: FormData,
    onProgress?: (percent: number) => void
  ) => requestFormDataWithProgress<T>(path, formData, onProgress),
  put: <T>(path: string, body: unknown) =>
    request<T>(path, {
      method: 'PUT',
      body: JSON.stringify(body),
    }),
  patch: <T>(path: string, body: unknown) =>
    request<T>(path, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
  delete: <T>(path: string) => request<T>(path, { method: 'DELETE' }),
};
