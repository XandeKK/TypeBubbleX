import {
  AlertTriangle,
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

interface InlineModelOptionCardProps {
  model: ModelCardItem;
  busy?: boolean;
  selectLabel?: string;
  activeLabel?: string;
  standbyLabel?: string | null;
  onSelect?: () => void;
  onDownload?: () => void;
  onPause?: () => void;
  onCancel?: () => void;
  onValidate?: () => void;
  onRemove?: () => void;
}

/**
 * Compact inline model selector card shared by Cleaning and Translation workspaces.
 * Renders real installation, active/assigned, and download states directly inside the workspace
 * without opening a modal or redirecting to Settings.
 */
export function InlineModelOptionCard({
  model,
  busy = false,
  selectLabel = 'Select',
  activeLabel = 'Active',
  standbyLabel = null,
  onSelect,
  onDownload,
  onPause,
  onCancel,
  onValidate,
  onRemove,
}: InlineModelOptionCardProps) {
  const [showDetails, setShowDetails] = useState(false);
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
  const isSelected = model.installed && model.active && !isCorruptOrInvalid;

  const displayName = getModelDisplayName(model);
  const shortDescription = getModelShortDescription(model);
  const capabilityTag = getModelCapabilityTag(model);
  const precisionLabel = getModelPrecisionLabel(model);
  const inputResolution = getModelInputResolution(model);

  const statusTokens: Array<{ label: string; className: string }> = [];
  if (isVerifying) {
    statusTokens.push({ label: 'Verifying…', className: 'text-[#60A5FA] font-medium' });
  } else if (isDownloading) {
    statusTokens.push({
      label: `Downloading ${dl.progress}%`,
      className: 'text-[#60A5FA] font-medium',
    });
  } else if (isPaused) {
    statusTokens.push({
      label: `Paused (${dl.progress}%)`,
      className: 'text-[#F59E0B] font-medium',
    });
  } else if (isFailed) {
    statusTokens.push({ label: 'Download failed', className: 'text-[#FCA5A5] font-medium' });
  } else if (isCorruptOrInvalid) {
    statusTokens.push({
      label: model.validationStatus === 'corrupted' ? 'Corrupted file' : 'Incompatible graph',
      className: 'text-[#FCA5A5] font-medium',
    });
  } else if (isSelected) {
    statusTokens.push({ label: 'Installed', className: 'text-[#C9D1D9]' });
    statusTokens.push({ label: activeLabel, className: 'text-[#86EFAC] font-semibold' });
  } else if (model.installed && standbyLabel) {
    statusTokens.push({ label: 'Installed', className: 'text-[#C9D1D9]' });
    statusTokens.push({ label: standbyLabel, className: 'text-[#93C5FD]' });
  } else if (model.installed) {
    statusTokens.push({ label: 'Installed', className: 'text-[#C9D1D9]' });
  } else if (model.partiallyInstalled) {
    statusTokens.push({ label: 'Partially installed', className: 'text-[#F59E0B]' });
  } else if (isLocalOnly) {
    statusTokens.push({ label: 'Local path', className: 'text-[#6C7787]' });
  } else {
    statusTokens.push({ label: 'Not installed', className: 'text-[#8B96A6]' });
  }

  if (model.recommended && !isSelected) {
    statusTokens.unshift({ label: 'Recommended', className: 'text-[#60A5FA]' });
  }

  const renderAction = () => {
    if (isLocalOnly) {
      if (model.installed && onValidate) {
        return (
          <Button type="button" variant="secondary" size="xs" disabled={busy} onClick={onValidate}>
            <ShieldCheck className="h-3 w-3" />
            <span>{busy ? 'Validating…' : 'Validate'}</span>
          </Button>
        );
      }
      return (
        <span className="whitespace-nowrap font-mono-tabular text-[10px] text-[#6C7787]">
          Local file
        </span>
      );
    }

    if (isVerifying) {
      return (
        <Button type="button" variant="secondary" size="xs" disabled>
          <span>Verifying…</span>
        </Button>
      );
    }

    if (isDownloading) {
      return (
        <div className="flex items-center gap-1">
          {onPause ? (
            <Button type="button" variant="secondary" size="xs" disabled={busy} onClick={onPause}>
              <Pause className="h-3 w-3" />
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
              <X className="h-3 w-3" />
            </button>
          ) : null}
        </div>
      );
    }

    if (isPaused) {
      return (
        <div className="flex items-center gap-1">
          {onDownload ? (
            <Button type="button" variant="primary" size="xs" disabled={busy} onClick={onDownload}>
              <Play className="h-3 w-3" />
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
              <X className="h-3 w-3" />
            </button>
          ) : null}
        </div>
      );
    }

    if (model.installed) {
      if (isCorruptOrInvalid && onDownload) {
        return (
          <Button type="button" variant="secondary" size="xs" disabled={busy} onClick={onDownload}>
            <Download className="h-3 w-3" />
            <span>Re-download</span>
          </Button>
        );
      }

      if (isSelected) {
        return (
          <span
            aria-label={`${displayName} ${activeLabel}`}
            className="inline-flex h-6 items-center gap-1 whitespace-nowrap rounded border border-[#22C55E]/40 bg-[#16A34A]/15 px-2 text-[11px] font-semibold text-[#86EFAC]"
          >
            <Check className="h-3 w-3 shrink-0" />
            <span>{activeLabel}</span>
          </span>
        );
      }

      if (standbyLabel) {
        return (
          <span
            aria-label={`${displayName} ${standbyLabel}`}
            className="inline-flex h-6 items-center whitespace-nowrap rounded border border-[#2B3544] bg-[#12161D] px-2 text-[10.5px] font-medium text-[#93C5FD]"
          >
            Standby
          </span>
        );
      }

      if (onSelect) {
        return (
          <Button type="button" variant="secondary" size="xs" disabled={busy} onClick={onSelect}>
            <span>{busy ? 'Selecting…' : selectLabel}</span>
          </Button>
        );
      }

      return null;
    }

    return (
      <Button
        type="button"
        variant={model.recommended ? 'primary' : 'secondary'}
        size="xs"
        disabled={busy || !onDownload}
        onClick={onDownload}
      >
        <Download className="h-3 w-3" />
        <span>
          {busy
            ? 'Starting…'
            : isFailed
              ? 'Retry'
              : model.partiallyInstalled
                ? 'Complete'
                : 'Download'}
        </span>
      </Button>
    );
  };

  return (
    <div
      className={`rounded border px-2.5 py-2 text-xs transition-colors ${
        isSelected
          ? 'border-[#3B82F6]/55 bg-[#141A24]'
          : 'border-[#222A36] bg-[#0B0D11] hover:border-[#2B3544]'
      }`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1 space-y-0.5">
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
            <span className="text-xs font-semibold leading-snug text-[#E6EDF3]">
              {displayName}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 font-mono-tabular text-[10.5px]">
            {statusTokens.map((tok, idx) => (
              <span key={`${tok.label}-${idx}`} className="inline-flex items-center gap-1.5">
                {idx > 0 ? (
                  <span aria-hidden="true" className="text-[#4B5563]">
                    ·
                  </span>
                ) : null}
                <span className={tok.className}>{tok.label}</span>
              </span>
            ))}
            {model.sizeBytes > 0 ? (
              <>
                <span aria-hidden="true" className="text-[#4B5563]">
                  ·
                </span>
                <span className="text-[#6C7787]">{formatModelBytes(model.sizeBytes)}</span>
              </>
            ) : null}
            {model.languages && model.languages.length > 0 ? (
              <>
                <span aria-hidden="true" className="text-[#4B5563]">
                  ·
                </span>
                <span className="uppercase text-[#8B96A6]">{model.languages.join(' / ')}</span>
              </>
            ) : capabilityTag ? (
              <>
                <span aria-hidden="true" className="text-[#4B5563]">
                  ·
                </span>
                <span className="text-[#6C7787]">{capabilityTag}</span>
              </>
            ) : null}
          </div>
        </div>

        <div className="shrink-0">{renderAction()}</div>
      </div>

      <p className="mt-1 text-[11px] leading-snug text-[#9AA5B4]">{shortDescription}</p>

      {/* Live download / verification progress */}
      {isInFlight || isPaused ? (
        <div className="mt-2 space-y-1">
          <div className="flex items-center justify-between gap-2 font-mono-tabular text-[10.5px] text-[#9AA5B4]">
            <span className="truncate">
              {isVerifying
                ? 'Verifying checksum & ONNX graph…'
                : isPaused
                  ? 'Paused (partial file kept)'
                  : `${formatModelBytes(dl.downloadedBytes)} / ${formatModelBytes(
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

      {/* Inline error */}
      {dl.error || (model.installed && model.validationError) ? (
        <div className="mt-1.5 flex items-start gap-1.5 text-[10.5px] text-[#FCA5A5]">
          <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
          <span className="min-w-0 break-words">{dl.error || model.validationError}</span>
        </div>
      ) : null}

      {/* Secondary collapsed-by-default technical details */}
      <div className="mt-1.5 flex items-center justify-between">
        <button
          type="button"
          aria-expanded={showDetails}
          aria-controls={detailsId}
          onClick={() => setShowDetails((prev) => !prev)}
          className="inline-flex items-center gap-1 text-[10.5px] text-[#6C7787] transition-colors hover:text-[#C9D1D9] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#3B82F6]"
        >
          <span>Technical details</span>
          <ChevronDown
            className={`h-3 w-3 transition-transform duration-150 ${
              showDetails ? 'rotate-180' : ''
            }`}
          />
        </button>
      </div>

      {showDetails ? (
        <div
          id={detailsId}
          className="mt-2 space-y-2 border-t border-[#1C222D] pt-2 text-[10.5px] text-[#9AA5B4]"
        >
          <dl className="grid grid-cols-1 gap-x-4 gap-y-1.5 sm:grid-cols-2">
            <div>
              <dt className="text-[10px] text-[#6C7787]">Architecture</dt>
              <dd className="text-[#C9D1D9]">{model.architecture}</dd>
            </div>
            <div>
              <dt className="text-[10px] text-[#6C7787]">Precision / Input</dt>
              <dd className="font-mono-tabular text-[#C9D1D9]">
                {precisionLabel} · {inputResolution}
              </dd>
            </div>
            <div>
              <dt className="text-[10px] text-[#6C7787]">License</dt>
              <dd className="font-mono-tabular text-[#C9D1D9]">{model.license}</dd>
            </div>
            {model.repoUrl ? (
              <div>
                <dt className="text-[10px] text-[#6C7787]">Source</dt>
                <dd>
                  <a
                    href={model.repoUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 font-mono-tabular text-[#93C5FD] hover:underline"
                  >
                    <span className="truncate">{model.repoId}</span>
                    <ExternalLink className="h-2.5 w-2.5 shrink-0" />
                  </a>
                </dd>
              </div>
            ) : null}
            <div className="sm:col-span-2">
              <dt className="text-[10px] text-[#6C7787]">Files</dt>
              <dd className="space-y-0.5 font-mono-tabular text-[#C9D1D9]">
                {model.artifacts.map((art) => (
                  <div key={`${model.id}-${art.fileName}`} className="truncate">
                    <span className={art.installed ? 'text-[#86EFAC]' : 'text-[#6C7787]'}>
                      {art.installed ? '✓' : '○'}
                    </span>{' '}
                    {art.fileName}{' '}
                    <span className="text-[#6C7787]">({formatModelBytes(art.sizeBytes)})</span>
                  </div>
                ))}
              </dd>
            </div>
            {model.upstreamNotice ? (
              <div className="sm:col-span-2">
                <dt className="text-[10px] text-[#6C7787]">Notes</dt>
                <dd className="leading-relaxed text-[#9AA5B4]">{model.upstreamNotice}</dd>
              </div>
            ) : null}
          </dl>

          {model.installed && (onValidate || (!isLocalOnly && onRemove)) ? (
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#1C222D] pt-2">
              <span
                className={`inline-flex items-center gap-1 font-medium ${
                  model.validationStatus === 'valid'
                    ? 'text-[#86EFAC]'
                    : isCorruptOrInvalid
                      ? 'text-[#FCA5A5]'
                      : 'text-[#FDE68A]'
                }`}
              >
                {model.validationStatus === 'valid' ? (
                  <CheckCircle2 className="h-3 w-3" />
                ) : (
                  <AlertTriangle className="h-3 w-3" />
                )}
                <span>
                  {model.validationStatus === 'valid'
                    ? 'ONNX Validated'
                    : isCorruptOrInvalid
                      ? 'Validation failed'
                      : 'Unverified'}
                </span>
              </span>

              <div className="flex items-center gap-1.5">
                {onValidate ? (
                  <Button
                    type="button"
                    variant="secondary"
                    size="xs"
                    disabled={busy}
                    onClick={onValidate}
                  >
                    <ShieldCheck className="h-3 w-3" />
                    <span>Validate</span>
                  </Button>
                ) : null}

                {!isLocalOnly && onRemove ? (
                  confirmRemove ? (
                    <span className="inline-flex items-center gap-1.5 rounded border border-[#DC2626]/40 bg-[#DC2626]/10 px-1.5 py-0.5">
                      <span className="text-[#FCA5A5]">Remove?</span>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          setConfirmRemove(false);
                          onRemove();
                        }}
                        className="font-semibold text-[#FCA5A5] hover:underline"
                      >
                        Yes
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmRemove(false)}
                        className="text-[#9AA5B4] hover:text-[#E6EDF3]"
                      >
                        No
                      </button>
                    </span>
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
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

interface InlineBuiltInOptionCardProps {
  name: string;
  description: string;
  details?: string;
  selected: boolean;
  busy?: boolean;
  onSelect: () => void;
}

/**
 * Compact inline selector card for built-in methods requiring no model download
 * (e.g., Flat-Background Fill in Cleaning).
 */
export function InlineBuiltInOptionCard({
  name,
  description,
  details,
  selected,
  busy = false,
  onSelect,
}: InlineBuiltInOptionCardProps) {
  const [showDetails, setShowDetails] = useState(false);
  const detailsId = useId();

  return (
    <div
      className={`rounded border px-2.5 py-2 text-xs transition-colors ${
        selected
          ? 'border-[#3B82F6]/55 bg-[#141A24]'
          : 'border-[#222A36] bg-[#0B0D11] hover:border-[#2B3544]'
      }`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1 space-y-0.5">
          <div className="text-xs font-semibold leading-snug text-[#E6EDF3]">{name}</div>
          <div className="flex flex-wrap items-center gap-x-1.5 font-mono-tabular text-[10.5px]">
            <span className="text-[#C9D1D9]">Built-in</span>
            {selected ? (
              <>
                <span aria-hidden="true" className="text-[#4B5563]">
                  ·
                </span>
                <span className="font-semibold text-[#86EFAC]">Active</span>
              </>
            ) : null}
            <span aria-hidden="true" className="text-[#4B5563]">
              ·
            </span>
            <span className="text-[#6C7787]">0 MB</span>
          </div>
        </div>

        <div className="shrink-0">
          {selected ? (
            <span
              aria-label={`${name} active`}
              className="inline-flex h-6 items-center gap-1 whitespace-nowrap rounded border border-[#22C55E]/40 bg-[#16A34A]/15 px-2 text-[11px] font-semibold text-[#86EFAC]"
            >
              <Check className="h-3 w-3 shrink-0" />
              <span>Active</span>
            </span>
          ) : (
            <Button type="button" variant="secondary" size="xs" disabled={busy} onClick={onSelect}>
              <span>{busy ? 'Selecting…' : 'Select'}</span>
            </Button>
          )}
        </div>
      </div>

      <p className="mt-1 text-[11px] leading-snug text-[#9AA5B4]">{description}</p>

      {details ? (
        <>
          <div className="mt-1.5">
            <button
              type="button"
              aria-expanded={showDetails}
              aria-controls={detailsId}
              onClick={() => setShowDetails((prev) => !prev)}
              className="inline-flex items-center gap-1 text-[10.5px] text-[#6C7787] transition-colors hover:text-[#C9D1D9] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#3B82F6]"
            >
              <span>Technical details</span>
              <ChevronDown
                className={`h-3 w-3 transition-transform duration-150 ${
                  showDetails ? 'rotate-180' : ''
                }`}
              />
            </button>
          </div>
          {showDetails ? (
            <div
              id={detailsId}
              className="mt-2 border-t border-[#1C222D] pt-2 text-[10.5px] leading-relaxed text-[#9AA5B4]"
            >
              {details}
            </div>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
