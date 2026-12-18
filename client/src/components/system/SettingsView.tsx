import { CheckCircle2, Cpu, RefreshCw, Save, XCircle } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import {
  READING_DIRECTIONS,
  READING_DIRECTION_LABELS,
  SUPPORTED_LANGUAGES,
  TEXT_REGION_CLASSES,
  TEXT_REGION_CLASS_LABELS,
  type ReadingDirection,
  type TextRegionClass,
} from '../../../../shared/constants/domain.ts';
import type {
  DetectionProviderConfig,
  ExecutionProviderType,
  OcrProviderConfig,
  ProviderAvailabilityStatus,
  YoloModelVariant,
} from '../../../../shared/types/phase5.ts';
import {
  DEFAULT_CLEANING_CLASS_SELECTION,
  type CleaningExecutionProvider,
  type CleaningInpaintStrategy,
  type CleaningProviderConfig,
  type CleaningRuntimeOverview,
} from '../../../../shared/types/phase7a.ts';
import type { ApplicationSettingsMap } from '../../../../shared/types/storage.ts';
import { useAutoDismissNotice } from '../../hooks/useAutoDismissNotice.ts';
import { dataService } from '../../services/httpDataService.ts';
import { Button } from '../ui/Button.tsx';
import { NoticeBanner } from '../ui/NoticeBanner.tsx';
import { UnifiedModelManager } from './UnifiedModelManager.tsx';

interface SettingsViewProps {
  settings: ApplicationSettingsMap | null;
  onSettingsUpdated: (next: ApplicationSettingsMap) => void;
}

const DEFAULT_DETECTION: DetectionProviderConfig = {
  providerId: 'rfdetr_seg_2xl',
  modelVariant: 'yolo26',
  modelPath: '',
  confidenceThreshold: 0.35,
  iouThreshold: 0.45,
  inputSize: 640,
  executionProvider: 'cpu',
  classes: [...TEXT_REGION_CLASSES],
  classMapping: {
    0: 'speech_bubble',
    1: 'thought_bubble',
    2: 'narration_box',
    3: 'sfx',
    4: 'general_text',
    5: 'text_outside_bubble',
    6: 'unknown_text',
  },
};

const DEFAULT_OCR: OcrProviderConfig = {
  providerId: 'manga_ocr_onnx',
  mangaOcrEncoderPath: '',
  mangaOcrDecoderPath: '',
  mangaOcrVocabPath: '',
  paddleDetModelPath: '',
  paddleRecModelPath: '',
  paddleDictPath: '',
  executionProvider: 'cpu',
  preprocess: {
    grayscale: false,
    contrastBoost: 1.15,
    paddingPx: 12,
    upscaleSmallCrops: true,
    preserveVerticalOrientation: true,
  },
};

const DEFAULT_CLEANING: CleaningProviderConfig = {
  detectorModelId: 'koharu-rfdetr-seg-2xl-onnx',
  inpainterModelId: 'lama-manga-onnx',
  inpaintStrategy: 'lama_manga_onnx',
  executionProvider: 'cpu',
  maxConcurrentJobs: 1,
  detectionConfidence: 0.25,
  detectionIouThreshold: 0.45,
  maskExpansionPx: 8,
  mergeNearbyPx: 6,
  enabledClasses: { ...DEFAULT_CLEANING_CLASS_SELECTION },
  tileSize: 512,
  tileOverlap: 64,
  flatFillVarianceThreshold: 14,
};

export function SettingsView({ settings, onSettingsUpdated }: SettingsViewProps) {
  const [formState, setFormState] = useState<ApplicationSettingsMap>({
    default_source_language: 'ja',
    default_target_language: 'en',
    default_reading_direction: 'rtl',
    default_export_format: 'png',
    auto_backup_on_startup: false,
    workspace_density: 'compact',
    work_manager_view_mode: 'grid',
    chapters_view_mode: 'grid',
    characters_view_mode: 'grid',
    locations_view_mode: 'grid',
    cleaning_mask_color: '#f43f5e',
    detection_config: DEFAULT_DETECTION,
    ocr_config: DEFAULT_OCR,
    cleaning_config: DEFAULT_CLEANING,
  });
  const [saving, setSaving] = useState(false);
  const [testingProviders, setTestingProviders] = useState(false);
  const [testingCleaning, setTestingCleaning] = useState(false);
  const [providerTestResult, setProviderTestResult] = useState<{
    detection?: ProviderAvailabilityStatus;
    ocr?: ProviderAvailabilityStatus;
  } | null>(null);
  const [cleaningTestResult, setCleaningTestResult] = useState<CleaningRuntimeOverview | null>(
    null
  );
  const [error, setError] = useState<string | null>(null);
  const [savedMessage, setSavedMessage, clearSavedMessage] = useAutoDismissNotice();

  useEffect(() => {
    if (settings) {
      setFormState({
        ...settings,
        detection_config: { ...DEFAULT_DETECTION, ...(settings.detection_config ?? {}) },
        ocr_config: {
          ...DEFAULT_OCR,
          ...(settings.ocr_config ?? {}),
          preprocess: {
            ...DEFAULT_OCR.preprocess,
            ...(settings.ocr_config?.preprocess ?? {}),
          },
        },
        cleaning_config: { ...DEFAULT_CLEANING, ...(settings.cleaning_config ?? {}) },
      });
    }
  }, [settings]);

  const detection = formState.detection_config ?? DEFAULT_DETECTION;
  const ocr = formState.ocr_config ?? DEFAULT_OCR;
  const cleaning = formState.cleaning_config ?? DEFAULT_CLEANING;

  const updateDetection = (patch: Partial<DetectionProviderConfig>) => {
    setFormState((prev) => ({
      ...prev,
      detection_config: {
        ...(prev.detection_config ?? DEFAULT_DETECTION),
        ...patch,
      },
    }));
  };

  const updateOcr = (patch: Partial<OcrProviderConfig>) => {
    setFormState((prev) => ({
      ...prev,
      ocr_config: {
        ...(prev.ocr_config ?? DEFAULT_OCR),
        ...patch,
      },
    }));
  };

  const updateCleaning = (patch: Partial<CleaningProviderConfig>) => {
    setFormState((prev) => ({
      ...prev,
      cleaning_config: {
        ...(prev.cleaning_config ?? DEFAULT_CLEANING),
        ...patch,
      },
    }));
  };

  const handleTestCleaning = async () => {
    setTestingCleaning(true);
    setError(null);
    try {
      const response = await dataService.settings.update(formState);
      onSettingsUpdated(response.settings);
      const overview = await dataService.phase7a.testRuntime(cleaning);
      setCleaningTestResult(overview);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to inspect Node.js ONNX cleaning runtime.'
      );
    } finally {
      setTestingCleaning(false);
    }
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setError(null);
    setSavedMessage(null);
    try {
      const response = await dataService.settings.update(formState);
      onSettingsUpdated(response.settings);
      setSavedMessage('Settings persisted to SQLite.');
      const testRes = await dataService.phase5.testProviders('all');
      setProviderTestResult(testRes);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save settings.');
    } finally {
      setSaving(false);
    }
  };

  const handleTestProviders = async () => {
    setTestingProviders(true);
    setError(null);
    try {
      const response = await dataService.settings.update(formState);
      onSettingsUpdated(response.settings);
      const testRes = await dataService.phase5.testProviders('all');
      setProviderTestResult(testRes);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to validate ONNX model paths.');
    } finally {
      setTestingProviders(false);
    }
  };

  return (
    <div className="mx-auto max-w-4xl space-y-6 pb-8">
      <div>
        <h1 className="font-display text-2xl font-semibold tracking-tight text-[#E6EDF3]">
          Application Settings
        </h1>
        <p className="mt-1 text-sm text-[#9AA5B4]">
          Workspace defaults and local ONNX AI Detection &amp; OCR configuration persisted in SQLite.
        </p>
      </div>

      <NoticeBanner variant="error" message={error} onDismiss={() => setError(null)} />
      <NoticeBanner message={savedMessage} onDismiss={clearSavedMessage} size="sm" />

      <form onSubmit={handleSubmit} className="space-y-6">
        {/* General Project Defaults */}
        <section className="space-y-5 rounded-lg border border-[#222A36] bg-[#12161D] p-6">
          <h2 className="font-display text-sm font-semibold text-[#E6EDF3]">
            Workspace &amp; Project Defaults
          </h2>

          <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
            <div>
              <label htmlFor="pref-source-lang" className="block text-xs font-medium text-[#9AA5B4]">
                Default Source Language
              </label>
              <select
                id="pref-source-lang"
                value={formState.default_source_language}
                onChange={(e) =>
                  setFormState((prev) => ({ ...prev, default_source_language: e.target.value }))
                }
                className="mt-1.5 h-9 w-full rounded-md border border-[#2B3544] bg-[#0B0D11] px-3 text-sm text-[#E6EDF3] focus:border-[#3B82F6] focus:outline-none"
              >
                {SUPPORTED_LANGUAGES.map((lang) => (
                  <option key={lang.code} value={lang.code}>
                    {lang.label} ({lang.code.toUpperCase()})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="pref-target-lang" className="block text-xs font-medium text-[#9AA5B4]">
                Default Target Language
              </label>
              <select
                id="pref-target-lang"
                value={formState.default_target_language}
                onChange={(e) =>
                  setFormState((prev) => ({ ...prev, default_target_language: e.target.value }))
                }
                className="mt-1.5 h-9 w-full rounded-md border border-[#2B3544] bg-[#0B0D11] px-3 text-sm text-[#E6EDF3] focus:border-[#3B82F6] focus:outline-none"
              >
                {SUPPORTED_LANGUAGES.map((lang) => (
                  <option key={lang.code} value={lang.code}>
                    {lang.label} ({lang.code.toUpperCase()})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="pref-reading-dir" className="block text-xs font-medium text-[#9AA5B4]">
                Default Reading Direction
              </label>
              <select
                id="pref-reading-dir"
                value={formState.default_reading_direction}
                onChange={(e) =>
                  setFormState((prev) => ({
                    ...prev,
                    default_reading_direction: e.target.value as ReadingDirection,
                  }))
                }
                className="mt-1.5 h-9 w-full rounded-md border border-[#2B3544] bg-[#0B0D11] px-3 text-sm text-[#E6EDF3] focus:border-[#3B82F6] focus:outline-none"
              >
                {READING_DIRECTIONS.map((dir) => (
                  <option key={dir} value={dir}>
                    {READING_DIRECTION_LABELS[dir]}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="pref-export-fmt" className="block text-xs font-medium text-[#9AA5B4]">
                Default Export Format
              </label>
              <select
                id="pref-export-fmt"
                value={formState.default_export_format}
                onChange={(e) =>
                  setFormState((prev) => ({ ...prev, default_export_format: e.target.value }))
                }
                className="mt-1.5 h-9 w-full rounded-md border border-[#2B3544] bg-[#0B0D11] px-3 text-sm text-[#E6EDF3] focus:border-[#3B82F6] focus:outline-none"
              >
                <option value="png">PNG (Lossless)</option>
                <option value="webp">WebP</option>
                <option value="jpg">JPEG</option>
              </select>
            </div>
          </div>

          <div className="border-t border-[#222A36] pt-4">
            <label className="flex items-start gap-3">
              <input
                type="checkbox"
                checked={formState.auto_backup_on_startup}
                onChange={(e) =>
                  setFormState((prev) => ({ ...prev, auto_backup_on_startup: e.target.checked }))
                }
                className="mt-0.5 h-4 w-4 rounded border-[#2B3544] bg-[#0B0D11] accent-[#3B82F6]"
              />
              <div>
                <span className="block text-sm font-medium text-[#E6EDF3]">
                  Automatic startup database backup
                </span>
                <span className="mt-0.5 block text-xs text-[#9AA5B4]">
                  Creates a SQLite snapshot in <span className="font-mono-tabular">data/backups</span> each time the server starts.
                </span>
              </div>
            </label>
          </div>
        </section>

        {/* AI Text Region Detection (YOLO26 / YOLO11 ONNX) */}
        <section className="space-y-4 rounded-lg border border-[#222A36] bg-[#12161D] p-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="flex items-center gap-2 font-display text-sm font-semibold text-[#E6EDF3]">
                <Cpu className="h-4 w-4 text-[#3B82F6]" />
                <span>AI Text Region Detection (ONNX Runtime)</span>
              </h2>
              <p className="mt-0.5 text-xs text-[#9AA5B4]">
                Supports YOLO26 end-to-end and YOLO11/v8 ONNX models. Relative paths resolve from{' '}
                <span className="font-mono-tabular">data/models/</span>.
              </p>
            </div>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => void handleTestProviders()}
              disabled={testingProviders}
            >
              <RefreshCw className={`h-3.5 w-3.5 ${testingProviders ? 'animate-spin' : ''}`} />
              <span>{testingProviders ? 'Checking...' : 'Validate Model Paths'}</span>
            </Button>
          </div>

          {providerTestResult?.detection ? (
            <div
              className={`flex items-start gap-2 rounded-md border px-3 py-2 text-xs ${
                providerTestResult.detection.available
                  ? 'border-[#22C55E]/40 bg-[#22C55E]/10 text-[#86EFAC]'
                  : 'border-[#F59E0B]/40 bg-[#F59E0B]/10 text-[#FDE68A]'
              }`}
            >
              {providerTestResult.detection.available ? (
                <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              ) : (
                <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              )}
              <div>
                <div className="font-medium">
                  {providerTestResult.detection.available
                    ? 'Detection ONNX model is ready'
                    : 'Detection ONNX model unavailable'}
                </div>
                {providerTestResult.detection.reason ? (
                  <div className="mt-0.5 opacity-90">{providerTestResult.detection.reason}</div>
                ) : null}
              </div>
            </div>
          ) : null}

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div>
              <label className="block text-xs font-medium text-[#9AA5B4]">Model Architecture</label>
              <select
                value={detection.modelVariant}
                onChange={(e) => updateDetection({ modelVariant: e.target.value as YoloModelVariant })}
                className="mt-1 h-9 w-full rounded-md border border-[#2B3544] bg-[#0B0D11] px-2.5 text-xs text-[#E6EDF3] focus:border-[#3B82F6] focus:outline-none"
              >
                <option value="yolo26">YOLO26 (Preferred, NMS-Free)</option>
                <option value="yolo11">YOLO11 / YOLOv8 (NMS)</option>
                <option value="custom">Custom YOLO ONNX</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-[#9AA5B4]">Execution Provider</label>
              <select
                value={detection.executionProvider}
                onChange={(e) =>
                  updateDetection({ executionProvider: e.target.value as ExecutionProviderType })
                }
                className="mt-1 h-9 w-full rounded-md border border-[#2B3544] bg-[#0B0D11] px-2.5 text-xs text-[#E6EDF3] focus:border-[#3B82F6] focus:outline-none"
              >
                <option value="cpu">CPU Execution</option>
                <option value="cuda">NVIDIA CUDA GPU (Strict — No Silent Fallback)</option>
                <option value="dml">DirectML GPU (Strict — Windows)</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-[#9AA5B4]">Input Size (px)</label>
              <input
                type="number"
                min={128}
                max={2048}
                step={32}
                value={detection.inputSize}
                onChange={(e) =>
                  updateDetection({ inputSize: Math.max(128, Number(e.target.value) || 640) })
                }
                className="mt-1 h-9 w-full rounded-md border border-[#2B3544] bg-[#0B0D11] px-2.5 font-mono-tabular text-xs text-[#E6EDF3] focus:border-[#3B82F6] focus:outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div className="sm:col-span-1">
              <label className="block text-xs font-medium text-[#9AA5B4]">
                Confidence Threshold ({detection.confidenceThreshold.toFixed(2)})
              </label>
              <input
                type="range"
                min={0.05}
                max={0.95}
                step={0.05}
                value={detection.confidenceThreshold}
                onChange={(e) =>
                  updateDetection({ confidenceThreshold: Number(e.target.value) })
                }
                className="mt-2.5 w-full accent-[#3B82F6]"
              />
            </div>
            <div className="sm:col-span-1">
              <label className="block text-xs font-medium text-[#9AA5B4]">
                IoU Threshold ({detection.iouThreshold.toFixed(2)})
              </label>
              <input
                type="range"
                min={0.1}
                max={0.9}
                step={0.05}
                value={detection.iouThreshold}
                onChange={(e) => updateDetection({ iouThreshold: Number(e.target.value) })}
                className="mt-2.5 w-full accent-[#3B82F6]"
              />
            </div>
            <div className="sm:col-span-1">
              <label className="block text-xs font-medium text-[#9AA5B4]">Provider Adapter</label>
              <select
                value={detection.providerId}
                onChange={(e) =>
                  updateDetection({
                    providerId: e.target.value as DetectionProviderConfig['providerId'],
                  })
                }
                className="mt-1 h-9 w-full rounded-md border border-[#2B3544] bg-[#0B0D11] px-2.5 text-xs text-[#E6EDF3] focus:border-[#3B82F6] focus:outline-none"
              >
                <option value="rfdetr_seg_2xl">Koharu RF-DETR Seg 2XL (Default — Model Manager)</option>
                <option value="yolo_onnx">Standard YOLO ONNX (Legacy / Custom)</option>
                <option value="custom_yolo_onnx">Custom YOLO Weights</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-[#9AA5B4]">
              ONNX Model Path (.onnx)
            </label>
            <input
              type="text"
              value={detection.modelPath}
              onChange={(e) => updateDetection({ modelPath: e.target.value })}
              placeholder="e.g. yolo26-comic-text.onnx or /abs/path/to/model.onnx"
              className="mt-1 h-9 w-full rounded-md border border-[#2B3544] bg-[#0B0D11] px-3 font-mono-tabular text-xs text-[#E6EDF3] placeholder-[#6C7787] focus:border-[#3B82F6] focus:outline-none"
            />
          </div>

          <div className="space-y-2 border-t border-[#222A36] pt-3">
            <div className="text-xs font-medium text-[#9AA5B4]">
              YOLO Class ID Mapping (map bubble containers to Outer Bubble when supported)
            </div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {[0, 1, 2, 3, 4, 5, 6, 7].map((idx) => (
                <div key={idx} className="rounded border border-[#222A36] bg-[#0B0D11] p-2">
                  <div className="font-mono-tabular text-[10px] text-[#6C7787]">Class #{idx}</div>
                  <select
                    value={detection.classMapping[idx] ?? 'unknown_text'}
                    onChange={(e) =>
                      updateDetection({
                        classMapping: {
                          ...detection.classMapping,
                          [idx]: e.target.value as TextRegionClass | 'outer_bubble',
                        },
                      })
                    }
                    className="mt-1 h-7 w-full rounded border border-[#2B3544] bg-[#12161D] px-1.5 text-[11px] text-[#E6EDF3]"
                  >
                    {TEXT_REGION_CLASSES.map((cls) => (
                      <option key={cls} value={cls}>
                        {TEXT_REGION_CLASS_LABELS[cls]}
                      </option>
                    ))}
                    <option value="outer_bubble">Outer Bubble Container</option>
                  </select>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* OCR Provider Configuration */}
        <section className="space-y-4 rounded-lg border border-[#222A36] bg-[#12161D] p-6">
          <div>
            <h2 className="font-display text-sm font-semibold text-[#E6EDF3]">
              OCR Provider Configuration (Manga OCR / PaddleOCR ONNX)
            </h2>
            <p className="mt-0.5 text-xs text-[#9AA5B4]">
              Extracts source text only. Translations are always written manually by you.
            </p>
          </div>

          {providerTestResult?.ocr ? (
            <div
              className={`flex items-start gap-2 rounded-md border px-3 py-2 text-xs ${
                providerTestResult.ocr.available
                  ? 'border-[#22C55E]/40 bg-[#22C55E]/10 text-[#86EFAC]'
                  : 'border-[#F59E0B]/40 bg-[#F59E0B]/10 text-[#FDE68A]'
              }`}
            >
              {providerTestResult.ocr.available ? (
                <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              ) : (
                <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              )}
              <div>
                <div className="font-medium">
                  {providerTestResult.ocr.available
                    ? 'OCR ONNX provider is ready'
                    : 'OCR ONNX provider unavailable'}
                </div>
                {providerTestResult.ocr.reason ? (
                  <div className="mt-0.5 opacity-90">{providerTestResult.ocr.reason}</div>
                ) : null}
                {providerTestResult.ocr.missingPaths.length > 1 ? (
                  <ul className="mt-1 list-disc space-y-0.5 pl-4 text-[11px] opacity-90">
                    {providerTestResult.ocr.missingPaths.slice(1).map((item, idx) => (
                      <li key={idx}>{item}</li>
                    ))}
                  </ul>
                ) : null}
                {providerTestResult.ocr.available && providerTestResult.ocr.details ? (
                  <div className="mt-1 font-mono-tabular text-[11px] opacity-80">
                    {Object.entries(providerTestResult.ocr.details)
                      .filter(([, val]) => val !== undefined)
                      .map(([key, val]) => `${key}: ${Array.isArray(val) ? `[${val.join(', ')}]` : String(val)}`)
                      .join(' · ')}
                  </div>
                ) : null}
              </div>
            </div>
          ) : null}

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-medium text-[#9AA5B4]">Active OCR Provider</label>
              <select
                value={ocr.providerId}
                onChange={(e) =>
                  updateOcr({ providerId: e.target.value as OcrProviderConfig['providerId'] })
                }
                className="mt-1 h-9 w-full rounded-md border border-[#2B3544] bg-[#0B0D11] px-2.5 text-xs text-[#E6EDF3] focus:border-[#3B82F6] focus:outline-none"
              >
                <option value="manga_ocr_onnx">Manga OCR ONNX (Japanese / Manga)</option>
                <option value="paddle_ocr_onnx">PaddleOCR ONNX (Multi-language)</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-[#9AA5B4]">Execution Provider</label>
              <select
                value={ocr.executionProvider}
                onChange={(e) =>
                  updateOcr({ executionProvider: e.target.value as ExecutionProviderType })
                }
                className="mt-1 h-9 w-full rounded-md border border-[#2B3544] bg-[#0B0D11] px-2.5 text-xs text-[#E6EDF3] focus:border-[#3B82F6] focus:outline-none"
              >
                <option value="cpu">CPU Execution</option>
                <option value="cuda">NVIDIA CUDA GPU (Strict — No Silent Fallback)</option>
                <option value="dml">DirectML GPU (Strict — Windows)</option>
              </select>
            </div>
          </div>

          {ocr.providerId === 'manga_ocr_onnx' ? (
            <div className="grid grid-cols-1 gap-3">
              <div>
                <label className="block text-xs font-medium text-[#9AA5B4]">
                  Manga OCR Encoder (.onnx)
                </label>
                <input
                  type="text"
                  value={ocr.mangaOcrEncoderPath}
                  onChange={(e) => updateOcr({ mangaOcrEncoderPath: e.target.value })}
                  placeholder="e.g. manga-ocr/encoder_model.onnx"
                  className="mt-1 h-8 w-full rounded border border-[#2B3544] bg-[#0B0D11] px-2.5 font-mono-tabular text-xs text-[#E6EDF3]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#9AA5B4]">
                  Manga OCR Decoder (.onnx)
                </label>
                <input
                  type="text"
                  value={ocr.mangaOcrDecoderPath}
                  onChange={(e) => updateOcr({ mangaOcrDecoderPath: e.target.value })}
                  placeholder="e.g. manga-ocr/decoder_model.onnx"
                  className="mt-1 h-8 w-full rounded border border-[#2B3544] bg-[#0B0D11] px-2.5 font-mono-tabular text-xs text-[#E6EDF3]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#9AA5B4]">
                  Manga OCR Vocab (.txt or .json)
                </label>
                <input
                  type="text"
                  value={ocr.mangaOcrVocabPath}
                  onChange={(e) => updateOcr({ mangaOcrVocabPath: e.target.value })}
                  placeholder="e.g. manga-ocr/vocab.txt"
                  className="mt-1 h-8 w-full rounded border border-[#2B3544] bg-[#0B0D11] px-2.5 font-mono-tabular text-xs text-[#E6EDF3]"
                />
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3">
              <div>
                <label className="block text-xs font-medium text-[#9AA5B4]">
                  PaddleOCR Recognition Model (rec.onnx — PP-OCRv3/v4 recommended)
                </label>
                <input
                  type="text"
                  value={ocr.paddleRecModelPath}
                  onChange={(e) => updateOcr({ paddleRecModelPath: e.target.value })}
                  placeholder="e.g. paddleocr/japan_PP-OCRv4_rec.onnx"
                  className="mt-1 h-8 w-full rounded border border-[#2B3544] bg-[#0B0D11] px-2.5 font-mono-tabular text-xs text-[#E6EDF3]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#9AA5B4]">
                  PaddleOCR Character Dictionary (.txt or inference.yml)
                </label>
                <input
                  type="text"
                  value={ocr.paddleDictPath}
                  onChange={(e) => updateOcr({ paddleDictPath: e.target.value })}
                  placeholder="e.g. paddleocr/japan_dict.txt (or ppocr_keys_v1.txt / inference.yml)"
                  className="mt-1 h-8 w-full rounded border border-[#2B3544] bg-[#0B0D11] px-2.5 font-mono-tabular text-xs text-[#E6EDF3]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#9AA5B4]">
                  PaddleOCR Detection Model (optional det.onnx — DBNet for multi-line bubbles)
                </label>
                <input
                  type="text"
                  value={ocr.paddleDetModelPath}
                  onChange={(e) => updateOcr({ paddleDetModelPath: e.target.value })}
                  placeholder="e.g. paddleocr/ch_PP-OCRv4_det.onnx (recommended for multi-line crops)"
                  className="mt-1 h-8 w-full rounded border border-[#2B3544] bg-[#0B0D11] px-2.5 font-mono-tabular text-xs text-[#E6EDF3]"
                />
              </div>
            </div>
          )}

          <div className="space-y-3 border-t border-[#222A36] pt-3">
            <div className="text-xs font-medium text-[#9AA5B4]">Crop Preprocessing</div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div>
                <label className="block text-[11px] text-[#9AA5B4]">Padding (px)</label>
                <input
                  type="number"
                  min={0}
                  max={64}
                  value={ocr.preprocess.paddingPx}
                  onChange={(e) =>
                    updateOcr({
                      preprocess: {
                        ...ocr.preprocess,
                        paddingPx: Math.max(0, Number(e.target.value) || 0),
                      },
                    })
                  }
                  className="mt-1 h-8 w-full rounded border border-[#2B3544] bg-[#0B0D11] px-2 font-mono-tabular text-xs text-[#E6EDF3]"
                />
              </div>
              <div>
                <label className="block text-[11px] text-[#9AA5B4]">
                  Contrast Boost ({ocr.preprocess.contrastBoost.toFixed(2)}x)
                </label>
                <input
                  type="range"
                  min={0.8}
                  max={2.0}
                  step={0.05}
                  value={ocr.preprocess.contrastBoost}
                  onChange={(e) =>
                    updateOcr({
                      preprocess: {
                        ...ocr.preprocess,
                        contrastBoost: Number(e.target.value),
                      },
                    })
                  }
                  className="mt-2.5 w-full accent-[#3B82F6]"
                />
              </div>
              <div className="flex flex-col justify-center gap-1.5 text-xs text-[#E6EDF3]">
                <label className="inline-flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={ocr.preprocess.grayscale}
                    onChange={(e) =>
                      updateOcr({
                        preprocess: { ...ocr.preprocess, grayscale: e.target.checked },
                      })
                    }
                    className="h-3.5 w-3.5 accent-[#3B82F6]"
                  />
                  <span>Grayscale normalize</span>
                </label>
                <label className="inline-flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={ocr.preprocess.upscaleSmallCrops}
                    onChange={(e) =>
                      updateOcr({
                        preprocess: { ...ocr.preprocess, upscaleSmallCrops: e.target.checked },
                      })
                    }
                    className="h-3.5 w-3.5 accent-[#3B82F6]"
                  />
                  <span>Upscale small crops</span>
                </label>
              </div>
            </div>
          </div>
        </section>

        {/* Phase 7A: Node.js Native AI Cleaning Engine (ONNX Runtime) */}
        <section className="space-y-5 rounded-lg border border-[#222A36] bg-[#12161D] p-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-sm font-semibold text-[#E6EDF3]">
                Node.js Native AI Cleaning Engine (ONNX Runtime)
              </h2>
              <p className="mt-0.5 text-xs text-[#9AA5B4]">
                Runs comic text detection, mask generation, and manga inpainting directly in Node.js via ONNX Runtime — zero Python required and zero silent model downloads.
              </p>
            </div>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => void handleTestCleaning()}
              disabled={testingCleaning}
            >
              <RefreshCw className={`h-3.5 w-3.5 ${testingCleaning ? 'animate-spin' : ''}`} />
              <span>{testingCleaning ? 'Inspecting...' : 'Inspect ONNX Runtime'}</span>
            </Button>
          </div>

          {cleaningTestResult ? (
            <div className="space-y-2.5 rounded-md border border-[#22C55E]/40 bg-[#22C55E]/10 px-3.5 py-2.5 text-xs text-[#86EFAC]">
              <div className="flex flex-wrap items-center justify-between gap-2 font-medium">
                <span className="inline-flex items-center gap-1.5">
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                  <span>
                    Node {cleaningTestResult.nodeVersion} · onnxruntime-node v
                    {cleaningTestResult.onnxRuntimeVersion}
                  </span>
                </span>
                <span className="font-mono-tabular text-[11px] opacity-90">
                  {cleaningTestResult.platform}/{cleaningTestResult.arch} · RSS{' '}
                  {cleaningTestResult.memoryUsageMb.rss} MB · Max Jobs{' '}
                  {cleaningTestResult.maxConcurrentJobs}
                </span>
              </div>
              <div className="font-mono-tabular text-[11px] text-[#BBF7D0]">
                Models directory: {cleaningTestResult.modelsDir} · Installed:{' '}
                {cleaningTestResult.models.filter((m) => m.installed).length}/
                {cleaningTestResult.models.length}
              </div>

              {cleaningTestResult.gpuDiagnostics ? (
                <div
                  className={`rounded border px-3 py-2 text-[11px] ${
                    cleaningTestResult.gpuDiagnostics.cudaAvailable
                      ? 'border-[#22C55E]/40 bg-[#0B0D11]/60 text-[#BBF7D0]'
                      : 'border-[#F59E0B]/45 bg-[#F59E0B]/10 text-[#FDE68A]'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 font-medium">
                    <span className="inline-flex items-center gap-1.5">
                      {cleaningTestResult.gpuDiagnostics.cudaAvailable ? (
                        <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#4ADE80]" />
                      ) : (
                        <XCircle className="h-3.5 w-3.5 shrink-0 text-[#FBBF24]" />
                      )}
                      <span>
                        CUDA GPU Status: {cleaningTestResult.gpuDiagnostics.status.replace(/_/g, ' ')}
                      </span>
                    </span>
                    <span className="font-mono-tabular opacity-90">
                      Requires CUDA {cleaningTestResult.gpuDiagnostics.expectedCudaVersion} + cuDNN{' '}
                      {cleaningTestResult.gpuDiagnostics.expectedCudnnVersion}
                    </span>
                  </div>
                  <div className="mt-1 opacity-95">{cleaningTestResult.gpuDiagnostics.summary}</div>
                  <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 font-mono-tabular text-[10px] opacity-85">
                    <span>
                      GPU:{' '}
                      {cleaningTestResult.gpuDiagnostics.gpuDetected
                        ? cleaningTestResult.gpuDiagnostics.gpuName ?? 'NVIDIA GPU'
                        : 'Not detected'}
                    </span>
                    <span>
                      CUDA EP Binary:{' '}
                      {cleaningTestResult.gpuDiagnostics.cudaEpBinaryFound ? 'Found' : 'Missing'}
                    </span>
                    <span>
                      {cleaningTestResult.gpuDiagnostics.libraries.cudart.name}:{' '}
                      {cleaningTestResult.gpuDiagnostics.libraries.cudart.found ? 'Found' : 'Missing'}
                    </span>
                    <span>
                      {cleaningTestResult.gpuDiagnostics.libraries.cudnn.name}:{' '}
                      {cleaningTestResult.gpuDiagnostics.libraries.cudnn.found ? 'Found' : 'Missing'}
                    </span>
                    {cleaningTestResult.gpuDiagnostics.platform === 'linux' ? (
                      <span>
                        libcudnn.so:{' '}
                        {cleaningTestResult.gpuDiagnostics.libraries.cudnnUnversioned.found
                          ? 'Found'
                          : 'Missing'}
                      </span>
                    ) : null}
                    {cleaningTestResult.gpuDiagnostics.probe?.attempted ? (
                      <span>
                        Conv.0 Probe:{' '}
                        {cleaningTestResult.gpuDiagnostics.probe.passed
                          ? `PASS (${cleaningTestResult.gpuDiagnostics.probe.durationMs} ms)`
                          : 'FAIL'}
                      </span>
                    ) : null}
                  </div>
                  {cleaningTestResult.gpuDiagnostics.recommendations.length > 0 ? (
                    <ul className="mt-1.5 list-disc space-y-0.5 pl-4 text-[11px] opacity-95">
                      {cleaningTestResult.gpuDiagnostics.recommendations.map((rec, idx) => (
                        <li key={idx}>{rec}</li>
                      ))}
                    </ul>
                  ) : null}
                </div>
              ) : null}
            </div>
          ) : null}

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div>
              <label className="block text-xs font-medium text-[#9AA5B4]">
                Active Text Detection / Segmentation Model
              </label>
              <select
                value={cleaning.detectorModelId}
                onChange={(e) => updateCleaning({ detectorModelId: e.target.value })}
                className="mt-1 h-9 w-full rounded-md border border-[#2B3544] bg-[#0B0D11] px-2.5 text-xs text-[#E6EDF3] focus:border-[#3B82F6] focus:outline-none"
              >
                <option value="koharu-rfdetr-seg-2xl-onnx">
                  Koharu RF-DETR Seg 2XL (~141.6 MB, Instance Segmentation — Default)
                </option>
                <option value="comic-text-bubble-detector-v4-s-int8">
                  Comic Text &amp; Bubble Detector v4-S INT8 (~10.6 MB, Bounding Boxes)
                </option>
                <option value="comic-text-bubble-detector-int8">
                  Comic Text &amp; Bubble Detector r50vd INT8 (~41.8 MB, Bounding Boxes)
                </option>
                <option value="comic-text-bubble-detector-fp32">
                  Comic Text &amp; Bubble Detector r50vd FP32 (~160.7 MB, Bounding Boxes)
                </option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-[#9AA5B4]">
                Default Inpainting Strategy
              </label>
              <select
                value={cleaning.inpaintStrategy}
                onChange={(e) => {
                  const strategy = e.target.value as CleaningInpaintStrategy;
                  updateCleaning({
                    inpaintStrategy: strategy,
                    inpainterModelId:
                      strategy === 'aot_inpainting_onnx'
                        ? 'aot-inpainting-onnx'
                        : 'lama-manga-onnx',
                  });
                }}
                className="mt-1 h-9 w-full rounded-md border border-[#2B3544] bg-[#0B0D11] px-2.5 text-xs text-[#E6EDF3] focus:border-[#3B82F6] focus:outline-none"
              >
                <option value="lama_manga_onnx">LaMa Manga ONNX (Primary Quality)</option>
                <option value="aot_inpainting_onnx">AOT Inpainting ONNX (Fast / Small)</option>
                <option value="flat_background_fill">
                  Flat-Background Fill (Uniform Bubbles Only, No AI)
                </option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-[#9AA5B4]">
                ONNX Execution Provider
              </label>
              <select
                value={cleaning.executionProvider}
                onChange={(e) =>
                  updateCleaning({
                    executionProvider: e.target.value as CleaningExecutionProvider,
                  })
                }
                className="mt-1 h-9 w-full rounded-md border border-[#2B3544] bg-[#0B0D11] px-2.5 text-xs text-[#E6EDF3] focus:border-[#3B82F6] focus:outline-none"
              >
                <option value="cpu">CPU (Default, Portable)</option>
                <option value="cuda">NVIDIA CUDA GPU (Strict — No Silent CPU Fallback)</option>
                <option value="dml">DirectML / Windows GPU (Strict)</option>
                <option value="coreml">CoreML / macOS (Strict)</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div>
              <label className="block text-xs font-medium text-[#9AA5B4]">
                Detection Confidence
              </label>
              <input
                type="number"
                min={0.05}
                max={0.95}
                step={0.05}
                value={cleaning.detectionConfidence}
                onChange={(e) =>
                  updateCleaning({
                    detectionConfidence: Math.max(
                      0.05,
                      Math.min(0.95, Number(e.target.value) || 0.35)
                    ),
                  })
                }
                className="mt-1 h-8 w-full rounded border border-[#2B3544] bg-[#0B0D11] px-2 font-mono-tabular text-xs text-[#E6EDF3]"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#9AA5B4]">
                Mask Expansion (0–15 px, default 8)
              </label>
              <input
                type="number"
                min={0}
                max={15}
                value={cleaning.maskExpansionPx}
                onChange={(e) =>
                  updateCleaning({
                    maskExpansionPx: Math.max(0, Math.min(15, Number(e.target.value) || 0)),
                  })
                }
                className="mt-1 h-8 w-full rounded border border-[#2B3544] bg-[#0B0D11] px-2 font-mono-tabular text-xs text-[#E6EDF3]"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#9AA5B4]">
                Merge Text Boxes (px)
              </label>
              <input
                type="number"
                min={0}
                max={48}
                value={cleaning.mergeNearbyPx}
                onChange={(e) =>
                  updateCleaning({
                    mergeNearbyPx: Math.max(0, Math.min(48, Number(e.target.value) || 0)),
                  })
                }
                className="mt-1 h-8 w-full rounded border border-[#2B3544] bg-[#0B0D11] px-2 font-mono-tabular text-xs text-[#E6EDF3]"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#9AA5B4]">
                Max Concurrent Jobs
              </label>
              <input
                type="number"
                min={1}
                max={4}
                value={cleaning.maxConcurrentJobs}
                onChange={(e) =>
                  updateCleaning({
                    maxConcurrentJobs: Math.max(1, Math.min(4, Number(e.target.value) || 1)),
                  })
                }
                className="mt-1 h-8 w-full rounded border border-[#2B3544] bg-[#0B0D11] px-2 font-mono-tabular text-xs text-[#E6EDF3]"
              />
            </div>
          </div>

          <div className="border-t border-[#222A36] pt-4">
            <div className="mb-3">
              <h3 className="font-display text-sm font-semibold text-[#E6EDF3]">
                Download Models
              </h3>
              <p className="mt-0.5 text-xs text-[#9AA5B4]">
                Download and manage local ONNX models for detection, image cleaning, and OCR.
              </p>
            </div>
            <UnifiedModelManager
              activeInpaintStrategy={cleaning.inpaintStrategy}
              onSelectFlatFill={async () => {
                const nextCleaning = {
                  ...cleaning,
                  inpaintStrategy: 'flat_background_fill' as const,
                };
                updateCleaning({ inpaintStrategy: 'flat_background_fill' });
                try {
                  const res = await dataService.settings.update({
                    cleaning_config: nextCleaning,
                  });
                  onSettingsUpdated(res.settings);
                } catch {
                  // Keep local form update if persistence fails
                }
              }}
              onModelActivated={async () => {
                try {
                  const latest = await dataService.settings.get();
                  onSettingsUpdated(latest.settings);
                } catch {
                  // Keep current state if refresh fails
                }
              }}
            />
          </div>
        </section>

        <div className="flex items-center justify-end gap-3">
          <Button type="submit" variant="primary" disabled={saving}>
            <Save className="h-4 w-4" />
            <span>{saving ? 'Saving...' : 'Save Settings'}</span>
          </Button>
        </div>
      </form>
    </div>
  );
}
