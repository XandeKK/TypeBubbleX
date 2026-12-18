import {
  AlertTriangle,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  Download,
  ExternalLink,
  Pause,
  Play,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { useId, useState } from 'react';
import { Button } from '../ui/Button.tsx';
import {
  formatModelBytes,
  getModelCapabilityTag,
  getModelDisplayName,
  getModelInputResolution,
  getModelPrecisionLabel,
  getModelShortDescription,
  type ModelCardItem,
} from './modelPresentation.ts';

interface ModelCardProps {
  model: ModelCardItem;
  busy?: boolean;
  onDownload?: () => void;
  onPause?: () => void;
  onCancel?: () => void;
  onActivate?: () => void;
  onValidate?: () => void;
  onRemove?: () => void;
}

export function ModelCard({
  model,
  busy = false,
  onDownload,
  onPause,
  onCancel,
  onActivate,
  onValidate,
  onRemove,
}: ModelCardProps) {
  const [expanded, setExpanded] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const detailsId = useId();

  const dl = model.downloadState;
  const isDownloading = dl.status === 'downloading';
  const isVerifying = dl.status === 'verifying';
  const isInFlight = isDownloading || isVerifying;
  const isPaused = dl.status === 'paused';
  const isFailed = dl.status === 'failed';
  const isLocalOnly = !model.isDownloadable;
  const isCorruptOrInvalid =
    model.installed &&
    (model.validationStatus === 'corrupted' || model.validationStatus === 'invalid');

  const displayName = getModelDisplayName(model);
  const shortDescription = getModelShortDescription(model);
  const capabilityTag = getModelCapabilityTag(model);
  const precisionLabel = getModelPrecisionLabel(model);
  const inputResolution = getModelInputResolution(model);

  // Build concise, unboxed status metadata line (e.g. "Recommended · Active")
  const statusItems: Array<{ label: string; className: string }> = [];
  if (model.recommended) {
    statusItems.push({ label: 'Recommended', className: 'text-[#60A5FA] font-medium' });
  }
  if (isVerifying) {
    statusItems.push({ label: 'Verifying…', className: 'text-[#60A5FA] font-medium' });
  } else if (isDownloading) {
    statusItems.push({
      label: `Downloading ${dl.progress}%`,
      className: 'text-[#60A5FA] font-medium',
    });
  } else if (isPaused) {
    statusItems.push({
      label: `Paused (${dl.progress}%)`,
      className: 'text-[#F59E0B] font-medium',
    });
  } else if (isFailed) {
    statusItems.push({ label: 'Download failed', className: 'text-[#FCA5A5] font-medium' });
  } else if (isCorruptOrInvalid) {
    statusItems.push({
      label: model.validationStatus === 'corrupted' ? 'Corrupted file' : 'Incompatible graph',
      className: 'text-[#FCA5A5] font-medium',
    });
  } else if (model.active) {
    statusItems.push({ label: 'Active', className: 'text-[#86EFAC] font-medium' });
  } else if (model.installed) {
    statusItems.push({ label: 'Installed', className: 'text-[#C9D1D9]' });
  } else if (model.partiallyInstalled) {
    statusItems.push({ label: 'Partially installed', className: 'text-[#F59E0B]' });
  } else if (isLocalOnly) {
    statusItems.push({ label: 'Local path', className: 'text-[#6C7787]' });
  }

  // Primary action button reflects the real current state cleanly
  const renderPrimaryAction = () => {
    if (isLocalOnly) {
      if (model.installed && onValidate) {
        return (
          <Button type="button" variant="secondary" size="sm" disabled={busy} onClick={onValidate}>
            <ShieldCheck className="h-3.5 w-3.5" />
            <span>{busy ? 'Validating…' : 'Validate'}</span>
          </Button>
        );
      }
      return (
        <span className="whitespace-nowrap font-mono-tabular text-[11px] text-[#6C7787]">
          Configure in Settings
        </span>
      );
    }

    if (isVerifying) {
      return (
        <Button type="button" variant="secondary" size="sm" disabled>
          <span>Verifying…</span>
        </Button>
      );
    }

    if (isDownloading) {
      return (
        <div className="flex items-center gap-1">
          {onPause ? (
            <Button type="button" variant="secondary" size="sm" disabled={busy} onClick={onPause}>
              <Pause className="h-3.5 w-3.5" />
              <span>Pause</span>
            </Button>
          ) : null}
          {onCancel ? (
            <button
              type="button"
              disabled={busy}
              onClick={onCancel}
              title="Cancel download"
              aria-label={`Cancel ${displayName} download`}
              className="inline-flex h-7 w-7 items-center justify-center rounded border border-[#2B3544] bg-transparent text-[#9AA5B4] transition-colors hover:border-[#DC2626]/50 hover:text-[#FCA5A5] disabled:opacity-45"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          ) : null}
        </div>
      );
    }

    if (isPaused) {
      return (
        <div className="flex items-center gap-1">
          {onDownload ? (
            <Button type="button" variant="primary" size="sm" disabled={busy} onClick={onDownload}>
              <Play className="h-3.5 w-3.5" />
              <span>Resume</span>
            </Button>
          ) : null}
          {onCancel ? (
            <button
              type="button"
              disabled={busy}
              onClick={onCancel}
              title="Cancel download"
              aria-label={`Cancel ${displayName} download`}
              className="inline-flex h-7 w-7 items-center justify-center rounded border border-[#2B3544] bg-transparent text-[#9AA5B4] transition-colors hover:border-[#DC2626]/50 hover:text-[#FCA5A5] disabled:opacity-45"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          ) : null}
        </div>
      );
    }

    if (model.installed) {
      if (isCorruptOrInvalid && onDownload) {
        return (
          <Button type="button" variant="secondary" size="sm" disabled={busy} onClick={onDownload}>
            <Download className="h-3.5 w-3.5" />
            <span>Re-download</span>
          </Button>
        );
      }
      if (model.active) {
        return (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled
            className="cursor-default border border-[#222A36] bg-[#11151C] text-[#86EFAC] disabled:opacity-100"
          >
            <Check className="h-3.5 w-3.5" />
            <span>Active</span>
          </Button>
        );
      }
      if (onActivate) {
        return (
          <Button type="button" variant="secondary" size="sm" disabled={busy} onClick={onActivate}>
            <Check className="h-3.5 w-3.5" />
            <span>{busy ? 'Activating…' : model.activateLabel}</span>
          </Button>
        );
      }
      return (
        <span className="inline-flex items-center gap-1 whitespace-nowrap text-xs font-medium text-[#86EFAC]">
          <Check className="h-3.5 w-3.5" />
          <span>Installed</span>
        </span>
      );
    }

    return (
      <Button
        type="button"
        variant={model.recommended ? 'primary' : 'secondary'}
        size="sm"
        disabled={busy || !onDownload}
        onClick={onDownload}
      >
        <Download className="h-3.5 w-3.5" />
        <span>
          {isFailed ? 'Retry' : model.partiallyInstalled ? 'Complete' : 'Download'}
        </span>
      </Button>
    );
  };

  return (
    <div className="px-4 py-3 text-xs transition-colors hover:bg-[#0F131A]/60">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        {/* Left: Compact model identity, summary & metadata */}
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
            <h4 className="text-[13px] font-semibold tracking-tight text-[#E6EDF3]">
              {displayName}
            </h4>
            {statusItems.length > 0 ? (
              <div className="flex flex-wrap items-center gap-1.5 font-mono-tabular text-[11px]">
                {statusItems.map((item, idx) => (
                  <span key={item.label} className="inline-flex items-center gap-1.5">
                    {idx > 0 ? (
                      <span aria-hidden="true" className="text-[#4B5563]">
                        ·
                      </span>
                    ) : null}
                    <span className={item.className}>{item.label}</span>
                  </span>
                ))}
              </div>
            ) : null}
          </div>

          <p className="max-w-2xl text-xs leading-relaxed text-[#9AA5B4]">{shortDescription}</p>

          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 pt-0.5 font-mono-tabular text-[11px] text-[#6C7787]">
            <span>
              {model.sizeBytes > 0 ? formatModelBytes(model.sizeBytes) : 'Local file'}
            </span>
            <span aria-hidden="true">·</span>
            <span>ONNX</span>
            {capabilityTag ? (
              <>
                <span aria-hidden="true">·</span>
                <span
                  className={
                    capabilityTag === 'Instance Segmentation'
                      ? 'text-[#C4B5FD]'
                      : 'text-[#8B96A6]'
                  }
                >
                  {capabilityTag}
                </span>
              </>
            ) : null}
            {model.languages && model.languages.length > 0 ? (
              <>
                <span aria-hidden="true">·</span>
                <span className="uppercase">{model.languages.join(' / ')}</span>
              </>
            ) : null}
            <span aria-hidden="true">·</span>
            <button
              type="button"
              aria-expanded={expanded}
              aria-controls={detailsId}
              onClick={() => setExpanded((prev) => !prev)}
              className="inline-flex items-center gap-1 font-sans text-[11px] text-[#8B96A6] transition-colors hover:text-[#E6EDF3] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#3B82F6]"
            >
              <span>Technical details</span>
              <ChevronDown
                className={`h-3 w-3 transition-transform duration-150 ${
                  expanded ? 'rotate-180' : ''
                }`}
              />
            </button>
          </div>
        </div>

        {/* Right: Single primary state action */}
        <div className="flex shrink-0 items-center sm:pt-0.5">{renderPrimaryAction()}</div>
      </div>

      {/* Live Download / Verification Progress */}
      {isInFlight || isPaused ? (
        <div className="mt-2.5 space-y-1">
          <div className="flex items-center justify-between gap-2 font-mono-tabular text-[11px] text-[#9AA5B4]">
            <span>
              {isVerifying
                ? 'Verifying SHA-256 checksum and ONNX graph…'
                : isPaused
                  ? 'Download paused (partial file kept for resume)'
                  : `Downloading ${formatModelBytes(dl.downloadedBytes)} / ${formatModelBytes(
                      dl.totalBytes || model.sizeBytes
                    )}`}
            </span>
            <span className="shrink-0">
              {dl.progress}%
              {dl.speedBytesPerSec > 0 ? ` · ${formatModelBytes(dl.speedBytesPerSec)}/s` : ''}
            </span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-sm bg-[#1A202A]">
            <div
              className={`h-full transition-all duration-150 ${
                isPaused ? 'bg-[#F59E0B]' : 'bg-[#3B82F6]'
              }`}
              style={{ width: `${Math.max(2, Math.min(100, dl.progress))}%` }}
            />
          </div>
        </div>
      ) : null}

      {/* Inline Download or Validation Error */}
      {dl.error || (model.installed && model.validationError) ? (
        <div className="mt-2 flex items-start gap-1.5 text-[11px] text-[#FCA5A5]">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>{dl.error || model.validationError}</span>
        </div>
      ) : null}

      {/* Collapsed-by-default Technical Details Drawer */}
      {expanded ? (
        <div
          id={detailsId}
          className="mt-3 space-y-3 border-t border-[#1C222D] pt-3 text-[11px] text-[#9AA5B4]"
        >
          <dl className="grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-2">
            <div>
              <dt className="text-[10px] font-medium text-[#6C7787]">Architecture</dt>
              <dd className="mt-0.5 text-[#C9D1D9]">{model.architecture}</dd>
            </div>
            <div>
              <dt className="text-[10px] font-medium text-[#6C7787]">Precision</dt>
              <dd className="mt-0.5 font-mono-tabular text-[#C9D1D9]">{precisionLabel}</dd>
            </div>
            <div>
              <dt className="text-[10px] font-medium text-[#6C7787]">Input Resolution</dt>
              <dd className="mt-0.5 font-mono-tabular text-[#C9D1D9]">{inputResolution}</dd>
            </div>
            <div>
              <dt className="text-[10px] font-medium text-[#6C7787]">License</dt>
              <dd className="mt-0.5 font-mono-tabular text-[#C9D1D9]">{model.license}</dd>
            </div>

            {model.repoUrl ? (
              <div>
                <dt className="text-[10px] font-medium text-[#6C7787]">Upstream Repository</dt>
                <dd className="mt-0.5">
                  <a
                    href={model.repoUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 font-mono-tabular text-[#93C5FD] hover:underline"
                  >
                    <span>{model.repoId}</span>
                    <ExternalLink className="h-3 w-3 shrink-0" />
                  </a>
                </dd>
              </div>
            ) : null}

            <div>
              <dt className="text-[10px] font-medium text-[#6C7787]">Version / ID</dt>
              <dd className="mt-0.5 font-mono-tabular text-[#C9D1D9]">
                {model.version} <span className="text-[#6C7787]">({model.id})</span>
              </dd>
            </div>

            {model.supportedClasses && model.supportedClasses.length > 0 ? (
              <div className="sm:col-span-2">
                <dt className="text-[10px] font-medium text-[#6C7787]">Detected Classes</dt>
                <dd className="mt-0.5 font-mono-tabular text-[#C9D1D9]">
                  {model.supportedClasses.join(', ')}
                </dd>
              </div>
            ) : null}

            <div className="sm:col-span-2">
              <dt className="text-[10px] font-medium text-[#6C7787]">
                {isLocalOnly ? 'Configured Path' : 'Model Files'}
              </dt>
              <dd className="mt-0.5 space-y-1 font-mono-tabular text-[#C9D1D9]">
                {isLocalOnly ? (
                  <span>{model.configuredPath || 'Not configured'}</span>
                ) : (
                  model.artifacts.map((art) => (
                    <div
                      key={`${model.id}-${art.fileName}`}
                      className="flex flex-wrap items-center gap-x-2 gap-y-0.5"
                    >
                      <span className={art.installed ? 'text-[#86EFAC]' : 'text-[#6C7787]'}>
                        {art.installed ? '✓' : '○'}
                      </span>
                      <span>{art.fileName}</span>
                      <span className="text-[#6C7787]">
                        ({art.label} · {formatModelBytes(art.sizeBytes)})
                      </span>
                    </div>
                  ))
                )}
              </dd>
            </div>

            <div className="sm:col-span-2">
              <dt className="text-[10px] font-medium text-[#6C7787]">Tensor Input Specification</dt>
              <dd className="mt-0.5 break-words font-mono-tabular text-[#9AA5B4]">
                {model.inputSpec}
              </dd>
            </div>

            {model.upstreamNotice ? (
              <div className="sm:col-span-2">
                <dt className="text-[10px] font-medium text-[#6C7787]">
                  Training, License &amp; Compatibility Notes
                </dt>
                <dd className="mt-0.5 leading-relaxed text-[#9AA5B4]">{model.upstreamNotice}</dd>
              </div>
            ) : null}

            {model.runtimeNote ? (
              <div className="sm:col-span-2">
                <dt className="text-[10px] font-medium text-[#6C7787]">Runtime Note</dt>
                <dd className="mt-0.5 leading-relaxed text-[#9AA5B4]">{model.runtimeNote}</dd>
              </div>
            ) : null}

            {model.docsPath ? (
              <div className="sm:col-span-2">
                <dt className="text-[10px] font-medium text-[#6C7787]">Documentation</dt>
                <dd className="mt-0.5 inline-flex items-center gap-1.5 font-mono-tabular text-[#93C5FD]">
                  <BookOpen className="h-3.5 w-3.5 shrink-0" />
                  <span>{model.docsPath}</span>
                </dd>
              </div>
            ) : null}
          </dl>

          {/* Validation Status & Maintenance Actions (Installed models) */}
          {model.installed ? (
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#1C222D] pt-2.5">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono-tabular text-[11px]">
                <span
                  className={`inline-flex items-center gap-1 font-sans font-medium ${
                    model.validationStatus === 'valid'
                      ? 'text-[#86EFAC]'
                      : isCorruptOrInvalid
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
                          : 'Not yet validated'}
                  </span>
                </span>

                {!isLocalOnly ? (
                  <span className="text-[#8B96A6]">
                    SHA-256: {model.sha256Verified ? 'Verified' : 'Unverified'}
                  </span>
                ) : null}

                {model.vocabSize ? (
                  <span className="text-[#8B96A6]">
                    Vocab: {model.vocabSize.toLocaleString()} tokens
                  </span>
                ) : null}

                {model.dictionaryEntries ? (
                  <span className="text-[#8B96A6]">
                    Dict: {model.dictionaryEntries.toLocaleString()} chars
                  </span>
                ) : null}

                {model.graphs && model.graphs.length > 0 ? (
                  <span className="text-[#6C7787]">
                    EP: {model.graphs[0].metadata.executionProvider}
                  </span>
                ) : null}
              </div>

              <div className="flex items-center gap-2">
                {onValidate ? (
                  <Button
                    type="button"
                    variant="secondary"
                    size="xs"
                    disabled={busy}
                    onClick={onValidate}
                  >
                    <ShieldCheck className="h-3 w-3" />
                    <span>{busy ? 'Validating…' : 'Validate ONNX'}</span>
                  </Button>
                ) : null}

                {!isLocalOnly && onRemove ? (
                  confirmRemove ? (
                    <div className="inline-flex items-center gap-1.5 rounded border border-[#DC2626]/40 bg-[#DC2626]/10 px-2 py-1">
                      <span className="text-[11px] text-[#FCA5A5]">Remove local files?</span>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          setConfirmRemove(false);
                          onRemove();
                        }}
                        className="text-[11px] font-semibold text-[#FCA5A5] hover:underline"
                      >
                        Confirm
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmRemove(false)}
                        className="text-[11px] text-[#9AA5B4] hover:text-[#E6EDF3]"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <Button
                      type="button"
                      variant="ghost"
                      size="xs"
                      disabled={busy}
                      onClick={() => setConfirmRemove(true)}
                    >
                      <Trash2 className="h-3 w-3 text-[#FCA5A5]" />
                      <span className="text-[#FCA5A5]">Remove</span>
                    </Button>
                  )
                ) : null}
              </div>
            </div>
          ) : model.validationError ? (
            <div className="border-t border-[#1C222D] pt-2 text-[11px] text-[#FDE68A]">
              {model.validationError}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

interface BuiltInFlatFillCardProps {
  active?: boolean;
  onActivate?: () => void;
}

export function BuiltInFlatFillCard({ active = false, onActivate }: BuiltInFlatFillCardProps) {
  const [expanded, setExpanded] = useState(false);
  const detailsId = useId();

  return (
    <div className="px-4 py-3 text-xs transition-colors hover:bg-[#0F131A]/60">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
            <h4 className="text-[13px] font-semibold tracking-tight text-[#E6EDF3]">
              Flat-Background Fill
            </h4>
            <div className="flex items-center gap-1.5 font-mono-tabular text-[11px]">
              <span className="text-[#9AA5B4]">Built-in</span>
              {active ? (
                <>
                  <span aria-hidden="true" className="text-[#4B5563]">
                    ·
                  </span>
                  <span className="font-medium text-[#86EFAC]">Active</span>
                </>
              ) : null}
            </div>
          </div>

          <p className="max-w-2xl text-xs leading-relaxed text-[#9AA5B4]">
            Deterministic clean fill for solid speech bubbles with automatic border-variance protection. Works immediately with no model download.
          </p>

          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 pt-0.5 font-mono-tabular text-[11px] text-[#6C7787]">
            <span>0 MB</span>
            <span aria-hidden="true">·</span>
            <span>No download required</span>
            <span aria-hidden="true">·</span>
            <button
              type="button"
              aria-expanded={expanded}
              aria-controls={detailsId}
              onClick={() => setExpanded((prev) => !prev)}
              className="inline-flex items-center gap-1 font-sans text-[11px] text-[#8B96A6] transition-colors hover:text-[#E6EDF3] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#3B82F6]"
            >
              <span>Technical details</span>
              <ChevronDown
                className={`h-3 w-3 transition-transform duration-150 ${
                  expanded ? 'rotate-180' : ''
                }`}
              />
            </button>
          </div>
        </div>

        <div className="flex shrink-0 items-center sm:pt-0.5">
          {active ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled
              className="cursor-default border border-[#222A36] bg-[#11151C] text-[#86EFAC] disabled:opacity-100"
            >
              <Check className="h-3.5 w-3.5" />
              <span>Active</span>
            </Button>
          ) : onActivate ? (
            <Button type="button" variant="secondary" size="sm" onClick={onActivate}>
              <Check className="h-3.5 w-3.5" />
              <span>Use Flat Fill</span>
            </Button>
          ) : (
            <span className="whitespace-nowrap font-mono-tabular text-[11px] text-[#86EFAC]">
              Ready
            </span>
          )}
        </div>
      </div>

      {expanded ? (
        <div
          id={detailsId}
          className="mt-3 border-t border-[#1C222D] pt-3 text-[11px] leading-relaxed text-[#9AA5B4]"
        >
          Samples border pixels around each masked region and fills solid interiors cleanly without running neural inference. Regions with high border variance (textured artwork or screentones) are protected from flat overpainting; switch to LaMa or AOT for illustrated backgrounds.
        </div>
      ) : null}
    </div>
  );
}
