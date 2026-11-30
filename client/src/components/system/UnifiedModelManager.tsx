import {
  AlertTriangle,
  BookOpen,
  Check,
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
import type {
  AiModelCategory,
  AiModelStatusRecord,
  UnifiedModelsOverview,
} from '../../../../shared/types/models.ts';
import { useAutoDismissNotice } from '../../hooks/useAutoDismissNotice.ts';
import { dataService } from '../../services/httpDataService.ts';
import { Button } from '../ui/Button.tsx';
import { NoticeBanner } from '../ui/NoticeBanner.tsx';

type CategoryFilter = 'all' | AiModelCategory;

interface UnifiedModelManagerProps {
  initialCategory?: CategoryFilter;
  onModelActivated?: (overview: UnifiedModelsOverview) => void | Promise<void>;
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${bytes} B`;
}

function getActivateLabel(model: AiModelStatusRecord): string {
  switch (model.task) {
    case 'cleaning_detector':
      return 'Use Detector';
    case 'cleaning_inpainter':
      return 'Use Inpainter';
    case 'manga_ocr':
      return 'Use Manga OCR';
    case 'paddle_ocr_det':
      return 'Use Det Model';
    case 'paddle_ocr_rec':
      return 'Use Rec Model';
    default:
      return 'Set Active';
  }
}

export function UnifiedModelManager({
  initialCategory = 'all',
  onModelActivated,
}: UnifiedModelManagerProps) {
  const [overview, setOverview] = useState<UnifiedModelsOverview | null>(null);
  const [category, setCategory] = useState<CategoryFilter>(initialCategory);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice, clearNotice] = useAutoDismissNotice();
  const [busyModelId, setBusyModelId] = useState<string | null>(null);
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null);

  const fetchOverview = useCallback(async () => {
    try {
      const next = await dataService.models.getOverview();
      setOverview(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load AI Model Manager.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchOverview();
  }, [fetchOverview]);

  const models = overview?.models ?? [];

  // Smooth polling while any model download or SHA-256 verification is running
  const hasActiveDownload = models.some(
    (m) => m.downloadState.status === 'downloading' || m.downloadState.status === 'verifying'
  );

  useEffect(() => {
    if (!hasActiveDownload) return;
    const timer = window.setInterval(() => {
      void fetchOverview();
    }, 900);
    return () => window.clearInterval(timer);
  }, [hasActiveDownload, fetchOverview]);

  const runModelAction = async (
    modelId: string,
    fn: () => Promise<unknown>,
    successMessage?: string
  ) => {
    setBusyModelId(modelId);
    setError(null);
    setNotice(null);
    try {
      await fn();
      const refreshed = await dataService.models.getOverview();
      setOverview(refreshed);
      if (successMessage) {
        setNotice(successMessage);
      }
      return refreshed;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Model action failed.');
      return null;
    } finally {
      setBusyModelId(null);
    }
  };

  const handleActivate = async (model: AiModelStatusRecord) => {
    const refreshed = await runModelAction(
      model.id,
      () => dataService.models.activateModel(model.id),
      `Activated "${model.name}" in TypeBubbleX settings.`
    );
    if (refreshed && onModelActivated) {
      await onModelActivated(refreshed);
    }
  };

  const renderModelRow = (model: AiModelStatusRecord) => {
    const dl = model.downloadState;
    const isDownloading = dl.status === 'downloading' || dl.status === 'verifying';
    const isPaused = dl.status === 'paused';
    const isFailed = dl.status === 'failed';
    const isBusy = busyModelId === model.id;
    const isLocalOnly = !model.isDownloadable;

    return (
      <div key={model.id} className="space-y-2 p-3.5 text-xs">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium text-[#E6EDF3]">{model.name}</span>
              <span className="font-mono-tabular text-[10px] text-[#6C7787]">
                v{model.version}
              </span>
              {model.recommended ? (
                <span className="font-mono-tabular text-[10px] font-medium text-[#60A5FA]">
                  Recommended
                </span>
              ) : null}
              {model.active ? (
                <span className="font-mono-tabular text-[10px] font-medium text-[#86EFAC]">
                  · Active
                </span>
              ) : null}
              {model.languages && model.languages.length > 0 ? (
                <span className="font-mono-tabular text-[10px] uppercase text-[#9AA5B4]">
                  · {model.languages.join(' / ')}
                </span>
              ) : null}
            </div>

            <p className="text-[11px] leading-relaxed text-[#9AA5B4]">{model.description}</p>

            {/* Unboxed tabular metadata strip */}
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono-tabular text-[11px] text-[#6C7787]">
              {isLocalOnly ? (
                <span>
                  Path: {model.configuredPath ? model.configuredPath : 'Not configured'}
                </span>
              ) : (
                <span>
                  {model.artifactStatuses.map((a) => a.fileName).join(' + ')}
                </span>
              )}
              {model.actualSizeBytes || model.totalSizeBytes ? (
                <span>{formatBytes(model.actualSizeBytes ?? model.totalSizeBytes)}</span>
              ) : null}
              <span>License: {model.license}</span>
              {model.repoUrl ? (
                <a
                  href={model.repoUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-[#9AA5B4] hover:text-[#E6EDF3]"
                >
                  <span>{model.repoId}</span>
                  <ExternalLink className="h-3 w-3" />
                </a>
              ) : null}
            </div>

            <div className="text-[11px] text-[#6C7787]">{model.upstreamNotice}</div>

            {model.runtimeNote ? (
              <div className="text-[11px] text-[#9AA5B4]">{model.runtimeNote}</div>
            ) : null}

            {model.docsPath ? (
              <div className="inline-flex items-center gap-1.5 font-mono-tabular text-[11px] text-[#93C5FD]">
                <BookOpen className="h-3.5 w-3.5 shrink-0" />
                <span>Custom training guide: {model.docsPath}</span>
              </div>
            ) : null}

            {/* Multi-artifact file breakdown for multi-file bundles (Manga OCR & PaddleOCR Rec+Dict) */}
            {model.artifactStatuses.length > 1 ? (
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-0.5 font-mono-tabular text-[10px] text-[#6C7787]">
                {model.artifactStatuses.map((art) => (
                  <span
                    key={`${model.id}-${art.fileName}`}
                    className={art.installed ? 'text-[#86EFAC]' : 'text-[#6C7787]'}
                  >
                    {art.installed ? '✓' : '○'} {art.label}: {art.fileName} (
                    {formatBytes(art.actualSizeBytes ?? art.expectedSizeBytes)})
                  </span>
                ))}
              </div>
            ) : null}
          </div>

          {/* Actions */}
          <div className="flex shrink-0 flex-wrap items-center gap-1.5">
            {isLocalOnly ? (
              model.installed ? (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={isBusy}
                  onClick={() =>
                    void runModelAction(model.id, () => dataService.models.validateModel(model.id))
                  }
                >
                  <ShieldCheck className="h-3.5 w-3.5" />
                  <span>{isBusy ? 'Validating...' : 'Validate ONNX'}</span>
                </Button>
              ) : (
                <span className="font-mono-tabular text-[11px] text-[#6C7787]">
                  Configure in Detection Settings
                </span>
              )
            ) : model.installed ? (
              <>
                {!model.active ? (
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={
                      isBusy ||
                      model.validationStatus === 'corrupted' ||
                      model.validationStatus === 'invalid'
                    }
                    onClick={() => void handleActivate(model)}
                  >
                    <Check className="h-3.5 w-3.5" />
                    <span>{getActivateLabel(model)}</span>
                  </Button>
                ) : null}

                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={isBusy}
                  onClick={() =>
                    void runModelAction(model.id, () => dataService.models.validateModel(model.id))
                  }
                >
                  <ShieldCheck className="h-3.5 w-3.5" />
                  <span>{isBusy ? 'Validating...' : 'Validate'}</span>
                </Button>

                {confirmRemoveId === model.id ? (
                  <div className="inline-flex items-center gap-1.5 rounded border border-[#DC2626]/40 bg-[#DC2626]/10 px-2 py-1">
                    <span className="text-[11px] text-[#FCA5A5]">Remove files?</span>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => {
                        setConfirmRemoveId(null);
                        void runModelAction(
                          model.id,
                          () => dataService.models.removeModel(model.id),
                          `Removed local files for "${model.name}".`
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
                    void runModelAction(model.id, () =>
                      dataService.models.pauseDownload(model.id)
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
                    void runModelAction(model.id, () =>
                      dataService.models.cancelDownload(model.id)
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
                    void runModelAction(model.id, () =>
                      dataService.models.startDownload(model.id)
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
                    void runModelAction(model.id, () =>
                      dataService.models.cancelDownload(model.id)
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
                  void runModelAction(model.id, () => dataService.models.startDownload(model.id))
                }
              >
                <Download className="h-3.5 w-3.5" />
                <span>
                  {isFailed
                    ? 'Retry Download'
                    : model.partiallyInstalled
                      ? 'Complete Download'
                      : 'Download'}
                </span>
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
                  ? 'Verifying SHA-256 checksum & ONNX Runtime graph...'
                  : isPaused
                    ? 'Download paused (partial file kept for HTTP Range resume)'
                    : `Downloading ${formatBytes(dl.downloadedBytes)} / ${formatBytes(dl.totalBytes || model.totalSizeBytes)}`}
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

        {/* Installed Validation & Compatibility Summary */}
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
                    ? 'Corrupted / Load Failed'
                    : model.validationStatus === 'invalid'
                      ? 'Incompatible Graph'
                      : 'Installed (Click Validate)'}
              </span>
            </span>

            {!isLocalOnly ? (
              <span className="font-mono-tabular text-[#9AA5B4]">
                SHA-256: {model.sha256Verified ? 'Verified' : 'Unverified'}
              </span>
            ) : null}

            {model.validationDetails?.vocabSize ? (
              <span className="font-mono-tabular text-[#9AA5B4]">
                Vocab: {model.validationDetails.vocabSize.toLocaleString()} tokens
              </span>
            ) : null}

            {model.validationDetails?.dictionaryEntries ? (
              <span className="font-mono-tabular text-[#9AA5B4]">
                CTC Dict: {model.validationDetails.dictionaryEntries.toLocaleString()} chars
              </span>
            ) : null}

            {model.validationDetails?.graphs && model.validationDetails.graphs.length > 0 ? (
              <span className="font-mono-tabular text-[#6C7787]">
                EP: {model.validationDetails.graphs[0].metadata.executionProvider} ·{' '}
                {model.validationDetails.graphs
                  .map(
                    (g) =>
                      `${g.fileName} (${g.metadata.inputs.map((i) => i.name).join(', ')})`
                  )
                  .join(' | ')}
              </span>
            ) : null}

            {model.validationError ? (
              <span className="text-[#FCA5A5]">{model.validationError}</span>
            ) : null}
          </div>
        ) : model.validationError ? (
          <div className="border-t border-[#1A202A] pt-2 text-[11px] text-[#FDE68A]">
            {model.validationError}
          </div>
        ) : null}
      </div>
    );
  };

  const renderSubgroup = (title: string, subtitle: string, items: AiModelStatusRecord[]) => {
    if (items.length === 0) return null;
    return (
      <div className="space-y-2">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-[#9AA5B4]">{title}</h3>
          <span className="text-[11px] text-[#6C7787]">{subtitle}</span>
        </div>
        <div className="divide-y divide-[#222A36] rounded-md border border-[#222A36] bg-[#0B0D11]">
          {items.map(renderModelRow)}
        </div>
      </div>
    );
  };

  const cleaningDetectors = models.filter((m) => m.task === 'cleaning_detector');
  const cleaningInpainters = models.filter((m) => m.task === 'cleaning_inpainter');
  const mangaOcrModels = models.filter((m) => m.task === 'manga_ocr');
  const paddleDetModels = models.filter((m) => m.task === 'paddle_ocr_det');
  const paddleRecModels = models.filter((m) => m.task === 'paddle_ocr_rec');
  const yoloModels = models.filter((m) => m.task === 'yolo_detector');

  const showCleaning = category === 'all' || category === 'image_cleaning';
  const showOcr = category === 'all' || category === 'ocr';
  const showDetection = category === 'all' || category === 'object_detection';

  const tabs: Array<{ id: CategoryFilter; label: string; count?: string }> = [
    {
      id: 'all',
      label: 'All Models',
      count: overview
        ? `${models.filter((m) => m.installed).length}/${models.length}`
        : undefined,
    },
    {
      id: 'image_cleaning',
      label: 'Image Cleaning',
      count: overview
        ? `${overview.categories.image_cleaning.installed}/${overview.categories.image_cleaning.total}`
        : undefined,
    },
    {
      id: 'ocr',
      label: 'OCR',
      count: overview
        ? `${overview.categories.ocr.installed}/${overview.categories.ocr.total}`
        : undefined,
    },
    {
      id: 'object_detection',
      label: 'Object Detection',
      count: overview
        ? `${overview.categories.object_detection.installed}/${overview.categories.object_detection.total}`
        : undefined,
    },
  ];

  return (
    <div className="space-y-4">
      {/* Header & Runtime Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs text-[#9AA5B4]">
          <HardDrive className="h-3.5 w-3.5 shrink-0 text-[#6C7787]" />
          <span>
            On-demand ONNX model downloads from allowlisted HuggingFace repositories with SHA-256 checksum &amp; ONNX Runtime graph validation. Zero Python required.
          </span>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={loading}
          onClick={() => void fetchOverview()}
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Refresh</span>
        </Button>
      </div>

      {/* Category Filter Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#222A36] pb-2">
        <div className="flex flex-wrap items-center gap-1" role="tablist" aria-label="AI model categories">
          {tabs.map((tab) => {
            const selected = category === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => setCategory(tab.id)}
                className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1.5 text-xs font-medium transition-colors ${
                  selected
                    ? 'bg-[#1D2533] text-[#E6EDF3]'
                    : 'text-[#9AA5B4] hover:bg-[#161C26] hover:text-[#E6EDF3]'
                }`}
              >
                <span>{tab.label}</span>
                {tab.count ? (
                  <span className="font-mono-tabular text-[10px] text-[#6C7787]">{tab.count}</span>
                ) : null}
              </button>
            );
          })}
        </div>

        {overview ? (
          <div className="font-mono-tabular text-[11px] text-[#6C7787]">
            Node {overview.nodeVersion} · onnxruntime-node v{overview.onnxRuntimeVersion} ·{' '}
            {overview.modelsDir}
          </div>
        ) : null}
      </div>

      <NoticeBanner variant="error" message={error} onDismiss={() => setError(null)} />
      <NoticeBanner message={notice} onDismiss={clearNotice} />

      {loading && !overview ? (
        <div className="rounded border border-[#222A36] bg-[#0B0D11] p-4 text-xs text-[#9AA5B4]">
          Loading unified AI model catalog...
        </div>
      ) : (
        <div className="space-y-6">
          {/* CATEGORY 1: IMAGE CLEANING */}
          {showCleaning ? (
            <div className="space-y-4">
              {renderSubgroup(
                'Image Cleaning — Text Detection & Instance Segmentation Detectors',
                'RF-DETR Seg 2XL (irregular contour masks, default) & RT-DETR-v2 (bounding boxes)',
                cleaningDetectors
              )}
              {renderSubgroup(
                'Image Cleaning — Manga & Comic Inpainting Models (ONNX)',
                'Mask-guided local neural inpainting (or Flat-Background Fill without downloading)',
                cleaningInpainters
              )}
            </div>
          ) : null}

          {/* CATEGORY 2: OCR (MANGA OCR + PADDLEOCR COMPONENTS) */}
          {showOcr ? (
            <div className="space-y-4">
              {renderSubgroup(
                'OCR — Manga OCR (Japanese Vision Encoder-Decoder)',
                'Downloads encoder, decoder, and shared vocab.txt into data/models/manga-ocr/',
                mangaOcrModels
              )}

              {/* PaddleOCR Component Status Summary */}
              {overview ? (
                <div className="rounded-md border border-[#222A36] bg-[#0B0D11] px-3.5 py-2.5 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-[#E6EDF3]">
                      PaddleOCR Component Status
                    </span>
                    <span className="font-mono-tabular text-[11px] text-[#6C7787]">
                      Components are downloaded &amp; activated independently
                    </span>
                  </div>
                  <div className="mt-2 grid grid-cols-1 gap-2 font-mono-tabular text-[11px] sm:grid-cols-2">
                    <div className="flex items-center justify-between gap-2 border-t border-[#1A202A] pt-1.5">
                      <span className="text-[#9AA5B4]">Text Detection (det.onnx)</span>
                      <span
                        className={
                          overview.paddleOcrSummary.detectionInstalled
                            ? 'text-[#86EFAC]'
                            : 'text-[#FDE68A]'
                        }
                      >
                        {overview.paddleOcrSummary.activeDetectionPath
                          ? `Active: ${overview.paddleOcrSummary.activeDetectionPath}`
                          : overview.paddleOcrSummary.detectionInstalled
                            ? 'Installed (select below)'
                            : 'Optional — Not installed'}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2 border-t border-[#1A202A] pt-1.5">
                      <span className="text-[#9AA5B4]">Recognition (rec.onnx + dict)</span>
                      <span
                        className={
                          overview.paddleOcrSummary.recognitionInstalled
                            ? 'text-[#86EFAC]'
                            : 'text-[#FCA5A5]'
                        }
                      >
                        {overview.paddleOcrSummary.activeRecognitionPath
                          ? `Active: ${overview.paddleOcrSummary.activeRecognitionPath}`
                          : overview.paddleOcrSummary.recognitionInstalled
                            ? 'Installed (select below)'
                            : 'Required — Not installed'}
                      </span>
                    </div>
                  </div>
                  <p className="mt-1.5 text-[11px] text-[#6C7787]">
                    {overview.paddleOcrSummary.orientationNote}
                  </p>
                </div>
              ) : null}

              {renderSubgroup(
                'OCR — PaddleOCR Text Line Detection (DBNet ONNX)',
                'Optional component for splitting multi-line bubbles into ordered text lines',
                paddleDetModels
              )}
              {renderSubgroup(
                'OCR — PaddleOCR Recognition & Dictionary Bundles (PP-OCRv5)',
                'Required component; downloads rec.onnx paired with its matching CTC dict.txt',
                paddleRecModels
              )}
            </div>
          ) : null}

          {/* CATEGORY 3: OBJECT DETECTION (EXISTING YOLO PRESERVED) */}
          {showDetection ? (
            <div className="space-y-4">
              {renderSubgroup(
                'Object Detection — Local YOLO ONNX Configuration',
                'Existing YOLO implementation preserved; custom training documented in docs/YOLO_CUSTOM_TRAINING_GUIDE.md',
                yoloModels
              )}
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}
