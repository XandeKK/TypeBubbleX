import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import type {
  CleaningExecutionProvider,
  CleaningModelOnnxMetadata,
  CleaningModelOnnxTensorInfo,
} from '../../../shared/types/phase7a.ts';
import { AppError } from '../../middleware/errorHandler.ts';
import {
  GPU_EP_ERROR_CODE,
  gpuDiagnosticsService,
} from '../runtime/gpuDiagnosticsService.ts';
import {
  buildOrtSessionOptions,
  delayMs,
  isCudaOutOfMemoryError,
  registerGpuSessionReleaser,
  releaseAllGpuSessions,
  releaseOtherGpuSessions,
} from '../runtime/gpuSessionCoordinator.ts';

type OrtModule = typeof import('onnxruntime-node');

const require = createRequire(import.meta.url);

export interface CreateSessionOptions {
  /**
   * Must remain false by default: GPU execution must NEVER silently switch to CPU.
   * Only set to true when the caller will surface `entry.fallbackNotice` explicitly to the user.
   */
  allowExplicitCpuFallback?: boolean;
}

interface CachedSessionEntry {
  key: string;
  modelId: string;
  modelPath: string;
  requestedEp: CleaningExecutionProvider;
  activeEp: CleaningExecutionProvider;
  fallbackNotice: string | null;
  session: import('onnxruntime-node').InferenceSession;
  metadata: CleaningModelOnnxMetadata;
  loadedAt: string;
  lastUsedAt: number;
}

function readOnnxRuntimePackageVersion(): string {
  try {
    const pkg = require('onnxruntime-node/package.json') as { version?: string };
    return pkg.version ?? 'unknown';
  } catch {
    return 'unknown';
  }
}

function normalizeTensorShape(shape: unknown): Array<number | string> {
  if (!Array.isArray(shape)) return [];
  return shape.map((dim) => (typeof dim === 'number' || typeof dim === 'string' ? dim : String(dim)));
}

function extractTensorMetadata(
  names: readonly string[],
  rawMeta: unknown
): CleaningModelOnnxTensorInfo[] {
  if (Array.isArray(rawMeta) && rawMeta.length === names.length) {
    return rawMeta.map((item, idx) => {
      const meta = (item ?? {}) as Record<string, unknown>;
      return {
        name: typeof meta.name === 'string' ? meta.name : names[idx],
        type: typeof meta.type === 'string' ? meta.type : 'unknown',
        shape: normalizeTensorShape(meta.shape),
      };
    });
  }
  return names.map((name) => ({
    name,
    type: 'unknown',
    shape: [],
  }));
}

/**
 * Simple async semaphore to cap concurrent ONNX inference sessions / executions
 * so memory usage stays bounded on desktop and laptop hardware.
 */
export class InferenceSemaphore {
  private active = 0;
  private maxConcurrent: number;
  private readonly waiters: Array<() => void> = [];

  constructor(maxConcurrent = 1) {
    this.maxConcurrent = Math.max(1, Math.min(4, maxConcurrent));
  }

  public setLimit(maxConcurrent: number): void {
    this.maxConcurrent = Math.max(1, Math.min(4, maxConcurrent));
    this.drain();
  }

  public getLimit(): number {
    return this.maxConcurrent;
  }

  public getActiveCount(): number {
    return this.active;
  }

  public async acquire(): Promise<() => void> {
    if (this.active < this.maxConcurrent) {
      this.active += 1;
      return this.createReleaser();
    }
    await new Promise<void>((resolve) => {
      this.waiters.push(resolve);
    });
    this.active += 1;
    return this.createReleaser();
  }

  private createReleaser(): () => void {
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.active = Math.max(0, this.active - 1);
      this.drain();
    };
  }

  private drain(): void {
    while (this.active < this.maxConcurrent && this.waiters.length > 0) {
      const next = this.waiters.shift();
      if (next) next();
    }
  }
}

export class OnnxInferenceService {
  private ortPromise: Promise<OrtModule> | null = null;
  private readonly sessions = new Map<string, CachedSessionEntry>();
  private readonly pendingLoads = new Map<string, Promise<CachedSessionEntry>>();
  private readonly semaphore = new InferenceSemaphore(1);
  private readonly ortVersion = readOnnxRuntimePackageVersion();

  constructor() {
    registerGpuSessionReleaser('cleaning_onnx', async (exceptKeys) =>
      this.releaseGpuSessions(exceptKeys)
    );
  }

  public async releaseGpuSessions(exceptKeys?: ReadonlySet<string>): Promise<number> {
    const keysToRelease: string[] = [];
    for (const [key, entry] of this.sessions.entries()) {
      if (entry.activeEp !== 'cpu' && !exceptKeys?.has(key)) {
        keysToRelease.push(key);
      }
    }
    for (const key of keysToRelease) {
      await this.releaseSessionByKey(key);
    }
    return keysToRelease.length;
  }

  public async getOrt(): Promise<OrtModule> {
    if (!this.ortPromise) {
      this.ortPromise = import('onnxruntime-node');
    }
    return this.ortPromise;
  }

  public getRuntimeVersion(): string {
    return this.ortVersion;
  }

  public setMaxConcurrency(limit: number): void {
    this.semaphore.setLimit(limit);
  }

  public getMaxConcurrency(): number {
    return this.semaphore.getLimit();
  }

  public getActiveInferenceCount(): number {
    return this.semaphore.getActiveCount();
  }

  /**
   * Honestly reports execution providers supported by this host platform.
   * Hardware providers (cuda/dml/coreml) are only reported as *candidate* EPs
   * based on OS, and actual activation is verified when creating a session.
   */
  public getCandidateExecutionProviders(): CleaningExecutionProvider[] {
    const providers: CleaningExecutionProvider[] = ['cpu'];
    const platform = process.platform;
    if (platform === 'linux' || platform === 'win32') {
      providers.push('cuda');
    }
    if (platform === 'win32') {
      providers.push('dml');
    }
    if (platform === 'darwin') {
      providers.push('coreml');
    }
    return providers;
  }

  public getMemoryUsageMb(): { rss: number; heapUsed: number; external: number } {
    const mem = process.memoryUsage();
    return {
      rss: Math.round((mem.rss / (1024 * 1024)) * 10) / 10,
      heapUsed: Math.round((mem.heapUsed / (1024 * 1024)) * 10) / 10,
      external: Math.round((mem.external / (1024 * 1024)) * 10) / 10,
    };
  }

  public listLoadedSessions(): Array<{
    modelId: string;
    executionProvider: string;
    loadedAt: string;
  }> {
    return Array.from(this.sessions.values()).map((entry) => ({
      modelId: entry.modelId,
      executionProvider: entry.activeEp,
      loadedAt: entry.loadedAt,
    }));
  }

  /**
   * Loads (or reuses cached) ONNX InferenceSession with strict local path validation,
   * strict GPU verification (no silent CPU fallback), and graph metadata extraction.
   */
  public async getOrCreateSession(
    modelId: string,
    modelPath: string,
    requestedEp: CleaningExecutionProvider = 'cpu',
    options?: CreateSessionOptions
  ): Promise<CachedSessionEntry> {
    const resolvedPath = path.resolve(modelPath);
    if (!fs.existsSync(resolvedPath)) {
      throw new Error(`ONNX model file not found at: ${resolvedPath}`);
    }
    const stat = fs.statSync(resolvedPath);
    if (!stat.isFile() || stat.size < 64) {
      throw new Error(`ONNX model file is empty or corrupted (${stat.size} bytes).`);
    }

    const allowFallback = Boolean(options?.allowExplicitCpuFallback);
    const cacheKey = `${resolvedPath}::${requestedEp}::${allowFallback ? 'explicit_fallback' : 'strict'}`;
    const cached = this.sessions.get(cacheKey);
    if (cached) {
      cached.lastUsedAt = Date.now();
      return cached;
    }

    const inflight = this.pendingLoads.get(cacheKey);
    if (inflight) {
      return inflight;
    }

    const loadPromise = this.createSessionInternal(
      cacheKey,
      modelId,
      resolvedPath,
      requestedEp,
      allowFallback
    );
    this.pendingLoads.set(cacheKey, loadPromise);
    try {
      const entry = await loadPromise;
      this.sessions.set(cacheKey, entry);
      return entry;
    } finally {
      this.pendingLoads.delete(cacheKey);
    }
  }

  private async createSessionInternal(
    cacheKey: string,
    modelId: string,
    resolvedPath: string,
    requestedEp: CleaningExecutionProvider,
    allowExplicitCpuFallback: boolean
  ): Promise<CachedSessionEntry> {
    const ort = await this.getOrt();
    const cpuCount = Math.max(1, os.cpus().length);
    const intraOpNumThreads = Math.max(1, Math.min(4, Math.floor(cpuCount / 2) || 1));

    const t0 = Date.now();
    let session: import('onnxruntime-node').InferenceSession | null = null;
    let activeEp: CleaningExecutionProvider = 'cpu';
    let fallbackNotice: string | null = null;

    if (requestedEp !== 'cpu') {
      try {
        // Reclaim GPU VRAM held by any previously loaded detection/inpainting/OCR GPU sessions
        // before creating a new hardware-accelerated session.
        await releaseOtherGpuSessions('cleaning_onnx', new Set([cacheKey]));

        if (requestedEp === 'cuda') {
          await gpuDiagnosticsService.ensureCudaReadyForInference();
        }
        // Strict single-EP options tuned for bounded GPU VRAM (enableMemPattern: false on CUDA).
        try {
          session = await ort.InferenceSession.create(
            resolvedPath,
            buildOrtSessionOptions(requestedEp, { intraOpNumThreads })
          );
        } catch (firstErr) {
          if (requestedEp === 'cuda' && isCudaOutOfMemoryError(firstErr)) {
            console.warn(
              `[TypeBubbleX][ONNX] CUDA OOM initializing '${modelId}'; releasing all resident GPU sessions and retrying in low-memory mode...`
            );
            await releaseAllGpuSessions();
            await delayMs(150);
            session = await ort.InferenceSession.create(
              resolvedPath,
              buildOrtSessionOptions('cuda', { lowMemoryMode: true })
            );
          } else {
            throw firstErr;
          }
        }
        activeEp = requestedEp;
      } catch (err) {
        const diagnosticMessage = gpuDiagnosticsService.formatGpuExecutionError(err, requestedEp);
        if (!allowExplicitCpuFallback) {
          throw new AppError(500, GPU_EP_ERROR_CODE, diagnosticMessage);
        }
        fallbackNotice = `Explicit CPU fallback activated because '${requestedEp}' failed: ${diagnosticMessage}`;
        console.warn(`[TypeBubbleX][ONNX] ${fallbackNotice}`);
        session = null;
      }
    }

    if (!session) {
      session = await ort.InferenceSession.create(
        resolvedPath,
        buildOrtSessionOptions('cpu', { intraOpNumThreads })
      );
      activeEp = 'cpu';
    }

    const loadTimeMs = Date.now() - t0;
    const rawSession = session as unknown as {
      inputNames: readonly string[];
      outputNames: readonly string[];
      inputMetadata?: unknown;
      outputMetadata?: unknown;
    };

    const metadata: CleaningModelOnnxMetadata = {
      inputs: extractTensorMetadata(rawSession.inputNames, rawSession.inputMetadata),
      outputs: extractTensorMetadata(rawSession.outputNames, rawSession.outputMetadata),
      executionProvider: activeEp,
      loadTimeMs,
    };

    return {
      key: cacheKey,
      modelId,
      modelPath: resolvedPath,
      requestedEp,
      activeEp,
      fallbackNotice,
      session,
      metadata,
      loadedAt: new Date().toISOString(),
      lastUsedAt: Date.now(),
    };
  }

  /**
   * Inspects an ONNX model's graph inputs/outputs by loading it via onnxruntime-node.
   * Optionally keeps the session cached or releases it immediately.
   */
  public async inspectModel(
    modelId: string,
    modelPath: string,
    requestedEp: CleaningExecutionProvider = 'cpu',
    keepCached = false
  ): Promise<CleaningModelOnnxMetadata> {
    const entry = await this.getOrCreateSession(modelId, modelPath, requestedEp);
    const metadata = entry.metadata;
    if (!keepCached) {
      await this.releaseSessionByKey(entry.key);
    }
    return metadata;
  }

  /**
   * Runs a callback inside the bounded concurrency semaphore so heavy ONNX passes
   * never overwhelm host RAM/CPU.
   */
  public async withInferenceSlot<T>(task: () => Promise<T>): Promise<T> {
    const release = await this.semaphore.acquire();
    try {
      return await task();
    } finally {
      release();
    }
  }

  public async releaseSessionsForModel(modelId: string): Promise<void> {
    const keysToRelease: string[] = [];
    for (const [key, entry] of this.sessions.entries()) {
      if (entry.modelId === modelId) {
        keysToRelease.push(key);
      }
    }
    for (const key of keysToRelease) {
      await this.releaseSessionByKey(key);
    }
  }

  public async releaseSessionByKey(cacheKey: string): Promise<void> {
    const entry = this.sessions.get(cacheKey);
    if (!entry) return;
    this.sessions.delete(cacheKey);
    try {
      await entry.session.release();
    } catch {
      // Ignore release errors during cleanup
    }
  }

  public async releaseAllSessions(): Promise<void> {
    const keys = Array.from(this.sessions.keys());
    for (const key of keys) {
      await this.releaseSessionByKey(key);
    }
  }
}

export const onnxInferenceService = new OnnxInferenceService();
