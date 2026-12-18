import {
  Eye,
  EyeOff,
  Hand,
  MousePointer,
  Redo2,
  RotateCw,
  SquareDashedMousePointer,
  Undo2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { TEXT_REGION_CLASS_LABELS } from '../../../../shared/constants/domain.ts';
import type { DetectedBubbleRecord, TextRegionRecord } from '../../../../shared/types/phase5.ts';
import {
  clampRegionGeometry,
  getRegionCenter,
  normalizeRotationDegrees,
  resizeRotatedRegion,
  type RegionResizeHandle,
} from '../../../../shared/utils/regionGeometry.ts';
import {
  computeAnchoredZoom,
  computeCursorCenteredWheelZoom,
  computeFitViewportTransform,
  shouldPromotePointerToPan,
  type ViewportPoint,
} from '../../../../shared/utils/viewportInteractions.ts';

export type RegionCanvasTool = 'select' | 'draw' | 'pan';

const MIN_ZOOM = 0.15;
const MAX_ZOOM = 6;
const ZOOM_STEP_FACTOR = 1.25;

interface RegionDetectionCanvasProps {
  imageUrl: string | null;
  pageNumber?: number;
  pageWidth?: number | null;
  pageHeight?: number | null;
  regions: TextRegionRecord[];
  activeRegionId: string | null;
  selectedRegionIds: string[];
  bubbles?: DetectedBubbleRecord[];
  activeBubbleId?: string | null;
  showBubbles?: boolean;
  onToggleShowBubbles?: () => void;
  onSelectBubble?: (bubbleId: string) => void;
  tool: RegionCanvasTool;
  canUndo?: boolean;
  canRedo?: boolean;
  onUndo?: () => void;
  onRedo?: () => void;
  onChangeTool: (tool: RegionCanvasTool) => void;
  onSelectRegion: (regionId: string, additive: boolean) => void;
  onCreateManualRegion: (bounds: { x: number; y: number; width: number; height: number }) => void;
  onUpdateRegionBounds: (
    regionId: string,
    bounds: { x: number; y: number; width: number; height: number; rotation?: number }
  ) => void;
}

interface BoxWithRotation {
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
}

interface InteractionState {
  mode: 'draw' | 'move' | 'resize' | 'rotate';
  regionId?: string;
  handle?: RegionResizeHandle;
  startImgX: number;
  startImgY: number;
  startPointerAngleDeg?: number;
  origBox?: BoxWithRotation;
  currentBox: BoxWithRotation;
}

interface PanDragState {
  pointerId: number;
  startClientX: number;
  startClientY: number;
  origPanX: number;
  origPanY: number;
  promoted: boolean;
  pendingBubbleId?: string;
}

function isEditableKeyboardTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (target.isContentEditable) return true;
  return Boolean(target.closest('[contenteditable="true"]'));
}

export function RegionDetectionCanvas({
  imageUrl,
  pageNumber,
  pageWidth,
  pageHeight,
  regions,
  activeRegionId,
  selectedRegionIds,
  bubbles = [],
  activeBubbleId = null,
  showBubbles = true,
  onToggleShowBubbles,
  onSelectBubble,
  tool,
  canUndo = false,
  canRedo = false,
  onUndo,
  onRedo,
  onChangeTool,
  onSelectRegion,
  onCreateManualRegion,
  onUpdateRegionBounds,
}: RegionDetectionCanvasProps) {
  const [naturalSize, setNaturalSize] = useState<{ w: number; h: number }>({
    w: pageWidth || 1200,
    h: pageHeight || 1800,
  });
  const [zoom, setZoom] = useState<number>(1);
  const [pan, setPan] = useState<ViewportPoint>({ x: 0, y: 0 });
  const [spacePressed, setSpacePressed] = useState(false);
  const [isPanning, setIsPanning] = useState(false);
  const [interaction, setInteraction] = useState<InteractionState | null>(null);

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const surfaceRef = useRef<HTMLDivElement | null>(null);
  const zoomRef = useRef(zoom);
  const panRef = useRef(pan);
  const isAutoFitRef = useRef(true);
  const hasFittedRef = useRef(false);
  const panDragRef = useRef<PanDragState | null>(null);

  zoomRef.current = zoom;
  panRef.current = pan;

  const imgW = naturalSize.w > 0 ? naturalSize.w : pageWidth || 1200;
  const imgH = naturalSize.h > 0 ? naturalSize.h : pageHeight || 1800;

  const applyViewportTransform = useCallback((nextZoom: number, nextPan: ViewportPoint) => {
    zoomRef.current = nextZoom;
    panRef.current = nextPan;
    setZoom(nextZoom);
    setPan(nextPan);
  }, []);

  const fitToViewport = useCallback(
    (targetW = imgW, targetH = imgH) => {
      const viewport = viewportRef.current;
      if (!viewport || targetW <= 0 || targetH <= 0) return;
      const rect = viewport.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;

      const fitted = computeFitViewportTransform({
        viewportWidth: rect.width,
        viewportHeight: rect.height,
        imageWidth: targetW,
        imageHeight: targetH,
        paddingPx: 20,
        minZoom: MIN_ZOOM,
        maxFitZoom: 1,
      });
      isAutoFitRef.current = true;
      hasFittedRef.current = true;
      applyViewportTransform(fitted.zoom, fitted.pan);
    },
    [imgW, imgH, applyViewportTransform]
  );

  const zoomAroundViewportCenter = useCallback(
    (targetZoom: number) => {
      const viewport = viewportRef.current;
      if (!viewport) return;
      const rect = viewport.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;

      const next = computeAnchoredZoom({
        currentZoom: zoomRef.current,
        currentPan: panRef.current,
        targetZoom,
        anchorX: rect.width / 2,
        anchorY: rect.height / 2,
        minZoom: MIN_ZOOM,
        maxZoom: MAX_ZOOM,
      });
      isAutoFitRef.current = false;
      applyViewportTransform(next.zoom, next.pan);
    },
    [applyViewportTransform]
  );

  // Sync naturalSize when page dimensions change before image onLoad fires
  useEffect(() => {
    if (pageWidth && pageHeight && pageWidth > 0 && pageHeight > 0) {
      setNaturalSize((prev) =>
        prev.w === pageWidth && prev.h === pageHeight ? prev : { w: pageWidth, h: pageHeight }
      );
    }
  }, [pageWidth, pageHeight]);

  // Initial fit & responsive re-fit when container resizes (only while auto-fit is active)
  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;

    const rafId = window.requestAnimationFrame(() => {
      if (!hasFittedRef.current || isAutoFitRef.current) {
        fitToViewport(imgW, imgH);
      }
    });

    if (typeof ResizeObserver === 'undefined') {
      return () => window.cancelAnimationFrame(rafId);
    }

    const observer = new ResizeObserver(() => {
      if (isAutoFitRef.current) {
        fitToViewport(imgW, imgH);
      }
    });
    observer.observe(viewport);

    return () => {
      window.cancelAnimationFrame(rafId);
      observer.disconnect();
    };
  }, [imageUrl, imgW, imgH, fitToViewport]);

  // Non-passive native wheel listener for smooth cursor-centered zoom without outer page scrolling
  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;

    const handleNativeWheel = (event: WheelEvent) => {
      event.preventDefault();
      event.stopPropagation();

      const rect = viewport.getBoundingClientRect();
      const cursorX = event.clientX - rect.left;
      const cursorY = event.clientY - rect.top;

      const next = computeCursorCenteredWheelZoom({
        currentZoom: zoomRef.current,
        currentPan: panRef.current,
        cursorX,
        cursorY,
        deltaY: event.deltaY,
        minZoom: MIN_ZOOM,
        maxZoom: MAX_ZOOM,
      });

      isAutoFitRef.current = false;
      applyViewportTransform(next.zoom, next.pan);
    };

    viewport.addEventListener('wheel', handleNativeWheel, { passive: false });
    return () => {
      viewport.removeEventListener('wheel', handleNativeWheel);
    };
  }, [imageUrl, applyViewportTransform]);

  // Spacebar temporary pan shortcut (ignored while typing inside inputs/textareas)
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.code !== 'Space' || event.repeat) return;
      if (isEditableKeyboardTarget(event.target)) return;
      event.preventDefault();
      setSpacePressed(true);
    };
    const handleKeyUp = (event: KeyboardEvent) => {
      if (event.code !== 'Space') return;
      setSpacePressed(false);
    };
    const handleWindowBlur = () => {
      setSpacePressed(false);
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    window.addEventListener('blur', handleWindowBlur);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      window.removeEventListener('blur', handleWindowBlur);
    };
  }, []);

  const isPanModeActive = tool === 'pan' || spacePressed;

  const clientToImageCoords = (clientX: number, clientY: number, clampToSurface = true) => {
    const rect = surfaceRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) {
      return { x: 0, y: 0 };
    }
    const rawNormX = (clientX - rect.left) / rect.width;
    const rawNormY = (clientY - rect.top) / rect.height;
    const normX = clampToSurface ? Math.max(0, Math.min(1, rawNormX)) : rawNormX;
    const normY = clampToSurface ? Math.max(0, Math.min(1, rawNormY)) : rawNormY;
    return {
      x: normX * imgW,
      y: normY * imgH,
    };
  };

  const startViewportPan = (
    e: ReactPointerEvent<HTMLElement>,
    options?: { immediate?: boolean; pendingBubbleId?: string }
  ) => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const immediate = options?.immediate ?? true;
    panDragRef.current = {
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      origPanX: panRef.current.x,
      origPanY: panRef.current.y,
      promoted: immediate,
      pendingBubbleId: options?.pendingBubbleId,
    };
    try {
      viewport.setPointerCapture(e.pointerId);
    } catch {
      // Ignore capture errors on synthetic events
    }
    if (immediate) {
      setIsPanning(true);
    }
  };

  const handleViewportPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!imageUrl) return;

    // Middle-mouse drag pans in any tool
    if (e.button === 1) {
      e.preventDefault();
      startViewportPan(e, { immediate: true });
      return;
    }

    if (e.button !== 0) return;

    // Dedicated Pan tool or Spacebar temporary pan
    if (isPanModeActive) {
      e.preventDefault();
      startViewportPan(e, { immediate: true });
      return;
    }

    // Left-drag on empty canvas/viewport background in Select mode smoothly pans
    if (tool === 'select') {
      e.preventDefault();
      startViewportPan(e, { immediate: true });
      return;
    }

    // Draw mode starts a new manual region
    if (tool === 'draw') {
      e.preventDefault();
      try {
        viewportRef.current?.setPointerCapture(e.pointerId);
      } catch {
        // Ignore if capture unsupported
      }
      const pt = clientToImageCoords(e.clientX, e.clientY, true);
      const rx = Math.round(pt.x);
      const ry = Math.round(pt.y);
      setInteraction({
        mode: 'draw',
        startImgX: rx,
        startImgY: ry,
        currentBox: { x: rx, y: ry, width: 1, height: 1, rotation: 0 },
      });
    }
  };

  const handleRegionPointerDown = (
    e: ReactPointerEvent<HTMLDivElement>,
    region: TextRegionRecord
  ) => {
    if (e.button === 1 || isPanModeActive) return;
    if (e.button !== 0 || tool !== 'select') return;
    e.stopPropagation();
    onSelectRegion(region.id, e.shiftKey);
    try {
      viewportRef.current?.setPointerCapture(e.pointerId);
    } catch {
      // Ignore capture errors
    }
    const pt = clientToImageCoords(e.clientX, e.clientY, false);
    const origBox: BoxWithRotation = {
      x: region.x,
      y: region.y,
      width: region.width,
      height: region.height,
      rotation: region.rotation ?? 0,
    };
    setInteraction({
      mode: 'move',
      regionId: region.id,
      startImgX: pt.x,
      startImgY: pt.y,
      origBox,
      currentBox: origBox,
    });
  };

  const handleResizePointerDown = (
    e: ReactPointerEvent<HTMLButtonElement>,
    region: TextRegionRecord,
    handle: RegionResizeHandle
  ) => {
    if (e.button === 1 || isPanModeActive) return;
    if (e.button !== 0 || tool !== 'select') return;
    e.stopPropagation();
    try {
      viewportRef.current?.setPointerCapture(e.pointerId);
    } catch {
      // Ignore capture errors
    }
    const pt = clientToImageCoords(e.clientX, e.clientY, false);
    const origBox: BoxWithRotation = {
      x: region.x,
      y: region.y,
      width: region.width,
      height: region.height,
      rotation: region.rotation ?? 0,
    };
    setInteraction({
      mode: 'resize',
      regionId: region.id,
      handle,
      startImgX: pt.x,
      startImgY: pt.y,
      origBox,
      currentBox: origBox,
    });
  };

  const handleRotatePointerDown = (
    e: ReactPointerEvent<HTMLButtonElement>,
    region: TextRegionRecord
  ) => {
    if (e.button === 1 || isPanModeActive) return;
    if (e.button !== 0 || tool !== 'select') return;
    e.stopPropagation();
    try {
      viewportRef.current?.setPointerCapture(e.pointerId);
    } catch {
      // Ignore capture errors
    }
    const pt = clientToImageCoords(e.clientX, e.clientY, false);
    const origBox: BoxWithRotation = {
      x: region.x,
      y: region.y,
      width: region.width,
      height: region.height,
      rotation: region.rotation ?? 0,
    };
    const center = getRegionCenter(origBox);
    const startPointerAngleDeg = (Math.atan2(pt.y - center.y, pt.x - center.x) * 180) / Math.PI;
    setInteraction({
      mode: 'rotate',
      regionId: region.id,
      startImgX: pt.x,
      startImgY: pt.y,
      startPointerAngleDeg,
      origBox,
      currentBox: origBox,
    });
  };

  const handleViewportPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const panDrag = panDragRef.current;
    if (panDrag && panDrag.pointerId === e.pointerId) {
      if (!panDrag.promoted) {
        if (
          shouldPromotePointerToPan(
            panDrag.startClientX,
            panDrag.startClientY,
            e.clientX,
            e.clientY,
            5
          )
        ) {
          panDrag.promoted = true;
          setIsPanning(true);
        } else {
          return;
        }
      }
      isAutoFitRef.current = false;
      const nextPan = {
        x: panDrag.origPanX + (e.clientX - panDrag.startClientX),
        y: panDrag.origPanY + (e.clientY - panDrag.startClientY),
      };
      panRef.current = nextPan;
      setPan(nextPan);
      return;
    }

    if (!interaction) return;

    if (interaction.mode === 'draw') {
      const pt = clientToImageCoords(e.clientX, e.clientY, true);
      const x = Math.round(Math.min(interaction.startImgX, pt.x));
      const y = Math.round(Math.min(interaction.startImgY, pt.y));
      const width = Math.round(Math.abs(pt.x - interaction.startImgX));
      const height = Math.round(Math.abs(pt.y - interaction.startImgY));
      setInteraction({ ...interaction, currentBox: { x, y, width, height, rotation: 0 } });
      return;
    }

    const pt = clientToImageCoords(e.clientX, e.clientY, false);

    if (interaction.mode === 'move' && interaction.origBox) {
      const dx = pt.x - interaction.startImgX;
      const dy = pt.y - interaction.startImgY;
      const next = clampRegionGeometry(
        {
          x: interaction.origBox.x + dx,
          y: interaction.origBox.y + dy,
          width: interaction.origBox.width,
          height: interaction.origBox.height,
          rotation: interaction.origBox.rotation,
        },
        imgW,
        imgH
      );
      setInteraction({ ...interaction, currentBox: next });
      return;
    }

    if (interaction.mode === 'resize' && interaction.origBox && interaction.handle) {
      const next = resizeRotatedRegion(
        interaction.origBox,
        interaction.handle,
        { x: interaction.startImgX, y: interaction.startImgY },
        pt,
        { pageWidth: imgW, pageHeight: imgH, minSize: 8 }
      );
      setInteraction({ ...interaction, currentBox: next });
      return;
    }

    if (
      interaction.mode === 'rotate' &&
      interaction.origBox &&
      interaction.startPointerAngleDeg !== undefined
    ) {
      const center = getRegionCenter(interaction.origBox);
      const currentAngleDeg = (Math.atan2(pt.y - center.y, pt.x - center.x) * 180) / Math.PI;
      let delta = currentAngleDeg - interaction.startPointerAngleDeg;
      if (delta > 180) delta -= 360;
      if (delta < -180) delta += 360;

      let nextRot = interaction.origBox.rotation + delta;
      if (e.shiftKey) {
        nextRot = Math.round(nextRot / 15) * 15;
      }
      const normalizedRot = normalizeRotationDegrees(nextRot);

      setInteraction({
        ...interaction,
        currentBox: {
          ...interaction.origBox,
          rotation: normalizedRot,
        },
      });
    }
  };

  const handleViewportPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    const panDrag = panDragRef.current;
    if (panDrag && panDrag.pointerId === e.pointerId) {
      panDragRef.current = null;
      setIsPanning(false);
      try {
        viewportRef.current?.releasePointerCapture(e.pointerId);
      } catch {
        // Ignore if not captured
      }
      if (!panDrag.promoted && panDrag.pendingBubbleId && onSelectBubble) {
        onSelectBubble(panDrag.pendingBubbleId);
      }
      return;
    }

    if (!interaction) return;
    try {
      viewportRef.current?.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore if not captured
    }

    const finalBox = interaction.currentBox;
    const mode = interaction.mode;
    const regionId = interaction.regionId;
    const origBox = interaction.origBox;
    setInteraction(null);

    if (mode === 'draw') {
      if (finalBox.width >= 8 && finalBox.height >= 8) {
        const clamped = clampRegionGeometry(finalBox, imgW, imgH);
        onCreateManualRegion({
          x: clamped.x,
          y: clamped.y,
          width: clamped.width,
          height: clamped.height,
        });
      }
      return;
    }

    if (
      (mode === 'move' || mode === 'resize' || mode === 'rotate') &&
      regionId &&
      origBox
    ) {
      const changed =
        Math.abs(finalBox.x - origBox.x) > 0.01 ||
        Math.abs(finalBox.y - origBox.y) > 0.01 ||
        Math.abs(finalBox.width - origBox.width) > 0.01 ||
        Math.abs(finalBox.height - origBox.height) > 0.01 ||
        Math.abs(finalBox.rotation - origBox.rotation) > 0.05;
      if (changed) {
        onUpdateRegionBounds(regionId, finalBox);
      }
    }
  };

  // Inverse scale keeps borders, badges, and drag handles crisp and easy to grab at 15%–600% zoom
  const invScale = 1 / Math.max(MIN_ZOOM, zoom);
  const handleSizePx = 10 * invScale;
  const handleHalfPx = handleSizePx / 2;

  const handlePositions: Array<{
    handle: RegionResizeHandle;
    style: { left?: string; right?: string; top?: string; bottom?: string; transform?: string };
    cursor: string;
  }> = [
    { handle: 'nw', style: { left: `${-handleHalfPx}px`, top: `${-handleHalfPx}px` }, cursor: 'nwse-resize' },
    {
      handle: 'n',
      style: { left: '50%', top: `${-handleHalfPx}px`, transform: 'translateX(-50%)' },
      cursor: 'ns-resize',
    },
    { handle: 'ne', style: { right: `${-handleHalfPx}px`, top: `${-handleHalfPx}px` }, cursor: 'nesw-resize' },
    {
      handle: 'e',
      style: { right: `${-handleHalfPx}px`, top: '50%', transform: 'translateY(-50%)' },
      cursor: 'ew-resize',
    },
    { handle: 'se', style: { right: `${-handleHalfPx}px`, bottom: `${-handleHalfPx}px` }, cursor: 'nwse-resize' },
    {
      handle: 's',
      style: { left: '50%', bottom: `${-handleHalfPx}px`, transform: 'translateX(-50%)' },
      cursor: 'ns-resize',
    },
    { handle: 'sw', style: { left: `${-handleHalfPx}px`, bottom: `${-handleHalfPx}px` }, cursor: 'nesw-resize' },
    {
      handle: 'w',
      style: { left: `${-handleHalfPx}px`, top: '50%', transform: 'translateY(-50%)' },
      cursor: 'ew-resize',
    },
  ];

  const zoomPercentDisplay = Math.round(zoom * 100);
  const viewportCursor = isPanning
    ? 'grabbing'
    : isPanModeActive
      ? 'grab'
      : tool === 'draw'
        ? 'crosshair'
        : 'grab';

  return (
    <div className="flex h-full flex-col bg-[#090B0F]">
      <div className="flex min-h-[36px] shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[#1E2532] bg-[#10141B] px-3 py-1 text-xs text-[#8B97A8]">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => onChangeTool('select')}
            className={`inline-flex h-7 items-center gap-1 rounded border px-2 text-[11px] font-medium whitespace-nowrap transition-colors ${
              tool === 'select'
                ? 'border-[#3B82F6]/60 bg-[#3B82F6]/20 text-[#93C5FD]'
                : 'border-transparent text-[#8B97A8] hover:bg-[#1A212D] hover:text-[#E6EDF3]'
            }`}
          >
            <MousePointer className="h-3.5 w-3.5" />
            <span>Select / Edit</span>
          </button>
          <button
            type="button"
            onClick={() => onChangeTool('draw')}
            className={`inline-flex h-7 items-center gap-1 rounded border px-2 text-[11px] font-medium whitespace-nowrap transition-colors ${
              tool === 'draw'
                ? 'border-[#3B82F6]/60 bg-[#3B82F6]/20 text-[#93C5FD]'
                : 'border-transparent text-[#8B97A8] hover:bg-[#1A212D] hover:text-[#E6EDF3]'
            }`}
          >
            <SquareDashedMousePointer className="h-3.5 w-3.5" />
            <span>Draw Region</span>
          </button>
          <button
            type="button"
            onClick={() => onChangeTool('pan')}
            title="Pan canvas (or hold Space / drag background / middle-mouse drag)"
            className={`inline-flex h-7 items-center gap-1 rounded border px-2 text-[11px] font-medium whitespace-nowrap transition-colors ${
              tool === 'pan' || spacePressed
                ? 'border-[#323E52] bg-[#1F2735] text-[#E6EDF3]'
                : 'border-transparent text-[#8B97A8] hover:bg-[#1A212D] hover:text-[#E6EDF3]'
            }`}
          >
            <Hand className="h-3.5 w-3.5" />
            <span>Pan</span>
          </button>

          {onUndo || onRedo ? (
            <div className="ml-1 flex items-center gap-0.5 border-l border-[#222A36] pl-1.5">
              <button
                type="button"
                onClick={onUndo}
                disabled={!canUndo}
                title="Undo region transform (Ctrl+Z)"
                aria-label="Undo region transform"
                className="rounded p-1 hover:bg-[#1D2430] hover:text-[#E6EDF3] disabled:opacity-30"
              >
                <Undo2 className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={onRedo}
                disabled={!canRedo}
                title="Redo region transform (Ctrl+Shift+Z)"
                aria-label="Redo region transform"
                className="rounded p-1 hover:bg-[#1D2430] hover:text-[#E6EDF3] disabled:opacity-30"
              >
                <Redo2 className="h-3.5 w-3.5" />
              </button>
            </div>
          ) : null}
          {bubbles.length > 0 && onToggleShowBubbles ? (
            <button
              type="button"
              onClick={onToggleShowBubbles}
              title={showBubbles ? 'Hide RF-DETR bubble masks' : 'Show RF-DETR bubble masks'}
              className={`ml-1 inline-flex items-center gap-1 rounded border px-2 py-1 text-[11px] font-medium ${
                showBubbles
                  ? 'border-[#14B8A6]/50 bg-[#14B8A6]/15 text-[#5EEAD4]'
                  : 'border-[#222A36] bg-[#12161D] text-[#6C7787] hover:text-[#E6EDF3]'
              }`}
            >
              {showBubbles ? <Eye className="h-3 w-3" /> : <EyeOff className="h-3 w-3" />}
              <span>Bubbles ({bubbles.length})</span>
            </button>
          ) : null}
        </div>

        <div className="flex items-center gap-2">
          <span className="font-mono-tabular text-[11px] text-[#6C7787]">
            {pageNumber ? `P.${pageNumber} · ` : ''}
            {imgW}×{imgH}px
          </span>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => zoomAroundViewportCenter(zoomRef.current / ZOOM_STEP_FACTOR)}
              disabled={zoom <= MIN_ZOOM + 0.001}
              aria-label="Zoom out"
              title="Zoom out (Mouse wheel down)"
              className="rounded p-1 hover:bg-[#1D2430] hover:text-[#E6EDF3] disabled:opacity-35"
            >
              <ZoomOut className="h-3.5 w-3.5" />
            </button>
            <span className="w-11 text-center font-mono-tabular text-[#E6EDF3]">
              {zoomPercentDisplay}%
            </span>
            <button
              type="button"
              onClick={() => zoomAroundViewportCenter(zoomRef.current * ZOOM_STEP_FACTOR)}
              disabled={zoom >= MAX_ZOOM - 0.001}
              aria-label="Zoom in"
              title="Zoom in up to 600% (Mouse wheel up)"
              className="rounded p-1 hover:bg-[#1D2430] hover:text-[#E6EDF3] disabled:opacity-35"
            >
              <ZoomIn className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => fitToViewport(imgW, imgH)}
              title="Fit full page in viewport"
              className="rounded px-1.5 py-0.5 text-[11px] font-medium text-[#9AA5B4] hover:bg-[#1D2430] hover:text-[#E6EDF3]"
            >
              Fit
            </button>
            <button
              type="button"
              onClick={() => zoomAroundViewportCenter(1)}
              title="Zoom to actual 100% pixels"
              className="rounded px-1.5 py-0.5 font-mono-tabular text-[11px] font-medium text-[#9AA5B4] hover:bg-[#1D2430] hover:text-[#E6EDF3]"
            >
              100%
            </button>
          </div>
        </div>
      </div>

      <div
        ref={viewportRef}
        onPointerDown={handleViewportPointerDown}
        onPointerMove={handleViewportPointerMove}
        onPointerUp={handleViewportPointerUp}
        onPointerCancel={handleViewportPointerUp}
        style={{ cursor: viewportCursor, touchAction: 'none' }}
        className="relative min-h-0 flex-1 overflow-hidden overscroll-contain bg-[#0B0D11] select-none"
      >
        {!imageUrl ? (
          <div className="pointer-events-none absolute top-2.5 left-1/2 z-20 -translate-x-1/2 rounded border border-[#F59E0B]/40 bg-[#12161D]/95 px-3 py-1.5 text-center text-[11px] text-[#FDE68A] shadow-lg">
            Original page image is no longer available — all saved regions and translations remain
            viewable and editable.
          </div>
        ) : null}

        <div
          ref={surfaceRef}
          style={{
            width: `${imgW}px`,
            height: `${imgH}px`,
            transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})`,
            transformOrigin: '0 0',
            boxShadow: '0 8px 30px rgba(0,0,0,0.45)',
          }}
          className="absolute left-0 top-0 select-none border border-[#222A36] bg-[#10141C]"
        >
          {imageUrl ? (
            <img
              src={imageUrl}
              alt={`Page ${pageNumber ?? ''}`}
              draggable={false}
              onLoad={(e) => {
                const el = e.currentTarget;
                if (el.naturalWidth > 0 && el.naturalHeight > 0) {
                  setNaturalSize({ w: el.naturalWidth, h: el.naturalHeight });
                  if (!hasFittedRef.current || isAutoFitRef.current) {
                    fitToViewport(el.naturalWidth, el.naturalHeight);
                  }
                }
              }}
              className="pointer-events-none block h-full w-full select-none"
            />
          ) : (
            <div className="pointer-events-none flex h-full w-full flex-col items-center justify-center gap-2 border border-dashed border-[#2A3342] bg-[#10141C] px-8 text-center">
              <div className="text-lg font-medium text-[#9AA5B4]">
                Page {pageNumber ?? ''} Image Removed
              </div>
              <div className="max-w-sm text-xs text-[#6C7787]">
                Original image asset is no longer on disk. Region boxes and translations are
                preserved at their exact page coordinates.
              </div>
            </div>
          )}

            <svg
              viewBox={`0 0 ${imgW} ${imgH}`}
              className="pointer-events-none absolute inset-0 h-full w-full"
              preserveAspectRatio="none"
            >
              {/* RF-DETR Class-2 Detected Bubbles (Segmentation Contours + Bounding Boxes) */}
              {showBubbles
                ? bubbles.map((bubble, idx) => {
                    const isActiveBubble = bubble.id === activeBubbleId;
                    const strokeW = Math.max(1, (isActiveBubble ? 2.4 : 1.6) * invScale);
                    return (
                      <g key={`rfdetr-bubble-${bubble.id}`}>
                        {bubble.mask_polygon && bubble.mask_polygon.length >= 3 ? (
                          <polygon
                            points={bubble.mask_polygon.map((p) => `${p.x},${p.y}`).join(' ')}
                            fill={
                              isActiveBubble
                                ? 'rgba(20, 184, 166, 0.24)'
                                : 'rgba(20, 184, 166, 0.11)'
                            }
                            stroke={isActiveBubble ? '#2DD4BF' : '#14B8A6'}
                            strokeWidth={strokeW}
                            strokeLinejoin="round"
                          />
                        ) : (
                          <rect
                            x={bubble.x}
                            y={bubble.y}
                            width={bubble.width}
                            height={bubble.height}
                            fill={
                              isActiveBubble
                                ? 'rgba(20, 184, 166, 0.22)'
                                : 'rgba(20, 184, 166, 0.09)'
                            }
                            stroke={isActiveBubble ? '#2DD4BF' : '#14B8A6'}
                            strokeWidth={strokeW}
                          />
                        )}
                        <rect
                          x={bubble.x}
                          y={bubble.y}
                          width={bubble.width}
                          height={bubble.height}
                          fill="none"
                          stroke={isActiveBubble ? '#5EEAD4' : '#0D9488'}
                          strokeWidth={Math.max(1, 1.2 * invScale)}
                          strokeDasharray={`${6 * invScale} ${4 * invScale}`}
                          opacity={isActiveBubble ? 0.95 : 0.55}
                        />
                        <title>{`Bubble B${idx + 1} (${Math.round(bubble.confidence * 100)}%)`}</title>
                      </g>
                    );
                  })
                : null}

              {regions.map((region) => {
                const isActive = region.id === activeRegionId;
                const elements = [];
                if (region.outer_bbox) {
                  const differsFromRegion =
                    Math.abs(region.outer_bbox.x - region.x) > 2 ||
                    Math.abs(region.outer_bbox.y - region.y) > 2 ||
                    Math.abs(region.outer_bbox.width - region.width) > 2 ||
                    Math.abs(region.outer_bbox.height - region.height) > 2;
                  if (differsFromRegion) {
                    elements.push(
                      <rect
                        key={`${region.id}-outer`}
                        x={region.outer_bbox.x}
                        y={region.outer_bbox.y}
                        width={region.outer_bbox.width}
                        height={region.outer_bbox.height}
                        fill="none"
                        stroke="#F59E0B"
                        strokeWidth={Math.max(1, 1.8 * invScale)}
                        strokeDasharray={`${8 * invScale} ${5 * invScale}`}
                        opacity={0.75}
                      />
                    );
                  }
                }
                if (region.segmentation && region.segmentation.length >= 3) {
                  const pts = region.segmentation.map((p) => `${p.x},${p.y}`).join(' ');
                  elements.push(
                    <polygon
                      key={`${region.id}-poly`}
                      points={pts}
                      fill={isActive ? 'rgba(59,130,246,0.16)' : 'rgba(16,185,129,0.10)'}
                      stroke={isActive ? '#60A5FA' : '#34D399'}
                      strokeWidth={Math.max(1, 1.5 * invScale)}
                    />
                  );
                }
                if (isActive && region.ocr_line_boxes && region.ocr_line_boxes.length > 0) {
                  region.ocr_line_boxes.forEach((lineBox, idx) => {
                    if (lineBox.pagePolygon.length >= 3) {
                      const pts = lineBox.pagePolygon.map((p) => `${p.x},${p.y}`).join(' ');
                      elements.push(
                        <polygon
                          key={`${region.id}-ocrline-${idx}`}
                          points={pts}
                          fill="rgba(245,158,11,0.12)"
                          stroke="#F59E0B"
                          strokeWidth={Math.max(1, 1.4 * invScale)}
                          strokeDasharray={`${4 * invScale} ${3 * invScale}`}
                        />
                      );
                    }
                  });
                }
                return elements;
              })}
            </svg>

            {/* Clickable RF-DETR Bubble Selection Layer (drag promotes cleanly to pan) */}
            {showBubbles && tool === 'select' && !isPanModeActive && onSelectBubble
              ? bubbles.map((bubble, idx) => {
                  const isActiveBubble = bubble.id === activeBubbleId;
                  return (
                    <button
                      key={`bubble-hit-${bubble.id}`}
                      type="button"
                      onPointerDown={(e) => {
                        if (e.button === 1) return;
                        if (e.button !== 0) return;
                        e.stopPropagation();
                        startViewportPan(e, { immediate: false, pendingBubbleId: bubble.id });
                      }}
                      style={{
                        left: `${bubble.x}px`,
                        top: `${bubble.y}px`,
                        width: `${bubble.width}px`,
                        height: `${bubble.height}px`,
                        borderWidth: `${Math.max(1, invScale)}px`,
                      }}
                      title={`RF-DETR Bubble B${idx + 1} · ${Math.round(bubble.confidence * 100)}%${bubble.has_mask ? ` · Mask ${bubble.mask_pixel_count.toLocaleString()} px` : ''}`}
                      className={`absolute z-[1] rounded-sm transition-colors ${
                        isActiveBubble
                          ? 'border-[#2DD4BF]'
                          : 'border-transparent hover:border-[#14B8A6]/70'
                      }`}
                    >
                      <span
                        style={{
                          transform: `scale(${invScale})`,
                          transformOrigin: 'left top',
                          top: '100%',
                          marginTop: `${3 * invScale}px`,
                        }}
                        className={`pointer-events-none absolute left-0 whitespace-nowrap rounded border px-1 py-0.5 font-mono-tabular text-[9px] font-semibold ${
                          isActiveBubble
                            ? 'border-[#2DD4BF] bg-[#0B0D11]/95 text-[#5EEAD4]'
                            : 'border-[#14B8A6]/40 bg-[#0B0D11]/85 text-[#99F6E4]'
                        }`}
                      >
                        B{idx + 1} · {Math.round(bubble.confidence * 100)}%
                        {bubble.has_mask ? ' · seg' : ''}
                      </span>
                    </button>
                  );
                })
              : null}

            {/* Text Region Boxes (Exact image-pixel coordinates locked inside transformed stage) */}
            {regions.map((region) => {
              const isInteractingThis =
                interaction &&
                (interaction.mode === 'move' ||
                  interaction.mode === 'resize' ||
                  interaction.mode === 'rotate') &&
                interaction.regionId === region.id;
              const box: BoxWithRotation = isInteractingThis
                ? interaction.currentBox
                : {
                    x: region.x,
                    y: region.y,
                    width: region.width,
                    height: region.height,
                    rotation: region.rotation ?? 0,
                  };

              const isActive = region.id === activeRegionId;
              const isMultiSelected = selectedRegionIds.includes(region.id);
              const hasTranslation = region.translated_text.trim().length > 0;
              const hasNonZeroRot = Math.abs(box.rotation) >= 0.05;

              const borderClass = isActive
                ? 'border-[#3B82F6] bg-[#3B82F6]/15'
                : isMultiSelected
                  ? 'border-[#F59E0B] bg-[#F59E0B]/15'
                  : hasTranslation
                    ? 'border-[#22C55E]/80 bg-[#22C55E]/10'
                    : region.origin === 'ai'
                      ? 'border-[#06B6D4]/80 bg-[#06B6D4]/10'
                      : 'border-[#A855F7]/80 bg-[#A855F7]/10';

              return (
                <div
                  key={region.id}
                  onPointerDown={(e) => handleRegionPointerDown(e, region)}
                  style={{
                    left: `${box.x}px`,
                    top: `${box.y}px`,
                    width: `${box.width}px`,
                    height: `${box.height}px`,
                    borderWidth: `${Math.max(1, 2 * invScale)}px`,
                    boxShadow: isActive ? `0 0 0 ${Math.max(1, invScale)}px #3B82F6` : undefined,
                    transform: hasNonZeroRot ? `rotate(${box.rotation}deg)` : undefined,
                    transformOrigin: 'center center',
                    cursor: isPanModeActive ? 'grab' : tool === 'select' ? 'move' : 'crosshair',
                    pointerEvents: isPanModeActive || tool === 'draw' ? 'none' : 'auto',
                  }}
                  className={`absolute z-[2] ${
                    isInteractingThis ? 'transition-none' : 'transition-colors'
                  } ${borderClass}`}
                >
                  <div
                    style={{
                      bottom: '100%',
                      marginBottom: `${4 * invScale}px`,
                      transform: `scale(${invScale})`,
                      transformOrigin: 'left bottom',
                    }}
                    className="pointer-events-none absolute left-0 flex items-center gap-1 whitespace-nowrap rounded border border-[#222A36] bg-[#0B0D11]/90 px-1.5 py-0.5 font-mono-tabular text-[10px] font-semibold text-[#E6EDF3]"
                  >
                    <span className="text-[#60A5FA]">#{region.reading_order}</span>
                    <span className="text-[#9AA5B4]">
                      {TEXT_REGION_CLASS_LABELS[region.region_class] ?? region.region_class}
                    </span>
                    {hasNonZeroRot ? (
                      <span className="text-[#FDE68A]">{box.rotation}°</span>
                    ) : null}
                    {region.detection_confidence !== null ? (
                      <span className="text-[#34D399]">
                        {Math.round(region.detection_confidence * 100)}%
                      </span>
                    ) : null}
                  </div>

                  {isActive && tool === 'select' && !isPanModeActive ? (
                    <>
                      {/* Center rotation stem & circular drag handle */}
                      <div
                        style={{
                          bottom: '100%',
                          height: `${24 * invScale}px`,
                          width: `${Math.max(1, invScale)}px`,
                        }}
                        className="pointer-events-none absolute left-1/2 -translate-x-1/2 bg-[#3B82F6]"
                      />
                      <button
                        type="button"
                        onPointerDown={(e) => handleRotatePointerDown(e, region)}
                        title="Drag to rotate OCR region (hold Shift to snap 15°)"
                        aria-label="Rotate OCR region"
                        style={{
                          bottom: '100%',
                          marginBottom: `${22 * invScale}px`,
                          width: `${16 * invScale}px`,
                          height: `${16 * invScale}px`,
                          borderWidth: `${Math.max(1, invScale)}px`,
                        }}
                        className="absolute left-1/2 flex -translate-x-1/2 cursor-grab items-center justify-center rounded-full border border-[#0B0D11] bg-[#3B82F6] text-white shadow hover:bg-[#2563EB] active:cursor-grabbing"
                      >
                        <RotateCw
                          style={{
                            width: `${10 * invScale}px`,
                            height: `${10 * invScale}px`,
                          }}
                        />
                      </button>

                      {isInteractingThis && interaction?.mode === 'rotate' ? (
                        <div
                          style={{
                            bottom: '100%',
                            marginBottom: `${44 * invScale}px`,
                            transform: `translateX(-50%) scale(${invScale})`,
                            transformOrigin: 'center bottom',
                          }}
                          className="pointer-events-none absolute left-1/2 whitespace-nowrap rounded border border-[#3B82F6]/60 bg-[#0B0D11]/95 px-2 py-0.5 font-mono-tabular text-[11px] font-semibold text-[#93C5FD]"
                        >
                          {box.rotation}°
                        </div>
                      ) : null}

                      {handlePositions.map((hp) => (
                        <button
                          key={hp.handle}
                          type="button"
                          onPointerDown={(e) => handleResizePointerDown(e, region, hp.handle)}
                          style={{
                            ...hp.style,
                            width: `${handleSizePx}px`,
                            height: `${handleSizePx}px`,
                            borderWidth: `${Math.max(1, invScale)}px`,
                            cursor: hp.cursor,
                          }}
                          aria-label={`Resize ${hp.handle}`}
                          className="absolute rounded-sm border border-[#0B0D11] bg-[#3B82F6]"
                        />
                      ))}
                    </>
                  ) : null}
                </div>
              );
            })}

            {interaction?.mode === 'draw' ? (
              <div
                style={{
                  left: `${interaction.currentBox.x}px`,
                  top: `${interaction.currentBox.y}px`,
                  width: `${interaction.currentBox.width}px`,
                  height: `${interaction.currentBox.height}px`,
                  borderWidth: `${Math.max(1, 2 * invScale)}px`,
                }}
                className="pointer-events-none absolute z-[3] border-dashed border-[#3B82F6] bg-[#3B82F6]/20"
              />
            ) : null}
        </div>
      </div>
    </div>
  );
}
