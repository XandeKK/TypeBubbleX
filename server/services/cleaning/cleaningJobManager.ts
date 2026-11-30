import crypto from 'node:crypto';
import type { CleaningJobRecord, CleaningJobType } from '../../../shared/types/phase7a.ts';
import { cleaningRepository } from '../../repositories/cleaningRepository.ts';
import { settingsService } from '../settingsService.ts';
import { onnxInferenceService } from './onnxInferenceService.ts';

export interface CleaningJobExecutionContext {
  job: CleaningJobRecord;
  isCancelled: () => boolean;
  updateProgress: (progress: number, stage: string, logLine?: string) => void;
  appendLog: (line: string) => void;
}

export type CleaningJobRunner = (
  ctx: CleaningJobExecutionContext
) => Promise<{
  status?: 'completed' | 'detection_review' | 'mask_review';
  stage?: string;
  maskId?: string | null;
  maskPath?: string | null;
  outputAssetId?: string | null;
  outputImagePath?: string | null;
  providerVersion?: string | null;
  summaryLog?: string;
}>;

interface QueuedJobEntry {
  jobId: string;
  runner: CleaningJobRunner;
}

/**
 * Asynchronous Node.js job queue for Phase 7A cleaning operations
 * (`detect_text`, `generate_mask`, `inpaint`, `flat_fill`).
 *
 * Enforces configurable concurrency limits, supports cooperative cancellation,
 * structured logs, failure isolation, and session reuse without spawning Python.
 */
export class CleaningJobManager {
  private readonly queue: QueuedJobEntry[] = [];
  private readonly activeRunners = new Map<string, { cancelled: boolean }>();
  private readonly completionPromises = new Map<string, Promise<CleaningJobRecord | null>>();
  private readonly completionResolvers = new Map<string, (job: CleaningJobRecord | null) => void>();

  public getActiveJobCount(): number {
    return this.activeRunners.size;
  }

  public recoverInterruptedJobsOnStartup(): number {
    return cleaningRepository.failInterruptedJobs();
  }

  public getMaxConcurrentJobs(): number {
    const cfg = settingsService.getCleaningConfig();
    const limit = Math.max(1, Math.min(4, cfg.maxConcurrentJobs || 1));
    onnxInferenceService.setMaxConcurrency(limit);
    return limit;
  }

  public enqueueJob(
    input: {
      projectId: string;
      chapterId: string;
      pageId: string;
      providerId: string;
      providerVersion?: string | null;
      jobType: CleaningJobType;
      inputImagePath: string;
      maskId?: string | null;
      maskPath?: string | null;
      config?: Record<string, unknown>;
    },
    runner: CleaningJobRunner
  ): CleaningJobRecord {
    const now = new Date().toISOString();
    const job = cleaningRepository.createJob({
      id: crypto.randomUUID(),
      project_id: input.projectId,
      chapter_id: input.chapterId,
      page_id: input.pageId,
      provider_id: input.providerId,
      provider_version: input.providerVersion ?? null,
      job_type: input.jobType,
      input_image_path: input.inputImagePath,
      mask_id: input.maskId ?? null,
      mask_path: input.maskPath ?? null,
      output_asset_id: null,
      output_image_path: null,
      config: input.config ?? {},
      status: 'pending',
      progress: 0,
      stage: 'Queued',
      error_code: null,
      error_message: null,
      logs: `[${now}] Queued ${input.jobType} job (${input.providerId})\n`,
      created_at: now,
      started_at: null,
      completed_at: null,
      updated_at: now,
    });

    let resolveDone!: (job: CleaningJobRecord | null) => void;
    const donePromise = new Promise<CleaningJobRecord | null>((resolve) => {
      resolveDone = resolve;
    });
    this.completionPromises.set(job.id, donePromise);
    this.completionResolvers.set(job.id, resolveDone);

    this.queue.push({ jobId: job.id, runner });
    this.scheduleNext();
    return job;
  }

  public async waitForJob(jobId: string): Promise<CleaningJobRecord | null> {
    const pending = this.completionPromises.get(jobId);
    if (pending) {
      return pending;
    }
    return cleaningRepository.findJobById(jobId);
  }

  public cancelJob(jobId: string): CleaningJobRecord | null {
    const existing = cleaningRepository.findJobById(jobId);
    if (!existing) return null;

    if (
      existing.status === 'completed' ||
      existing.status === 'failed' ||
      existing.status === 'cancelled' ||
      existing.status === 'detection_review' ||
      existing.status === 'mask_review'
    ) {
      return existing;
    }

    // Remove from pending queue if not started yet
    const qIdx = this.queue.findIndex((item) => item.jobId === jobId);
    if (qIdx >= 0) {
      this.queue.splice(qIdx, 1);
      const now = new Date().toISOString();
      const updated = cleaningRepository.updateJob(jobId, {
        status: 'cancelled',
        stage: 'Cancelled before execution',
        completed_at: now,
        logs: `${existing.logs}[${now}] Job cancelled by user while queued.\n`,
      });
      this.finishPromise(jobId, updated);
      return updated;
    }

    const active = this.activeRunners.get(jobId);
    if (active) {
      active.cancelled = true;
    }

    const now = new Date().toISOString();
    return cleaningRepository.updateJob(jobId, {
      status: 'cancelled',
      stage: 'Cancelling...',
      completed_at: now,
      logs: `${existing.logs}[${now}] Cancellation requested by user.\n`,
    });
  }

  private scheduleNext(): void {
    const limit = this.getMaxConcurrentJobs();
    while (this.activeRunners.size < limit && this.queue.length > 0) {
      const next = this.queue.shift()!;
      void this.executeEntry(next);
    }
  }

  private async executeEntry(entry: QueuedJobEntry): Promise<void> {
    const state = { cancelled: false };
    this.activeRunners.set(entry.jobId, state);

    const job = cleaningRepository.findJobById(entry.jobId);
    if (!job || job.status === 'cancelled') {
      this.activeRunners.delete(entry.jobId);
      this.finishPromise(entry.jobId, job);
      this.scheduleNext();
      return;
    }

    const runningStatus =
      job.job_type === 'detect_text'
        ? 'detecting'
        : job.job_type === 'generate_mask'
          ? 'generating_mask'
          : 'inpainting';

    let logBuffer = job.logs;
    const appendLog = (line: string) => {
      logBuffer += `[${new Date().toISOString()}] ${line}\n`;
      if (logBuffer.length > 24000) {
        logBuffer = logBuffer.slice(-24000);
      }
    };

    const startedAt = new Date().toISOString();
    appendLog(`Started ${job.job_type} execution`);
    cleaningRepository.updateJob(job.id, {
      status: runningStatus,
      progress: 2,
      stage: 'Starting',
      started_at: startedAt,
      logs: logBuffer,
    });

    const isCancelled = () => {
      if (state.cancelled) return true;
      const latest = cleaningRepository.findJobById(job.id);
      return latest?.status === 'cancelled';
    };

    const updateProgress = (progress: number, stage: string, logLine?: string) => {
      if (isCancelled()) return;
      if (logLine) appendLog(logLine);
      cleaningRepository.updateJob(job.id, {
        progress: Math.max(0, Math.min(99, Math.round(progress))),
        stage,
        logs: logBuffer,
      });
    };

    let finalRecord: CleaningJobRecord | null = null;
    try {
      const result = await entry.runner({
        job,
        isCancelled,
        updateProgress,
        appendLog,
      });

      if (isCancelled()) {
        const now = new Date().toISOString();
        appendLog('Job stopped after cancellation.');
        finalRecord = cleaningRepository.updateJob(job.id, {
          status: 'cancelled',
          stage: 'Cancelled',
          completed_at: now,
          logs: logBuffer,
        });
      } else {
        const now = new Date().toISOString();
        if (result.summaryLog) appendLog(result.summaryLog);
        finalRecord = cleaningRepository.updateJob(job.id, {
          status: result.status ?? 'completed',
          progress: 100,
          stage: result.stage ?? 'Completed',
          mask_id: result.maskId !== undefined ? result.maskId : job.mask_id,
          mask_path: result.maskPath !== undefined ? result.maskPath : job.mask_path,
          output_asset_id:
            result.outputAssetId !== undefined ? result.outputAssetId : job.output_asset_id,
          output_image_path:
            result.outputImagePath !== undefined ? result.outputImagePath : job.output_image_path,
          provider_version:
            result.providerVersion !== undefined ? result.providerVersion : job.provider_version,
          completed_at: now,
          logs: logBuffer,
        });
      }
    } catch (err) {
      const now = new Date().toISOString();
      const rawMessage = err instanceof Error ? err.message : 'Cleaning job failed unexpectedly.';
      if (rawMessage === 'INPAINTING_CANCELLED' || isCancelled()) {
        appendLog('Job cancelled during execution.');
        finalRecord = cleaningRepository.updateJob(job.id, {
          status: 'cancelled',
          stage: 'Cancelled',
          completed_at: now,
          logs: logBuffer,
        });
      } else {
        appendLog(`ERROR: ${rawMessage}`);
        finalRecord = cleaningRepository.updateJob(job.id, {
          status: 'failed',
          stage: 'Failed',
          error_code: 'CLEANING_EXECUTION_ERROR',
          error_message: rawMessage,
          completed_at: now,
          logs: logBuffer,
        });
      }
    } finally {
      this.activeRunners.delete(entry.jobId);
      this.finishPromise(entry.jobId, finalRecord);
      this.scheduleNext();
    }
  }

  private finishPromise(jobId: string, record: CleaningJobRecord | null): void {
    const resolver = this.completionResolvers.get(jobId);
    if (resolver) {
      resolver(record);
      this.completionResolvers.delete(jobId);
    }
    this.completionPromises.delete(jobId);
  }
}

export const cleaningJobManager = new CleaningJobManager();
