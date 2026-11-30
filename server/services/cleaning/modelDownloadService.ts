import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import type {
  CleaningModelCatalogEntry,
  CleaningModelDownloadState,
} from '../../../shared/types/phase7a.ts';
import { ALLOWED_MODEL_DOWNLOAD_HOSTS } from './modelCatalog.ts';

interface ActiveDownloadTask {
  modelId: string;
  abortController: AbortController;
  reason: 'none' | 'pause' | 'cancel';
  promise: Promise<void>;
}

export interface DownloadOptions {
  targetDir: string;
  overrideUrl?: string;
  allowLocalhostForTest?: boolean;
  onCompleted?: (result: {
    filePath: string;
    actualSizeBytes: number;
    actualSha256: string;
    sha256Verified: boolean;
  }) => Promise<void> | void;
}

function isPrivateIpAddress(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const parts = ip.split('.').map(Number);
    if (parts[0] === 10) return true;
    if (parts[0] === 127) return true;
    if (parts[0] === 0) return true;
    if (parts[0] === 169 && parts[1] === 254) return true;
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
    if (parts[0] === 192 && parts[1] === 168) return true;
    return false;
  }
  if (net.isIPv6(ip)) {
    const normalized = ip.toLowerCase();
    return (
      normalized === '::1' ||
      normalized === '::' ||
      normalized.startsWith('fc') ||
      normalized.startsWith('fd') ||
      normalized.startsWith('fe80')
    );
  }
  return false;
}

export function assertSafeModelDownloadUrl(
  rawUrl: string,
  allowLocalhostForTest = false
): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('Invalid model download URL.');
  }

  const host = parsed.hostname.toLowerCase();
  if (allowLocalhostForTest && (host === '127.0.0.1' || host === 'localhost')) {
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error('Test model URL must use HTTP or HTTPS.');
    }
    return parsed;
  }

  if (parsed.protocol !== 'https:') {
    throw new Error('Model downloads must use HTTPS.');
  }

  if (net.isIP(host) && isPrivateIpAddress(host)) {
    throw new Error('Private or loopback IP addresses are blocked for model downloads.');
  }

  const hostAllowed =
    ALLOWED_MODEL_DOWNLOAD_HOSTS.has(host) ||
    host.endsWith('.huggingface.co') ||
    host.endsWith('.hf.co') ||
    host.endsWith('.xethub.hf.co');

  if (!hostAllowed) {
    throw new Error(`Host "${host}" is not in the allowlisted HuggingFace model hosts.`);
  }

  return parsed;
}

export function resolveSafeModelFilePath(targetDir: string, fileName: string): string {
  const baseDir = path.resolve(targetDir);
  const safeBaseName = path.basename(fileName);
  if (!safeBaseName || safeBaseName !== fileName || safeBaseName.includes('..')) {
    throw new Error(`Invalid model filename: ${fileName}`);
  }
  const fullPath = path.resolve(baseDir, safeBaseName);
  if (fullPath !== baseDir && !fullPath.startsWith(baseDir + path.sep)) {
    throw new Error('Resolved model path escapes the configured models directory.');
  }
  return fullPath;
}

export async function computeFileSha256(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('error', reject);
    stream.on('end', () => resolve(hash.digest('hex')));
  });
}

function makeIdleState(totalBytes = 0): CleaningModelDownloadState {
  return {
    status: 'idle',
    downloadedBytes: 0,
    totalBytes,
    progress: 0,
    speedBytesPerSec: 0,
    error: null,
    updatedAt: new Date().toISOString(),
  };
}

export interface BundleDownloadArtifact {
  key: string;
  targetDir: string;
  fileName: string;
  downloadUrl: string;
  sizeBytes: number;
  sha256: string;
}

export interface BundleDownloadArtifactResult {
  key: string;
  filePath: string;
  actualSizeBytes: number;
  actualSha256: string;
  sha256Verified: boolean;
  reusedExisting: boolean;
}

export interface BundleDownloadOptions {
  allowLocalhostForTest?: boolean;
  onCompleted?: (results: BundleDownloadArtifactResult[]) => Promise<void> | void;
}

export class ModelDownloadService {
  private readonly states = new Map<string, CleaningModelDownloadState>();
  private readonly activeTasks = new Map<string, ActiveDownloadTask>();

  public getDownloadState(model: CleaningModelCatalogEntry, targetDir: string): CleaningModelDownloadState {
    const existing = this.states.get(model.id);
    if (existing) {
      return { ...existing };
    }

    // Check if there is a paused .part file on disk from an earlier session
    try {
      const finalPath = resolveSafeModelFilePath(targetDir, model.fileName);
      const partPath = `${finalPath}.part`;
      if (fs.existsSync(partPath)) {
        const partSize = fs.statSync(partPath).size;
        if (partSize > 0) {
          return {
            status: 'paused',
            downloadedBytes: partSize,
            totalBytes: model.sizeBytes,
            progress: model.sizeBytes > 0 ? Math.min(99, Math.round((partSize / model.sizeBytes) * 100)) : 0,
            speedBytesPerSec: 0,
            error: null,
            updatedAt: new Date().toISOString(),
          };
        }
      }
    } catch {
      // Ignore inspection errors
    }

    return makeIdleState(model.sizeBytes);
  }

  public getBundleDownloadState(
    modelId: string,
    artifacts: BundleDownloadArtifact[]
  ): CleaningModelDownloadState {
    const existing = this.states.get(modelId);
    if (existing) {
      return { ...existing };
    }

    const totalBytes = artifacts.reduce((sum, a) => sum + Math.max(0, a.sizeBytes), 0);
    let partialBytes = 0;
    let hasPartFile = false;

    for (const artifact of artifacts) {
      try {
        const finalPath = resolveSafeModelFilePath(artifact.targetDir, artifact.fileName);
        const partPath = `${finalPath}.part`;
        if (fs.existsSync(finalPath) && fs.statSync(finalPath).isFile()) {
          partialBytes += fs.statSync(finalPath).size;
        } else if (fs.existsSync(partPath)) {
          const partSize = fs.statSync(partPath).size;
          if (partSize > 0) {
            hasPartFile = true;
            partialBytes += partSize;
          }
        }
      } catch {
        // Ignore inspection errors
      }
    }

    if (hasPartFile) {
      return {
        status: 'paused',
        downloadedBytes: partialBytes,
        totalBytes,
        progress: totalBytes > 0 ? Math.min(99, Math.round((partialBytes / totalBytes) * 100)) : 0,
        speedBytesPerSec: 0,
        error: null,
        updatedAt: new Date().toISOString(),
      };
    }

    return makeIdleState(totalBytes);
  }

  public startDownload(
    model: CleaningModelCatalogEntry,
    options: DownloadOptions
  ): CleaningModelDownloadState {
    const existingTask = this.activeTasks.get(model.id);
    if (existingTask) {
      return this.getDownloadState(model, options.targetDir);
    }

    const downloadUrl = options.overrideUrl ?? model.downloadUrl;
    assertSafeModelDownloadUrl(downloadUrl, options.allowLocalhostForTest);

    fs.mkdirSync(path.resolve(options.targetDir), { recursive: true });
    const finalPath = resolveSafeModelFilePath(options.targetDir, model.fileName);
    const partPath = `${finalPath}.part`;

    const existingBytes = fs.existsSync(partPath) ? fs.statSync(partPath).size : 0;
    const initialState: CleaningModelDownloadState = {
      status: 'downloading',
      downloadedBytes: existingBytes,
      totalBytes: model.sizeBytes,
      progress:
        model.sizeBytes > 0
          ? Math.min(99, Math.round((existingBytes / model.sizeBytes) * 100))
          : 0,
      speedBytesPerSec: 0,
      error: null,
      updatedAt: new Date().toISOString(),
    };
    this.states.set(model.id, initialState);

    const abortController = new AbortController();
    const task: ActiveDownloadTask = {
      modelId: model.id,
      abortController,
      reason: 'none',
      promise: Promise.resolve(),
    };

    task.promise = this.runDownload(model, downloadUrl, finalPath, partPath, task, options)
      .catch((err) => {
        const message = err instanceof Error ? err.message : 'Model download failed.';
        if (task.reason === 'pause') {
          const currentSize = fs.existsSync(partPath) ? fs.statSync(partPath).size : 0;
          this.states.set(model.id, {
            status: 'paused',
            downloadedBytes: currentSize,
            totalBytes: model.sizeBytes,
            progress:
              model.sizeBytes > 0
                ? Math.min(99, Math.round((currentSize / model.sizeBytes) * 100))
                : 0,
            speedBytesPerSec: 0,
            error: null,
            updatedAt: new Date().toISOString(),
          });
        } else if (task.reason === 'cancel') {
          if (fs.existsSync(partPath)) {
            try {
              fs.unlinkSync(partPath);
            } catch {
              // Ignore cleanup failure
            }
          }
          this.states.set(model.id, {
            status: 'cancelled',
            downloadedBytes: 0,
            totalBytes: model.sizeBytes,
            progress: 0,
            speedBytesPerSec: 0,
            error: null,
            updatedAt: new Date().toISOString(),
          });
        } else {
          this.states.set(model.id, {
            status: 'failed',
            downloadedBytes: fs.existsSync(partPath) ? fs.statSync(partPath).size : 0,
            totalBytes: model.sizeBytes,
            progress: this.states.get(model.id)?.progress ?? 0,
            speedBytesPerSec: 0,
            error: message,
            updatedAt: new Date().toISOString(),
          });
        }
      })
      .finally(() => {
        if (this.activeTasks.get(model.id) === task) {
          this.activeTasks.delete(model.id);
        }
      });

    this.activeTasks.set(model.id, task);
    return { ...initialState };
  }

  public startBundleDownload(
    modelId: string,
    artifacts: BundleDownloadArtifact[],
    options: BundleDownloadOptions = {}
  ): CleaningModelDownloadState {
    const existingTask = this.activeTasks.get(modelId);
    if (existingTask) {
      return this.getBundleDownloadState(modelId, artifacts);
    }

    if (artifacts.length === 0) {
      throw new Error(`Model "${modelId}" has no downloadable artifacts.`);
    }

    for (const artifact of artifacts) {
      assertSafeModelDownloadUrl(artifact.downloadUrl, options.allowLocalhostForTest);
      fs.mkdirSync(path.resolve(artifact.targetDir), { recursive: true });
      resolveSafeModelFilePath(artifact.targetDir, artifact.fileName);
    }

    const totalBytes = artifacts.reduce((sum, a) => sum + Math.max(0, a.sizeBytes), 0);
    const computeOnDiskBytes = (): number => {
      let bytes = 0;
      for (const a of artifacts) {
        const fp = resolveSafeModelFilePath(a.targetDir, a.fileName);
        const pp = `${fp}.part`;
        if (fs.existsSync(fp) && fs.statSync(fp).isFile()) {
          bytes += fs.statSync(fp).size;
        } else if (fs.existsSync(pp)) {
          bytes += fs.statSync(pp).size;
        }
      }
      return bytes;
    };

    const existingBytes = computeOnDiskBytes();
    const initialState: CleaningModelDownloadState = {
      status: 'downloading',
      downloadedBytes: existingBytes,
      totalBytes,
      progress: totalBytes > 0 ? Math.min(99, Math.round((existingBytes / totalBytes) * 100)) : 0,
      speedBytesPerSec: 0,
      error: null,
      updatedAt: new Date().toISOString(),
    };
    this.states.set(modelId, initialState);

    const abortController = new AbortController();
    const task: ActiveDownloadTask = {
      modelId,
      abortController,
      reason: 'none',
      promise: Promise.resolve(),
    };

    task.promise = this.runBundleDownload(modelId, artifacts, totalBytes, task, options)
      .catch((err) => {
        const message = err instanceof Error ? err.message : 'Model bundle download failed.';
        if (task.reason === 'pause') {
          const currentSize = computeOnDiskBytes();
          this.states.set(modelId, {
            status: 'paused',
            downloadedBytes: currentSize,
            totalBytes,
            progress:
              totalBytes > 0 ? Math.min(99, Math.round((currentSize / totalBytes) * 100)) : 0,
            speedBytesPerSec: 0,
            error: null,
            updatedAt: new Date().toISOString(),
          });
        } else if (task.reason === 'cancel') {
          for (const artifact of artifacts) {
            const fp = resolveSafeModelFilePath(artifact.targetDir, artifact.fileName);
            const pp = `${fp}.part`;
            if (fs.existsSync(pp)) {
              try {
                fs.unlinkSync(pp);
              } catch {
                // Ignore cleanup failure
              }
            }
          }
          this.states.set(modelId, {
            status: 'cancelled',
            downloadedBytes: 0,
            totalBytes,
            progress: 0,
            speedBytesPerSec: 0,
            error: null,
            updatedAt: new Date().toISOString(),
          });
        } else {
          this.states.set(modelId, {
            status: 'failed',
            downloadedBytes: computeOnDiskBytes(),
            totalBytes,
            progress: this.states.get(modelId)?.progress ?? 0,
            speedBytesPerSec: 0,
            error: message,
            updatedAt: new Date().toISOString(),
          });
        }
      })
      .finally(() => {
        if (this.activeTasks.get(modelId) === task) {
          this.activeTasks.delete(modelId);
        }
      });

    this.activeTasks.set(modelId, task);
    return { ...initialState };
  }

  public async waitForDownload(modelId: string): Promise<CleaningModelDownloadState | null> {
    const active = this.activeTasks.get(modelId);
    if (active) {
      await active.promise;
    }
    return this.states.get(modelId) ?? null;
  }

  public pauseDownload(model: CleaningModelCatalogEntry, targetDir: string): CleaningModelDownloadState {
    const task = this.activeTasks.get(model.id);
    if (task) {
      task.reason = 'pause';
      task.abortController.abort();
    }
    const finalPath = resolveSafeModelFilePath(targetDir, model.fileName);
    const partPath = `${finalPath}.part`;
    const partSize = fs.existsSync(partPath) ? fs.statSync(partPath).size : 0;
    const nextState: CleaningModelDownloadState = {
      status: 'paused',
      downloadedBytes: partSize,
      totalBytes: model.sizeBytes,
      progress:
        model.sizeBytes > 0 ? Math.min(99, Math.round((partSize / model.sizeBytes) * 100)) : 0,
      speedBytesPerSec: 0,
      error: null,
      updatedAt: new Date().toISOString(),
    };
    this.states.set(model.id, nextState);
    return { ...nextState };
  }

  public pauseBundleDownload(
    modelId: string,
    artifacts: BundleDownloadArtifact[]
  ): CleaningModelDownloadState {
    const task = this.activeTasks.get(modelId);
    if (task) {
      task.reason = 'pause';
      task.abortController.abort();
    }
    const totalBytes = artifacts.reduce((sum, a) => sum + Math.max(0, a.sizeBytes), 0);
    let currentBytes = 0;
    for (const a of artifacts) {
      const fp = resolveSafeModelFilePath(a.targetDir, a.fileName);
      const pp = `${fp}.part`;
      if (fs.existsSync(fp) && fs.statSync(fp).isFile()) {
        currentBytes += fs.statSync(fp).size;
      } else if (fs.existsSync(pp)) {
        currentBytes += fs.statSync(pp).size;
      }
    }
    const nextState: CleaningModelDownloadState = {
      status: 'paused',
      downloadedBytes: currentBytes,
      totalBytes,
      progress: totalBytes > 0 ? Math.min(99, Math.round((currentBytes / totalBytes) * 100)) : 0,
      speedBytesPerSec: 0,
      error: null,
      updatedAt: new Date().toISOString(),
    };
    this.states.set(modelId, nextState);
    return { ...nextState };
  }

  public cancelDownload(model: CleaningModelCatalogEntry, targetDir: string): CleaningModelDownloadState {
    const task = this.activeTasks.get(model.id);
    if (task) {
      task.reason = 'cancel';
      task.abortController.abort();
    }
    const finalPath = resolveSafeModelFilePath(targetDir, model.fileName);
    const partPath = `${finalPath}.part`;
    if (fs.existsSync(partPath)) {
      try {
        fs.unlinkSync(partPath);
      } catch {
        // Ignore cleanup failure
      }
    }
    const nextState: CleaningModelDownloadState = {
      status: 'cancelled',
      downloadedBytes: 0,
      totalBytes: model.sizeBytes,
      progress: 0,
      speedBytesPerSec: 0,
      error: null,
      updatedAt: new Date().toISOString(),
    };
    this.states.set(model.id, nextState);
    return { ...nextState };
  }

  public cancelBundleDownload(
    modelId: string,
    artifacts: BundleDownloadArtifact[]
  ): CleaningModelDownloadState {
    const task = this.activeTasks.get(modelId);
    if (task) {
      task.reason = 'cancel';
      task.abortController.abort();
    }
    const totalBytes = artifacts.reduce((sum, a) => sum + Math.max(0, a.sizeBytes), 0);
    for (const a of artifacts) {
      const fp = resolveSafeModelFilePath(a.targetDir, a.fileName);
      const pp = `${fp}.part`;
      if (fs.existsSync(pp)) {
        try {
          fs.unlinkSync(pp);
        } catch {
          // Ignore cleanup failure
        }
      }
    }
    const nextState: CleaningModelDownloadState = {
      status: 'cancelled',
      downloadedBytes: 0,
      totalBytes,
      progress: 0,
      speedBytesPerSec: 0,
      error: null,
      updatedAt: new Date().toISOString(),
    };
    this.states.set(modelId, nextState);
    return { ...nextState };
  }

  public clearState(modelId: string): void {
    this.states.delete(modelId);
  }

  private async fetchFollowingSafeRedirects(
    initialUrl: string,
    headers: Record<string, string>,
    signal: AbortSignal,
    allowLocalhostForTest: boolean
  ): Promise<Response> {
    let currentUrl = initialUrl;
    for (let redirects = 0; redirects < 8; redirects++) {
      assertSafeModelDownloadUrl(currentUrl, allowLocalhostForTest);
      const response = await fetch(currentUrl, {
        method: 'GET',
        headers,
        redirect: 'manual',
        signal,
      });

      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location');
        if (!location) {
          throw new Error(`HTTP ${response.status} redirect missing Location header.`);
        }
        currentUrl = new URL(location, currentUrl).toString();
        continue;
      }

      return response;
    }

    throw new Error('Too many HTTP redirects while downloading model.');
  }

  private async downloadSingleArtifactWithResume(
    artifact: {
      fileName: string;
      downloadUrl: string;
      sizeBytes: number;
      sha256: string;
      finalPath: string;
      partPath: string;
    },
    task: ActiveDownloadTask,
    allowLocalhostForTest: boolean,
    onProgress: (artifactDownloadedBytes: number, artifactTotalBytes: number, speedBytesPerSec: number) => void,
    onVerifying: (artifactDownloadedBytes: number) => void
  ): Promise<{
    filePath: string;
    actualSizeBytes: number;
    actualSha256: string;
    sha256Verified: boolean;
  }> {
    let resumeOffset = fs.existsSync(artifact.partPath) ? fs.statSync(artifact.partPath).size : 0;
    const headers: Record<string, string> = {
      'User-Agent': 'TypeBubbleX-ModelManager/1.0',
    };
    if (resumeOffset > 0) {
      headers.Range = `bytes=${resumeOffset}-`;
    }

    let response = await this.fetchFollowingSafeRedirects(
      artifact.downloadUrl,
      headers,
      task.abortController.signal,
      allowLocalhostForTest
    );

    if (response.status === 416 && resumeOffset > 0) {
      fs.unlinkSync(artifact.partPath);
      resumeOffset = 0;
      delete headers.Range;
      response = await this.fetchFollowingSafeRedirects(
        artifact.downloadUrl,
        headers,
        task.abortController.signal,
        allowLocalhostForTest
      );
    }

    if (!response.ok && response.status !== 206) {
      throw new Error(
        `Model download failed for ${artifact.fileName} with HTTP ${response.status} ${response.statusText}.`
      );
    }

    const isResuming = response.status === 206 && resumeOffset > 0;
    if (!isResuming) {
      resumeOffset = 0;
    }

    const contentLengthHeader = response.headers.get('content-length');
    const contentLength = contentLengthHeader ? Number(contentLengthHeader) : 0;
    const totalBytes =
      contentLength > 0 ? resumeOffset + contentLength : artifact.sizeBytes || 0;

    if (!response.body) {
      throw new Error('Remote response did not contain a readable stream.');
    }

    const writeStream = fs.createWriteStream(artifact.partPath, {
      flags: isResuming ? 'a' : 'w',
    });
    let streamError: Error | null = null;
    writeStream.on('error', (err) => {
      streamError = err;
    });

    let downloadedBytes = resumeOffset;
    const startedAt = Date.now();
    let lastReportAt = 0;

    const reader = response.body.getReader();
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value || value.byteLength === 0) continue;
        if (streamError) throw streamError;

        if (!writeStream.write(value)) {
          await new Promise<void>((resolve, reject) => {
            const onDrain = () => {
              writeStream.off('error', onError);
              resolve();
            };
            const onError = (err: Error) => {
              writeStream.off('drain', onDrain);
              reject(err);
            };
            writeStream.once('drain', onDrain);
            writeStream.once('error', onError);
          });
        }

        downloadedBytes += value.byteLength;
        const now = Date.now();
        if (now - lastReportAt >= 200) {
          lastReportAt = now;
          const elapsedSec = Math.max(0.05, (now - startedAt) / 1000);
          const sessionBytes = Math.max(0, downloadedBytes - resumeOffset);
          onProgress(downloadedBytes, totalBytes, Math.round(sessionBytes / elapsedSec));
        }
      }

      if (streamError) throw streamError;

      await new Promise<void>((resolve, reject) => {
        writeStream.end((err?: Error | null) => {
          if (err) reject(err);
          else resolve();
        });
      });
    } catch (err) {
      writeStream.destroy();
      try {
        await reader.cancel();
      } catch {
        // Ignore reader cancel error
      }
      throw err;
    }

    onVerifying(downloadedBytes);

    const actualSha256 = await computeFileSha256(artifact.partPath);
    const expectedSha256 = artifact.sha256.trim().toLowerCase();
    const sha256Verified = expectedSha256.length === 64 ? actualSha256 === expectedSha256 : false;

    if (expectedSha256.length === 64 && !sha256Verified) {
      try {
        fs.unlinkSync(artifact.partPath);
      } catch {
        // Ignore unlink failure
      }
      throw new Error(
        `SHA-256 checksum mismatch for ${artifact.fileName}. Expected ${expectedSha256.slice(0, 12)}..., got ${actualSha256.slice(0, 12)}.... Partial file removed.`
      );
    }

    fs.renameSync(artifact.partPath, artifact.finalPath);
    const actualSizeBytes = fs.statSync(artifact.finalPath).size;

    return {
      filePath: artifact.finalPath,
      actualSizeBytes,
      actualSha256,
      sha256Verified,
    };
  }

  private async runDownload(
    model: CleaningModelCatalogEntry,
    downloadUrl: string,
    finalPath: string,
    partPath: string,
    task: ActiveDownloadTask,
    options: DownloadOptions
  ): Promise<void> {
    const result = await this.downloadSingleArtifactWithResume(
      {
        fileName: model.fileName,
        downloadUrl,
        sizeBytes: model.sizeBytes,
        sha256: model.sha256,
        finalPath,
        partPath,
      },
      task,
      Boolean(options.allowLocalhostForTest),
      (downloadedBytes, totalBytes, speedBytesPerSec) => {
        this.states.set(model.id, {
          status: 'downloading',
          downloadedBytes,
          totalBytes,
          progress:
            totalBytes > 0 ? Math.min(99, Math.round((downloadedBytes / totalBytes) * 100)) : 0,
          speedBytesPerSec,
          error: null,
          updatedAt: new Date().toISOString(),
        });
      },
      (downloadedBytes) => {
        this.states.set(model.id, {
          status: 'verifying',
          downloadedBytes,
          totalBytes: Math.max(model.sizeBytes, downloadedBytes),
          progress: 99,
          speedBytesPerSec: 0,
          error: null,
          updatedAt: new Date().toISOString(),
        });
      }
    );

    if (options.onCompleted) {
      await options.onCompleted(result);
    }

    this.states.set(model.id, {
      status: 'completed',
      downloadedBytes: result.actualSizeBytes,
      totalBytes: result.actualSizeBytes,
      progress: 100,
      speedBytesPerSec: 0,
      error: null,
      updatedAt: new Date().toISOString(),
    });
  }

  private async runBundleDownload(
    modelId: string,
    artifacts: BundleDownloadArtifact[],
    initialTotalBytes: number,
    task: ActiveDownloadTask,
    options: BundleDownloadOptions
  ): Promise<void> {
    const results: BundleDownloadArtifactResult[] = [];
    let completedBytes = 0;
    let totalBytes = initialTotalBytes;

    for (const artifact of artifacts) {
      if (task.abortController.signal.aborted) {
        throw new Error('Download aborted.');
      }

      const finalPath = resolveSafeModelFilePath(artifact.targetDir, artifact.fileName);
      const partPath = `${finalPath}.part`;

      // Reuse already-installed verified artifact (prevents duplicating shared files such as vocab.txt)
      if (fs.existsSync(finalPath) && fs.statSync(finalPath).isFile()) {
        const existingSha256 = await computeFileSha256(finalPath);
        const expectedSha256 = artifact.sha256.trim().toLowerCase();
        if (expectedSha256.length === 64 && existingSha256 === expectedSha256) {
          const existingSize = fs.statSync(finalPath).size;
          completedBytes += existingSize;
          results.push({
            key: artifact.key,
            filePath: finalPath,
            actualSizeBytes: existingSize,
            actualSha256: existingSha256,
            sha256Verified: true,
            reusedExisting: true,
          });
          this.states.set(modelId, {
            status: 'downloading',
            downloadedBytes: completedBytes,
            totalBytes: Math.max(totalBytes, completedBytes),
            progress:
              totalBytes > 0 ? Math.min(99, Math.round((completedBytes / totalBytes) * 100)) : 0,
            speedBytesPerSec: 0,
            error: null,
            updatedAt: new Date().toISOString(),
          });
          continue;
        }
      }

      const singleResult = await this.downloadSingleArtifactWithResume(
        {
          fileName: artifact.fileName,
          downloadUrl: artifact.downloadUrl,
          sizeBytes: artifact.sizeBytes,
          sha256: artifact.sha256,
          finalPath,
          partPath,
        },
        task,
        Boolean(options.allowLocalhostForTest),
        (artifactDownloadedBytes, artifactTotalBytes, speedBytesPerSec) => {
          const aggregateDownloaded = completedBytes + artifactDownloadedBytes;
          const adjustedTotal = Math.max(
            totalBytes,
            completedBytes + artifactTotalBytes,
            aggregateDownloaded
          );
          totalBytes = adjustedTotal;
          this.states.set(modelId, {
            status: 'downloading',
            downloadedBytes: aggregateDownloaded,
            totalBytes: adjustedTotal,
            progress:
              adjustedTotal > 0
                ? Math.min(99, Math.round((aggregateDownloaded / adjustedTotal) * 100))
                : 0,
            speedBytesPerSec,
            error: null,
            updatedAt: new Date().toISOString(),
          });
        },
        (artifactDownloadedBytes) => {
          const aggregateDownloaded = completedBytes + artifactDownloadedBytes;
          this.states.set(modelId, {
            status: 'verifying',
            downloadedBytes: aggregateDownloaded,
            totalBytes: Math.max(totalBytes, aggregateDownloaded),
            progress: 99,
            speedBytesPerSec: 0,
            error: null,
            updatedAt: new Date().toISOString(),
          });
        }
      );

      completedBytes += singleResult.actualSizeBytes;
      results.push({
        key: artifact.key,
        filePath: singleResult.filePath,
        actualSizeBytes: singleResult.actualSizeBytes,
        actualSha256: singleResult.actualSha256,
        sha256Verified: singleResult.sha256Verified,
        reusedExisting: false,
      });
    }

    if (options.onCompleted) {
      await options.onCompleted(results);
    }

    const finalTotalBytes = results.reduce((sum, r) => sum + r.actualSizeBytes, 0);
    this.states.set(modelId, {
      status: 'completed',
      downloadedBytes: finalTotalBytes,
      totalBytes: finalTotalBytes,
      progress: 100,
      speedBytesPerSec: 0,
      error: null,
      updatedAt: new Date().toISOString(),
    });
  }
}

export const modelDownloadService = new ModelDownloadService();
