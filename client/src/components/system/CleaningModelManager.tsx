import {
  AlertTriangle,
  CheckCircle2,
  Download,
  ExternalLink,
  HardDrive,
  Pause,
  Play,
  RefreshCw,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import type { CleaningModelStatusRecord } from '../../../../shared/types/phase7a.ts';
import { dataService } from '../../services/httpDataService.ts';
import { Button } from '../ui/Button.tsx';

interface CleaningModelManagerProps {
  activeDetectorModelId?: string;
  activeInpainterModelId?: string;
  onSelectDetector?: (modelId: string) => void;
  onSelectInpainter?: (modelId: string) => void;
  onModelsChanged?: (models: CleaningModelStatusRecord[]) => void;
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${bytes} B`;
}

export function CleaningModelManager({
  activeDetectorModelId,
  activeInpainterModelId,
  onSelectDetector,
  onSelectInpainter,
  onModelsChanged,
}: CleaningModelManagerProps) {
  const [models, setModels] = useState<CleaningModelStatusRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyModelId, setBusyModelId] = useState<string | null>(null);
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null);

  const fetchModels = useCallback(async () => {
    try {
      const list = await dataService.phase7a.listModels();
      setModels(list);
      onModelsChanged?.(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load cleaning ONNX model catalog.');
    } finally {
      setLoading(false);
    }
  }, [onModelsChanged]);

  useEffect(() => {
    void fetchModels();
  }, [fetchModels]);

  // Poll smoothly while any model download or SHA-256 verification is active
  const hasActiveDownload = models.some(
    (m) => m.downloadState.status === 'downloading' || m.downloadState.status === 'verifying'
  );

  useEffect(() => {
    if (!hasActiveDownload) return;
    const timer = window.setInterval(() => {
      void fetchModels();
    }, 900);
    return () => window.clearInterval(timer);
  }, [hasActiveDownload, fetchModels]);

  const runAction = async (modelId: string, fn: () => Promise<CleaningModelStatusRecord>) => {
    setBusyModelId(modelId);
    setError(null);
    try {
      await fn();
      await fetchModels();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Model action failed.');
    } finally {
      setBusyModelId(null);
    }
  };

  const detectors = models.filter((m) => m.kind === 'detector');
  const inpainters = models.filter((m) => m.kind === 'inpainter');

  const renderGroup = (title: string, subtitle: string, items: CleaningModelStatusRecord[]) => (
    <div className="space-y-2.5">
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-[#9AA5B4]">{title}</h3>
        <span className="text-[11px] text-[#6C7787]">{subtitle}</span>
      </div>

      <div className="divide-y divide-[#222A36] rounded-md border border-[#222A36] bg-[#0B0D11]">
        {items.map((model) => {
          const dl = model.downloadState;
          const isDownloading = dl.status === 'downloading' || dl.status === 'verifying';
          const isPaused = dl.status === 'paused';
          const isFailed = dl.status === 'failed';
          const isActive =
            (model.kind === 'detector' && activeDetectorModelId === model.id) ||
            (model.kind === 'inpainter' && activeInpainterModelId === model.id);
          const isBusy = busyModelId === model.id;

          return (
            <div key={model.id} className="space-y-2 p-3.5 text-xs">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium text-[#E6EDF3]">{model.name}</span>
                    {model.capability ? (
                      <span
                        className={`font-mono-tabular text-[10px] font-medium ${
                          model.capability === 'instance_segmentation'
                            ? 'text-[#A78BFA]'
                            : 'text-[#9AA5B4]'
                        }`}
                      >
                        · {model.capability === 'instance_segmentation'
                          ? 'Instance Segmentation'
                          : 'Bounding Boxes'}
                      </span>
                    ) : null}
                    {model.recommended ? (
                      <span className="font-mono-tabular text-[10px] font-medium text-[#60A5FA]">
                        · Recommended
                      </span>
                    ) : null}
                    {isActive ? (
                      <span className="font-mono-tabular text-[10px] font-medium text-[#86EFAC]">
                        · Active
                      </span>
                    ) : null}
                  </div>

                  <p className="text-[11px] leading-relaxed text-[#9AA5B4]">{model.description}</p>

                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono-tabular text-[11px] text-[#6C7787]">
                    <span>{model.fileName}</span>
                    <span>{formatBytes(model.actualSizeBytes ?? model.sizeBytes)}</span>
                    <span>License: {model.license}</span>
                    <a
                      href={model.repoUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-[#9AA5B4] hover:text-[#E6EDF3]"
                    >
                      <span>{model.repoId}</span>
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  </div>

                  <div className="text-[11px] text-[#6C7787]">{model.upstreamNotice}</div>
                </div>

                {/* Status & Actions */}
                <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                  {model.installed ? (
                    <>
                      {model.kind === 'detector' && onSelectDetector && !isActive ? (
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          onClick={() => onSelectDetector(model.id)}
                        >
                          Use Detector
                        </Button>
                      ) : null}
                      {model.kind === 'inpainter' && onSelectInpainter && !isActive ? (
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          onClick={() => onSelectInpainter(model.id)}
                        >
                          Use Inpainter
                        </Button>
                      ) : null}
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        disabled={isBusy}
                        onClick={() =>
                          void runAction(model.id, () => dataService.phase7a.validateModel(model.id))
                        }
                      >
                        <ShieldCheck className="h-3.5 w-3.5" />
                        <span>{isBusy ? 'Validating...' : 'Validate'}</span>
                      </Button>

                      {confirmRemoveId === model.id ? (
                        <div className="inline-flex items-center gap-1 rounded border border-[#DC2626]/40 bg-[#DC2626]/10 px-2 py-1">
                          <span className="text-[11px] text-[#FCA5A5]">Remove file?</span>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => {
                              setConfirmRemoveId(null);
                              void runAction(model.id, () =>
                                dataService.phase7a.removeModel(model.id)
                              );
                            }}
                            className="text-[11px] font-semibold text-[#FCA5A5] hover:underline"
                          >
                            Confirm
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmRemoveId(null)}
                            className="text-[11px] text-[#9AA5B4] hover:text-[#E6EDF3]"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          disabled={isBusy}
                          onClick={() => setConfirmRemoveId(model.id)}
                        >
                          <Trash2 className="h-3.5 w-3.5 text-[#FCA5A5]" />
                          <span>Remove</span>
                        </Button>
                      )}
                    </>
                  ) : isDownloading ? (
                    <>
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        disabled={isBusy || dl.status === 'verifying'}
                        onClick={() =>
                          void runAction(model.id, () =>
                            dataService.phase7a.pauseModelDownload(model.id)
                          )
                        }
                      >
                        <Pause className="h-3.5 w-3.5" />
                        <span>Pause</span>
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={isBusy}
                        onClick={() =>
                          void runAction(model.id, () =>
                            dataService.phase7a.cancelModelDownload(model.id)
                          )
                        }
                      >
                        <X className="h-3.5 w-3.5" />
                        <span>Cancel</span>
                      </Button>
                    </>
                  ) : isPaused ? (
                    <>
                      <Button
                        type="button"
                        variant="primary"
                        size="sm"
                        disabled={isBusy}
                        onClick={() =>
                          void runAction(model.id, () =>
                            dataService.phase7a.startModelDownload(model.id)
                          )
                        }
                      >
                        <Play className="h-3.5 w-3.5" />
                        <span>Resume</span>
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={isBusy}
                        onClick={() =>
                          void runAction(model.id, () =>
                            dataService.phase7a.cancelModelDownload(model.id)
                          )
                        }
                      >
                        <X className="h-3.5 w-3.5" />
                        <span>Cancel</span>
                      </Button>
                    </>
                  ) : (
                    <Button
                      type="button"
                      variant={model.recommended ? 'primary' : 'secondary'}
                      size="sm"
                      disabled={isBusy}
                      onClick={() =>
                        void runAction(model.id, () =>
                          dataService.phase7a.startModelDownload(model.id)
                        )
                      }
                    >
                      <Download className="h-3.5 w-3.5" />
                      <span>{isFailed ? 'Retry Download' : 'Download'}</span>
                    </Button>
                  )}
                </div>
              </div>

              {/* Download Progress Bar */}
              {isDownloading || isPaused ? (
                <div className="space-y-1 pt-1">
                  <div className="flex items-center justify-between font-mono-tabular text-[11px] text-[#9AA5B4]">
                    <span>
                      {dl.status === 'verifying'
                        ? 'Verifying SHA-256 checksum & ONNX graph...'
                        : isPaused
                          ? 'Download paused (partial file kept for resume)'
                          : `Downloading ${formatBytes(dl.downloadedBytes)} / ${formatBytes(dl.totalBytes || model.sizeBytes)}`}
                    </span>
                    <span>
                      {dl.progress}%
                      {dl.speedBytesPerSec > 0 ? ` · ${formatBytes(dl.speedBytesPerSec)}/s` : ''}
                    </span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded bg-[#1A202A]">
                    <div
                      className={`h-full transition-all ${
                        isPaused ? 'bg-[#F59E0B]' : 'bg-[#3B82F6]'
                      }`}
                      style={{ width: `${Math.max(2, Math.min(100, dl.progress))}%` }}
                    />
                  </div>
                </div>
              ) : null}

              {dl.error ? (
                <div className="flex items-center gap-1.5 text-[11px] text-[#FCA5A5]">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                  <span>{dl.error}</span>
                </div>
              ) : null}

              {/* Installed Validation & ONNX Graph Inspection Summary */}
              {model.installed ? (
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-[#1A202A] pt-2 text-[11px]">
                  <span
                    className={`inline-flex items-center gap-1 font-medium ${
                      model.validationStatus === 'valid'
                        ? 'text-[#86EFAC]'
                        : model.validationStatus === 'corrupted' ||
                            model.validationStatus === 'invalid'
                          ? 'text-[#FCA5A5]'
                          : 'text-[#FDE68A]'
                    }`}
                  >
                    {model.validationStatus === 'valid' ? (
                      <CheckCircle2 className="h-3.5 w-3.5" />
                    ) : (
                      <AlertTriangle className="h-3.5 w-3.5" />
                    )}
                    <span>
                      {model.validationStatus === 'valid'
                        ? 'ONNX Validated'
                        : model.validationStatus === 'corrupted'
                          ? 'Corrupted / Checksum Failed'
                          : model.validationStatus === 'invalid'
                            ? 'Incompatible Graph'
                            : 'Installed (Click Validate)'}
                    </span>
                  </span>

                  <span className="font-mono-tabular text-[#9AA5B4]">
                    SHA-256: {model.sha256Verified ? 'Verified' : 'Unverified'}
                  </span>

                  {model.onnxMetadata ? (
                    <span className="font-mono-tabular text-[#6C7787]">
                      EP: {model.onnxMetadata.executionProvider} · Inputs:{' '}
                      {model.onnxMetadata.inputs
                        .map((i) => `${i.name}[${i.shape.join('×')}]`)
                        .join(', ')}
                    </span>
                  ) : null}

                  {model.validationError ? (
                    <span className="text-[#FCA5A5]">{model.validationError}</span>
                  ) : null}
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
    </div>
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs text-[#9AA5B4]">
          <HardDrive className="h-3.5 w-3.5 text-[#6C7787]" />
          <span>
            Models are downloaded strictly on demand from allowlisted HuggingFace repositories and verified via SHA-256 + ONNX Runtime graph inspection.
          </span>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={loading}
          onClick={() => void fetchModels()}
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Refresh</span>
        </Button>
      </div>

      {error ? (
        <div className="rounded border border-[#DC2626]/40 bg-[#DC2626]/10 px-3 py-2 text-xs text-[#FCA5A5]">
          {error}
        </div>
      ) : null}

      {loading && models.length === 0 ? (
        <div className="rounded border border-[#222A36] bg-[#0B0D11] p-4 text-xs text-[#9AA5B4]">
          Loading ONNX cleaning model catalog...
        </div>
      ) : (
        <div className="space-y-4">
          {renderGroup(
            'Stage 1 — Text Detection & Instance Segmentation Detectors',
            'RF-DETR Seg 2XL (irregular masks, default) & RT-DETR-v2 (bounding boxes)',
            detectors
          )}
          {renderGroup(
            'Stage 4 — Manga & Comic Inpainting Models (ONNX)',
            'Mask-guided local neural inpainting (or use Flat-Background Fill without downloading)',
            inpainters
          )}
        </div>
      )}
    </div>
  );
}
