import { RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import type {
  CleaningInpaintStrategy,
  CleaningModelStatusRecord,
} from '../../../../shared/types/phase7a.ts';
import { dataService } from '../../services/httpDataService.ts';
import { Button } from '../ui/Button.tsx';
import { BuiltInFlatFillCard, ModelCard } from './ModelCard.tsx';
import { toModelCardItemFromCleaning } from './modelPresentation.ts';

interface CleaningModelManagerProps {
  activeDetectorModelId?: string;
  activeInpainterModelId?: string;
  activeInpaintStrategy?: CleaningInpaintStrategy;
  onSelectDetector?: (modelId: string) => void;
  onSelectInpainter?: (modelId: string) => void;
  onSelectFlatFill?: () => void;
  onModelsChanged?: (models: CleaningModelStatusRecord[]) => void;
}

export function CleaningModelManager({
  activeDetectorModelId,
  activeInpainterModelId,
  activeInpaintStrategy,
  onSelectDetector,
  onSelectInpainter,
  onSelectFlatFill,
  onModelsChanged,
}: CleaningModelManagerProps) {
  const [models, setModels] = useState<CleaningModelStatusRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyModelId, setBusyModelId] = useState<string | null>(null);

  const fetchModels = useCallback(async () => {
    try {
      const list = await dataService.phase7a.listModels();
      setModels(list);
      onModelsChanged?.(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load cleaning models.');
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
  const isFlatFillActive = activeInpaintStrategy === 'flat_background_fill';

  const renderCard = (model: CleaningModelStatusRecord) => {
    const isActive =
      (model.kind === 'detector' && activeDetectorModelId === model.id) ||
      (model.kind === 'inpainter' &&
        !isFlatFillActive &&
        activeInpainterModelId === model.id);

    const onActivate =
      model.kind === 'detector' && onSelectDetector
        ? () => onSelectDetector(model.id)
        : model.kind === 'inpainter' && onSelectInpainter
          ? () => onSelectInpainter(model.id)
          : undefined;

    return (
      <ModelCard
        key={model.id}
        model={toModelCardItemFromCleaning(model, isActive)}
        busy={busyModelId === model.id}
        onDownload={() =>
          void runAction(model.id, () => dataService.phase7a.startModelDownload(model.id))
        }
        onPause={() =>
          void runAction(model.id, () => dataService.phase7a.pauseModelDownload(model.id))
        }
        onCancel={() =>
          void runAction(model.id, () => dataService.phase7a.cancelModelDownload(model.id))
        }
        onActivate={onActivate}
        onValidate={() =>
          void runAction(model.id, () => dataService.phase7a.validateModel(model.id))
        }
        onRemove={() =>
          void runAction(model.id, () => dataService.phase7a.removeModel(model.id))
        }
      />
    );
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs text-[#9AA5B4]">
          Models run locally via ONNX Runtime and are downloaded only on demand.
        </p>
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
        <div className="rounded-md border border-[#222A36] bg-[#0B0D11] p-4 text-xs text-[#9AA5B4]">
          Loading model catalog…
        </div>
      ) : (
        <div className="space-y-5">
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
              {detectors.map(renderCard)}
            </div>
          </section>

          <section className="space-y-2" aria-label="Image Cleaning">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h3 className="text-xs font-semibold text-[#E6EDF3]">Image Cleaning</h3>
              <span className="text-[11px] text-[#6C7787]">
                Quality or lightweight neural inpainting, plus built-in flat fill
              </span>
            </div>
            <div className="divide-y divide-[#1C222D] rounded-md border border-[#222A36] bg-[#0B0D11]">
              {inpainters.map(renderCard)}
              <BuiltInFlatFillCard active={isFlatFillActive} onActivate={onSelectFlatFill} />
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
