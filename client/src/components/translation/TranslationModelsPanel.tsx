import { RefreshCw, Settings } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  AiModelStatusRecord,
  UnifiedModelsOverview,
} from '../../../../shared/types/models.ts';
import type { Phase5ProvidersStatus } from '../../../../shared/types/phase5.ts';
import { useAutoDismissNotice } from '../../hooks/useAutoDismissNotice.ts';
import { dataService } from '../../services/httpDataService.ts';
import { InlineModelOptionCard } from '../system/InlineModelSelector.tsx';
import {
  getModelDisplayName,
  toModelCardItemFromUnified,
} from '../system/modelPresentation.ts';
import { Button } from '../ui/Button.tsx';
import { NoticeBanner } from '../ui/NoticeBanner.tsx';

interface TranslationModelsPanelProps {
  providersStatus: Phase5ProvidersStatus | null;
  onModelsUpdated: () => Promise<void> | void;
  onOpenAiSettings?: () => void;
}

const TRANSLATION_RFDETR_MODEL_ID = 'koharu-rfdetr-seg-2xl-onnx';

function normalizePathCompare(value: string | null | undefined): string {
  return (value ?? '').trim().replace(/\\/g, '/').toLowerCase();
}

/**
 * Inline model installation and selection panel integrated directly inside
 * the Translation workspace. Enforces clear single-active global OCR selection
 * (Manga OCR OR PaddleOCR Recognition) while explicitly labeling distinct roles
 * (Bubble Detection and optional PaddleOCR Line Detection).
 */
export function TranslationModelsPanel({
  providersStatus,
  onModelsUpdated,
  onOpenAiSettings,
}: TranslationModelsPanelProps) {
  const [overview, setOverview] = useState<UnifiedModelsOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice, clearNotice] = useAutoDismissNotice();
  const [busyModelId, setBusyModelId] = useState<string | null>(null);
  const hadActiveDownloadRef = useRef(false);

  const fetchOverview = useCallback(async () => {
    try {
      const next = await dataService.models.getOverview();
      setOverview(next);
      return next;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load translation models.');
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchOverview();
  }, [fetchOverview]);

  const models = overview?.models ?? [];
  const rfDetrModel = models.find((m) => m.id === TRANSLATION_RFDETR_MODEL_ID) ?? null;
  const mangaOcrModels = models.filter((m) => m.task === 'manga_ocr');
  const paddleRecModels = models.filter((m) => m.task === 'paddle_ocr_rec');
  const paddleDetModels = models.filter((m) => m.task === 'paddle_ocr_det');

  const relevantModels: AiModelStatusRecord[] = [
    ...(rfDetrModel ? [rfDetrModel] : []),
    ...mangaOcrModels,
    ...paddleRecModels,
    ...paddleDetModels,
  ];

  const hasActiveDownload = relevantModels.some(
    (m) => m.downloadState.status === 'downloading' || m.downloadState.status === 'verifying'
  );

  // Sync parent provider status automatically when an in-flight download finishes
  useEffect(() => {
    if (hadActiveDownloadRef.current && !hasActiveDownload) {
      void onModelsUpdated();
    }
    hadActiveDownloadRef.current = hasActiveDownload;
  }, [hasActiveDownload, onModelsUpdated]);

  useEffect(() => {
    if (!hasActiveDownload) return;
    const timer = window.setInterval(() => {
      void fetchOverview();
    }, 800);
    return () => window.clearInterval(timer);
  }, [hasActiveDownload, fetchOverview]);

  const runModelAction = async (
    modelId: string,
    fn: () => Promise<unknown>,
    successMessage?: string,
    syncProviders = false
  ) => {
    setBusyModelId(modelId);
    setError(null);
    setNotice(null);
    try {
      await fn();
      await fetchOverview();
      if (syncProviders) {
        await onModelsUpdated();
      }
      if (successMessage) {
        setNotice(successMessage);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Model action failed.');
    } finally {
      setBusyModelId(null);
    }
  };

  const handleSelectRfDetr = async (model: AiModelStatusRecord) => {
    await runModelAction(
      model.id,
      async () => {
        await dataService.models.activateModel(model.id);
        if (providersStatus && providersStatus.detection.providerId !== 'rfdetr_seg_2xl') {
          const settingsRes = await dataService.settings.get();
          const currentDet = settingsRes.settings.detection_config;
          if (currentDet) {
            await dataService.settings.update({
              detection_config: {
                ...currentDet,
                providerId: 'rfdetr_seg_2xl',
              },
            });
          }
        }
      },
      `Active bubble & text detector set to ${getModelDisplayName(model)}.`,
      true
    );
  };

  const handleSelectOcrModel = async (model: AiModelStatusRecord) => {
    const message =
      model.task === 'paddle_ocr_det'
        ? `Assigned ${getModelDisplayName(model)} as PaddleOCR line detector.`
        : `Active OCR model set to ${getModelDisplayName(model)}.`;
    await runModelAction(
      model.id,
      () => dataService.models.activateModel(model.id),
      message,
      true
    );
  };

  const activeDetectionIsRfDetr =
    !providersStatus || providersStatus.detection.providerId === 'rfdetr_seg_2xl';
  const activeOcrProviderId = overview?.activeSelections.ocrProviderId ?? null;
  const isPaddleOcrActive = activeOcrProviderId === 'paddle_ocr_onnx';

  // Determine the single active primary OCR engine model (Manga OCR OR PaddleOCR Recognition)
  const activePrimaryOcrModel: AiModelStatusRecord | null =
    activeOcrProviderId === 'manga_ocr_onnx'
      ? (mangaOcrModels.find((m) => m.installed && m.active) ?? null)
      : isPaddleOcrActive
        ? (paddleRecModels.find((m) => m.installed && m.active) ?? null)
        : null;

  // Check which PaddleOCR line detector is configured (active only when PaddleOCR is the active engine)
  const configuredPaddleDetPath = normalizePathCompare(
    overview?.paddleOcrSummary.activeDetectionPath
  );
  const configuredPaddleDetModel =
    paddleDetModels.find((m) => {
      const detArt = m.artifactStatuses.find((a) => a.role === 'det_onnx');
      return (
        m.installed &&
        Boolean(configuredPaddleDetPath) &&
        normalizePathCompare(detArt?.relativeModelPath) === configuredPaddleDetPath
      );
    }) ?? null;

  const renderCard = (
    model: AiModelStatusRecord,
    options?: {
      overrideActive?: boolean;
      activeLabel?: string;
      selectLabel?: string;
      standbyLabel?: string | null;
      onSelect?: () => void;
    }
  ) => {
    const item = toModelCardItemFromUnified(model, {
      overrideActive: options?.overrideActive,
    });
    return (
      <InlineModelOptionCard
        key={model.id}
        model={item}
        busy={busyModelId === model.id}
        activeLabel={options?.activeLabel}
        selectLabel={options?.selectLabel}
        standbyLabel={options?.standbyLabel}
        onSelect={options?.onSelect ?? (() => void handleSelectOcrModel(model))}
        onDownload={() =>
          void runModelAction(model.id, () => dataService.models.startDownload(model.id))
        }
        onPause={() =>
          void runModelAction(model.id, () => dataService.models.pauseDownload(model.id))
        }
        onCancel={() =>
          void runModelAction(model.id, () => dataService.models.cancelDownload(model.id))
        }
        onValidate={() =>
          void runModelAction(
            model.id,
            () => dataService.models.validateModel(model.id),
            undefined,
            true
          )
        }
        onRemove={() =>
          void runModelAction(
            model.id,
            () => dataService.models.removeModel(model.id),
            `Removed local files for "${getModelDisplayName(model)}".`,
            true
          )
        }
      />
    );
  };

  return (
    <div className="flex-1 min-h-0 overflow-y-auto p-3.5 space-y-4">
      {/* Compact Header Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#222A36] pb-2.5">
        <div className="min-w-0">
          <h3 className="text-xs font-semibold text-[#E6EDF3]">Translation &amp; OCR Models</h3>
          <p className="mt-0.5 text-[11px] text-[#9AA5B4]">
            Download and select detection and OCR models directly in this workspace.
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <Button
            type="button"
            variant="ghost"
            size="xs"
            disabled={loading}
            onClick={() => {
              void fetchOverview();
              void onModelsUpdated();
            }}
          >
            <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </Button>
          {onOpenAiSettings ? (
            <Button
              type="button"
              variant="ghost"
              size="xs"
              onClick={onOpenAiSettings}
              title="Open global AI runtime settings (execution provider, thresholds, YOLO path)"
            >
              <Settings className="h-3 w-3" />
              <span>Global Settings</span>
            </Button>
          ) : null}
        </div>
      </div>

      {/* Explicit Active Role Assignment Summary */}
      {overview ? (
        <div className="grid grid-cols-1 gap-2 rounded border border-[#222A36] bg-[#0B0D11] px-3 py-2 text-[11px] sm:grid-cols-2">
          <div className="min-w-0">
            <div className="text-[10px] font-medium text-[#6C7787]">Bubble Detection</div>
            <div
              className={`mt-0.5 truncate font-medium ${
                activeDetectionIsRfDetr && rfDetrModel?.installed
                  ? 'text-[#86EFAC]'
                  : 'text-[#FDE68A]'
              }`}
            >
              {activeDetectionIsRfDetr
                ? rfDetrModel?.installed
                  ? getModelDisplayName(rfDetrModel)
                  : 'Not installed'
                : providersStatus?.detection.label ?? 'Custom detector'}
            </div>
          </div>
          <div className="min-w-0">
            <div className="text-[10px] font-medium text-[#6C7787]">
              Active OCR Engine (Global)
            </div>
            <div
              className={`mt-0.5 truncate font-medium ${
                activePrimaryOcrModel ? 'text-[#86EFAC]' : 'text-[#FDE68A]'
              }`}
            >
              {activePrimaryOcrModel
                ? getModelDisplayName(activePrimaryOcrModel)
                : 'None selected'}
            </div>
            {isPaddleOcrActive ? (
              <div className="mt-0.5 truncate font-mono-tabular text-[10px] text-[#9AA5B4]">
                Line split:{' '}
                {configuredPaddleDetModel
                  ? getModelDisplayName(configuredPaddleDetModel)
                  : 'None (optional)'}
              </div>
            ) : null}
          </div>
        </div>
      ) : null}

      <NoticeBanner variant="error" message={error} onDismiss={() => setError(null)} />
      <NoticeBanner message={notice} onDismiss={clearNotice} />

      {loading && !overview ? (
        <div className="rounded border border-[#222A36] bg-[#0B0D11] p-3 text-xs text-[#9AA5B4]">
          Loading compatible models…
        </div>
      ) : (
        <div className="space-y-5">
          {/* Role 1: Speech Bubble & Text Detection */}
          {rfDetrModel ? (
            <section className="space-y-1.5" aria-label="Bubble and Text Detection">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h4 className="text-xs font-semibold text-[#E6EDF3]">
                  Bubble &amp; Text Detection
                </h4>
                <span className="font-mono-tabular text-[11px] text-[#6C7787]">
                  {activeDetectionIsRfDetr
                    ? rfDetrModel.installed
                      ? 'Active detector'
                      : 'Required for bubble detection'
                    : `Active in Settings: ${providersStatus?.detection.label ?? 'Custom'}`}
                </span>
              </div>
              {renderCard(rfDetrModel, {
                overrideActive: activeDetectionIsRfDetr && rfDetrModel.installed,
                onSelect: () => void handleSelectRfDetr(rfDetrModel),
              })}
            </section>
          ) : null}

          {/* Role 2: Global OCR Recognition Engine (Single Active Model) */}
          <section className="space-y-3" aria-label="Active OCR Engine">
            <div className="space-y-0.5 border-t border-[#1E2532] pt-3">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h4 className="text-xs font-semibold text-[#E6EDF3]">
                  OCR Recognition Engine
                </h4>
                <span className="font-mono-tabular text-[11px] text-[#6C7787]">
                  One active model globally
                </span>
              </div>
              <p className="text-[11px] text-[#9AA5B4]">
                Selecting any Manga OCR or PaddleOCR recognition model replaces the current active
                OCR engine.
              </p>
            </div>

            {/* Subgroup 2A: Manga OCR (Japanese) */}
            {mangaOcrModels.length > 0 ? (
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h5 className="text-[11px] font-semibold text-[#C9D1D9]">
                    Manga OCR (Japanese)
                  </h5>
                  <span className="font-mono-tabular text-[10.5px] text-[#6C7787]">
                    Vertical &amp; horizontal Japanese manga text
                  </span>
                </div>
                <div className="space-y-1.5">
                  {mangaOcrModels.map((model) =>
                    renderCard(model, {
                      overrideActive:
                        activeOcrProviderId === 'manga_ocr_onnx' &&
                        model.installed &&
                        model.active,
                      activeLabel: 'Active',
                      selectLabel: 'Select',
                    })
                  )}
                </div>
              </div>
            ) : null}

            {/* Subgroup 2B: PaddleOCR Recognition Packs (Language-specific) */}
            {paddleRecModels.length > 0 ? (
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h5 className="text-[11px] font-semibold text-[#C9D1D9]">
                    PaddleOCR Recognition (By Language)
                  </h5>
                  <span className="font-mono-tabular text-[10.5px] text-[#6C7787]">
                    Select language pack to activate PaddleOCR
                  </span>
                </div>
                <div className="space-y-1.5">
                  {paddleRecModels.map((model) =>
                    renderCard(model, {
                      overrideActive: isPaddleOcrActive && model.installed && model.active,
                      activeLabel: 'Active',
                      selectLabel: 'Select',
                    })
                  )}
                </div>
              </div>
            ) : null}
          </section>

          {/* Role 3: Optional PaddleOCR Line Detection Helper */}
          {paddleDetModels.length > 0 ? (
            <section
              className="space-y-1.5 border-t border-[#1E2532] pt-3"
              aria-label="PaddleOCR Line Detection Helper"
            >
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h4 className="text-xs font-semibold text-[#E6EDF3]">
                  PaddleOCR Line Detection (Optional Helper)
                </h4>
                <span className="font-mono-tabular text-[10.5px] text-[#6C7787]">
                  {isPaddleOcrActive
                    ? 'Used with active PaddleOCR engine'
                    : 'Only used when PaddleOCR is active'}
                </span>
              </div>
              <p className="text-[11px] text-[#9AA5B4]">
                Splits multi-line bubbles before PaddleOCR recognition. Does not replace Manga OCR
                when Manga OCR is active.
              </p>
              <div className="space-y-1.5">
                {paddleDetModels.map((model) => {
                  const isAssignedForPaddle = configuredPaddleDetModel?.id === model.id;
                  const isActiveLineDet = isPaddleOcrActive && isAssignedForPaddle;
                  return renderCard(model, {
                    overrideActive: isActiveLineDet,
                    activeLabel: 'Active',
                    selectLabel: isPaddleOcrActive ? 'Assign' : 'Assign for PaddleOCR',
                    standbyLabel:
                      !isPaddleOcrActive && isAssignedForPaddle
                        ? 'Standby (for PaddleOCR)'
                        : null,
                  });
                })}
              </div>
            </section>
          ) : null}
        </div>
      )}
    </div>
  );
}
