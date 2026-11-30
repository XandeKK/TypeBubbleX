import {
  AlertTriangle,
  CheckCircle2,
  Layers,
  Loader2,
  RotateCcw,
  ScanSearch,
  SkipForward,
  X,
  XCircle,
} from 'lucide-react';
import { useState } from 'react';
import type {
  CleaningBatchDetectionRecord,
  CleaningBatchDetectionScope,
} from '../../../../shared/types/phase7a.ts';
import { Button } from '../ui/Button.tsx';
import { Modal } from '../ui/Modal.tsx';

interface BatchDetectionModalProps {
  open: boolean;
  onClose: () => void;
  chapterPageCount: number;
  detectorModelName: string;
  detectorInstalled: boolean;
  batch: CleaningBatchDetectionRecord | null;
  starting: boolean;
  cancelling: boolean;
  onStartBatch: (options: {
    scope: CleaningBatchDetectionScope;
    skipAlreadyDetected: boolean;
  }) => Promise<void> | void;
  onCancelBatch: (batchId: string) => Promise<void> | void;
  onRetryFailed: (batchId: string) => Promise<void> | void;
  onJumpToPage?: (pageId: string, chapterId: string) => void;
}

const ACTIVE_BATCH_STATUSES = new Set(['queued', 'running']);

export function BatchDetectionModal({
  open,
  onClose,
  chapterPageCount,
  detectorModelName,
  detectorInstalled,
  batch,
  starting,
  cancelling,
  onStartBatch,
  onCancelBatch,
  onRetryFailed,
  onJumpToPage,
}: BatchDetectionModalProps) {
  const [scope, setScope] = useState<CleaningBatchDetectionScope>('chapter');
  const [skipAlreadyDetected, setSkipAlreadyDetected] = useState(false);

  const isRunning = Boolean(batch && ACTIVE_BATCH_STATUSES.has(batch.status));
  const hasRetryablePages = Boolean(
    batch && !isRunning && (batch.failed_pages > 0 || batch.cancelled_pages > 0)
  );

  const processedCount = batch
    ? batch.completed_pages + batch.skipped_pages + batch.failed_pages + batch.cancelled_pages
    : 0;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Batch Text Detection & Segmentation"
      description="Run the active RF-DETR segmentation model sequentially across multiple pages using a single reused ONNX session. Detection results and initial masks are saved directly to each page for immediate cleaning and manual mask editing."
      maxWidthClass="max-w-2xl"
    >
      <div className="space-y-4 text-xs">
        {!detectorInstalled ? (
          <div className="flex items-start gap-2 rounded-md border border-[#F59E0B]/40 bg-[#F59E0B]/10 p-3 text-[#FDE68A]">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <div>
              <div className="font-medium">Detector model not downloaded</div>
              <p className="mt-0.5 text-[11px] opacity-90">
                Download <strong>{detectorModelName}</strong> in the Model Manager before starting
                batch detection.
              </p>
            </div>
          </div>
        ) : null}

        {/* Batch Configuration (when not actively running) */}
        <div className="rounded-md border border-[#222A36] bg-[#0B0D11] p-3 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="space-y-0.5">
              <div className="font-medium text-[#E6EDF3]">Processing Scope</div>
              <div className="text-[11px] text-[#9AA5B4]">
                Active model:{' '}
                <span className="font-mono-tabular text-[#E6EDF3]">{detectorModelName}</span>
              </div>
            </div>
            <div className="flex items-center gap-1 rounded border border-[#222A36] bg-[#12161D] p-0.5">
              <button
                type="button"
                disabled={isRunning}
                onClick={() => setScope('chapter')}
                className={`rounded px-2.5 py-1 text-[11px] font-medium whitespace-nowrap transition-colors ${
                  scope === 'chapter'
                    ? 'bg-[#3B82F6] text-white'
                    : 'text-[#9AA5B4] hover:text-[#E6EDF3]'
                } disabled:opacity-50`}
              >
                Current Chapter ({chapterPageCount})
              </button>
              <button
                type="button"
                disabled={isRunning}
                onClick={() => setScope('project')}
                className={`rounded px-2.5 py-1 text-[11px] font-medium whitespace-nowrap transition-colors ${
                  scope === 'project'
                    ? 'bg-[#3B82F6] text-white'
                    : 'text-[#9AA5B4] hover:text-[#E6EDF3]'
                } disabled:opacity-50`}
              >
                All Work Chapters
              </button>
            </div>
          </div>

          <label className="flex cursor-pointer items-center gap-2 text-[11px] text-[#9AA5B4]">
            <input
              type="checkbox"
              checked={skipAlreadyDetected}
              disabled={isRunning}
              onChange={(e) => setSkipAlreadyDetected(e.target.checked)}
              className="h-3.5 w-3.5 accent-[#3B82F6]"
            />
            <span>Skip pages that already have cached detections</span>
          </label>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#222A36] pt-2.5">
            <span className="text-[11px] text-[#6C7787]">
              Pages are processed sequentially to keep memory usage bounded. Existing manual mask
              edits are preserved.
            </span>
            <div className="flex items-center gap-2">
              {isRunning && batch ? (
                <Button
                  variant="danger"
                  size="sm"
                  disabled={cancelling || batch.cancel_requested}
                  onClick={() => void onCancelBatch(batch.id)}
                >
                  <X className="h-3.5 w-3.5" />
                  <span>{batch.cancel_requested ? 'Cancelling...' : 'Cancel Batch'}</span>
                </Button>
              ) : (
                <Button
                  variant="primary"
                  size="sm"
                  disabled={starting || !detectorInstalled || (scope === 'chapter' && chapterPageCount === 0)}
                  onClick={() => void onStartBatch({ scope, skipAlreadyDetected })}
                >
                  {starting ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <ScanSearch className="h-3.5 w-3.5" />
                  )}
                  <span>Start Batch Detection</span>
                </Button>
              )}
            </div>
          </div>
        </div>

        {/* Live Progress & Summary */}
        {batch ? (
          <div className="rounded-md border border-[#222A36] bg-[#12161D] p-3 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-medium text-[#E6EDF3]">
                {isRunning ? (
                  <Loader2 className="h-4 w-4 animate-spin text-[#3B82F6]" />
                ) : batch.status === 'completed' ? (
                  <CheckCircle2 className="h-4 w-4 text-[#22C55E]" />
                ) : batch.status === 'cancelled' ? (
                  <X className="h-4 w-4 text-[#9AA5B4]" />
                ) : batch.status === 'completed_with_errors' ? (
                  <AlertTriangle className="h-4 w-4 text-[#F59E0B]" />
                ) : (
                  <XCircle className="h-4 w-4 text-[#DC2626]" />
                )}
                <span className="capitalize">{batch.status.replace(/_/g, ' ')}</span>
                {batch.current_page_number !== null ? (
                  <span className="font-mono-tabular text-[11px] font-normal text-[#9AA5B4]">
                    · Processing {batch.current_chapter_title ? `${batch.current_chapter_title} · ` : ''}
                    Page {batch.current_page_number}
                  </span>
                ) : null}
              </div>

              <span className="font-mono-tabular text-[11px] text-[#E6EDF3]">
                {processedCount} / {batch.total_pages} pages ({batch.progress}%)
              </span>
            </div>

            {/* Progress Bar */}
            <div className="h-2 w-full overflow-hidden rounded bg-[#0B0D11]">
              <div
                style={{ width: `${Math.max(0, Math.min(100, batch.progress))}%` }}
                className={`h-full transition-all ${
                  batch.status === 'failed'
                    ? 'bg-[#DC2626]'
                    : batch.status === 'completed_with_errors'
                      ? 'bg-[#F59E0B]'
                      : batch.status === 'cancelled'
                        ? 'bg-[#6C7787]'
                        : batch.status === 'completed'
                          ? 'bg-[#22C55E]'
                          : 'bg-[#3B82F6]'
                }`}
              />
            </div>

            {/* Quiet Unboxed Counters */}
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#9AA5B4]">
              <div className="flex flex-wrap items-center gap-2 font-mono-tabular">
                <span className="text-[#86EFAC]">{batch.completed_pages} completed</span>
                <span>·</span>
                <span>{batch.skipped_pages} skipped</span>
                <span>·</span>
                <span className={batch.failed_pages > 0 ? 'text-[#FCA5A5]' : ''}>
                  {batch.failed_pages} failed
                </span>
                {batch.cancelled_pages > 0 ? (
                  <>
                    <span>·</span>
                    <span>{batch.cancelled_pages} cancelled</span>
                  </>
                ) : null}
              </div>

              {hasRetryablePages ? (
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={starting}
                  onClick={() => void onRetryFailed(batch.id)}
                >
                  <RotateCcw className="h-3 w-3" />
                  <span>Retry Failed / Cancelled</span>
                </Button>
              ) : null}
            </div>

            {/* Per-Page Results List */}
            <div className="max-h-60 divide-y divide-[#222A36] overflow-y-auto rounded border border-[#222A36] bg-[#0B0D11]">
              {batch.items.map((item) => (
                <div
                  key={`${item.chapter_id}-${item.page_id}`}
                  className="flex items-center justify-between gap-2 px-2.5 py-1.5 text-[11px]"
                >
                  <div className="flex min-w-0 items-center gap-2">
                    {item.status === 'running' ? (
                      <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[#3B82F6]" />
                    ) : item.status === 'completed' ? (
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#22C55E]" />
                    ) : item.status === 'skipped' ? (
                      <SkipForward className="h-3.5 w-3.5 shrink-0 text-[#9AA5B4]" />
                    ) : item.status === 'failed' ? (
                      <XCircle className="h-3.5 w-3.5 shrink-0 text-[#DC2626]" />
                    ) : item.status === 'cancelled' ? (
                      <X className="h-3.5 w-3.5 shrink-0 text-[#6C7787]" />
                    ) : (
                      <Layers className="h-3.5 w-3.5 shrink-0 text-[#374357]" />
                    )}
                    <span className="truncate font-mono-tabular text-[#E6EDF3]">
                      {batch.scope === 'project' ? `${item.chapter_title} · ` : ''}P.
                      {item.page_number}
                    </span>
                    {item.error_message ? (
                      <span className="truncate text-[#FCA5A5]" title={item.error_message}>
                        — {item.error_message}
                      </span>
                    ) : item.status === 'completed' || item.status === 'skipped' ? (
                      <span className="font-mono-tabular text-[#9AA5B4]">
                        {item.detections_count} det · {item.segmentation_masks_count} masks
                      </span>
                    ) : (
                      <span className="capitalize text-[#6C7787]">{item.status}</span>
                    )}
                  </div>

                  {item.status === 'completed' && onJumpToPage ? (
                    <button
                      type="button"
                      onClick={() => {
                        onJumpToPage(item.page_id, item.chapter_id);
                        onClose();
                      }}
                      className="shrink-0 rounded border border-[#2B3544] px-2 py-0.5 text-[10px] text-[#9AA5B4] hover:border-[#3B82F6] hover:text-[#E6EDF3]"
                    >
                      Open Page
                    </button>
                  ) : null}
                </div>
              ))}
            </div>
          </div>
        ) : null}
      </div>
    </Modal>
  );
}
