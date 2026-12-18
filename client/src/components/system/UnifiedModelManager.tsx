import { RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import type {
  AiModelCategory,
  AiModelStatusRecord,
  UnifiedModelsOverview,
} from '../../../../shared/types/models.ts';
import type { CleaningInpaintStrategy } from '../../../../shared/types/phase7a.ts';
import { useAutoDismissNotice } from '../../hooks/useAutoDismissNotice.ts';
import { dataService } from '../../services/httpDataService.ts';
import { Button } from '../ui/Button.tsx';
import { NoticeBanner } from '../ui/NoticeBanner.tsx';
import { BuiltInFlatFillCard, ModelCard } from './ModelCard.tsx';
import { toModelCardItemFromUnified } from './modelPresentation.ts';

type CategoryFilter = 'all' | AiModelCategory;

interface UnifiedModelManagerProps {
  initialCategory?: CategoryFilter;
  activeInpaintStrategy?: CleaningInpaintStrategy;
  onSelectFlatFill?: () => void | Promise<void>;
  onModelActivated?: (overview: UnifiedModelsOverview) => void | Promise<void>;
}

export function UnifiedModelManager({
  initialCategory = 'all',
  activeInpaintStrategy,
  onSelectFlatFill,
  onModelActivated,
}: UnifiedModelManagerProps) {
  const [overview, setOverview] = useState<UnifiedModelsOverview | null>(null);
  const [category, setCategory] = useState<CategoryFilter>(initialCategory);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice, clearNotice] = useAutoDismissNotice();
  const [busyModelId, setBusyModelId] = useState<string | null>(null);

  const fetchOverview = useCallback(async () => {
    try {
      const next = await dataService.models.getOverview();
      setOverview(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load model catalog.');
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
      `Activated "${model.name}".`
    );
    if (refreshed && onModelActivated) {
      await onModelActivated(refreshed);
    }
  };

  const handleSelectFlatFillClick = async () => {
    if (!onSelectFlatFill) return;
    setError(null);
    try {
      await onSelectFlatFill();
      setNotice('Switched image cleaning to Flat-Background Fill.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to select Flat-Background Fill.');
    }
  };

  const isFlatFillActive = activeInpaintStrategy === 'flat_background_fill';

  const renderCard = (model: AiModelStatusRecord) => {
    const overrideActive =
      model.task === 'cleaning_inpainter' && isFlatFillActive ? false : undefined;
    const item = toModelCardItemFromUnified(model, { overrideActive });
    return (
      <ModelCard
        key={model.id}
        model={item}
        busy={busyModelId === model.id}
        onDownload={
          model.isDownloadable
            ? () => void runModelAction(model.id, () => dataService.models.startDownload(model.id))
            : undefined
        }
        onPause={
          model.isDownloadable
            ? () => void runModelAction(model.id, () => dataService.models.pauseDownload(model.id))
            : undefined
        }
        onCancel={
          model.isDownloadable
            ? () => void runModelAction(model.id, () => dataService.models.cancelDownload(model.id))
            : undefined
        }
        onActivate={model.isDownloadable ? () => void handleActivate(model) : undefined}
        onValidate={() =>
          void runModelAction(model.id, () => dataService.models.validateModel(model.id))
        }
        onRemove={
          model.isDownloadable
            ? () =>
                void runModelAction(
                  model.id,
                  () => dataService.models.removeModel(model.id),
                  `Removed local files for "${model.name}".`
                )
            : undefined
        }
      />
    );
  };

  // Group models cleanly into the 3 user-facing categories without altering backend IDs/metadata
  const detectionModels = models.filter(
    (m) => m.task === 'cleaning_detector' || m.task === 'yolo_detector'
  );
  const cleaningInpainters = models.filter((m) => m.task === 'cleaning_inpainter');
  const mangaOcrModels = models.filter((m) => m.task === 'manga_ocr');
  const paddleDetModels = models.filter((m) => m.task === 'paddle_ocr_det');
  const paddleRecModels = models.filter((m) => m.task === 'paddle_ocr_rec');

  const ocrModels = [...mangaOcrModels, ...paddleDetModels, ...paddleRecModels];

  const showDetection = category === 'all' || category === 'object_detection';
  const showCleaning = category === 'all' || category === 'image_cleaning';
  const showOcr = category === 'all' || category === 'ocr';

  const tabs: Array<{ id: CategoryFilter; label: string; count?: string }> = [
    {
      id: 'all',
      label: 'All Models',
      count: overview
        ? `${models.filter((m) => m.installed).length}/${models.length}`
        : undefined,
    },
    {
      id: 'object_detection',
      label: 'Object Detection & Segmentation',
      count: overview
        ? `${detectionModels.filter((m) => m.installed).length}/${detectionModels.length}`
        : undefined,
    },
    {
      id: 'image_cleaning',
      label: 'Image Cleaning',
      count: overview
        ? `${cleaningInpainters.filter((m) => m.installed).length}/${cleaningInpainters.length}`
        : undefined,
    },
    {
      id: 'ocr',
      label: 'OCR',
      count: overview
        ? `${ocrModels.filter((m) => m.installed).length}/${ocrModels.length}`
        : undefined,
    },
  ];

  return (
    <div className="space-y-4">
      {/* Category Filter Bar & Refresh */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#222A36] pb-2.5">
        <div
          className="flex flex-wrap items-center gap-1"
          role="tablist"
          aria-label="Model categories"
        >
          {tabs.map((tab) => {
            const selected = category === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => setCategory(tab.id)}
                className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded px-2.5 py-1.5 text-xs font-medium transition-colors ${
                  selected
                    ? 'bg-[#1D2533] text-[#E6EDF3]'
                    : 'text-[#9AA5B4] hover:bg-[#161C26] hover:text-[#E6EDF3]'
                }`}
              >
                <span>{tab.label}</span>
                {tab.count ? (
                  <span className="font-mono-tabular text-[11px] text-[#6C7787]">{tab.count}</span>
                ) : null}
              </button>
            );
          })}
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

      <NoticeBanner variant="error" message={error} onDismiss={() => setError(null)} />
      <NoticeBanner message={notice} onDismiss={clearNotice} />

      {loading && !overview ? (
        <div className="rounded-md border border-[#222A36] bg-[#0B0D11] p-4 text-xs text-[#9AA5B4]">
          Loading model catalog…
        </div>
      ) : (
        <div className="space-y-6">
          {/* CATEGORY 1: OBJECT DETECTION & SEGMENTATION */}
          {showDetection && detectionModels.length > 0 ? (
            <section className="space-y-2" aria-label="Object Detection and Segmentation">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h3 className="text-xs font-semibold text-[#E6EDF3]">
                  Object Detection &amp; Segmentation
                </h3>
                <span className="text-[11px] text-[#6C7787]">
                  Instance segmentation masks or bounding-box detection
                </span>
              </div>
              <div className="divide-y divide-[#1C222D] rounded-md border border-[#222A36] bg-[#0B0D11]">
                {detectionModels.map(renderCard)}
              </div>
            </section>
          ) : null}

          {/* CATEGORY 2: IMAGE CLEANING */}
          {showCleaning ? (
            <section className="space-y-2" aria-label="Image Cleaning">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h3 className="text-xs font-semibold text-[#E6EDF3]">Image Cleaning</h3>
                <span className="text-[11px] text-[#6C7787]">
                  Quality or lightweight neural inpainting, plus built-in flat fill
                </span>
              </div>
              <div className="divide-y divide-[#1C222D] rounded-md border border-[#222A36] bg-[#0B0D11]">
                {cleaningInpainters.map(renderCard)}
                <BuiltInFlatFillCard
                  active={isFlatFillActive}
                  onActivate={onSelectFlatFill ? () => void handleSelectFlatFillClick() : undefined}
                />
              </div>
            </section>
          ) : null}

          {/* CATEGORY 3: OCR */}
          {showOcr && ocrModels.length > 0 ? (
            <section className="space-y-4" aria-label="OCR">
              <div className="space-y-2">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h3 className="text-xs font-semibold text-[#E6EDF3]">OCR — Manga OCR</h3>
                  <span className="text-[11px] text-[#6C7787]">
                    Japanese manga OCR (includes encoder, decoder, and vocabulary)
                  </span>
                </div>
                <div className="divide-y divide-[#1C222D] rounded-md border border-[#222A36] bg-[#0B0D11]">
                  {mangaOcrModels.map(renderCard)}
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h3 className="text-xs font-semibold text-[#E6EDF3]">
                    OCR — PaddleOCR Line Detection
                  </h3>
                  {overview ? (
                    <span className="font-mono-tabular text-[11px] text-[#6C7787]">
                      Optional ·{' '}
                      <span
                        className={
                          overview.paddleOcrSummary.detectionInstalled
                            ? 'text-[#86EFAC]'
                            : 'text-[#9AA5B4]'
                        }
                      >
                        {overview.paddleOcrSummary.activeDetectionPath
                          ? 'Active'
                          : overview.paddleOcrSummary.detectionInstalled
                            ? 'Installed'
                            : 'Not installed'}
                      </span>
                    </span>
                  ) : null}
                </div>
                <div className="divide-y divide-[#1C222D] rounded-md border border-[#222A36] bg-[#0B0D11]">
                  {paddleDetModels.map(renderCard)}
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h3 className="text-xs font-semibold text-[#E6EDF3]">
                    OCR — PaddleOCR Recognition Packs
                  </h3>
                  {overview ? (
                    <span className="font-mono-tabular text-[11px] text-[#6C7787]">
                      Required for PaddleOCR ·{' '}
                      <span
                        className={
                          overview.paddleOcrSummary.recognitionInstalled
                            ? 'text-[#86EFAC]'
                            : 'text-[#F59E0B]'
                        }
                      >
                        {overview.paddleOcrSummary.activeRecognitionPath
                          ? 'Active'
                          : overview.paddleOcrSummary.recognitionInstalled
                            ? 'Installed'
                            : 'Not installed'}
                      </span>
                    </span>
                  ) : null}
                </div>
                <div className="divide-y divide-[#1C222D] rounded-md border border-[#222A36] bg-[#0B0D11]">
                  {paddleRecModels.map(renderCard)}
                </div>
              </div>
            </section>
          ) : null}
        </div>
      )}
    </div>
  );
}
