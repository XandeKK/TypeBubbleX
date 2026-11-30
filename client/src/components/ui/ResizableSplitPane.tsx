import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';

interface ResizableSplitPaneProps {
  left: ReactNode;
  right: ReactNode;
  initialLeftPercent?: number;
  minLeftPercent?: number;
  maxLeftPercent?: number;
  scrollPanes?: boolean;
  className?: string;
}

export function ResizableSplitPane({
  left,
  right,
  initialLeftPercent = 42,
  minLeftPercent = 24,
  maxLeftPercent = 72,
  scrollPanes = true,
  className = '',
}: ResizableSplitPaneProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [leftPercent, setLeftPercent] = useState(initialLeftPercent);
  const [dragging, setDragging] = useState(false);

  const clamp = useCallback(
    (value: number) => Math.min(maxLeftPercent, Math.max(minLeftPercent, value)),
    [minLeftPercent, maxLeftPercent]
  );

  useEffect(() => {
    if (!dragging) return;

    const handlePointerMove = (event: PointerEvent) => {
      if (!containerRef.current) return;
      const rect = containerRef.current.getBoundingClientRect();
      if (rect.width <= 0) return;
      const next = ((event.clientX - rect.left) / rect.width) * 100;
      setLeftPercent(clamp(next));
    };

    const handlePointerUp = () => {
      setDragging(false);
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
    };
  }, [dragging, clamp]);

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'ArrowLeft') {
      event.preventDefault();
      setLeftPercent((prev) => clamp(prev - 2));
    } else if (event.key === 'ArrowRight') {
      event.preventDefault();
      setLeftPercent((prev) => clamp(prev + 2));
    }
  };

  return (
    <div
      ref={containerRef}
      className={`flex flex-col lg:flex-row min-h-0 w-full overflow-hidden rounded-lg border border-[#222A36] bg-[#12161D] ${
        dragging ? 'select-none' : ''
      } ${className}`}
    >
      <div
        className={`min-w-0 min-h-0 lg:h-full ${
          scrollPanes ? 'overflow-y-auto' : 'flex flex-col overflow-hidden'
        }`}
        style={{ flexBasis: `${leftPercent}%`, flexGrow: 0, flexShrink: 0 }}
      >
        {left}
      </div>

      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize panel"
        aria-valuenow={Math.round(leftPercent)}
        aria-valuemin={minLeftPercent}
        aria-valuemax={maxLeftPercent}
        tabIndex={0}
        onPointerDown={() => setDragging(true)}
        onKeyDown={handleKeyDown}
        className={`hidden lg:flex w-1.5 shrink-0 cursor-col-resize items-center justify-center border-x border-[#222A36] transition-colors focus-visible:outline-2 focus-visible:outline-[#3B82F6] ${
          dragging ? 'bg-[#3B82F6]/30' : 'bg-[#0B0D11] hover:bg-[#1D2430]'
        }`}
      >
        <div className="h-8 w-0.5 rounded-full bg-[#364256]" />
      </div>

      <div
        className={`min-w-0 min-h-0 flex-1 border-t border-[#222A36] lg:border-t-0 lg:h-full ${
          scrollPanes ? 'overflow-y-auto' : 'flex flex-col overflow-hidden'
        }`}
      >
        {right}
      </div>
    </div>
  );
}
