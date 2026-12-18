import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { Loader2 } from 'lucide-react';

export interface WorkspaceSaveStatus {
  tone: 'neutral' | 'saving' | 'dirty' | 'saved' | 'error';
  label: string;
}

/**
 * Unified contextual toolbar placed in the exact same position directly beneath
 * the Chapter Workspace Header across all six chapter sections.
 */
export function WorkspaceToolbar({
  left,
  center,
  right,
  className = '',
  children,
}: {
  left?: ReactNode;
  center?: ReactNode;
  right?: ReactNode;
  className?: string;
  children?: ReactNode;
}) {
  return (
    <div
      className={`flex min-h-[42px] shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[#1E2532] bg-[#131821] px-3 py-1.5 ${className}`}
    >
      {children ? (
        children
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-1.5 min-w-0">{left}</div>
          {center ? <div className="flex flex-wrap items-center gap-1.5">{center}</div> : null}
          {right ? <div className="flex flex-wrap items-center gap-1.5">{right}</div> : null}
        </>
      )}
    </div>
  );
}

/**
 * Secondary contextual tool strip (e.g. Mask Brush tools, Detection modes, Comparison actions).
 */
export function WorkspaceSubToolbar({
  left,
  right,
  className = '',
  dataTestId,
  children,
}: {
  left?: ReactNode;
  right?: ReactNode;
  className?: string;
  dataTestId?: string;
  children?: ReactNode;
}) {
  return (
    <div
      data-testid={dataTestId}
      className={`flex min-h-[36px] shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[#1E2532] bg-[#10141B] px-3 py-1 text-xs ${className}`}
    >
      {children ? (
        children
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-1.5 min-w-0">{left}</div>
          {right ? <div className="flex flex-wrap items-center gap-1.5">{right}</div> : null}
        </>
      )}
    </div>
  );
}

export function ToolbarDivider() {
  return <div className="mx-1 h-4 w-px shrink-0 bg-[#232B39]" aria-hidden="true" />;
}

export function ToolbarIconButton({
  active = false,
  tone = 'default',
  className = '',
  children,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  active?: boolean;
  tone?: 'default' | 'danger';
  children: ReactNode;
}) {
  const toneClass =
    tone === 'danger'
      ? 'text-[#9AA5B4] hover:bg-[#DC2626]/15 hover:text-[#FCA5A5]'
      : active
        ? 'bg-[#1F2735] text-[#E6EDF3] border border-[#323E52]'
        : 'border border-transparent text-[#9AA5B4] hover:bg-[#1A212D] hover:text-[#E6EDF3]';

  return (
    <button
      type="button"
      className={`inline-flex h-7 w-7 shrink-0 items-center justify-center rounded transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-[#3B82F6] disabled:pointer-events-none disabled:opacity-35 ${toneClass} ${className}`}
      {...rest}
    >
      {children}
    </button>
  );
}

export function ToolbarToggleButton({
  active = false,
  accent = 'blue',
  className = '',
  children,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  active?: boolean;
  accent?: 'blue' | 'amber' | 'emerald' | 'rose' | 'cyan' | 'neutral';
  children: ReactNode;
}) {
  const activeClass =
    accent === 'amber'
      ? 'border-[#F59E0B]/50 bg-[#F59E0B]/15 text-[#FCD34D]'
      : accent === 'emerald'
        ? 'border-[#22C55E]/45 bg-[#22C55E]/15 text-[#86EFAC]'
        : accent === 'rose'
          ? 'border-[#F43F5E]/50 bg-[#F43F5E]/15 text-[#FDA4AF]'
          : accent === 'cyan'
            ? 'border-[#06B6D4]/50 bg-[#06B6D4]/15 text-[#67E8F9]'
            : accent === 'neutral'
              ? 'border-[#323E52] bg-[#1F2735] text-[#E6EDF3]'
              : 'border-[#3B82F6]/55 bg-[#3B82F6]/18 text-[#93C5FD]';

  return (
    <button
      type="button"
      className={`inline-flex h-7 shrink-0 items-center gap-1.5 rounded border px-2 text-[11px] font-medium whitespace-nowrap transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-[#3B82F6] disabled:pointer-events-none disabled:opacity-35 ${
        active
          ? activeClass
          : 'border-transparent text-[#9AA5B4] hover:bg-[#1A212D] hover:text-[#E6EDF3]'
      } ${className}`}
      {...rest}
    >
      {children}
    </button>
  );
}

export interface SegmentedOption<T extends string> {
  id: T;
  label: string;
  icon?: ReactNode;
  disabled?: boolean;
  title?: string;
}

export function ToolbarSegmentedControl<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
  className = '',
}: {
  options: readonly SegmentedOption<T>[];
  value: T;
  onChange: (next: T) => void;
  ariaLabel?: string;
  className?: string;
}) {
  return (
    <div
      role="group"
      aria-label={ariaLabel}
      className={`inline-flex items-center rounded border border-[#222A36] bg-[#0B0E14] p-0.5 ${className}`}
    >
      {options.map((opt) => {
        const isActive = opt.id === value;
        return (
          <button
            key={opt.id}
            type="button"
            disabled={opt.disabled}
            title={opt.title}
            onClick={() => onChange(opt.id)}
            className={`inline-flex h-6 items-center gap-1.5 rounded-sm px-2.5 text-[11px] font-medium whitespace-nowrap shrink-0 transition-colors duration-150 ${
              isActive
                ? 'bg-[#1F2735] text-[#E6EDF3]'
                : 'text-[#8B97A8] hover:text-[#E6EDF3]'
            } disabled:cursor-not-allowed disabled:opacity-35`}
          >
            {opt.icon}
            <span>{opt.label}</span>
          </button>
        );
      })}
    </div>
  );
}

/**
 * Consistent inspector/side-panel header bar (`h-9`, flat `#11151C`, hairline bottom divider).
 */
export function WorkspacePanelHeader({
  title,
  meta,
  actions,
  className = '',
}: {
  title: ReactNode;
  meta?: ReactNode;
  actions?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={`flex h-9 shrink-0 items-center justify-between gap-2 border-b border-[#1E2532] bg-[#11151C] px-3 ${className}`}
    >
      <div className="flex min-w-0 items-center gap-2">
        <span className="truncate text-xs font-semibold text-[#E6EDF3]">{title}</span>
        {meta ? (
          <span className="shrink-0 font-mono-tabular text-[11px] text-[#7B8797]">{meta}</span>
        ) : null}
      </div>
      {actions ? <div className="flex shrink-0 items-center gap-1">{actions}</div> : null}
    </div>
  );
}

export interface PanelTabOption<T extends string> {
  id: T;
  label: string;
  count?: number;
  busy?: boolean;
}

/**
 * Consistent inspector tab bar with subtle bottom-line active indicator.
 */
export function WorkspacePanelTabs<T extends string>({
  tabs,
  value,
  onChange,
  rightSlot,
  ariaLabel,
}: {
  tabs: readonly PanelTabOption<T>[];
  value: T;
  onChange: (next: T) => void;
  rightSlot?: ReactNode;
  ariaLabel?: string;
}) {
  return (
    <div className="flex h-9 shrink-0 items-center justify-between gap-2 border-b border-[#1E2532] bg-[#0F131A] px-2">
      <div className="flex h-full items-center gap-1" role="tablist" aria-label={ariaLabel}>
        {tabs.map((tab) => {
          const isActive = tab.id === value;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              onClick={() => onChange(tab.id)}
              className={`relative inline-flex h-full items-center gap-1.5 border-b-2 px-2.5 text-xs font-medium whitespace-nowrap transition-colors duration-150 ${
                isActive
                  ? 'border-[#3B82F6] text-[#E6EDF3]'
                  : 'border-transparent text-[#8B97A8] hover:text-[#E6EDF3]'
              }`}
            >
              <span>{tab.label}</span>
              {typeof tab.count === 'number' ? (
                <span className="font-mono-tabular text-[11px] text-[#6C7787]">
                  {tab.count}
                </span>
              ) : null}
              {tab.busy ? <Loader2 className="h-3 w-3 animate-spin text-[#3B82F6]" /> : null}
            </button>
          );
        })}
      </div>
      {rightSlot ? <div className="flex shrink-0 items-center gap-1">{rightSlot}</div> : null}
    </div>
  );
}

/**
 * Slim unified bottom status bar across all six chapter workspaces.
 */
export function WorkspaceStatusBar({
  left,
  right,
  className = '',
}: {
  left?: ReactNode;
  right?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={`flex min-h-[28px] shrink-0 flex-wrap items-center justify-between gap-3 border-t border-[#1E2532] bg-[#11151C] px-3 py-1 text-[11px] text-[#8B97A8] ${className}`}
    >
      <div className="flex flex-wrap items-center gap-2.5">{left}</div>
      {right ? <div className="flex flex-wrap items-center gap-2.5">{right}</div> : null}
    </div>
  );
}

/**
 * Consistent empty state presentation across all six chapter workspaces.
 */
export function WorkspaceEmptyState({
  icon,
  title,
  description,
  actions,
  className = '',
}: {
  icon?: ReactNode;
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={`flex flex-1 flex-col items-center justify-center px-6 py-14 text-center ${className}`}
    >
      {icon ? (
        <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-lg border border-[#222A36] bg-[#12161D] text-[#6C7787]">
          {icon}
        </div>
      ) : null}
      <h2 className="font-display text-sm font-semibold text-[#E6EDF3]">{title}</h2>
      {description ? (
        <p className="mt-1.5 max-w-md text-xs leading-relaxed text-[#8B97A8]">{description}</p>
      ) : null}
      {actions ? (
        <div className="mt-4 flex flex-wrap items-center justify-center gap-2">{actions}</div>
      ) : null}
    </div>
  );
}

/**
 * Consistent loading state presentation across all six chapter workspaces.
 */
export function WorkspaceLoadingState({
  label = 'Loading workspace...',
}: {
  label?: string;
}) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-2.5 bg-[#090B0F] px-6 py-16 text-xs text-[#8B97A8]">
      <Loader2 className="h-5 w-5 animate-spin text-[#3B82F6]" />
      <span>{label}</span>
    </div>
  );
}
