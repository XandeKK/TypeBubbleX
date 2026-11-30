import { execFileSync } from 'node:child_process';
import type * as ort from 'onnxruntime-node';
import type { CleaningExecutionProvider } from '../../../shared/types/phase7a.ts';

export type GpuSessionReleaser = (exceptKeys?: ReadonlySet<string>) => Promise<number>;

export interface GpuVramSnapshot {
  totalMb: number;
  usedMb: number;
  freeMb: number;
}

const gpuReleasers = new Map<string, GpuSessionReleaser>();

/**
 * Registers a subsystem's GPU session cache releaser so heavy CUDA models
 * (e.g. RF-DETR Seg 2XL, LaMa Manga ONNX, PaddleOCR, Manga OCR) never stay
 * pinned simultaneously in VRAM and cause OOM / cuBLAS allocation failures
 * on 6–8 GB consumer GPUs.
 */
export function registerGpuSessionReleaser(
  ownerId: string,
  releaseFn: GpuSessionReleaser
): void {
  gpuReleasers.set(ownerId, releaseFn);
}

/**
 * Releases cached GPU sessions across all registered subsystems except any keys
 * explicitly preserved for the calling owner.
 */
export async function releaseOtherGpuSessions(
  callerOwnerId: string,
  exceptKeysForCaller?: ReadonlySet<string>
): Promise<number> {
  let releasedTotal = 0;
  for (const [ownerId, releaseFn] of gpuReleasers.entries()) {
    try {
      const keep = ownerId === callerOwnerId ? exceptKeysForCaller : undefined;
      releasedTotal += await releaseFn(keep);
    } catch {
      // Ignore cleanup errors during GPU eviction
    }
  }
  return releasedTotal;
}

/**
 * Releases ALL resident GPU sessions across every registered subsystem.
 */
export async function releaseAllGpuSessions(): Promise<number> {
  let releasedTotal = 0;
  for (const releaseFn of gpuReleasers.values()) {
    try {
      releasedTotal += await releaseFn(undefined);
    } catch {
      // Ignore cleanup errors during GPU eviction
    }
  }
  return releasedTotal;
}

/**
 * Queries real-time NVIDIA GPU VRAM usage (MB) via `nvidia-smi`.
 * Returns null cleanly when nvidia-smi is unavailable.
 */
export function queryGpuVramSnapshot(): GpuVramSnapshot | null {
  try {
    const out = execFileSync(
      'nvidia-smi',
      ['--query-gpu=memory.total,memory.used,memory.free', '--format=csv,noheader,nounits'],
      {
        encoding: 'utf8',
        timeout: 2000,
        stdio: ['ignore', 'pipe', 'ignore'],
      }
    ).trim();
    if (!out) return null;
    const firstLine = out.split(/\r?\n/)[0] ?? '';
    const parts = firstLine.split(',').map((s) => Number(s.trim()));
    if (parts.length < 3 || parts.some((n) => !Number.isFinite(n))) {
      return null;
    }
    return {
      totalMb: Math.round(parts[0]),
      usedMb: Math.round(parts[1]),
      freeMb: Math.round(parts[2]),
    };
  } catch {
    return null;
  }
}

/**
 * Detects CUDA VRAM exhaustion / cuBLAS resource allocation failures.
 */
export function isCudaOutOfMemoryError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return (
    /BFCArena::AllocateRawInternal/i.test(msg) ||
    /Failed to allocate memory for requested buffer/i.test(msg) ||
    /CUBLAS failure 3\b/i.test(msg) ||
    /CUBLAS_STATUS_ALLOC_FAILED/i.test(msg) ||
    /cublasCreate\(&cublas_handle_\)/i.test(msg) ||
    /cudaErrorMemoryAllocation/i.test(msg) ||
    /CUDA out of memory/i.test(msg) ||
    /out of memory.*cuda/i.test(msg)
  );
}

/**
 * Builds ONNX Runtime session options tuned for stable GPU VRAM consumption
 * (disables per-session static memory pattern lock-in on CUDA and caps CPU
 * thread fan-out so cuBLAS/CUDA handles stay minimal on 8 GB GPUs).
 */
export function buildOrtSessionOptions(
  executionProvider: CleaningExecutionProvider,
  options?: {
    intraOpNumThreads?: number;
    lowMemoryMode?: boolean;
  }
): ort.InferenceSession.SessionOptions {
  const lowMem = Boolean(options?.lowMemoryMode);

  if (executionProvider === 'cuda') {
    return {
      executionProviders: ['cuda'],
      graphOptimizationLevel: lowMem ? 'basic' : 'all',
      enableMemPattern: false,
      enableCpuMemArena: !lowMem,
      intraOpNumThreads: 1,
      interOpNumThreads: 1,
    };
  }

  if (executionProvider === 'dml' || executionProvider === 'coreml') {
    return {
      executionProviders: [executionProvider],
      graphOptimizationLevel: lowMem ? 'basic' : 'all',
      enableMemPattern: false,
      intraOpNumThreads: 1,
    };
  }

  return {
    executionProviders: ['cpu'],
    graphOptimizationLevel: 'all',
    ...(options?.intraOpNumThreads ? { intraOpNumThreads: options.intraOpNumThreads } : {}),
  };
}

/**
 * Safely disposes native ONNX Runtime tensor memory if supported by the runtime.
 */
export function disposeOrtTensor(tensor: unknown): void {
  try {
    if (
      tensor &&
      typeof tensor === 'object' &&
      'dispose' in tensor &&
      typeof (tensor as { dispose?: unknown }).dispose === 'function'
    ) {
      (tensor as { dispose: () => void }).dispose();
    }
  } catch {
    // Ignore disposal errors
  }
}

export function delayMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
