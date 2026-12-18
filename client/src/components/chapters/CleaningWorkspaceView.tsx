import {
  AlertTriangle,
  ArrowRight,
  Brush,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Columns2,
  Download,
  Eraser,
  Eye,
  EyeOff,
  Hand,
  Image as ImageIcon,
  Layers,
  Loader2,
  Maximize2,
  Minus,
  MousePointer,
  PanelRight,
  Redo2,
  RefreshCw,
  RotateCcw,
  Save,
  ScanSearch,
  Settings,
  Slash,
  Sparkles,
  Trash2,
  Undo2,
  Upload,
  Wand2,
  X,
  XCircle,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import {
  DEFAULT_CLEANING_CLASS_SELECTION,
  type CleaningBatchDetectionRecord,
  type CleaningBatchDetectionScope,
  type CleaningDetectionRecord,
  type CleaningInpaintStrategy,
  type CleaningJobRecord,
  type CleaningRuntimeOverview,
  type CleaningSegmentationClassSelection,
  type PageCleaningState,
  type PageCleanVersionRecord,
} from '../../../../shared/types/phase7a.ts';
import type { PageDetail } from '../../../../shared/types/project.ts';
import {
  hasApprovedCleanVersion,
  hasAvailableCleanVersion,
  resolveActiveCleanVersionId,
  resolveAdaptiveCleaningViewMode,
  resolveInspectedCleanVersion,
  resolveOptimisticCleaningViewModeFromStatus,
  type CleaningPreviewMode,
} from '../../../../shared/utils/cleaningStateHelpers.ts';
import {
  resolveCleaningViewportPointerAction,
  shouldPerformInitialViewportFit,
  supportsBrushCursorOverlay,
  type CleaningMaskTool,
} from '../../../../shared/utils/cleaningToolState.ts';
import {
  createMaskHistory,
  pushMaskHistory,
  redoMaskHistory,
  screenToImagePoint,
  undoMaskHistory,
  type MaskHistoryState,
} from '../../../../shared/utils/maskCoordinates.ts';
import {
  applySelectionToManualDelta,
  compositeCleaningMask,
  computeMagicWandSelection,
  hasManualDeltaEdits,
  normalizeManualDeltaValue,
  rasterizeStraightLineSegment,
  unionBinaryMasks,
} from '../../../../shared/utils/maskTools.ts';
import {
  hexToRgbaString,
  MASK_OVERLAY_COLOR_PRESETS,
  normalizeMaskOverlayColor,
  paintMaskOverlayPixels,
  readCachedMaskOverlayColor,
  writeCachedMaskOverlayColor,
} from '../../../../shared/utils/maskVisualization.ts';
import {
  computeCursorCenteredWheelZoom,
  shouldPromotePointerToPan,
} from '../../../../shared/utils/viewportInteractions.ts';
import { useAutoDismissNotice } from '../../hooks/useAutoDismissNotice.ts';
import { dataService } from '../../services/httpDataService.ts';
import {
  InlineBuiltInOptionCard,
  InlineModelOptionCard,
} from '../system/InlineModelSelector.tsx';
import {
  getModelDisplayName,
  toModelCardItemFromCleaning,
} from '../system/modelPresentation.ts';
import { Button } from '../ui/Button.tsx';
import { ColorPicker } from '../ui/ColorPicker.tsx';
import { ConfirmDialog } from '../ui/ConfirmDialog.tsx';
import { NoticeBanner } from '../ui/NoticeBanner.tsx';
import { PageNavigator } from '../ui/PageNavigator.tsx';
import { BatchDetectionModal } from './BatchDetectionModal.tsx';
import {
  ToolbarDivider,
  ToolbarIconButton,
  ToolbarSegmentedControl,
  WorkspaceEmptyState,
  WorkspacePanelTabs,
  WorkspaceStatusBar,
  WorkspaceToolbar,
  type WorkspaceSaveStatus,
} from './workspace/ChapterWorkspacePrimitives.tsx';

interface CleaningWorkspaceViewProps {
  projectId: string;
  chapterId: string;
  pages: PageDetail[];
  selectedPage: PageDetail | null;
  onSelectPage: (pageId: string) => void;
  onSaveStatusChange?: (status: WorkspaceSaveStatus | null) => void;
  onOpenExternalImport: () => void;
  onOpenSettings?: () => void;
  onOpenImageEditor?: () => void;
  onCleaningStateChanged: () => Promise<void> | void;
}

type CleaningViewMode = CleaningPreviewMode;
type MaskBrushTool = CleaningMaskTool;
type DetectionInteractionTool = 'select' | 'pan';

const ACTIVE_JOB_STATUSES = new Set(['pending', 'detecting', 'generating_mask', 'inpainting']);
const ACTIVE_BATCH_STATUSES = new Set(['queued', 'running']);

function formatCleaningStatusSuffix(status: string | undefined): string | null {
  switch (status) {
    case 'clean_approved':
      return 'Approved';
    case 'clean_available':
      return 'Clean';
    case 'mask_available':
      return 'Mask';
    case 'detection_available':
      return 'Detected';
    case 'inpainting_in_progress':
      return 'Inpainting';
    default:
      return null;
  }
}

export function CleaningWorkspaceView({
  projectId,
  chapterId,
  pages,
  selectedPage,
  onSelectPage,
  onSaveStatusChange,
  onOpenExternalImport,
  onOpenSettings,
  onOpenImageEditor,
  onCleaningStateChanged,
}: CleaningWorkspaceViewProps) {
  const [inspectorOpen, setInspectorOpen] = useState(true);
  const [runtimeOverview, setRuntimeOverview] = useState<CleaningRuntimeOverview | null>(null);
  const [cleaningState, setCleaningState] = useState<PageCleaningState | null>(null);
  const [loadingState, setLoadingState] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice, clearNotice] = useAutoDismissNotice();

  // View & comparison state — starts adapted to the selected page's available content
  const [viewMode, setViewMode] = useState<CleaningViewMode>(() =>
    resolveOptimisticCleaningViewModeFromStatus(selectedPage?.cleaning_summary?.status)
  );
  const [previewVersionId, setPreviewVersionId] = useState<string | null>(null);
  const pageLoadSeqRef = useRef(0);
  const [busyModelId, setBusyModelId] = useState<string | null>(null);
  const [segmentSectionOpen, setSegmentSectionOpen] = useState(true);
  const [inpaintingSectionOpen, setInpaintingSectionOpen] = useState(true);
  const [detectorPickerOpen, setDetectorPickerOpen] = useState<boolean | null>(null);
  const [inpainterPickerOpen, setInpainterPickerOpen] = useState<boolean | null>(null);
  const [selectedStrategy, setSelectedStrategy] =
    useState<CleaningInpaintStrategy>('lama_manga_onnx');
  const [mergeNearbyPx, setMergeNearbyPx] = useState(6);
  const [enabledClasses, setEnabledClasses] = useState<CleaningSegmentationClassSelection>({
    ...DEFAULT_CLEANING_CLASS_SELECTION,
  });
  const [rebuildingMask, setRebuildingMask] = useState(false);
  const expansionDebounceRef = useRef<number | null>(null);

  // Single-pane viewport transform
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const displayCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const [zoom, setZoom] = useState(0.5);
  const [pan, setPan] = useState({ x: 32, y: 24 });

  // Synchronized Side-by-Side Comparison viewport transform
  const compareLeftPaneRef = useRef<HTMLDivElement | null>(null);
  const compareRightPaneRef = useRef<HTMLDivElement | null>(null);
  const [compareZoom, setCompareZoom] = useState(0.45);
  const [comparePan, setComparePan] = useState({ x: 16, y: 16 });
  const comparePanRef = useRef<{
    active: boolean;
    lastClientX: number;
    lastClientY: number;
  }>({ active: false, lastClientX: 0, lastClientY: 0 });

  const [origImage, setOrigImage] = useState<HTMLImageElement | null>(null);
  const [cleanImage, setCleanImage] = useState<HTMLImageElement | null>(null);
  const [imageDims, setImageDims] = useState<{ width: number; height: number }>({
    width: 0,
    height: 0,
  });
  const [cleanImageDims, setCleanImageDims] = useState<{ width: number; height: number }>({
    width: 0,
    height: 0,
  });

  // 4-Component Mask Buffers (exact original resolution, zero antialiasing drift):
  //   - baseModelDataRef: expanded model mask (0 or 255)
  //   - manualDeltaDataRef: user manual edits (0 = neutral, 128 = erase, 255 = add)
  //   - effectiveMaskDataRef: deterministic composite (0 or 255)
  const maskCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const baseModelDataRef = useRef<Uint8Array | null>(null);
  const manualDeltaDataRef = useRef<Uint8Array | null>(null);
  const effectiveMaskDataRef = useRef<Uint8Array | null>(null);
  const origRgbaRef = useRef<Uint8ClampedArray | null>(null);
  const selectionCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const wandSelectionMaskRef = useRef<Uint8Array | null>(null);
  const wandSeedsRef = useRef<Array<{ x: number; y: number }>>([]);

  const [maskVersionTick, setMaskVersionTick] = useState(0);
  const [maskDirty, setMaskDirty] = useState(false);
  const [savingMask, setSavingMask] = useState(false);
  const [showMaskOverlay, setShowMaskOverlay] = useState(true);
  const [maskHistory, setMaskHistory] = useState<MaskHistoryState<Uint8Array | null>>(() =>
    createMaskHistory<Uint8Array | null>(null, 30)
  );
  const [brushTool, setBrushTool] = useState<MaskBrushTool>('pan');
  const [detectionTool, setDetectionTool] = useState<DetectionInteractionTool>('select');
  const [isSpacePanning, setIsSpacePanning] = useState(false);
  const [isActivelyPanning, setIsActivelyPanning] = useState(false);
  const [inspectedDetectionId, setInspectedDetectionId] = useState<string | null>(null);
  const [approveAdvanceTarget, setApproveAdvanceTarget] = useState<{
    pageId: string;
    pageNumber: number;
  } | null>(null);
  const [brushSize, setBrushSize] = useState(44);
  const [maskOpacity, setMaskOpacity] = useState(0.55);
  const [maskOverlayColor, setMaskOverlayColor] = useState<string>(readCachedMaskOverlayColor);
  const maskOverlayColorRef = useRef<string>(maskOverlayColor);
  maskOverlayColorRef.current = maskOverlayColor;
  const maskColorPersistTimerRef = useRef<number | null>(null);
  const pendingMaskColorPersistRef = useRef<string | null>(null);
  const [maskExpansionPx, setMaskExpansionPx] = useState(8);
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);

  // Straight-line live preview state (image coordinates)
  const [linePreview, setLinePreview] = useState<{
    x0: number;
    y0: number;
    x1: number;
    y1: number;
    mode: 'add' | 'erase';
  } | null>(null);

  // Magic Wand settings & live preview count
  const [wandTolerance, setWandTolerance] = useState(32);
  const [wandContiguous, setWandContiguous] = useState(true);
  const [wandExpandPx, setWandExpandPx] = useState(2);
  const [wandSelectionMode, setWandSelectionMode] = useState<'replace' | 'add'>('replace');
  const [wandSelectionCount, setWandSelectionCount] = useState(0);
  const [wandSelectionTick, setWandSelectionTick] = useState(0);

  // Batch Detection & Segmentation state
  const [batchModalOpen, setBatchModalOpen] = useState(false);
  const [batchJob, setBatchJob] = useState<CleaningBatchDetectionRecord | null>(null);
  const [startingBatch, setStartingBatch] = useState(false);
  const [cancellingBatch, setCancellingBatch] = useState(false);

  // Real-size circular brush cursor hover state (purely visual, never written to mask)
  const [brushHover, setBrushHover] = useState<{
    viewportX: number;
    viewportY: number;
    insideImage: boolean;
    isPanning: boolean;
  } | null>(null);

  // Live transform & mode refs for non-passive native DOM wheel listeners
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  const panRef = useRef(pan);
  panRef.current = pan;
  const compareZoomRef = useRef(compareZoom);
  compareZoomRef.current = compareZoom;
  const comparePanStateRef = useRef(comparePan);
  comparePanStateRef.current = comparePan;
  const imageDimsRef = useRef(imageDims);
  imageDimsRef.current = imageDims;
  const viewModeRef = useRef(viewMode);
  viewModeRef.current = viewMode;
  const brushToolRef = useRef(brushTool);
  brushToolRef.current = brushTool;
  const maskDirtyRef = useRef(maskDirty);
  maskDirtyRef.current = maskDirty;

  // Pointer interaction refs (supports pan, freehand brush, straight line, and 5px drag-threshold pan over detections)
  const interactionRef = useRef<{
    mode: 'none' | 'pan' | 'brush' | 'line' | 'pending_detection_click';
    startClientX: number;
    startClientY: number;
    lastClientX: number;
    lastClientY: number;
    startImgX: number;
    startImgY: number;
    lastImgX: number;
    lastImgY: number;
    lineMode: 'add' | 'erase';
    paintedAny: boolean;
    pendingDetection: CleaningDetectionRecord | null;
  }>({
    mode: 'none',
    startClientX: 0,
    startClientY: 0,
    lastClientX: 0,
    lastClientY: 0,
    startImgX: 0,
    startImgY: 0,
    lastImgX: 0,
    lastImgY: 0,
    lineMode: 'add',
    paintedAny: false,
    pendingDetection: null,
  });

  // Job execution & logs
  const [startingJob, setStartingJob] = useState(false);
  const [logsExpanded, setLogsExpanded] = useState(false);
  const [busyVersionId, setBusyVersionId] = useState<string | null>(null);

  // Desktop workspace layout state (inspector tab & resizable width)
  const [inspectorTab, setInspectorTab] = useState<'pipeline' | 'versions'>('pipeline');
  const [inspectorWidth, setInspectorWidth] = useState<number>(340);
  const [resizingInspector, setResizingInspector] = useState(false);
  const initialSingleFitAssetRef = useRef<string | null>(null);
  const initialCompareFitAssetRef = useRef<string | null>(null);

  useEffect(() => {
    if (!resizingInspector) return;
    const handlePointerMove = (event: PointerEvent) => {
      const next = Math.min(460, Math.max(280, window.innerWidth - event.clientX - 16));
      setInspectorWidth(next);
    };
    const handlePointerUp = () => setResizingInspector(false);
    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
    };
  }, [resizingInspector]);

  const loadRuntime = useCallback(async () => {
    try {
      const overview = await dataService.phase7a.getRuntimeOverview();
      setRuntimeOverview(overview);
      setMaskExpansionPx(
        Math.max(0, Math.min(15, overview.config.maskExpansionPx ?? 8))
      );
      setMergeNearbyPx(overview.config.mergeNearbyPx ?? 6);
      setSelectedStrategy(overview.config.inpaintStrategy ?? 'lama_manga_onnx');
      setEnabledClasses({
        ...DEFAULT_CLEANING_CLASS_SELECTION,
        ...(overview.config.enabledClasses ?? {}),
      });
    } catch {
      // Non-blocking
    }
  }, []);

  const refreshRuntimeModels = useCallback(async () => {
    try {
      const overview = await dataService.phase7a.getRuntimeOverview();
      setRuntimeOverview(overview);
    } catch {
      // Non-blocking
    }
  }, []);

  useEffect(() => {
    void loadRuntime();
  }, [loadRuntime]);

  const hasActiveModelDownload = useMemo(
    () =>
      Boolean(
        runtimeOverview?.models.some(
          (m) =>
            m.downloadState.status === 'downloading' ||
            m.downloadState.status === 'verifying'
        )
      ),
    [runtimeOverview]
  );

  useEffect(() => {
    if (!hasActiveModelDownload) return;
    const timer = window.setInterval(() => {
      void refreshRuntimeModels();
    }, 800);
    return () => window.clearInterval(timer);
  }, [hasActiveModelDownload, refreshRuntimeModels]);

  useEffect(() => {
    return () => {
      if (expansionDebounceRef.current !== null) {
        window.clearTimeout(expansionDebounceRef.current);
      }
    };
  }, []);

  const loadPageState = useCallback(
    async (
      pageId: string,
      preferredJobId?: string | null,
      options?: { adaptViewMode?: boolean }
    ) => {
      const requestSeq = ++pageLoadSeqRef.current;
      setLoadingState(true);
      setError(null);
      try {
        const state = await dataService.phase7a.getPageCleaningState(projectId, chapterId, pageId);
        if (requestSeq !== pageLoadSeqRef.current) {
          return;
        }
        const nextPreviewId = resolveActiveCleanVersionId(state.clean_versions, preferredJobId);
        setCleaningState(state);
        setPreviewVersionId(nextPreviewId);

        if (options?.adaptViewMode) {
          const adaptiveMode = resolveAdaptiveCleaningViewMode(state, preferredJobId);
          setViewMode(adaptiveMode);
          if (adaptiveMode === 'mask_overlay') {
            setShowMaskOverlay(true);
          }
        } else {
          const currentMode = viewModeRef.current;
          const missingCleanForCurrentMode =
            ((currentMode === 'side_by_side' || currentMode === 'inpaint_preview') &&
              !nextPreviewId) ||
            (currentMode === 'approved_clean' && !hasApprovedCleanVersion(state));
          if (missingCleanForCurrentMode) {
            const fallbackMode = resolveAdaptiveCleaningViewMode(state, preferredJobId);
            setViewMode(fallbackMode);
            if (fallbackMode === 'mask_overlay') {
              setShowMaskOverlay(true);
            }
          }
        }
      } catch (err) {
        if (requestSeq !== pageLoadSeqRef.current) {
          return;
        }
        setError(err instanceof Error ? err.message : 'Failed to load page cleaning state.');
      } finally {
        if (requestSeq === pageLoadSeqRef.current) {
          setLoadingState(false);
        }
      }
    },
    [projectId, chapterId]
  );

  useEffect(() => {
    if (selectedPage) {
      setNotice(null);
      setApproveAdvanceTarget(null);
      setPreviewVersionId(null);
      setCleanImage(null);
      setCleanImageDims({ width: 0, height: 0 });
      setMaskDirty(false);
      setLinePreview(null);
      wandSelectionMaskRef.current = null;
      wandSeedsRef.current = [];
      setWandSelectionCount(0);
      setWandSelectionTick((t) => t + 1);
      // Optimistically match the destination page's summary while loading its full saved state
      const optimisticMode = resolveOptimisticCleaningViewModeFromStatus(
        selectedPage.cleaning_summary?.status
      );
      setViewMode(optimisticMode);
      if (optimisticMode === 'mask_overlay') {
        setShowMaskOverlay(true);
      }
      void loadPageState(selectedPage.id, null, { adaptViewMode: true });
    } else {
      pageLoadSeqRef.current += 1;
      setCleaningState(null);
      setPreviewVersionId(null);
      setViewMode('original');
    }
  }, [selectedPage?.id, loadPageState]);

  // Reconnect to any in-progress batch detection for this chapter (never auto-starts one)
  useEffect(() => {
    let active = true;
    void dataService.phase7a
      .getLatestBatchDetection(projectId, chapterId)
      .then((latest) => {
        if (!active) return;
        if (latest && ACTIVE_BATCH_STATUSES.has(latest.status)) {
          setBatchJob(latest);
        }
      })
      .catch(() => {
        // Non-blocking
      });
    return () => {
      active = false;
    };
  }, [projectId, chapterId]);

  // Poll active batch detection job until completion/cancellation
  useEffect(() => {
    if (!batchJob || !ACTIVE_BATCH_STATUSES.has(batchJob.status)) return;
    let active = true;
    const timer = window.setInterval(() => {
      void dataService.phase7a
        .getBatchDetection(batchJob.id)
        .then(async (updated) => {
          if (!active) return;
          setBatchJob(updated);
          if (!ACTIVE_BATCH_STATUSES.has(updated.status)) {
            if (selectedPage) {
              await loadPageState(selectedPage.id);
            }
            await onCleaningStateChanged();
            setNotice(
              updated.status === 'cancelled'
                ? `Batch detection cancelled (${updated.completed_pages} page(s) completed and preserved).`
                : updated.failed_pages > 0
                  ? `Batch detection finished with ${updated.completed_pages} completed and ${updated.failed_pages} failed page(s).`
                  : `Batch detection completed for ${updated.completed_pages} page(s).`
            );
          }
        })
        .catch(() => {
          // Transient poll failure
        });
    }, 900);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [batchJob?.id, batchJob?.status, selectedPage?.id, loadPageState, onCleaningStateChanged]);

  const latestJob: CleaningJobRecord | null = cleaningState?.jobs[0] ?? null;
  const hasRunningJob = Boolean(latestJob && ACTIVE_JOB_STATUSES.has(latestJob.status));

  // Poll active cleaning job until completion/failure/cancellation
  useEffect(() => {
    if (!selectedPage || !latestJob || !ACTIVE_JOB_STATUSES.has(latestJob.status)) return;
    let active = true;
    const timer = window.setInterval(() => {
      void dataService.phase7a
        .getCleaningJob(projectId, chapterId, selectedPage.id, latestJob.id)
        .then(async (updatedJob) => {
          if (!active) return;
          setCleaningState((prev) => {
            if (!prev) return prev;
            const nextJobs = prev.jobs.map((j) => (j.id === updatedJob.id ? updatedJob : j));
            return { ...prev, jobs: nextJobs };
          });
          if (!ACTIVE_JOB_STATUSES.has(updatedJob.status)) {
            const refreshedState = await dataService.phase7a
              .getPageCleaningState(projectId, chapterId, selectedPage.id)
              .catch(() => null);
            if (refreshedState && active) {
              setCleaningState(refreshedState);
              setPreviewVersionId(
                resolveActiveCleanVersionId(
                  refreshedState.clean_versions,
                  updatedJob.status === 'completed' ? updatedJob.id : null
                )
              );
            } else {
              await loadPageState(
                selectedPage.id,
                updatedJob.status === 'completed' ? updatedJob.id : null
              );
            }
            await onCleaningStateChanged();
            if (updatedJob.status === 'detection_review') {
              const bubbleCount = refreshedState?.summary.bubble_detections_count ?? 0;
              const bubbleSuffix =
                bubbleCount > 0
                  ? ` ${bubbleCount} speech bubble${bubbleCount === 1 ? '' : 's'} automatically added to page regions.`
                  : '';
              if (refreshedState?.active_mask) {
                setShowMaskOverlay(true);
                setViewMode('mask_overlay');
                const segCount = refreshedState.summary.segmentation_masks_count ?? 0;
                setNotice(
                  segCount > 0
                    ? `Instance segmentation finished (${segCount} contour mask(s)).${bubbleSuffix} Mask overlay is active — adjust class toggles, expansion (0–15 px), or refine with brush.`
                    : `Detection finished and initial mask overlay is ready.${bubbleSuffix} Adjust class toggles, expansion, or inspect individual boxes before inpainting.`
                );
              } else {
                setViewMode('detections');
                setNotice(
                  `Text & bubble detection finished.${bubbleSuffix} Toggle classes or boxes, then generate a mask.`
                );
              }
            } else if (updatedJob.status === 'mask_review') {
              setShowMaskOverlay(true);
              setViewMode('mask_overlay');
              setNotice(
                'Cleaning mask updated and visible on canvas. Adjust class toggles, expansion (0–15 px), refine with the brush, or run inpainting.'
              );
            } else if (updatedJob.status === 'completed') {
              setApproveAdvanceTarget(null);
              setViewMode('side_by_side');
              setNotice(
                'Inpainting finished. Inspect Original vs Clean side by side and approve or reject the generated Clean Version.'
              );
            }
          }
        })
        .catch(() => {
          // Transient poll failure
        });
    }, 900);

    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [projectId, chapterId, selectedPage?.id, latestJob?.id, latestJob?.status, loadPageState, onCleaningStateChanged]);

  // Resolve active clean version to show in preview/compare (never returns rejected versions)
  const approvedVersion = useMemo(
    () =>
      cleaningState?.clean_versions.find((v) => v.is_approved && v.status === 'approved') ?? null,
    [cleaningState]
  );

  const inspectedCleanVersion: PageCleanVersionRecord | null = useMemo(() => {
    if (!cleaningState) return null;
    return resolveInspectedCleanVersion(cleaningState.clean_versions, viewMode, previewVersionId);
  }, [cleaningState, viewMode, previewVersionId]);

  // Fit single-pane viewport helper (returns true only when viewport had valid dimensions)
  const fitToScreen = useCallback((w: number, h: number): boolean => {
    const vp = viewportRef.current;
    if (!vp || w <= 0 || h <= 0) return false;
    const rect = vp.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return false;
    const pad = 40;
    const scaleX = Math.max(0.05, (rect.width - pad) / w);
    const scaleY = Math.max(0.05, (rect.height - pad) / h);
    const nextZoom = Math.min(1, Math.min(scaleX, scaleY));
    const nextX = Math.round((rect.width - w * nextZoom) / 2);
    const nextY = Math.round((rect.height - h * nextZoom) / 2);
    zoomRef.current = nextZoom;
    panRef.current = { x: nextX, y: nextY };
    setZoom(nextZoom);
    setPan({ x: nextX, y: nextY });
    return true;
  }, []);

  // Fit Side-by-Side comparison panes synchronously (returns true only when pane had valid dimensions)
  const fitCompareToScreen = useCallback(
    (w: number, h: number, mode: 'contain' | 'fit_width' = 'contain'): boolean => {
      const pane = compareLeftPaneRef.current;
      if (!pane || w <= 0 || h <= 0) return false;
      const rect = pane.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return false;
      const pad = 24;
      const scaleX = Math.max(0.05, (rect.width - pad) / w);
      const scaleY = Math.max(0.05, (rect.height - pad) / h);
      const nextZoom =
        mode === 'fit_width' ? Math.min(2, scaleX) : Math.min(1, Math.min(scaleX, scaleY));
      const nextX = Math.round((rect.width - w * nextZoom) / 2);
      const nextY =
        mode === 'fit_width' ? 12 : Math.max(12, Math.round((rect.height - h * nextZoom) / 2));
      compareZoomRef.current = nextZoom;
      comparePanStateRef.current = { x: nextX, y: nextY };
      setCompareZoom(nextZoom);
      setComparePan({ x: nextX, y: nextY });
      return true;
    },
    []
  );

  // Render tinted mask overlay onto the visible mask canvas directly from effective Uint8Array
  // Strictly visual: never modifies baseModelDataRef, manualDeltaDataRef, or effectiveMaskDataRef.
  const renderMaskOverlayToCanvas = useCallback((targetCanvas?: HTMLCanvasElement | null) => {
    const dst = targetCanvas ?? displayCanvasRef.current;
    const eff = effectiveMaskDataRef.current;
    const w = imageDimsRef.current.width;
    const h = imageDimsRef.current.height;
    if (!dst || !eff || w <= 0 || h <= 0 || eff.length !== w * h) return;
    if (dst.width !== w || dst.height !== h) {
      dst.width = w;
      dst.height = h;
    }
    const dctx = dst.getContext('2d');
    if (!dctx) return;

    const outData = dctx.createImageData(w, h);
    paintMaskOverlayPixels(eff, w, h, maskOverlayColorRef.current, outData.data);
    dctx.putImageData(outData, 0, 0);
  }, []);

  // Load persisted mask overlay visualization color from application settings on mount
  useEffect(() => {
    let cancelled = false;
    void dataService.settings
      .get()
      .then((payload) => {
        if (cancelled) return;
        const persisted = normalizeMaskOverlayColor(payload.settings.cleaning_mask_color);
        if (persisted !== maskOverlayColorRef.current) {
          maskOverlayColorRef.current = persisted;
          setMaskOverlayColor(persisted);
          writeCachedMaskOverlayColor(persisted);
          renderMaskOverlayToCanvas();
        }
      })
      .catch(() => {
        // Fallback to cached local preference
      });
    return () => {
      cancelled = true;
    };
  }, [renderMaskOverlayToCanvas]);

  // Flush any debounced mask color save on unmount so preference persists across views
  useEffect(() => {
    return () => {
      if (maskColorPersistTimerRef.current !== null) {
        window.clearTimeout(maskColorPersistTimerRef.current);
        maskColorPersistTimerRef.current = null;
      }
      if (pendingMaskColorPersistRef.current) {
        const toPersist = pendingMaskColorPersistRef.current;
        pendingMaskColorPersistRef.current = null;
        void dataService.settings.update({ cleaning_mask_color: toPersist }).catch(() => {});
      }
    };
  }, []);

  const handleChangeMaskOverlayColor = useCallback(
    (nextHex: string) => {
      const normalized = normalizeMaskOverlayColor(nextHex);
      maskOverlayColorRef.current = normalized;
      setMaskOverlayColor(normalized);
      writeCachedMaskOverlayColor(normalized);
      renderMaskOverlayToCanvas();

      pendingMaskColorPersistRef.current = normalized;
      if (maskColorPersistTimerRef.current !== null) {
        window.clearTimeout(maskColorPersistTimerRef.current);
      }
      maskColorPersistTimerRef.current = window.setTimeout(() => {
        maskColorPersistTimerRef.current = null;
        const latest = pendingMaskColorPersistRef.current;
        pendingMaskColorPersistRef.current = null;
        if (!latest) return;
        void dataService.settings.update({ cleaning_mask_color: latest }).catch(() => {});
      }, 250);
    },
    [renderMaskOverlayToCanvas]
  );

  // Immediately repaint mask overlay whenever visualization color changes
  useEffect(() => {
    if (viewMode === 'mask_overlay' && showMaskOverlay) {
      renderMaskOverlayToCanvas();
    }
  }, [maskOverlayColor, viewMode, showMaskOverlay, renderMaskOverlayToCanvas]);

  // Render crisp cyan Magic Wand selection preview + contour outline (never mutates mask)
  const renderWandSelectionToCanvas = useCallback((targetCanvas?: HTMLCanvasElement | null) => {
    const dst = targetCanvas ?? selectionCanvasRef.current;
    const w = imageDimsRef.current.width;
    const h = imageDimsRef.current.height;
    if (!dst || w <= 0 || h <= 0) return;
    if (dst.width !== w || dst.height !== h) {
      dst.width = w;
      dst.height = h;
    }
    const dctx = dst.getContext('2d');
    if (!dctx) return;

    const sel = wandSelectionMaskRef.current;
    if (!sel || sel.length !== w * h) {
      dctx.clearRect(0, 0, w, h);
      return;
    }

    const outData = dctx.createImageData(w, h);
    const op = outData.data;
    for (let y = 0; y < h; y++) {
      const row = y * w;
      for (let x = 0; x < w; x++) {
        const idx = row + x;
        if (sel[idx] >= 128) {
          const isEdge =
            x === 0 ||
            x === w - 1 ||
            y === 0 ||
            y === h - 1 ||
            sel[idx - 1] < 128 ||
            sel[idx + 1] < 128 ||
            sel[idx - w] < 128 ||
            sel[idx + w] < 128;
          const o = idx * 4;
          if (isEdge) {
            op[o] = 34;
            op[o + 1] = 211;
            op[o + 2] = 238;
            op[o + 3] = 245;
          } else {
            op[o] = 6;
            op[o + 1] = 182;
            op[o + 2] = 212;
            op[o + 3] = 105;
          }
        }
      }
    }
    dctx.putImageData(outData, 0, 0);
  }, []);

  // Re-composite Component 4 (effective mask) from Component 2 (base model) + Component 3 (manual delta)
  const recompositeAndRenderMask = useCallback(() => {
    const w = imageDimsRef.current.width;
    const h = imageDimsRef.current.height;
    if (w <= 0 || h <= 0) return;
    const total = w * h;
    const effective = compositeCleaningMask(
      baseModelDataRef.current,
      manualDeltaDataRef.current,
      total
    );
    effectiveMaskDataRef.current = effective;
    setMaskVersionTick((t) => t + 1);
    renderMaskOverlayToCanvas();
  }, [renderMaskOverlayToCanvas]);

  // Callback ref guarantees newly mounted display <canvas> paints the current mask immediately
  const bindDisplayCanvasRef = useCallback(
    (node: HTMLCanvasElement | null) => {
      displayCanvasRef.current = node;
      if (node) {
        renderMaskOverlayToCanvas(node);
      }
    },
    [renderMaskOverlayToCanvas]
  );

  const bindSelectionCanvasRef = useCallback(
    (node: HTMLCanvasElement | null) => {
      selectionCanvasRef.current = node;
      if (node) {
        renderWandSelectionToCanvas(node);
      }
    },
    [renderWandSelectionToCanvas]
  );

  // Load original page image & cache full-resolution RGBA pixels for Magic Wand
  useEffect(() => {
    const origUrl = dataService.getAssetUrl(selectedPage?.original_asset_id);
    if (!origUrl) {
      setOrigImage(null);
      setImageDims({ width: 0, height: 0 });
      origRgbaRef.current = null;
      baseModelDataRef.current = null;
      manualDeltaDataRef.current = null;
      effectiveMaskDataRef.current = null;
      return;
    }
    let cancelled = false;
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      if (cancelled) return;
      setOrigImage(img);
      const w = img.naturalWidth;
      const h = img.naturalHeight;
      setImageDims({ width: w, height: h });
      imageDimsRef.current = { width: w, height: h };

      // Extract full-resolution original RGBA pixels once for fast Magic Wand flood-fill
      const origCanvas = document.createElement('canvas');
      origCanvas.width = w;
      origCanvas.height = h;
      const octx = origCanvas.getContext('2d', { willReadFrequently: true });
      if (octx) {
        octx.drawImage(img, 0, 0, w, h);
        origRgbaRef.current = octx.getImageData(0, 0, w, h).data;
      }

      // Prepare native-resolution offscreen mask canvas & 4-component typed arrays
      const maskCanvas = document.createElement('canvas');
      maskCanvas.width = w;
      maskCanvas.height = h;
      maskCanvasRef.current = maskCanvas;

      const total = w * h;
      baseModelDataRef.current = new Uint8Array(total);
      manualDeltaDataRef.current = new Uint8Array(total);
      effectiveMaskDataRef.current = new Uint8Array(total);
      wandSelectionMaskRef.current = null;
      wandSeedsRef.current = [];
      setWandSelectionCount(0);
      setMaskHistory(createMaskHistory<Uint8Array | null>(new Uint8Array(total), 30));
      setMaskVersionTick((t) => t + 1);
      const assetKey = selectedPage?.original_asset_id ?? null;
      initialCompareFitAssetRef.current = null;
      if (assetKey && fitToScreen(w, h)) {
        initialSingleFitAssetRef.current = assetKey;
      } else {
        initialSingleFitAssetRef.current = null;
      }
    };
    img.src = origUrl;
    return () => {
      cancelled = true;
    };
  }, [selectedPage?.original_asset_id, fitToScreen]);

  // Perform ONE initial auto-fit for Side-by-Side mode per loaded page; never override user zoom afterwards
  useEffect(() => {
    const assetKey = selectedPage?.original_asset_id ?? null;
    if (
      viewMode !== 'side_by_side' ||
      !assetKey ||
      imageDims.width <= 0 ||
      imageDims.height <= 0 ||
      initialCompareFitAssetRef.current === assetKey
    ) {
      return;
    }
    const raf = window.requestAnimationFrame(() => {
      const isTallStrip = imageDims.height / imageDims.width > 2.4;
      if (
        fitCompareToScreen(
          imageDims.width,
          imageDims.height,
          isTallStrip ? 'fit_width' : 'contain'
        )
      ) {
        initialCompareFitAssetRef.current = assetKey;
      }
    });
    return () => window.cancelAnimationFrame(raf);
  }, [viewMode, selectedPage?.original_asset_id, imageDims.width, imageDims.height, fitCompareToScreen]);

  // Perform ONE deferred initial fit only if the viewport was 0x0 when the page image loaded
  // (e.g., page opened in Side-by-Side and later entered Mask Editor for the first time).
  // Never resets zoom or pan on tool changes, toolbar toggles, sidebar resizes, or window resizes.
  useEffect(() => {
    const assetKey = selectedPage?.original_asset_id ?? null;
    if (!assetKey || imageDims.width <= 0 || imageDims.height <= 0) return;
    const isCompare = viewMode === 'side_by_side';
    const fittedRef = isCompare ? initialCompareFitAssetRef : initialSingleFitAssetRef;
    if (fittedRef.current === assetKey) return;

    const targetEl = isCompare ? compareLeftPaneRef.current : viewportRef.current;
    if (!targetEl || typeof ResizeObserver === 'undefined') return;

    const tryInitialFit = (w: number, h: number): boolean => {
      if (
        !shouldPerformInitialViewportFit({
          fittedAssetKey: fittedRef.current,
          currentAssetKey: assetKey,
          viewportWidth: w,
          viewportHeight: h,
          imageWidth: imageDims.width,
          imageHeight: imageDims.height,
        })
      ) {
        return false;
      }
      const didFit = isCompare
        ? fitCompareToScreen(
            imageDims.width,
            imageDims.height,
            imageDims.height / imageDims.width > 2.4 ? 'fit_width' : 'contain'
          )
        : fitToScreen(imageDims.width, imageDims.height);
      if (didFit) {
        fittedRef.current = assetKey;
      }
      return didFit;
    };

    const initialRect = targetEl.getBoundingClientRect();
    if (tryInitialFit(initialRect.width, initialRect.height)) {
      return;
    }

    let rafId: number | null = null;
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      const nextW = Math.round(entry.contentRect.width);
      const nextH = Math.round(entry.contentRect.height);
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      rafId = window.requestAnimationFrame(() => {
        if (tryInitialFit(nextW, nextH)) {
          observer.disconnect();
        }
      });
    });
    observer.observe(targetEl);
    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      observer.disconnect();
    };
  }, [viewMode, selectedPage?.original_asset_id, imageDims.width, imageDims.height, fitToScreen, fitCompareToScreen]);

  // Cancel any in-flight pointer gesture and clear transient tool overlays without touching zoom/pan
  const cancelActiveViewportInteraction = useCallback(() => {
    interactionRef.current.mode = 'none';
    interactionRef.current.paintedAny = false;
    interactionRef.current.pendingDetection = null;
    setIsActivelyPanning(false);
    setLinePreview(null);
  }, []);

  const selectBrushTool = useCallback(
    (nextTool: MaskBrushTool) => {
      cancelActiveViewportInteraction();
      brushToolRef.current = nextTool;
      setBrushTool(nextTool);
      if (nextTool === 'pan' || nextTool === 'magic_wand') {
        setBrushHover(null);
      }
    },
    [cancelActiveViewportInteraction]
  );

  // Clear custom brush cursor and stale interactions when leaving mask editor or switching tools
  useEffect(() => {
    cancelActiveViewportInteraction();
    if (!supportsBrushCursorOverlay(viewMode, brushTool, false)) {
      setBrushHover(null);
    }
  }, [viewMode, brushTool, cancelActiveViewportInteraction]);

  // Load 4-component active mask layers (expanded model base + manual edit delta) whenever active_mask changes
  useEffect(() => {
    const w = imageDims.width;
    const h = imageDims.height;
    if (w <= 0 || h <= 0) return;
    const total = w * h;
    const activeMask = cleaningState?.active_mask ?? null;

    if (!activeMask) {
      baseModelDataRef.current = new Uint8Array(total);
      manualDeltaDataRef.current = new Uint8Array(total);
      effectiveMaskDataRef.current = new Uint8Array(total);
      setMaskHistory(createMaskHistory<Uint8Array | null>(new Uint8Array(total), 30));
      setMaskDirty(false);
      setMaskVersionTick((t) => t + 1);
      renderMaskOverlayToCanvas();
      return;
    }

    let cancelled = false;

    const loadGrayscaleUrl = (assetId: string | null | undefined): Promise<Uint8Array | null> => {
      const url = dataService.getAssetUrl(assetId);
      if (!url) return Promise.resolve(null);
      return new Promise((resolve) => {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => {
          const tmp = document.createElement('canvas');
          tmp.width = w;
          tmp.height = h;
          const ctx = tmp.getContext('2d', { willReadFrequently: true });
          if (!ctx) {
            resolve(null);
            return;
          }
          ctx.imageSmoothingEnabled = false;
          ctx.fillStyle = '#000000';
          ctx.fillRect(0, 0, w, h);
          ctx.drawImage(img, 0, 0, w, h);
          const rgba = ctx.getImageData(0, 0, w, h).data;
          const gray = new Uint8Array(total);
          for (let i = 0; i < total; i++) {
            gray[i] = rgba[i * 4];
          }
          resolve(gray);
        };
        img.onerror = () => resolve(null);
        img.src = url;
      });
    };

    const baseAssetId =
      activeMask.base_mask_asset_id ??
      (activeMask.source_type === 'provider_generated' ? activeMask.asset_id : null);
    const deltaAssetId = activeMask.manual_delta_asset_id ?? null;

    void Promise.all([
      loadGrayscaleUrl(baseAssetId),
      loadGrayscaleUrl(deltaAssetId),
      loadGrayscaleUrl(activeMask.asset_id),
    ]).then(([baseGray, deltaGray, effectiveGray]) => {
      if (cancelled) return;

      const nextBase = new Uint8Array(total);
      if (baseGray) {
        for (let i = 0; i < total; i++) {
          nextBase[i] = baseGray[i] >= 128 ? 255 : 0;
        }
      }

      const nextDelta = new Uint8Array(total);
      if (deltaGray) {
        for (let i = 0; i < total; i++) {
          nextDelta[i] = normalizeManualDeltaValue(deltaGray[i]);
        }
      } else if (effectiveGray && activeMask.source_type !== 'provider_generated') {
        // Legacy pre-migration manual mask without delta file: preserve as manual delta
        for (let i = 0; i < total; i++) {
          const effOn = effectiveGray[i] >= 128;
          const baseOn = nextBase[i] >= 128;
          if (effOn && !baseOn) nextDelta[i] = 255;
          else if (!effOn && baseOn) nextDelta[i] = 128;
        }
      }

      baseModelDataRef.current = nextBase;
      manualDeltaDataRef.current = nextDelta;
      effectiveMaskDataRef.current = compositeCleaningMask(nextBase, nextDelta, total);
      setMaskHistory(createMaskHistory<Uint8Array | null>(new Uint8Array(nextDelta), 30));
      setMaskDirty(false);
      setShowMaskOverlay(true);
      setMaskVersionTick((t) => t + 1);
      renderMaskOverlayToCanvas();
    });

    return () => {
      cancelled = true;
    };
  }, [
    cleaningState?.active_mask?.id,
    cleaningState?.active_mask?.asset_id,
    cleaningState?.active_mask?.base_mask_asset_id,
    cleaningState?.active_mask?.manual_delta_asset_id,
    imageDims.width,
    imageDims.height,
    renderMaskOverlayToCanvas,
  ]);

  // Load inspected clean image for preview & side-by-side comparison
  useEffect(() => {
    const cleanUrl = dataService.getAssetUrl(inspectedCleanVersion?.asset_id);
    if (!cleanUrl) {
      setCleanImage(null);
      setCleanImageDims({ width: 0, height: 0 });
      return;
    }
    let cancelled = false;
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      if (!cancelled) {
        setCleanImage(img);
        const cw = img.naturalWidth;
        const ch = img.naturalHeight;
        setCleanImageDims({ width: cw, height: ch });
        if (!selectedPage?.original_asset_id && cw > 0 && ch > 0) {
          fitToScreen(cw, ch);
          fitCompareToScreen(cw, ch, ch / cw > 2.4 ? 'fit_width' : 'contain');
        }
      }
    };
    img.src = cleanUrl;
    return () => {
      cancelled = true;
    };
  }, [inspectedCleanVersion?.asset_id, selectedPage?.original_asset_id, fitToScreen, fitCompareToScreen]);

  // Keep visible mask canvas strictly synchronized across mask updates, tool/view switches, and overlay toggles
  useEffect(() => {
    if (viewMode !== 'mask_overlay' || !showMaskOverlay) return;
    renderMaskOverlayToCanvas();
  }, [
    maskVersionTick,
    imageDims.width,
    imageDims.height,
    viewMode,
    showMaskOverlay,
    cleaningState?.active_mask?.asset_id,
    renderMaskOverlayToCanvas,
  ]);

  // Keep visible Magic Wand selection canvas strictly synchronized
  useEffect(() => {
    if (viewMode !== 'mask_overlay') return;
    renderWandSelectionToCanvas();
  }, [wandSelectionTick, viewMode, imageDims.width, imageDims.height, renderWandSelectionToCanvas]);

  // Live recomputation of Magic Wand selection when Tolerance / Contiguous / Expand changes
  const recomputeWandFromSeeds = useCallback(
    (seeds: Array<{ x: number; y: number }>, tol: number, contig: boolean, expand: number) => {
      const rgba = origRgbaRef.current;
      const w = imageDimsRef.current.width;
      const h = imageDimsRef.current.height;
      if (!rgba || w <= 0 || h <= 0 || seeds.length === 0) {
        wandSelectionMaskRef.current = null;
        setWandSelectionCount(0);
        setWandSelectionTick((t) => t + 1);
        return;
      }

      let combined: Uint8Array | null = null;
      for (const seed of seeds) {
        const res = computeMagicWandSelection(rgba, w, h, seed.x, seed.y, {
          tolerance: tol,
          contiguous: contig,
          expandPx: expand,
        });
        combined = combined ? unionBinaryMasks(combined, res.mask) : res.mask;
      }

      let count = 0;
      if (combined) {
        for (let i = 0; i < combined.length; i++) {
          if (combined[i] >= 128) count += 1;
        }
      }
      wandSelectionMaskRef.current = combined;
      setWandSelectionCount(count);
      setWandSelectionTick((t) => t + 1);
      renderWandSelectionToCanvas();
    },
    [renderWandSelectionToCanvas]
  );

  useEffect(() => {
    if (wandSeedsRef.current.length === 0) return;
    recomputeWandFromSeeds(wandSeedsRef.current, wandTolerance, wandContiguous, wandExpandPx);
  }, [wandTolerance, wandContiguous, wandExpandPx, recomputeWandFromSeeds]);

  const handleClearWandSelection = useCallback(() => {
    wandSeedsRef.current = [];
    wandSelectionMaskRef.current = null;
    setWandSelectionCount(0);
    setWandSelectionTick((t) => t + 1);
    renderWandSelectionToCanvas();
  }, [renderWandSelectionToCanvas]);

  const handleApplyWandSelection = useCallback(
    (mode: 'add' | 'subtract') => {
      const sel = wandSelectionMaskRef.current;
      const delta = manualDeltaDataRef.current;
      if (!sel || !delta) return;
      const { modifiedPixels } = applySelectionToManualDelta(delta, sel, mode);
      if (modifiedPixels > 0) {
        if (!showMaskOverlay) setShowMaskOverlay(true);
        recompositeAndRenderMask();
        setMaskHistory((prev) => pushMaskHistory(prev, new Uint8Array(delta)));
        setMaskDirty(true);
      }
      handleClearWandSelection();
    },
    [showMaskOverlay, recompositeAndRenderMask, handleClearWandSelection]
  );

  // Apply Undo / Redo to manual delta & deterministically re-composite effective mask
  const applyMaskUndo = useCallback(() => {
    setMaskHistory((prev) => {
      const next = undoMaskHistory(prev);
      if (next.present && manualDeltaDataRef.current) {
        manualDeltaDataRef.current = new Uint8Array(next.present);
        recompositeAndRenderMask();
        setMaskDirty(true);
      }
      return next;
    });
  }, [recompositeAndRenderMask]);

  const applyMaskRedo = useCallback(() => {
    setMaskHistory((prev) => {
      const next = redoMaskHistory(prev);
      if (next.present && manualDeltaDataRef.current) {
        manualDeltaDataRef.current = new Uint8Array(next.present);
        recompositeAndRenderMask();
        setMaskDirty(true);
      }
      return next;
    });
  }, [recompositeAndRenderMask]);

  // Keyboard shortcuts for Undo/Redo and Esc (clear selection / cancel in-flight line or brush)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (viewMode !== 'mask_overlay') return;
      if (e.key === 'Escape') {
        if (wandSeedsRef.current.length > 0) {
          handleClearWandSelection();
        }
        cancelActiveViewportInteraction();
        return;
      }
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        e.preventDefault();
        applyMaskUndo();
      } else if (mod && (e.key.toLowerCase() === 'y' || (e.key.toLowerCase() === 'z' && e.shiftKey))) {
        e.preventDefault();
        applyMaskRedo();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [viewMode, applyMaskUndo, applyMaskRedo, handleClearWandSelection, cancelActiveViewportInteraction]);

  // Paint stroke helper in exact original image coordinates directly into manualDelta + effectiveMask
  const paintSegment = (x0: number, y0: number, x1: number, y1: number, tool: 'add' | 'erase') => {
    const delta = manualDeltaDataRef.current;
    const eff = effectiveMaskDataRef.current;
    const w = imageDimsRef.current.width;
    const h = imageDimsRef.current.height;
    if (!delta || !eff || w <= 0 || h <= 0) return;

    rasterizeStraightLineSegment(delta, eff, w, h, x0, y0, x1, y1, brushSize, tool);
    setMaskVersionTick((t) => t + 1);
    renderMaskOverlayToCanvas();
  };

  const updateBrushHoverFromClient = (clientX: number, clientY: number, isPanning: boolean) => {
    if (
      !supportsBrushCursorOverlay(viewModeRef.current, brushToolRef.current, isPanning) ||
      imageDimsRef.current.width <= 0 ||
      imageDimsRef.current.height <= 0
    ) {
      return;
    }
    const vp = viewportRef.current;
    if (!vp) return;
    const rect = vp.getBoundingClientRect();
    const localX = clientX - rect.left;
    const localY = clientY - rect.top;
    const activePan = panRef.current;
    const activeZoom = zoomRef.current;
    const dims = imageDimsRef.current;
    const rawX = (localX - activePan.x) / activeZoom;
    const rawY = (localY - activePan.y) / activeZoom;
    const insideImage =
      rawX >= 0 && rawY >= 0 && rawX <= dims.width && rawY <= dims.height;
    setBrushHover({
      viewportX: localX,
      viewportY: localY,
      insideImage,
      isPanning,
    });
  };

  // Spacebar temporary Pan shortcut (works reliably across Detections & Mask Overlay)
  useEffect(() => {
    const isEditableElement = (target: EventTarget | null): boolean => {
      if (!(target instanceof HTMLElement)) return false;
      const tag = target.tagName;
      return (
        tag === 'INPUT' ||
        tag === 'TEXTAREA' ||
        tag === 'SELECT' ||
        target.isContentEditable
      );
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || e.ctrlKey || e.metaKey || e.altKey) return;
      if (isEditableElement(e.target)) return;
      e.preventDefault();
      if (!e.repeat) {
        setIsSpacePanning(true);
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        setIsSpacePanning(false);
      }
    };

    const onWindowBlur = () => {
      setIsSpacePanning(false);
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onWindowBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onWindowBlur);
    };
  }, []);

  // Native NON-PASSIVE wheel listener on single-pane Cleaning Editor viewport.
  // Prevents page scrolling whenever pointer is inside the canvas while zooming
  // smoothly around the cursor. Normal page scroll works outside the viewport.
  useEffect(() => {
    if (viewMode === 'side_by_side') return;
    const vp = viewportRef.current;
    if (!vp) return;

    const handleNativeWheel = (e: WheelEvent) => {
      if ((e.target as HTMLElement | null)?.closest('[data-testid="magic-wand-floating-bar"]')) {
        return;
      }
      e.preventDefault();
      e.stopPropagation();

      const rect = vp.getBoundingClientRect();
      const cursorX = e.clientX - rect.left;
      const cursorY = e.clientY - rect.top;
      const computed = computeCursorCenteredWheelZoom({
        currentZoom: zoomRef.current,
        currentPan: panRef.current,
        cursorX,
        cursorY,
        deltaY: e.deltaY,
        minZoom: 0.08,
        maxZoom: 4,
      });

      zoomRef.current = computed.zoom;
      panRef.current = computed.pan;
      setZoom(computed.zoom);
      setPan(computed.pan);

      const dims = imageDimsRef.current;
      if (supportsBrushCursorOverlay(viewModeRef.current, brushToolRef.current, false)) {
        const insideImage =
          computed.imageX >= 0 &&
          computed.imageY >= 0 &&
          computed.imageX <= dims.width &&
          computed.imageY <= dims.height;
        setBrushHover({
          viewportX: cursorX,
          viewportY: cursorY,
          insideImage,
          isPanning: interactionRef.current.mode === 'pan',
        });
      }
    };

    vp.addEventListener('wheel', handleNativeWheel, { passive: false });
    return () => {
      vp.removeEventListener('wheel', handleNativeWheel);
    };
  }, [viewMode, selectedPage?.id]);

  // Native NON-PASSIVE wheel listeners on Side-by-Side Comparison panes.
  useEffect(() => {
    if (viewMode !== 'side_by_side') return;
    const leftEl = compareLeftPaneRef.current;
    const rightEl = compareRightPaneRef.current;
    if (!leftEl && !rightEl) return;

    const makePaneWheelHandler = (paneEl: HTMLDivElement) => (e: WheelEvent) => {
      e.preventDefault();
      e.stopPropagation();

      const rect = paneEl.getBoundingClientRect();
      const cursorX = e.clientX - rect.left;
      const cursorY = e.clientY - rect.top;
      const computed = computeCursorCenteredWheelZoom({
        currentZoom: compareZoomRef.current,
        currentPan: comparePanStateRef.current,
        cursorX,
        cursorY,
        deltaY: e.deltaY,
        minZoom: 0.08,
        maxZoom: 4,
      });

      compareZoomRef.current = computed.zoom;
      comparePanStateRef.current = computed.pan;
      setCompareZoom(computed.zoom);
      setComparePan(computed.pan);
    };

    const leftHandler = leftEl ? makePaneWheelHandler(leftEl) : null;
    const rightHandler = rightEl ? makePaneWheelHandler(rightEl) : null;

    if (leftEl && leftHandler) {
      leftEl.addEventListener('wheel', leftHandler, { passive: false });
    }
    if (rightEl && rightHandler) {
      rightEl.addEventListener('wheel', rightHandler, { passive: false });
    }

    return () => {
      if (leftEl && leftHandler) {
        leftEl.removeEventListener('wheel', leftHandler);
      }
      if (rightEl && rightHandler) {
        rightEl.removeEventListener('wheel', rightHandler);
      }
    };
  }, [viewMode, selectedPage?.id]);

  const startViewportPan = (e: ReactPointerEvent<HTMLElement>) => {
    const vp = viewportRef.current;
    if (vp) {
      try {
        vp.setPointerCapture(e.pointerId);
      } catch {
        // Ignore if pointer capture is unavailable
      }
    }
    interactionRef.current = {
      mode: 'pan',
      startClientX: e.clientX,
      startClientY: e.clientY,
      lastClientX: e.clientX,
      lastClientY: e.clientY,
      startImgX: 0,
      startImgY: 0,
      lastImgX: 0,
      lastImgY: 0,
      lineMode: 'add',
      paintedAny: false,
      pendingDetection: null,
    };
    setIsActivelyPanning(true);
    setBrushHover((prev) => (prev ? { ...prev, isPanning: true } : null));
  };

  const handleDetectionOverlayPointerDown = (
    e: ReactPointerEvent<HTMLButtonElement>,
    det: CleaningDetectionRecord
  ) => {
    // Middle mouse, Spacebar pan, or explicit Pan tool always pan cleanly without overlay interference
    if (e.button === 1 || isSpacePanning || detectionTool === 'pan') {
      e.preventDefault();
      e.stopPropagation();
      startViewportPan(e);
      return;
    }

    if (e.button !== 0) return;

    // Select mode: allow BOTH clicking (<5px movement -> toggle/inspect detection)
    // AND dragging (>=5px movement -> promote seamlessly to canvas panning over overlays!)
    e.preventDefault();
    e.stopPropagation();
    const vp = viewportRef.current;
    if (vp) {
      try {
        vp.setPointerCapture(e.pointerId);
      } catch {
        // Non-fatal
      }
    }
    interactionRef.current = {
      mode: 'pending_detection_click',
      startClientX: e.clientX,
      startClientY: e.clientY,
      lastClientX: e.clientX,
      lastClientY: e.clientY,
      startImgX: 0,
      startImgY: 0,
      lastImgX: 0,
      lastImgY: 0,
      lineMode: 'add',
      paintedAny: false,
      pendingDetection: det,
    };
  };

  const handleViewportPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    const activeTool = brushToolRef.current;
    const action = resolveCleaningViewportPointerAction({
      viewMode,
      brushTool: activeTool,
      detectionTool,
      button: e.button,
      isSpacePanning,
    });

    if (action === 'ignore') return;

    if (action === 'pan') {
      e.preventDefault();
      startViewportPan(e);
      return;
    }

    const dims = imageDimsRef.current;
    if (dims.width <= 0 || dims.height <= 0) return;
    const vp = viewportRef.current;
    if (!vp) return;
    const rect = vp.getBoundingClientRect();
    const activePan = panRef.current;
    const activeZoom = zoomRef.current;
    const localX = e.clientX - rect.left;
    const localY = e.clientY - rect.top;
    const rawX = (localX - activePan.x) / activeZoom;
    const rawY = (localY - activePan.y) / activeZoom;
    if (rawX < 0 || rawY < 0 || rawX > dims.width || rawY > dims.height) return;
    const pt = screenToImagePoint(
      localX,
      localY,
      { offsetX: activePan.x, offsetY: activePan.y, scale: activeZoom },
      dims.width,
      dims.height
    );

    // Magic Wand selection on full-resolution original image pixels (never changes zoom/pan)
    if (action === 'magic_wand') {
      e.preventDefault();
      const shouldAddSeed = wandSelectionMode === 'add' || e.shiftKey;
      const nextSeeds = shouldAddSeed
        ? [...wandSeedsRef.current, { x: pt.x, y: pt.y }]
        : [{ x: pt.x, y: pt.y }];
      wandSeedsRef.current = nextSeeds;
      recomputeWandFromSeeds(nextSeeds, wandTolerance, wandContiguous, wandExpandPx);
      return;
    }

    // Straight-line mask drawing (click-hold start point, drag live preview, release to draw)
    if (action === 'line' && (activeTool === 'line_add' || activeTool === 'line_erase')) {
      e.preventDefault();
      if (!showMaskOverlay) {
        setShowMaskOverlay(true);
      }
      const lineMode: 'add' | 'erase' = activeTool === 'line_add' ? 'add' : 'erase';
      updateBrushHoverFromClient(e.clientX, e.clientY, false);
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Non-fatal
      }
      setLinePreview({
        x0: pt.x,
        y0: pt.y,
        x1: pt.x,
        y1: pt.y,
        mode: lineMode,
      });
      interactionRef.current = {
        mode: 'line',
        startClientX: e.clientX,
        startClientY: e.clientY,
        lastClientX: e.clientX,
        lastClientY: e.clientY,
        startImgX: pt.x,
        startImgY: pt.y,
        lastImgX: pt.x,
        lastImgY: pt.y,
        lineMode,
        paintedAny: true,
        pendingDetection: null,
      };
      return;
    }

    // Freehand brush (add / erase)
    if (action === 'brush' && (activeTool === 'add' || activeTool === 'erase')) {
      e.preventDefault();
      if (!showMaskOverlay) {
        setShowMaskOverlay(true);
      }
      updateBrushHoverFromClient(e.clientX, e.clientY, false);
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Non-fatal
      }
      paintSegment(pt.x, pt.y, pt.x, pt.y, activeTool);
      interactionRef.current = {
        mode: 'brush',
        startClientX: e.clientX,
        startClientY: e.clientY,
        lastClientX: e.clientX,
        lastClientY: e.clientY,
        startImgX: pt.x,
        startImgY: pt.y,
        lastImgX: pt.x,
        lastImgY: pt.y,
        lineMode: activeTool,
        paintedAny: true,
        pendingDetection: null,
      };
    }
  };

  const handleViewportPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const state = interactionRef.current;
    updateBrushHoverFromClient(e.clientX, e.clientY, state.mode === 'pan');

    if (state.mode === 'none') return;

    if (state.mode === 'pending_detection_click') {
      if (
        shouldPromotePointerToPan(
          state.startClientX,
          state.startClientY,
          e.clientX,
          e.clientY,
          5
        )
      ) {
        const dx = e.clientX - state.lastClientX;
        const dy = e.clientY - state.lastClientY;
        state.mode = 'pan';
        state.pendingDetection = null;
        state.lastClientX = e.clientX;
        state.lastClientY = e.clientY;
        setIsActivelyPanning(true);
        const nextPan = { x: panRef.current.x + dx, y: panRef.current.y + dy };
        panRef.current = nextPan;
        setPan(nextPan);
      }
      return;
    }

    if (state.mode === 'pan') {
      const dx = e.clientX - state.lastClientX;
      const dy = e.clientY - state.lastClientY;
      state.lastClientX = e.clientX;
      state.lastClientY = e.clientY;
      const nextPan = { x: panRef.current.x + dx, y: panRef.current.y + dy };
      panRef.current = nextPan;
      setPan(nextPan);
      return;
    }

    const activeTool = brushToolRef.current;

    if (state.mode === 'line' && (activeTool === 'line_add' || activeTool === 'line_erase')) {
      const vp = viewportRef.current;
      if (!vp) return;
      const rect = vp.getBoundingClientRect();
      const activePan = panRef.current;
      const activeZoom = zoomRef.current;
      const dims = imageDimsRef.current;
      const pt = screenToImagePoint(
        e.clientX - rect.left,
        e.clientY - rect.top,
        { offsetX: activePan.x, offsetY: activePan.y, scale: activeZoom },
        dims.width,
        dims.height
      );
      state.lastImgX = pt.x;
      state.lastImgY = pt.y;
      setLinePreview({
        x0: state.startImgX,
        y0: state.startImgY,
        x1: pt.x,
        y1: pt.y,
        mode: state.lineMode,
      });
      return;
    }

    if (state.mode === 'brush' && (activeTool === 'add' || activeTool === 'erase')) {
      const vp = viewportRef.current;
      if (!vp) return;
      const rect = vp.getBoundingClientRect();
      const activePan = panRef.current;
      const activeZoom = zoomRef.current;
      const dims = imageDimsRef.current;
      const pt = screenToImagePoint(
        e.clientX - rect.left,
        e.clientY - rect.top,
        { offsetX: activePan.x, offsetY: activePan.y, scale: activeZoom },
        dims.width,
        dims.height
      );
      paintSegment(state.lastImgX, state.lastImgY, pt.x, pt.y, activeTool);
      state.lastImgX = pt.x;
      state.lastImgY = pt.y;
      state.paintedAny = true;
    }
  };

  const handleViewportPointerUp = (e?: ReactPointerEvent<HTMLDivElement>) => {
    const state = interactionRef.current;
    if (e && e.currentTarget.hasPointerCapture?.(e.pointerId)) {
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // Non-fatal
      }
    }
    if (state.mode === 'pending_detection_click' && state.pendingDetection) {
      const clickedDet = state.pendingDetection;
      setInspectedDetectionId(clickedDet.id);
      void handleToggleDetection(clickedDet);
    }
    if (
      state.mode === 'line' &&
      (brushToolRef.current === 'line_add' || brushToolRef.current === 'line_erase') &&
      manualDeltaDataRef.current &&
      effectiveMaskDataRef.current
    ) {
      paintSegment(
        state.startImgX,
        state.startImgY,
        state.lastImgX,
        state.lastImgY,
        state.lineMode
      );
      setLinePreview(null);
      setMaskHistory((prev) =>
        pushMaskHistory(prev, new Uint8Array(manualDeltaDataRef.current!))
      );
      setMaskDirty(true);
    }
    if (state.mode === 'brush' && state.paintedAny && manualDeltaDataRef.current) {
      setMaskHistory((prev) =>
        pushMaskHistory(prev, new Uint8Array(manualDeltaDataRef.current!))
      );
      setMaskDirty(true);
    }
    cancelActiveViewportInteraction();
    if (e) {
      updateBrushHoverFromClient(e.clientX, e.clientY, false);
    }
  };

  const handleViewportPointerCancel = (e?: ReactPointerEvent<HTMLDivElement>) => {
    if (e && e.currentTarget.hasPointerCapture?.(e.pointerId)) {
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // Non-fatal
      }
    }
    cancelActiveViewportInteraction();
    setBrushHover(null);
  };

  const handleViewportPointerLeave = () => {
    setBrushHover(null);
  };

  // Synchronized Side-by-Side Comparison handlers (zoom & pan either pane -> updates both)
  const handleComparePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.button !== 1) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    comparePanRef.current = {
      active: true,
      lastClientX: e.clientX,
      lastClientY: e.clientY,
    };
  };

  const handleComparePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!comparePanRef.current.active) return;
    const dx = e.clientX - comparePanRef.current.lastClientX;
    const dy = e.clientY - comparePanRef.current.lastClientY;
    comparePanRef.current.lastClientX = e.clientX;
    comparePanRef.current.lastClientY = e.clientY;
    setComparePan((prev) => ({ x: prev.x + dx, y: prev.y + dy }));
  };

  const handleComparePointerUp = () => {
    comparePanRef.current.active = false;
  };

  // Serialize a single-channel Uint8Array into an exact lossless grayscale PNG Blob
  const encodeGrayscaleArrayToPngBlob = useCallback(
    async (data: Uint8Array, w: number, h: number): Promise<Blob> => {
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Failed to create 2D context for mask export.');
      const imgData = ctx.createImageData(w, h);
      const out = imgData.data;
      for (let i = 0; i < data.length; i++) {
        const v = data[i];
        const o = i * 4;
        out[o] = v;
        out[o + 1] = v;
        out[o + 2] = v;
        out[o + 3] = 255;
      }
      ctx.putImageData(imgData, 0, 0);
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob((b) => resolve(b), 'image/png')
      );
      if (!blob) throw new Error('Failed to serialize mask layer to PNG.');
      return blob;
    },
    []
  );

  // Persist BOTH effective mask PNG and 3-state manual edit delta PNG at original resolution
  const handleSaveMask = useCallback(
    async (opts?: { silent?: boolean; skipReload?: boolean }): Promise<string | null> => {
      const eff = effectiveMaskDataRef.current;
      const delta = manualDeltaDataRef.current;
      const w = imageDimsRef.current.width;
      const h = imageDimsRef.current.height;
      if (!selectedPage || !eff || w <= 0 || h <= 0) return null;

      setSavingMask(true);
      setError(null);
      if (!opts?.silent) setNotice(null);

      try {
        const effectiveBlob = await encodeGrayscaleArrayToPngBlob(eff, w, h);
        const deltaBlob =
          delta && delta.length === w * h
            ? await encodeGrayscaleArrayToPngBlob(delta, w, h)
            : null;
        const saved = await dataService.phase7a.savePageMask(
          projectId,
          chapterId,
          selectedPage.id,
          effectiveBlob,
          undefined,
          deltaBlob
        );
        setMaskDirty(false);
        if (!opts?.skipReload) {
          await loadPageState(selectedPage.id);
          await onCleaningStateChanged();
        }
        if (!opts?.silent) {
          setNotice(
            hasManualDeltaEdits(delta)
              ? 'Cleaning mask and manual edits saved at original resolution (preserved across Mask Expansion changes).'
              : 'Cleaning mask saved at original resolution (White = remove, Black = preserve).'
          );
        }
        return saved.id;
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to save cleaning mask.');
        return null;
      } finally {
        setSavingMask(false);
      }
    },
    [
      selectedPage,
      projectId,
      chapterId,
      encodeGrayscaleArrayToPngBlob,
      loadPageState,
      onCleaningStateChanged,
    ]
  );

  const handleConfirmClearMask = async () => {
    if (!selectedPage) return;
    setConfirmClearOpen(false);
    setError(null);
    try {
      const next = await dataService.phase7a.clearPageMask(projectId, chapterId, selectedPage.id);
      setCleaningState(next);
      setMaskDirty(false);
      await onCleaningStateChanged();
      setNotice('Active cleaning mask cleared.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to clear active mask.');
    }
  };

  const activeDetectorModel = useMemo(() => {
    if (!runtimeOverview) return null;
    return (
      runtimeOverview.models.find((m) => m.id === runtimeOverview.config.detectorModelId) ??
      runtimeOverview.models.find((m) => m.kind === 'detector') ??
      null
    );
  }, [runtimeOverview]);

  const activeInpainterModel = useMemo(() => {
    if (!runtimeOverview) return null;
    const targetId =
      selectedStrategy === 'aot_inpainting_onnx' ? 'aot-inpainting-onnx' : 'lama-manga-onnx';
    return runtimeOverview.models.find((m) => m.id === targetId) ?? null;
  }, [runtimeOverview, selectedStrategy]);

  const installedAlternativeDetector = useMemo(() => {
    if (!runtimeOverview) return null;
    return (
      runtimeOverview.models.find(
        (m) =>
          m.kind === 'detector' &&
          m.installed &&
          m.id !== runtimeOverview.config.detectorModelId
      ) ?? null
    );
  }, [runtimeOverview]);

  const detectorModels = useMemo(
    () => runtimeOverview?.models.filter((m) => m.kind === 'detector') ?? [],
    [runtimeOverview]
  );

  const inpainterModels = useMemo(
    () => runtimeOverview?.models.filter((m) => m.kind === 'inpainter') ?? [],
    [runtimeOverview]
  );

  const runCleaningModelAction = async (
    modelId: string,
    fn: () => Promise<unknown>,
    successMessage?: string
  ) => {
    setBusyModelId(modelId);
    setError(null);
    try {
      await fn();
      await refreshRuntimeModels();
      if (successMessage) {
        setNotice(successMessage);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Model action failed.');
    } finally {
      setBusyModelId(null);
    }
  };

  const handleSelectDetectorModel = async (modelId: string) => {
    if (!runtimeOverview) return;
    setBusyModelId(modelId);
    setError(null);
    try {
      await dataService.settings.update({
        cleaning_config: {
          ...runtimeOverview.config,
          detectorModelId: modelId,
        },
      });
      await loadRuntime();
      const target = runtimeOverview.models.find((m) => m.id === modelId);
      setNotice(
        `Active detection model switched to ${target ? getModelDisplayName(target) : modelId}.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to switch detector model.');
    } finally {
      setBusyModelId(null);
    }
  };

  const handleSelectInpainterModel = async (modelId: string) => {
    if (!runtimeOverview) return;
    setBusyModelId(modelId);
    setError(null);
    try {
      const strategy: CleaningInpaintStrategy =
        modelId === 'aot-inpainting-onnx' ? 'aot_inpainting_onnx' : 'lama_manga_onnx';
      setSelectedStrategy(strategy);
      await dataService.settings.update({
        cleaning_config: {
          ...runtimeOverview.config,
          inpainterModelId: modelId,
          inpaintStrategy: strategy,
        },
      });
      await loadRuntime();
      const target = runtimeOverview.models.find((m) => m.id === modelId);
      setNotice(
        `Active inpainting model switched to ${target ? getModelDisplayName(target) : modelId}.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to switch inpainter model.');
    } finally {
      setBusyModelId(null);
    }
  };

  const handleSelectFlatFill = async () => {
    if (!runtimeOverview) return;
    setBusyModelId('flat_background_fill');
    setError(null);
    try {
      setSelectedStrategy('flat_background_fill');
      await dataService.settings.update({
        cleaning_config: {
          ...runtimeOverview.config,
          inpaintStrategy: 'flat_background_fill',
        },
      });
      await loadRuntime();
      setNotice('Switched inpainting to built-in Flat-Background Fill.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to switch to Flat-Background Fill.');
    } finally {
      setBusyModelId(null);
    }
  };

  // Fast mask rebuild directly from cached detections + original unexpanded instance masks
  // (ZERO ONNX re-inference! Automatically preserves BOTH saved and unsaved manual edits!)
  const triggerFastMaskRebuild = useCallback(
    async (opts: {
      nextClasses: CleaningSegmentationClassSelection;
      nextExpansionPx: number;
      activateClassGroups?: Array<keyof CleaningSegmentationClassSelection>;
    }) => {
      if (!selectedPage) return;
      if ((cleaningState?.detections.length ?? 0) === 0) {
        if (runtimeOverview) {
          void dataService.settings
            .update({
              cleaning_config: {
                ...runtimeOverview.config,
                enabledClasses: opts.nextClasses,
                maskExpansionPx: opts.nextExpansionPx,
              },
            })
            .catch(() => {});
        }
        return;
      }

      setRebuildingMask(true);
      setError(null);
      try {
        // Persist any unsaved manual edits first so the server deterministically
        // composites them on top of the freshly expanded model mask!
        if (maskDirtyRef.current) {
          await handleSaveMask({ silent: true, skipReload: true });
        }

        const res = await dataService.phase7a.rebuildPageMask(
          projectId,
          chapterId,
          selectedPage.id,
          {
            enabledClasses: opts.nextClasses,
            maskExpansionPx: opts.nextExpansionPx,
            mergeNearbyPx,
            activateClassGroups: opts.activateClassGroups,
            persistSettings: true,
          }
        );
        setCleaningState(res.state);
        setMaskDirty(false);
        setShowMaskOverlay(true);
        if (viewMode === 'original' || viewMode === 'inpaint_preview' || viewMode === 'approved_clean') {
          setViewMode('mask_overlay');
        }
        await onCleaningStateChanged();
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to rebuild cleaning mask.');
      } finally {
        setRebuildingMask(false);
      }
    },
    [
      selectedPage,
      cleaningState?.detections.length,
      runtimeOverview,
      projectId,
      chapterId,
      mergeNearbyPx,
      viewMode,
      handleSaveMask,
      onCleaningStateChanged,
    ]
  );

  const handleToggleClass = (group: keyof CleaningSegmentationClassSelection) => {
    const nextValue = !enabledClasses[group];
    const nextClasses: CleaningSegmentationClassSelection = {
      ...enabledClasses,
      [group]: nextValue,
    };
    setEnabledClasses(nextClasses);
    void triggerFastMaskRebuild({
      nextClasses,
      nextExpansionPx: maskExpansionPx,
      activateClassGroups:
        nextValue && (group === 'bubble' || group === 'panel') ? [group] : undefined,
    });
  };

  const handleMaskExpansionChange = (nextValue: number) => {
    const clamped = Math.max(0, Math.min(15, Math.round(nextValue)));
    setMaskExpansionPx(clamped);
    if (expansionDebounceRef.current !== null) {
      window.clearTimeout(expansionDebounceRef.current);
    }
    expansionDebounceRef.current = window.setTimeout(() => {
      void triggerFastMaskRebuild({
        nextClasses: enabledClasses,
        nextExpansionPx: clamped,
      });
    }, 160);
  };

  // Safe page switch: automatically persists any unsaved manual mask edits before leaving the page
  const handleSelectPageSafe = useCallback(
    async (nextPageId: string) => {
      if (!selectedPage || nextPageId === selectedPage.id) return;
      if (maskDirtyRef.current) {
        await handleSaveMask({ silent: true, skipReload: true });
      }
      setApproveAdvanceTarget(null);
      onSelectPage(nextPageId);
    },
    [selectedPage, handleSaveMask, onSelectPage]
  );

  // Stage 1: Comic text detection / RF-DETR instance segmentation (Node.js ONNX Runtime)
  const handleRunDetection = async () => {
    if (!selectedPage) return;
    setStartingJob(true);
    setError(null);
    setNotice(null);
    try {
      if (maskDirtyRef.current) {
        await handleSaveMask({ silent: true, skipReload: true });
      }
      const job = await dataService.phase7a.startDetectionJob(
        projectId,
        chapterId,
        selectedPage.id,
        {
          modelId: runtimeOverview?.config.detectorModelId,
          enabledClasses,
          maskExpansionPx,
          autoGenerateMask: true,
        }
      );
      setCleaningState((prev) => (prev ? { ...prev, jobs: [job, ...prev.jobs] } : prev));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to start comic text detection.');
    } finally {
      setStartingJob(false);
    }
  };

  // Batch Detection & Segmentation handlers (strictly user-initiated)
  const handleStartBatchDetection = async (opts: {
    scope: CleaningBatchDetectionScope;
    skipAlreadyDetected: boolean;
  }) => {
    setStartingBatch(true);
    setError(null);
    try {
      if (maskDirtyRef.current) {
        await handleSaveMask({ silent: true, skipReload: true });
      }
      const started = await dataService.phase7a.startBatchDetection(projectId, chapterId, {
        scope: opts.scope,
        modelId: runtimeOverview?.config.detectorModelId,
        enabledClasses,
        maskExpansionPx,
        skipAlreadyDetected: opts.skipAlreadyDetected,
      });
      setBatchJob(started);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to start batch detection.');
    } finally {
      setStartingBatch(false);
    }
  };

  const handleCancelBatchDetection = async (batchId: string) => {
    setCancellingBatch(true);
    setError(null);
    try {
      const updated = await dataService.phase7a.cancelBatchDetection(batchId);
      setBatchJob(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to cancel batch detection.');
    } finally {
      setCancellingBatch(false);
    }
  };

  const handleRetryFailedBatch = async (batchId: string) => {
    setStartingBatch(true);
    setError(null);
    try {
      const retried = await dataService.phase7a.retryFailedBatchDetection(batchId);
      setBatchJob(retried);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to retry failed batch pages.');
    } finally {
      setStartingBatch(false);
    }
  };

  const handleToggleDetection = async (det: CleaningDetectionRecord) => {
    if (!selectedPage) return;
    try {
      if (maskDirtyRef.current) {
        await handleSaveMask({ silent: true, skipReload: true });
      }
      const updated = await dataService.phase7a.toggleDetectionIncluded(
        projectId,
        chapterId,
        selectedPage.id,
        det.id,
        !det.included_in_mask
      );
      setCleaningState((prev) =>
        prev
          ? {
              ...prev,
              detections: prev.detections.map((item) =>
                item.id === updated.id ? updated : item
              ),
            }
          : prev
      );
      // Immediately refresh combined mask from cached detections (preserving manual edits!)
      const rebuilt = await dataService.phase7a.rebuildPageMask(
        projectId,
        chapterId,
        selectedPage.id,
        {
          enabledClasses,
          maskExpansionPx,
          mergeNearbyPx,
        }
      );
      setCleaningState(rebuilt.state);
      setMaskDirty(false);
      await onCleaningStateChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update detection inclusion.');
    }
  };

  // Stage 2: Generate/rebuild binary mask from detections (never auto-runs inpainting)
  const handleGenerateMask = async () => {
    if (!selectedPage) return;
    setStartingJob(true);
    setError(null);
    setNotice(null);
    try {
      const job = await dataService.phase7a.startMaskGenerationJob(
        projectId,
        chapterId,
        selectedPage.id,
        {
          maskExpansionPx,
          mergeNearbyPx,
          enabledClasses,
          runDetectionIfEmpty: true,
        }
      );
      setCleaningState((prev) => (prev ? { ...prev, jobs: [job, ...prev.jobs] } : prev));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to start mask generation.');
    } finally {
      setStartingJob(false);
    }
  };

  // Stage 4: Run inpainting using existing/edited mask (never repeats detection)
  const handleRunInpainting = async () => {
    if (!selectedPage) return;
    setStartingJob(true);
    setError(null);
    setNotice(null);
    try {
      let maskId = cleaningState?.active_mask?.id;
      if (maskDirty) {
        const savedId = await handleSaveMask();
        if (!savedId) {
          setStartingJob(false);
          return;
        }
        maskId = savedId;
      }
      const modelId =
        selectedStrategy === 'aot_inpainting_onnx'
          ? 'aot-inpainting-onnx'
          : selectedStrategy === 'lama_manga_onnx'
            ? 'lama-manga-onnx'
            : undefined;
      const job = await dataService.phase7a.startInpaintingJob(
        projectId,
        chapterId,
        selectedPage.id,
        {
          maskId,
          strategy: selectedStrategy,
          modelId,
        }
      );
      setCleaningState((prev) => (prev ? { ...prev, jobs: [job, ...prev.jobs] } : prev));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to start inpainting job.');
    } finally {
      setStartingJob(false);
    }
  };

  const handleCancelJob = async (jobId: string) => {
    if (!selectedPage) return;
    setError(null);
    try {
      await dataService.phase7a.cancelCleaningJob(projectId, chapterId, selectedPage.id, jobId);
      await loadPageState(selectedPage.id);
      await onCleaningStateChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to cancel cleaning job.');
    }
  };

  const handleRetryJob = async (jobId: string) => {
    if (!selectedPage) return;
    setError(null);
    try {
      const nextJob = await dataService.phase7a.retryCleaningJob(
        projectId,
        chapterId,
        selectedPage.id,
        jobId
      );
      setCleaningState((prev) =>
        prev ? { ...prev, jobs: [nextJob, ...prev.jobs] } : prev
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to retry cleaning job.');
    }
  };

  const handleApproveVersion = async (versionId: string) => {
    if (!selectedPage) return;
    setBusyVersionId(versionId);
    setError(null);
    try {
      if (maskDirtyRef.current) {
        await handleSaveMask({ silent: true, skipReload: true });
      }
      const nextState = await dataService.phase7a.approveCleanVersion(
        projectId,
        chapterId,
        selectedPage.id,
        versionId
      );
      setCleaningState(nextState);
      setPreviewVersionId(versionId);
      await onCleaningStateChanged();

      // Offer explicit user-controlled navigation to the next page without forcing an automatic jump
      const currentIdx = pages.findIndex((p) => p.id === selectedPage.id);
      const nextPage =
        currentIdx >= 0 && currentIdx + 1 < pages.length ? pages[currentIdx + 1] : null;
      setApproveAdvanceTarget(
        nextPage ? { pageId: nextPage.id, pageNumber: nextPage.page_number } : null
      );
      setNotice(
        `Clean version approved for Page ${selectedPage.page_number} and persisted as the locked page background. Original page remains preserved.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to approve clean version.');
    } finally {
      setBusyVersionId(null);
    }
  };

  const handleRejectVersion = async (versionId: string) => {
    if (!selectedPage) return;
    setBusyVersionId(versionId);
    setError(null);
    try {
      const nextState = await dataService.phase7a.rejectCleanVersion(
        projectId,
        chapterId,
        selectedPage.id,
        versionId
      );
      setCleaningState(nextState);
      // Immediately clear active clean preview and restore the original image as the visible reference
      setPreviewVersionId(null);
      setCleanImage(null);
      setCleanImageDims({ width: 0, height: 0 });
      setApproveAdvanceTarget(null);
      setViewMode('original');
      await onCleaningStateChanged();
      setNotice(
        `Clean version rejected for Page ${selectedPage.page_number} and removed from active preview. Original page image restored.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to reject clean version.');
    } finally {
      setBusyVersionId(null);
    }
  };

  useEffect(() => {
    if (!onSaveStatusChange) return;
    if (savingMask) {
      onSaveStatusChange({ tone: 'saving', label: 'Saving mask...' });
    } else if (hasRunningJob) {
      onSaveStatusChange({ tone: 'saving', label: 'Processing page...' });
    } else if (maskDirty) {
      onSaveStatusChange({ tone: 'dirty', label: 'Unsaved mask' });
    } else if (cleaningState?.active_mask) {
      onSaveStatusChange({ tone: 'saved', label: 'Mask saved' });
    } else {
      onSaveStatusChange(null);
    }
  }, [savingMask, hasRunningJob, maskDirty, cleaningState?.active_mask, onSaveStatusChange]);

  const origUrl = dataService.getAssetUrl(selectedPage?.original_asset_id);
  const inspectedCleanUrl = dataService.getAssetUrl(inspectedCleanVersion?.asset_id);

  if (!selectedPage) {
    return (
      <WorkspaceEmptyState
        icon={<Sparkles className="h-5 w-5" />}
        title="No page selected"
        description="Select a chapter page to open the Cleaning Workspace."
      />
    );
  }

  const hasClean = hasAvailableCleanVersion(cleaningState);
  const hasApproved = Boolean(approvedVersion);
  const viewTabs = [
    { id: 'original' as const, label: 'Original', disabled: false, title: undefined },
    {
      id: 'detections' as const,
      label: `Detections (${cleaningState?.summary.detections_count ?? 0})`,
      disabled: false,
      title: undefined,
    },
    { id: 'mask_overlay' as const, label: 'Mask Editor', disabled: false, title: undefined },
    {
      id: 'inpaint_preview' as const,
      label: 'Clean',
      disabled: !hasClean,
      title: !hasClean ? 'Generate or import a Clean Version for this page first' : undefined,
    },
    {
      id: 'approved_clean' as const,
      label: 'Approved',
      disabled: !hasApproved,
      title: !hasApproved ? 'Approve a Clean Version for this page first' : undefined,
    },
    {
      id: 'side_by_side' as const,
      label: 'Compare',
      disabled: !hasClean,
      title: !hasClean ? 'Generate or import a Clean Version for this page first' : undefined,
    },
  ];

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-[#090B0F]">
      {/* Unified Top Workspace Control Bar */}
      <WorkspaceToolbar
        left={
          <>
            <PageNavigator
              pages={pages}
              selectedPageId={selectedPage.id}
              onSelectPage={(nextPageId) => void handleSelectPageSafe(nextPageId)}
              getPageSuffix={(p) => formatCleaningStatusSuffix(p.cleaning_summary?.status)}
              compact
            />

            {batchJob && ACTIVE_BATCH_STATUSES.has(batchJob.status) ? (
              <button
                type="button"
                onClick={() => setBatchModalOpen(true)}
                className="inline-flex h-7 items-center gap-1.5 rounded border border-[#3B82F6]/50 bg-[#3B82F6]/15 px-2 font-mono-tabular text-[11px] text-[#93C5FD] hover:bg-[#3B82F6]/25 whitespace-nowrap"
                title="Open Batch Detection progress monitor"
              >
                <Loader2 className="h-3 w-3 animate-spin" />
                <span>
                  Batch {batchJob.completed_pages + batchJob.skipped_pages + batchJob.failed_pages}/
                  {batchJob.total_pages}
                </span>
              </button>
            ) : null}
          </>
        }
        center={
          <ToolbarSegmentedControl<CleaningViewMode>
            ariaLabel="Cleaning view mode"
            value={viewMode}
            onChange={setViewMode}
            options={viewTabs}
          />
        }
        right={
          <>
            <ToolbarIconButton
              title="Zoom out"
              onClick={(e) => {
                e.currentTarget.blur();
                if (viewMode === 'side_by_side') {
                  setCompareZoom((z) => {
                    const next = Math.max(0.08, z / 1.25);
                    compareZoomRef.current = next;
                    return next;
                  });
                } else {
                  setZoom((z) => {
                    const next = Math.max(0.08, z / 1.25);
                    zoomRef.current = next;
                    return next;
                  });
                }
              }}
            >
              <ZoomOut className="h-3.5 w-3.5" />
            </ToolbarIconButton>
            <span className="w-10 text-center font-mono-tabular text-[11px] text-[#C9D3DF]">
              {Math.round((viewMode === 'side_by_side' ? compareZoom : zoom) * 100)}%
            </span>
            <ToolbarIconButton
              title="Zoom in"
              onClick={(e) => {
                e.currentTarget.blur();
                if (viewMode === 'side_by_side') {
                  setCompareZoom((z) => {
                    const next = Math.min(4, z * 1.25);
                    compareZoomRef.current = next;
                    return next;
                  });
                } else {
                  setZoom((z) => {
                    const next = Math.min(4, z * 1.25);
                    zoomRef.current = next;
                    return next;
                  });
                }
              }}
            >
              <ZoomIn className="h-3.5 w-3.5" />
            </ToolbarIconButton>
            <button
              type="button"
              onClick={(e) => {
                e.currentTarget.blur();
                if (viewMode === 'side_by_side') {
                  fitCompareToScreen(imageDims.width, imageDims.height, 'contain');
                } else {
                  fitToScreen(imageDims.width, imageDims.height);
                }
              }}
              className="h-7 rounded px-2 text-[11px] font-medium text-[#8B97A8] whitespace-nowrap hover:bg-[#1A212D] hover:text-[#E6EDF3]"
            >
              Fit
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.currentTarget.blur();
                if (viewMode === 'side_by_side') {
                  compareZoomRef.current = 1;
                  setCompareZoom(1);
                } else {
                  zoomRef.current = 1;
                  setZoom(1);
                }
              }}
              className="h-7 rounded px-2 font-mono-tabular text-[11px] font-medium text-[#8B97A8] whitespace-nowrap hover:bg-[#1A212D] hover:text-[#E6EDF3]"
            >
              100%
            </button>

            <ToolbarDivider />

            <Button variant="secondary" size="xs" onClick={onOpenExternalImport}>
              <Upload className="h-3.5 w-3.5" />
              <span>Import Cleaned</span>
            </Button>
            {onOpenImageEditor ? (
              <Button
                variant={approvedVersion ? 'primary' : 'secondary'}
                size="xs"
                onClick={onOpenImageEditor}
                title={
                  approvedVersion
                    ? 'Open this page in the Image Editor with the approved clean background'
                    : 'Open this page in the Image Editor'
                }
              >
                <ImageIcon className="h-3.5 w-3.5" />
                <span>Image Editor</span>
              </Button>
            ) : null}

            <ToolbarDivider />

            <ToolbarIconButton
              active={inspectorOpen}
              onClick={() => setInspectorOpen((prev) => !prev)}
              title={inspectorOpen ? 'Hide cleaning inspector' : 'Show cleaning inspector'}
            >
              <PanelRight className="h-3.5 w-3.5" />
            </ToolbarIconButton>
          </>
        }
      />

      <NoticeBanner variant="error" message={error} onDismiss={() => setError(null)} />
      <NoticeBanner message={notice} onDismiss={clearNotice} />
      {approveAdvanceTarget ? (
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[#3B82F6]/35 bg-[#3B82F6]/10 px-3.5 py-1.5 text-xs text-[#E6EDF3]">
          <div className="flex items-center gap-2">
            <Check className="h-3.5 w-3.5 shrink-0 text-[#86EFAC]" />
            <span>
              Clean Version approved for Page{' '}
              <span className="font-mono-tabular font-semibold">{selectedPage.page_number}</span>.
              Advance to Page{' '}
              <span className="font-mono-tabular font-semibold">
                {approveAdvanceTarget.pageNumber}
              </span>
              ?
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <Button
              variant="primary"
              size="xs"
              onClick={() => {
                const targetId = approveAdvanceTarget.pageId;
                setApproveAdvanceTarget(null);
                void handleSelectPageSafe(targetId);
              }}
            >
              <span>Advance to Page {approveAdvanceTarget.pageNumber}</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </Button>
            <Button
              variant="secondary"
              size="xs"
              onClick={() => setApproveAdvanceTarget(null)}
            >
              <span>Stay Here</span>
            </Button>
          </div>
        </div>
      ) : null}

      {/* Main Split Layout: Full-Height Interactive Canvas Stage + Resizable Right Inspector */}
      <div
        className={`flex min-h-0 flex-1 flex-col overflow-hidden bg-[#090B0F] lg:flex-row ${
          resizingInspector ? 'select-none' : ''
        }`}
      >
        {/* Left: Interactive Canvas & Mask Editor */}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
          {/* Contextual Mask Brush / Straight-Line / Magic Wand Toolbar (when in Mask Editor mode) */}
          {viewMode === 'mask_overlay' ? (
            <div className="shrink-0 border-b border-[#1E2532] bg-[#10141B]">
              <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 text-xs">
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.currentTarget.blur();
                      selectBrushTool('add');
                    }}
                    title="Freehand brush: add pixels to cleaning mask"
                    className={`inline-flex h-7 items-center gap-1.5 rounded px-2 text-[11px] font-medium whitespace-nowrap transition-colors ${
                      brushTool === 'add'
                        ? 'bg-[#F43F5E]/20 text-[#FDA4AF] border border-[#F43F5E]/50'
                        : 'border border-[#222A36] text-[#9AA5B4] hover:text-[#E6EDF3]'
                    }`}
                  >
                    <Brush className="h-3.5 w-3.5" />
                    <span>Add</span>
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.currentTarget.blur();
                      selectBrushTool('erase');
                    }}
                    title="Freehand brush: erase pixels from cleaning mask"
                    className={`inline-flex h-7 items-center gap-1.5 rounded px-2 text-[11px] font-medium whitespace-nowrap transition-colors ${
                      brushTool === 'erase'
                        ? 'bg-[#3B82F6]/20 text-[#93C5FD] border border-[#3B82F6]/50'
                        : 'border border-[#222A36] text-[#9AA5B4] hover:text-[#E6EDF3]'
                    }`}
                  >
                    <Eraser className="h-3.5 w-3.5" />
                    <span>Erase</span>
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.currentTarget.blur();
                      selectBrushTool('line_add');
                    }}
                    title="Straight-Line Add: click and drag to paint a straight line onto the mask"
                    className={`inline-flex h-7 items-center gap-1 rounded px-2 text-[11px] font-medium whitespace-nowrap transition-colors ${
                      brushTool === 'line_add'
                        ? 'bg-[#F43F5E]/20 text-[#FDA4AF] border border-[#F43F5E]/50'
                        : 'border border-[#222A36] text-[#9AA5B4] hover:text-[#E6EDF3]'
                    }`}
                  >
                    <Slash className="h-3.5 w-3.5" />
                    <span>Line +</span>
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.currentTarget.blur();
                      selectBrushTool('line_erase');
                    }}
                    title="Straight-Line Erase: click and drag to erase a straight line from the mask"
                    className={`inline-flex h-7 items-center gap-1 rounded px-2 text-[11px] font-medium whitespace-nowrap transition-colors ${
                      brushTool === 'line_erase'
                        ? 'bg-[#3B82F6]/20 text-[#93C5FD] border border-[#3B82F6]/50'
                        : 'border border-[#222A36] text-[#9AA5B4] hover:text-[#E6EDF3]'
                    }`}
                  >
                    <Minus className="h-3.5 w-3.5" />
                    <span>Line −</span>
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.currentTarget.blur();
                      selectBrushTool('magic_wand');
                    }}
                    title="Magic Wand: select contiguous or matching-color character pixels on the original image"
                    className={`inline-flex h-7 items-center gap-1.5 rounded px-2 text-[11px] font-medium whitespace-nowrap transition-colors ${
                      brushTool === 'magic_wand'
                        ? 'bg-[#06B6D4]/20 text-[#67E8F9] border border-[#06B6D4]/50'
                        : 'border border-[#222A36] text-[#9AA5B4] hover:text-[#E6EDF3]'
                    }`}
                  >
                    <Wand2 className="h-3.5 w-3.5" />
                    <span>Magic Wand</span>
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.currentTarget.blur();
                      selectBrushTool('pan');
                    }}
                    title="Pan viewport"
                    className={`inline-flex h-7 items-center gap-1.5 rounded px-2 text-[11px] font-medium whitespace-nowrap transition-colors ${
                      brushTool === 'pan'
                        ? 'bg-[#1D2430] text-[#E6EDF3] border border-[#374357]'
                        : 'border border-[#222A36] text-[#9AA5B4] hover:text-[#E6EDF3]'
                    }`}
                  >
                    <Hand className="h-3.5 w-3.5" />
                    <span>Pan</span>
                  </button>

                  <div className="mx-1 h-4 w-px bg-[#222A36]" />

                  <label className="flex items-center gap-1.5 text-[11px] text-[#9AA5B4]">
                    <span>Size</span>
                    <input
                      type="range"
                      min={4}
                      max={240}
                      value={brushSize}
                      onChange={(e) => setBrushSize(Number(e.target.value))}
                      className="w-20 accent-[#3B82F6]"
                    />
                    <span className="w-10 font-mono-tabular text-[#E6EDF3]">{brushSize}px</span>
                  </label>

                  <label className="flex items-center gap-1.5 text-[11px] text-[#9AA5B4]">
                    <span>Overlay</span>
                    <input
                      type="range"
                      min={0.15}
                      max={0.9}
                      step={0.05}
                      value={maskOpacity}
                      onChange={(e) => setMaskOpacity(Number(e.target.value))}
                      style={{ accentColor: maskOverlayColor }}
                      className="w-16"
                    />
                  </label>

                  <div className="flex items-center gap-1.5 text-[11px] text-[#9AA5B4]">
                    <span>Color</span>
                    <ColorPicker
                      value={maskOverlayColor}
                      onChange={handleChangeMaskOverlayColor}
                      opacity={maskOpacity}
                      swatches={MASK_OVERLAY_COLOR_PRESETS}
                      dataTestId="cleaning-mask-color-picker"
                      ariaLabel="Mask overlay visualization color"
                      className="h-6 w-8"
                    />
                  </div>

                  <button
                    type="button"
                    onClick={() => setShowMaskOverlay((v) => !v)}
                    title={showMaskOverlay ? 'Hide mask overlay preview' : 'Show mask overlay preview'}
                    style={
                      showMaskOverlay
                        ? {
                            borderColor: hexToRgbaString(maskOverlayColor, 0.55),
                            backgroundColor: hexToRgbaString(maskOverlayColor, 0.14),
                          }
                        : undefined
                    }
                    className={`inline-flex h-7 items-center gap-1 rounded px-2 text-[11px] font-medium whitespace-nowrap transition-colors ${
                      showMaskOverlay
                        ? 'border text-[#E6EDF3]'
                        : 'border border-[#222A36] text-[#9AA5B4] hover:text-[#E6EDF3]'
                    }`}
                  >
                    {showMaskOverlay ? (
                      <Eye className="h-3.5 w-3.5" />
                    ) : (
                      <EyeOff className="h-3.5 w-3.5" />
                    )}
                    <span>{showMaskOverlay ? 'Mask On' : 'Mask Off'}</span>
                  </button>
                </div>

                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    title="Undo mask edit (Ctrl+Z)"
                    disabled={maskHistory.past.length === 0}
                    onClick={applyMaskUndo}
                    className="inline-flex h-7 w-7 items-center justify-center rounded text-[#9AA5B4] hover:bg-[#1D2430] hover:text-[#E6EDF3] disabled:opacity-35"
                  >
                    <Undo2 className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    title="Redo mask edit (Ctrl+Y)"
                    disabled={maskHistory.future.length === 0}
                    onClick={applyMaskRedo}
                    className="inline-flex h-7 w-7 items-center justify-center rounded text-[#9AA5B4] hover:bg-[#1D2430] hover:text-[#E6EDF3] disabled:opacity-35"
                  >
                    <Redo2 className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    title="Clear active mask"
                    onClick={() => setConfirmClearOpen(true)}
                    className="inline-flex h-7 items-center gap-1 rounded px-2 text-[11px] text-[#9AA5B4] hover:bg-[#DC2626]/15 hover:text-[#FCA5A5] whitespace-nowrap"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>Clear</span>
                  </button>
                  <Button
                    variant={maskDirty ? 'primary' : 'secondary'}
                    size="xs"
                    disabled={savingMask || imageDims.width <= 0}
                    onClick={() => void handleSaveMask()}
                  >
                    <Save className="h-3.5 w-3.5" />
                    <span>{savingMask ? 'Saving...' : maskDirty ? 'Save Mask*' : 'Save Mask'}</span>
                  </Button>
                </div>
              </div>
            </div>
          ) : viewMode === 'detections' ? (
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1E2532] bg-[#10141B] px-3 py-1.5 text-xs">
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setDetectionTool('select')}
                  className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1 font-medium whitespace-nowrap ${
                    detectionTool === 'select' && !isSpacePanning
                      ? 'bg-[#3B82F6] text-white'
                      : 'bg-[#171C25] text-[#9AA5B4] hover:text-[#E6EDF3]'
                  }`}
                >
                  <MousePointer className="h-3.5 w-3.5" />
                  <span>Select / Toggle</span>
                </button>
                <button
                  type="button"
                  onClick={() => setDetectionTool('pan')}
                  className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1 font-medium whitespace-nowrap ${
                    detectionTool === 'pan' || isSpacePanning
                      ? 'bg-[#3B82F6] text-white'
                      : 'bg-[#171C25] text-[#9AA5B4] hover:text-[#E6EDF3]'
                  }`}
                >
                  <Hand className="h-3.5 w-3.5" />
                  <span>{isSpacePanning ? 'Panning (Space)' : 'Pan View'}</span>
                </button>
              </div>
              <div className="text-[11px] text-[#9AA5B4]">
                Click box to include/exclude from mask · Drag anywhere, hold{' '}
                <kbd className="rounded border border-[#2B3544] bg-[#0B0D11] px-1 py-0.5 font-mono-tabular text-[10px] text-[#E6EDF3]">
                  Space
                </kbd>
                +Drag, or Middle-Drag to pan
              </div>
            </div>
          ) : viewMode === 'side_by_side' ? (
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1E2532] bg-[#10141B] px-3 py-1.5 text-xs">
              <div className="flex flex-wrap items-center gap-2 text-[#E6EDF3]">
                <Columns2 className="h-3.5 w-3.5 text-[#3B82F6]" />
                <span className="font-medium">Side-by-Side Comparison</span>
                {inspectedCleanVersion ? (
                  <span
                    className={`text-[11px] font-medium ${
                      inspectedCleanVersion.is_approved ? 'text-[#86EFAC]' : 'text-[#60A5FA]'
                    }`}
                  >
                    {inspectedCleanVersion.is_approved
                      ? 'Approved Clean Version'
                      : 'Clean Candidate'}
                  </span>
                ) : (
                  <span className="text-[11px] text-[#9AA5B4]">
                    Synchronized zoom &amp; pan across Original and Clean
                  </span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                {inspectedCleanVersion ? (
                  <>
                    {!inspectedCleanVersion.is_approved ? (
                      <button
                        type="button"
                        disabled={busyVersionId === inspectedCleanVersion.id}
                        onClick={() => void handleApproveVersion(inspectedCleanVersion.id)}
                        className="inline-flex items-center gap-1 rounded border border-[#22C55E]/50 bg-[#22C55E]/15 px-2.5 py-1 font-medium text-[#86EFAC] hover:bg-[#22C55E]/25 disabled:opacity-50 whitespace-nowrap"
                      >
                        <Check className="h-3.5 w-3.5" />
                        <span>Approve Clean Version</span>
                      </button>
                    ) : onOpenImageEditor ? (
                      <button
                        type="button"
                        onClick={onOpenImageEditor}
                        className="inline-flex items-center gap-1 rounded border border-[#3B82F6]/60 bg-[#3B82F6]/15 px-2.5 py-1 font-medium text-[#93C5FD] hover:bg-[#3B82F6]/25 whitespace-nowrap"
                      >
                        <ImageIcon className="h-3.5 w-3.5" />
                        <span>Open in Typeset Editor</span>
                      </button>
                    ) : null}
                    <button
                      type="button"
                      disabled={busyVersionId === inspectedCleanVersion.id}
                      onClick={() => void handleRejectVersion(inspectedCleanVersion.id)}
                      className="inline-flex items-center gap-1 rounded border border-[#DC2626]/50 bg-[#DC2626]/10 px-2.5 py-1 font-medium text-[#FCA5A5] hover:bg-[#DC2626]/20 disabled:opacity-50 whitespace-nowrap"
                    >
                      <X className="h-3.5 w-3.5" />
                      <span>Reject Clean Version</span>
                    </button>
                    <div className="mx-1 h-4 w-px bg-[#222A36]" />
                  </>
                ) : null}
                <button
                  type="button"
                  onClick={() => fitCompareToScreen(imageDims.width, imageDims.height, 'fit_width')}
                  className="rounded border border-[#2B3544] bg-[#0B0D11] px-2 py-0.5 text-[#9AA5B4] hover:border-[#3B82F6] hover:text-[#E6EDF3]"
                >
                  Fit Width
                </button>
                <button
                  type="button"
                  onClick={() => fitCompareToScreen(imageDims.width, imageDims.height, 'contain')}
                  className="rounded border border-[#2B3544] bg-[#0B0D11] px-2 py-0.5 text-[#9AA5B4] hover:border-[#3B82F6] hover:text-[#E6EDF3]"
                >
                  Fit Screen
                </button>
                <button
                  type="button"
                  onClick={() => setCompareZoom(1)}
                  className="rounded border border-[#2B3544] bg-[#0B0D11] px-2 py-0.5 font-mono-tabular text-[#9AA5B4] hover:border-[#3B82F6] hover:text-[#E6EDF3]"
                >
                  100%
                </button>
              </div>
            </div>
          ) : (viewMode === 'inpaint_preview' || viewMode === 'approved_clean') &&
            inspectedCleanVersion ? (
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1E2532] bg-[#10141B] px-3 py-1.5 text-xs">
              <div className="flex flex-wrap items-center gap-2 text-[#E6EDF3]">
                <ImageIcon className="h-3.5 w-3.5 text-[#3B82F6]" />
                <span className="font-medium">
                  {inspectedCleanVersion.is_approved
                    ? 'Approved Clean Version'
                    : 'Clean Version Candidate'}
                </span>
                <span className="font-mono-tabular text-[11px] text-[#9AA5B4]">
                  {inspectedCleanVersion.width ?? '?'}×{inspectedCleanVersion.height ?? '?'} px
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => setViewMode('side_by_side')}
                  className="inline-flex items-center gap-1 rounded border border-[#2B3544] bg-[#0B0D11] px-2.5 py-1 text-[#E6EDF3] hover:border-[#3B82F6] whitespace-nowrap"
                >
                  <Columns2 className="h-3.5 w-3.5" />
                  <span>Compare Side-by-Side</span>
                </button>
                {!inspectedCleanVersion.is_approved ? (
                  <button
                    type="button"
                    disabled={busyVersionId === inspectedCleanVersion.id}
                    onClick={() => void handleApproveVersion(inspectedCleanVersion.id)}
                    className="inline-flex items-center gap-1 rounded border border-[#22C55E]/50 bg-[#22C55E]/15 px-2.5 py-1 font-medium text-[#86EFAC] hover:bg-[#22C55E]/25 disabled:opacity-50 whitespace-nowrap"
                  >
                    <Check className="h-3.5 w-3.5" />
                    <span>Approve Clean Version</span>
                  </button>
                ) : onOpenImageEditor ? (
                  <button
                    type="button"
                    onClick={onOpenImageEditor}
                    className="inline-flex items-center gap-1 rounded border border-[#3B82F6]/60 bg-[#3B82F6]/15 px-2.5 py-1 font-medium text-[#93C5FD] hover:bg-[#3B82F6]/25 whitespace-nowrap"
                  >
                    <ImageIcon className="h-3.5 w-3.5" />
                    <span>Open in Typeset Editor</span>
                  </button>
                ) : null}
                <button
                  type="button"
                  disabled={busyVersionId === inspectedCleanVersion.id}
                  onClick={() => void handleRejectVersion(inspectedCleanVersion.id)}
                  className="inline-flex items-center gap-1 rounded border border-[#DC2626]/50 bg-[#DC2626]/10 px-2.5 py-1 font-medium text-[#FCA5A5] hover:bg-[#DC2626]/20 disabled:opacity-50 whitespace-nowrap"
                >
                  <X className="h-3.5 w-3.5" />
                  <span>Reject Clean Version</span>
                </button>
              </div>
            </div>
          ) : null}

          {/* Dimension mismatch warning banner in Side-by-Side mode */}
          {viewMode === 'side_by_side' &&
          inspectedCleanVersion &&
          (inspectedCleanVersion.dimension_mismatch ||
            (cleanImageDims.width > 0 &&
              imageDims.width > 0 &&
              (cleanImageDims.width !== imageDims.width ||
                cleanImageDims.height !== imageDims.height))) ? (
            <div className="flex items-center gap-2 border-b border-[#F59E0B]/40 bg-[#F59E0B]/10 px-3 py-1.5 text-[11px] text-[#FDE68A]">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              <span>
                Dimension mismatch detected: Original is{' '}
                <strong className="font-mono-tabular">
                  {imageDims.width}×{imageDims.height}
                </strong>{' '}
                px while Clean is{' '}
                <strong className="font-mono-tabular">
                  {cleanImageDims.width || inspectedCleanVersion.width || '?'}×
                  {cleanImageDims.height || inspectedCleanVersion.height || '?'}
                </strong>{' '}
                px. Both images preserve their natural aspect ratios without distortion.
              </span>
            </div>
          ) : null}

          {/* Interactive Viewport Stage: Side-by-Side Comparison OR Single Interactive Canvas */}
          {viewMode === 'side_by_side' ? (
            <div className="relative grid h-[560px] w-full grid-cols-1 divide-y divide-[#222A36] bg-[#090B0F] md:grid-cols-2 md:divide-x md:divide-y-0 lg:h-auto lg:min-h-0 lg:flex-1">
              {/* Left Pane: Original */}
              <div className="flex min-h-0 flex-col overflow-hidden">
                <div className="flex shrink-0 items-center justify-between border-b border-[#222A36] bg-[#12161D] px-3 py-1.5 text-[11px]">
                  <span className="font-medium text-[#E6EDF3]">Original</span>
                  <span className="font-mono-tabular text-[#9AA5B4]">
                    {imageDims.width > 0 ? `${imageDims.width}×${imageDims.height} px` : '—'}
                  </span>
                </div>
                <div
                  ref={compareLeftPaneRef}
                  onPointerDown={handleComparePointerDown}
                  onPointerMove={handleComparePointerMove}
                  onPointerUp={handleComparePointerUp}
                  onPointerCancel={handleComparePointerUp}
                  className="relative flex-1 cursor-grab select-none overflow-hidden overscroll-contain bg-[#090B0F] active:cursor-grabbing"
                >
                  {origUrl && imageDims.width > 0 ? (
                    <div
                      style={{
                        transform: `translate(${comparePan.x}px, ${comparePan.y}px) scale(${compareZoom})`,
                        transformOrigin: '0 0',
                        width: `${imageDims.width}px`,
                        height: `${imageDims.height}px`,
                      }}
                      className="relative shadow-2xl ring-1 ring-[#222A36]"
                    >
                      <img
                        src={origUrl}
                        alt={`Page ${selectedPage.page_number} Original`}
                        draggable={false}
                        className="block h-full w-full pointer-events-none"
                      />
                    </div>
                  ) : (
                    <div className="flex h-full flex-col items-center justify-center gap-1.5 px-6 text-center text-xs text-[#9AA5B4]">
                      <ImageIcon className="h-5 w-5 text-[#6C7787]" />
                      <div className="font-medium text-[#E6EDF3]">Original image no longer available</div>
                      <div className="max-w-xs text-[11px] text-[#6C7787]">
                        Removed via Storage Cleanup or not linked to this page.
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* Right Pane: Clean */}
              <div className="flex min-h-0 flex-col overflow-hidden">
                <div className="flex shrink-0 items-center justify-between border-b border-[#222A36] bg-[#12161D] px-3 py-1.5 text-[11px]">
                  <span className="font-medium text-[#86EFAC]">
                    {inspectedCleanVersion?.is_approved
                      ? 'Clean (Approved)'
                      : inspectedCleanVersion
                        ? 'Clean (Candidate)'
                        : 'Clean'}
                  </span>
                  <span className="font-mono-tabular text-[#9AA5B4]">
                    {cleanImageDims.width > 0
                      ? `${cleanImageDims.width}×${cleanImageDims.height} px`
                      : inspectedCleanVersion?.width && inspectedCleanVersion?.height
                        ? `${inspectedCleanVersion.width}×${inspectedCleanVersion.height} px`
                        : '—'}
                  </span>
                </div>
                <div
                  ref={compareRightPaneRef}
                  onPointerDown={handleComparePointerDown}
                  onPointerMove={handleComparePointerMove}
                  onPointerUp={handleComparePointerUp}
                  onPointerCancel={handleComparePointerUp}
                  className="relative flex-1 cursor-grab select-none overflow-hidden overscroll-contain bg-[#090B0F] active:cursor-grabbing"
                >
                  {inspectedCleanUrl && cleanImage && (imageDims.width > 0 || cleanImageDims.width > 0) ? (
                    (() => {
                      const cleanW = cleanImageDims.width || imageDims.width;
                      const cleanH = cleanImageDims.height || imageDims.height;
                      const renderW = imageDims.width > 0 ? imageDims.width : cleanW;
                      const renderH = Math.max(1, Math.round(renderW * (cleanH / Math.max(1, cleanW))));
                      return (
                        <div
                          style={{
                            transform: `translate(${comparePan.x}px, ${comparePan.y}px) scale(${compareZoom})`,
                            transformOrigin: '0 0',
                            width: `${renderW}px`,
                            height: `${renderH}px`,
                          }}
                          className="relative shadow-2xl ring-1 ring-[#222A36]"
                        >
                          <img
                            src={inspectedCleanUrl}
                            alt={`Page ${selectedPage.page_number} Clean`}
                            draggable={false}
                            className="block h-full w-full pointer-events-none"
                          />
                        </div>
                      );
                    })()
                  ) : (
                    <div className="flex h-full flex-col items-center justify-center gap-2 px-6 text-center text-xs text-[#9AA5B4]">
                      <Maximize2 className="h-5 w-5 text-[#6C7787]" />
                      <div>
                        No clean version available yet. Run Inpainting or import an externally
                        cleaned page to compare side by side.
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* Bottom Comparison Legend */}
              <div className="pointer-events-none absolute bottom-2 left-2 z-10 flex items-center gap-3 rounded border border-[#222A36] bg-[#0B0D11]/90 px-2.5 py-1 text-[11px] text-[#9AA5B4]">
                <span>Scroll either side to zoom both</span>
                <span>·</span>
                <span>Drag either side to pan both</span>
              </div>
            </div>
          ) : (
            (() => {
              const brushDiameterPx = Math.max(2, brushSize * zoom);
              const isPanMode =
                isSpacePanning ||
                isActivelyPanning ||
                (viewMode === 'mask_overlay' && brushTool === 'pan') ||
                (viewMode === 'detections' && detectionTool === 'pan') ||
                (viewMode !== 'mask_overlay' && viewMode !== 'detections');
              const showBrushCursor =
                supportsBrushCursorOverlay(viewMode, brushTool, isSpacePanning) &&
                Boolean(brushHover?.insideImage) &&
                !brushHover?.isPanning;
              const isAddColorTool = brushTool === 'add' || brushTool === 'line_add';

              return (
                <div
                  ref={viewportRef}
                  onPointerDown={handleViewportPointerDown}
                  onPointerMove={handleViewportPointerMove}
                  onPointerUp={handleViewportPointerUp}
                  onPointerCancel={handleViewportPointerCancel}
                  onPointerLeave={handleViewportPointerLeave}
                  className={`relative h-[560px] w-full select-none overflow-hidden overscroll-contain bg-[#090B0F] lg:h-auto lg:min-h-0 lg:flex-1 ${
                    showBrushCursor
                      ? 'cursor-none'
                      : isActivelyPanning
                        ? 'cursor-grabbing'
                        : isPanMode
                          ? 'cursor-grab active:cursor-grabbing'
                          : viewMode === 'mask_overlay' && brushTool !== 'pan'
                            ? 'cursor-crosshair'
                            : 'cursor-grab active:cursor-grabbing'
                  }`}
                >
                  {/* Non-shifting Magic Wand Controls Overlay (keeps viewport height & image position identical across tool switches) */}
                  {viewMode === 'mask_overlay' && brushTool === 'magic_wand' ? (
                    <div
                      data-testid="magic-wand-floating-bar"
                      onPointerDown={(e) => e.stopPropagation()}
                      onPointerMove={(e) => e.stopPropagation()}
                      onPointerUp={(e) => e.stopPropagation()}
                      className="absolute inset-x-0 top-0 z-20 flex flex-wrap items-center justify-between gap-2 border-b border-[#222A36] bg-[#0B0D11]/95 px-3 py-1.5 text-[11px] backdrop-blur-sm cursor-default"
                    >
                      <div className="flex flex-wrap items-center gap-3">
                        <label className="flex items-center gap-1.5 text-[#9AA5B4]">
                          <span>Tolerance</span>
                          <input
                            type="range"
                            min={0}
                            max={120}
                            step={1}
                            value={wandTolerance}
                            onChange={(e) => setWandTolerance(Number(e.target.value))}
                            className="w-20 accent-[#06B6D4]"
                          />
                          <span className="w-7 font-mono-tabular text-[#E6EDF3]">{wandTolerance}</span>
                        </label>

                        <label className="flex items-center gap-1.5 text-[#9AA5B4]">
                          <span>Expand</span>
                          <input
                            type="range"
                            min={0}
                            max={15}
                            step={1}
                            value={wandExpandPx}
                            onChange={(e) => setWandExpandPx(Number(e.target.value))}
                            className="w-16 accent-[#06B6D4]"
                          />
                          <span className="w-9 font-mono-tabular text-[#E6EDF3]">{wandExpandPx} px</span>
                        </label>

                        <label className="inline-flex cursor-pointer items-center gap-1.5 text-[#9AA5B4] hover:text-[#E6EDF3]">
                          <input
                            type="checkbox"
                            checked={wandContiguous}
                            onChange={(e) => setWandContiguous(e.target.checked)}
                            className="h-3.5 w-3.5 accent-[#06B6D4]"
                          />
                          <span>Contiguous</span>
                        </label>

                        <div className="flex items-center rounded border border-[#222A36] bg-[#12161D] p-0.5">
                          <button
                            type="button"
                            onClick={() => setWandSelectionMode('replace')}
                            className={`rounded px-2 py-0.5 text-[10px] font-medium transition-colors ${
                              wandSelectionMode === 'replace'
                                ? 'bg-[#06B6D4]/20 text-[#67E8F9]'
                                : 'text-[#9AA5B4] hover:text-[#E6EDF3]'
                            }`}
                          >
                            Replace
                          </button>
                          <button
                            type="button"
                            onClick={() => setWandSelectionMode('add')}
                            title="Add each click to the current selection (or hold Shift while clicking)"
                            className={`rounded px-2 py-0.5 text-[10px] font-medium transition-colors ${
                              wandSelectionMode === 'add'
                                ? 'bg-[#06B6D4]/20 text-[#67E8F9]'
                                : 'text-[#9AA5B4] hover:text-[#E6EDF3]'
                            }`}
                          >
                            Add Sel.
                          </button>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-mono-tabular text-[10px] text-[#67E8F9]">
                          {wandSelectionCount > 0
                            ? `${wandSelectionCount.toLocaleString()} px selected`
                            : 'Click text pixel to select'}
                        </span>
                        <button
                          type="button"
                          disabled={wandSelectionCount === 0}
                          onClick={() => handleApplyWandSelection('add')}
                          className="rounded border border-[#F43F5E]/50 bg-[#F43F5E]/15 px-2 py-0.5 text-[11px] font-medium text-[#FDA4AF] hover:bg-[#F43F5E]/25 disabled:opacity-40 whitespace-nowrap"
                        >
                          Add to Mask
                        </button>
                        <button
                          type="button"
                          disabled={wandSelectionCount === 0}
                          onClick={() => handleApplyWandSelection('subtract')}
                          className="rounded border border-[#3B82F6]/50 bg-[#3B82F6]/15 px-2 py-0.5 text-[11px] font-medium text-[#93C5FD] hover:bg-[#3B82F6]/25 disabled:opacity-40 whitespace-nowrap"
                        >
                          Subtract from Mask
                        </button>
                        <button
                          type="button"
                          disabled={wandSelectionCount === 0}
                          onClick={handleClearWandSelection}
                          className="rounded border border-[#222A36] px-2 py-0.5 text-[11px] text-[#9AA5B4] hover:text-[#E6EDF3] disabled:opacity-40 whitespace-nowrap"
                        >
                          Clear Selection
                        </button>
                      </div>
                    </div>
                  ) : null}

                  {loadingState && !origImage && !cleanImage ? (
                    <div className="flex h-full items-center justify-center text-xs text-[#9AA5B4]">
                      Loading page canvas...
                    </div>
                  ) : (viewMode === 'inpaint_preview' || viewMode === 'approved_clean') &&
                    !inspectedCleanUrl ? (
                    <div className="flex h-full flex-col items-center justify-center gap-2 px-6 text-center text-xs text-[#9AA5B4]">
                      <Maximize2 className="h-6 w-6 text-[#6C7787]" />
                      <div>
                        {viewMode === 'approved_clean'
                          ? 'No clean version has been approved for this page yet.'
                          : 'No clean result exists for this page yet. Run Inpainting or import an externally cleaned page.'}
                      </div>
                    </div>
                  ) : !origUrl &&
                    viewMode !== 'inpaint_preview' &&
                    viewMode !== 'approved_clean' ? (
                    <div className="flex h-full flex-col items-center justify-center gap-2 px-6 text-center text-xs text-[#9AA5B4]">
                      <ImageIcon className="h-6 w-6 text-[#6C7787]" />
                      <div className="text-sm font-medium text-[#E6EDF3]">
                        Original page image is no longer available
                      </div>
                      <p className="max-w-md text-xs text-[#9AA5B4]">
                        This page&apos;s original image was removed (for example, via Project
                        Storage Cleanup). Saved translations and typesetting remain preserved.
                      </p>
                      {approvedVersion ? (
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => setViewMode('approved_clean')}
                        >
                          View Approved Clean Version
                        </Button>
                      ) : null}
                    </div>
                  ) : (
                    <div
                      style={{
                        transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
                        transformOrigin: '0 0',
                        width: `${imageDims.width > 0 ? imageDims.width : cleanImageDims.width}px`,
                        height: `${imageDims.height > 0 ? imageDims.height : cleanImageDims.height}px`,
                      }}
                      className="relative shadow-2xl ring-1 ring-[#222A36]"
                    >
                      {/* Base Layer */}
                      {viewMode === 'inpaint_preview' || viewMode === 'approved_clean' ? (
                        inspectedCleanUrl ? (
                          <img
                            src={inspectedCleanUrl}
                            alt="Clean Page"
                            draggable={false}
                            className="block h-full w-full pointer-events-none"
                          />
                        ) : null
                      ) : origUrl ? (
                        <img
                          src={origUrl}
                          alt={`Page ${selectedPage.page_number} Original`}
                          draggable={false}
                          className="block h-full w-full pointer-events-none"
                        />
                      ) : null}

                      {/* Stage 1 Detection Bounding Box Overlay (selection, toggle & drag-through panning) */}
                      {viewMode === 'detections' && cleaningState ? (
                        <div
                          className={`absolute inset-0 ${
                            detectionTool === 'pan' || isSpacePanning || isActivelyPanning
                              ? 'pointer-events-none'
                              : ''
                          }`}
                        >
                          {cleaningState.detections
                            .filter((det) => det.review_status !== 'rejected')
                            .map((det) => {
                              const isBubble = det.class_name === 'bubble';
                              const isPanel = det.class_name === 'panel';
                              const isSfx =
                                det.class_name === 'onomatopoeia' ||
                                det.class_name === 'text_free';
                              const classGroupEnabled =
                                isBubble
                                  ? enabledClasses.bubble
                                  : isPanel
                                    ? enabledClasses.panel
                                    : det.class_name === 'onomatopoeia'
                                      ? enabledClasses.onomatopoeia
                                      : enabledClasses.text;
                              const isActiveInMask = classGroupEnabled && det.included_in_mask;
                              const isInspected = inspectedDetectionId === det.id;

                              const borderStyle = !isActiveInMask
                                ? isBubble
                                  ? 'border-dashed border-[#06B6D4]/70 bg-[#06B6D4]/5 opacity-65'
                                  : isPanel
                                    ? 'border-dashed border-[#A855F7]/70 bg-[#A855F7]/5 opacity-60'
                                    : 'border-dotted border-[#6C7787] bg-[#6C7787]/10 opacity-55'
                                : isBubble
                                  ? 'border-solid border-[#06B6D4] bg-[#06B6D4]/15'
                                  : isPanel
                                    ? 'border-solid border-[#A855F7] bg-[#A855F7]/15'
                                    : isSfx
                                      ? 'border-solid border-[#F59E0B] bg-[#F59E0B]/20'
                                      : 'border-solid border-[#22C55E] bg-[#22C55E]/20';

                              return (
                                <button
                                  key={det.id}
                                  type="button"
                                  onPointerDown={(e) => handleDetectionOverlayPointerDown(e, det)}
                                  title={`${det.class_name}${det.has_mask ? ' [seg mask]' : ' [box]'} (${Math.round(det.confidence * 100)}%) — click to ${det.included_in_mask ? 'exclude from' : 'include in'} mask, drag to pan`}
                                  style={{
                                    left: `${det.x}px`,
                                    top: `${det.y}px`,
                                    width: `${det.width}px`,
                                    height: `${det.height}px`,
                                  }}
                                  className={`absolute border-2 text-left transition-opacity hover:opacity-95 ${
                                    detectionTool === 'pan' || isSpacePanning || isActivelyPanning
                                      ? 'cursor-grab'
                                      : 'cursor-pointer'
                                  } ${borderStyle} ${isInspected ? 'ring-2 ring-white/80' : ''}`}
                                >
                                  <span className="pointer-events-none inline-block bg-[#0B0D11]/90 px-1 py-0.5 font-mono-tabular text-[11px] leading-none text-[#E6EDF3]">
                                    {det.class_name} {Math.round(det.confidence * 100)}%
                                    {det.has_mask ? ' · seg' : ''}
                                    {!isActiveInMask ? ' (off)' : ''}
                                  </span>
                                </button>
                              );
                            })}
                        </div>
                      ) : null}

                      {/* Mask Overlay Canvas (decoupled from brush tool; immediately renders on mount) */}
                      {viewMode === 'mask_overlay' && showMaskOverlay ? (
                        <canvas
                          ref={bindDisplayCanvasRef}
                          style={{ opacity: maskOpacity }}
                          className="pointer-events-none absolute inset-0 h-full w-full"
                        />
                      ) : null}

                      {/* Magic Wand Active Selection Preview Overlay (non-destructive until applied) */}
                      {viewMode === 'mask_overlay' ? (
                        <canvas
                          ref={bindSelectionCanvasRef}
                          className="pointer-events-none absolute inset-0 h-full w-full"
                        />
                      ) : null}

                      {/* Straight-Line Live Preview Overlay (geometrically exact brush width & round caps) */}
                      {viewMode === 'mask_overlay' &&
                      linePreview &&
                      imageDims.width > 0 &&
                      imageDims.height > 0 ? (
                        <svg
                          viewBox={`0 0 ${imageDims.width} ${imageDims.height}`}
                          className="pointer-events-none absolute inset-0 h-full w-full overflow-visible"
                        >
                          <line
                            x1={linePreview.x0}
                            y1={linePreview.y0}
                            x2={linePreview.x1}
                            y2={linePreview.y1}
                            stroke={
                              linePreview.mode === 'add'
                                ? hexToRgbaString(maskOverlayColor, Math.max(0.4, maskOpacity))
                                : 'rgba(59, 130, 246, 0.55)'
                            }
                            strokeWidth={brushSize}
                            strokeLinecap="round"
                          />
                          <line
                            x1={linePreview.x0}
                            y1={linePreview.y0}
                            x2={linePreview.x1}
                            y2={linePreview.y1}
                            stroke="#FFFFFF"
                            strokeWidth={Math.max(1, 1.5 / Math.max(0.1, zoom))}
                            strokeDasharray={`${Math.max(3, 6 / Math.max(0.1, zoom))} ${Math.max(2, 4 / Math.max(0.1, zoom))}`}
                          />
                          <circle
                            cx={linePreview.x0}
                            cy={linePreview.y0}
                            r={Math.max(2, 3.5 / Math.max(0.1, zoom))}
                            fill="#FFFFFF"
                            stroke="#0B0D11"
                            strokeWidth={Math.max(0.75, 1 / Math.max(0.1, zoom))}
                          />
                          <circle
                            cx={linePreview.x1}
                            cy={linePreview.y1}
                            r={Math.max(2, 3.5 / Math.max(0.1, zoom))}
                            fill={linePreview.mode === 'add' ? maskOverlayColor : '#60A5FA'}
                            stroke="#0B0D11"
                            strokeWidth={Math.max(0.75, 1 / Math.max(0.1, zoom))}
                          />
                        </svg>
                      ) : null}
                    </div>
                  )}

                  {/* Real-Size Circular Brush Cursor Overlay (unclipped, purely visual, never saved) */}
                  {showBrushCursor && brushHover ? (
                    <div
                      data-testid="mask-brush-cursor"
                      aria-hidden="true"
                      style={{
                        width: `${brushDiameterPx}px`,
                        height: `${brushDiameterPx}px`,
                        transform: `translate3d(${brushHover.viewportX - brushDiameterPx / 2}px, ${brushHover.viewportY - brushDiameterPx / 2}px, 0)`,
                        borderColor: isAddColorTool ? maskOverlayColor : '#60A5FA',
                        backgroundColor: isAddColorTool
                          ? hexToRgbaString(maskOverlayColor, 0.12)
                          : 'rgba(59, 130, 246, 0.10)',
                        boxShadow:
                          '0 0 0 1px rgba(0, 0, 0, 0.85), inset 0 0 0 1px rgba(255, 255, 255, 0.55)',
                      }}
                      className="pointer-events-none absolute top-0 left-0 z-20 flex items-center justify-center rounded-full border-2 will-change-transform"
                    >
                      <span
                        className="h-1 w-1 rounded-full bg-white shadow-[0_0_2px_rgba(0,0,0,0.9)]"
                      />
                    </div>
                  ) : null}

                </div>
              );
            })()
          )}
        </div>

        {/* Resizable Vertical Splitter & Right Inspector */}
        {inspectorOpen ? (
          <>
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label="Resize cleaning inspector"
              onPointerDown={() => setResizingInspector(true)}
              className={`hidden lg:flex w-1 shrink-0 cursor-col-resize items-center justify-center transition-colors ${
                resizingInspector ? 'bg-[#3B82F6]' : 'bg-[#1E2532] hover:bg-[#3B82F6]/70'
              }`}
            />

            <aside
              style={{ ['--cleaning-inspector-w' as string]: `${inspectorWidth}px` }}
              className="flex min-h-0 w-full shrink-0 flex-col overflow-hidden border-t border-[#1E2532] bg-[#12161D] lg:h-full lg:w-[var(--cleaning-inspector-w)] lg:border-t-0"
            >
              {/* Sticky Compact Node.js ONNX Runtime Summary */}
              <div className="shrink-0 space-y-1.5 border-b border-[#1E2532] bg-[#11151C] px-3 py-2">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-[11px] font-semibold uppercase tracking-wide text-[#9AA5B4]">
                Node.js ONNX Engine
              </h3>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  title="Refresh ONNX runtime & model status"
                  onClick={() => void loadRuntime()}
                  className="inline-flex h-6 w-6 items-center justify-center rounded text-[#9AA5B4] hover:bg-[#1D2430] hover:text-[#E6EDF3]"
                >
                  <RefreshCw className="h-3 w-3" />
                </button>
                {onOpenSettings ? (
                  <button
                    type="button"
                    title="Global AI Cleaning Settings"
                    onClick={onOpenSettings}
                    className="inline-flex h-6 w-6 items-center justify-center rounded border border-[#2B3544] bg-[#0B0D11] text-[#9AA5B4] hover:border-[#3B82F6] hover:text-[#E6EDF3]"
                  >
                    <Settings className="h-3 w-3" />
                  </button>
                ) : null}
              </div>
            </div>

            {runtimeOverview ? (
              <div className="space-y-1 text-[11px]">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[#9AA5B4]">Detector</span>
                  <span
                    className={`inline-flex items-center gap-1 font-mono-tabular ${
                      activeDetectorModel?.installed ? 'text-[#86EFAC]' : 'text-[#FDE68A]'
                    }`}
                  >
                    {activeDetectorModel?.installed ? (
                      <CheckCircle2 className="h-3 w-3 shrink-0" />
                    ) : (
                      <AlertTriangle className="h-3 w-3 shrink-0" />
                    )}
                    <span className="max-w-[190px] truncate" title={activeDetectorModel?.name}>
                      {activeDetectorModel?.installed
                        ? getModelDisplayName(activeDetectorModel)
                        : 'Not installed'}
                    </span>
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[#9AA5B4]">Inpainter</span>
                  <span
                    className={`inline-flex items-center gap-1 font-mono-tabular ${
                      selectedStrategy === 'flat_background_fill' || activeInpainterModel?.installed
                        ? 'text-[#86EFAC]'
                        : 'text-[#FDE68A]'
                    }`}
                  >
                    {selectedStrategy === 'flat_background_fill' ||
                    activeInpainterModel?.installed ? (
                      <CheckCircle2 className="h-3 w-3 shrink-0" />
                    ) : (
                      <AlertTriangle className="h-3 w-3 shrink-0" />
                    )}
                    <span className="max-w-[190px] truncate">
                      {selectedStrategy === 'flat_background_fill'
                        ? 'Flat-Background Fill'
                        : activeInpainterModel?.installed
                          ? getModelDisplayName(activeInpainterModel)
                          : 'Not installed'}
                    </span>
                  </span>
                </div>
                {activeDetectorModel && !activeDetectorModel.installed ? (
                  <div className="mt-1 space-y-1 rounded border border-[#F59E0B]/40 bg-[#F59E0B]/10 p-2 text-[11px] text-[#FDE68A]">
                    <p className="leading-snug">
                      <span className="font-medium">{getModelDisplayName(activeDetectorModel)}</span> is not installed yet.
                    </p>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        disabled={
                          busyModelId === activeDetectorModel.id ||
                          activeDetectorModel.downloadState.status === 'downloading' ||
                          activeDetectorModel.downloadState.status === 'verifying'
                        }
                        onClick={() => {
                          setInspectorTab('pipeline');
                          setSegmentSectionOpen(true);
                          setDetectorPickerOpen(true);
                          void runCleaningModelAction(activeDetectorModel.id, () =>
                            dataService.phase7a.startModelDownload(activeDetectorModel.id)
                          );
                        }}
                        className="inline-flex items-center gap-1 rounded border border-[#F59E0B]/50 bg-[#0B0D11]/80 px-2 py-0.5 text-[11px] font-medium text-[#FDE68A] hover:bg-[#0B0D11] disabled:opacity-50"
                      >
                        <Download className="h-3 w-3" />
                        <span>
                          {activeDetectorModel.downloadState.status === 'downloading'
                            ? `Downloading ${activeDetectorModel.downloadState.progress}%`
                            : 'Download Detector'}
                        </span>
                      </button>
                      {installedAlternativeDetector ? (
                        <button
                          type="button"
                          onClick={() => void handleSelectDetectorModel(installedAlternativeDetector.id)}
                          className="rounded border border-[#2B3544] bg-[#0B0D11]/80 px-2 py-0.5 text-[11px] text-[#E6EDF3] hover:border-[#3B82F6]"
                        >
                          Use {getModelDisplayName(installedAlternativeDetector)}
                        </button>
                      ) : null}
                    </div>
                  </div>
                ) : null}
                <div className="flex flex-wrap items-center gap-x-2.5 font-mono-tabular text-[10px] text-[#6C7787]">
                  <span>ORT v{runtimeOverview.onnxRuntimeVersion}</span>
                  <span>EP: {runtimeOverview.activeExecutionProvider.toUpperCase()}</span>
                  <span>RSS: {runtimeOverview.memoryUsageMb.rss} MB</span>
                </div>
              </div>
            ) : (
              <p className="text-[11px] text-[#6C7787]">Checking Node.js ONNX Runtime...</p>
            )}
          </div>

          {/* Sticky Inspector Tab Bar */}
          <WorkspacePanelTabs<'pipeline' | 'versions'>
            ariaLabel="Cleaning inspector tabs"
            value={inspectorTab}
            onChange={setInspectorTab}
            tabs={[
              { id: 'pipeline', label: 'Pipeline', busy: hasRunningJob },
              {
                id: 'versions',
                label: 'Clean Versions',
                count: cleaningState?.summary.clean_versions_count ?? 0,
              },
            ]}
          />

          {/* Independently Scrollable Inspector Body */}
          <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-3">
            {inspectorTab === 'pipeline' ? (
              <>
                {/* Stage 1: Comic Text Detection & Instance Segmentation */}
                {(() => {
                  const isDetectorPickerVisible =
                    detectorPickerOpen ??
                    Boolean(activeDetectorModel && !activeDetectorModel.installed);
                  return (
                    <div className="space-y-2">
                      <button
                        type="button"
                        aria-expanded={segmentSectionOpen}
                        onClick={() => setSegmentSectionOpen((prev) => !prev)}
                        className="flex w-full items-center justify-between gap-2 rounded py-0.5 text-left text-xs transition-colors hover:text-white focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#3B82F6]"
                      >
                        <span className="inline-flex min-w-0 items-center gap-1.5 font-medium text-[#E6EDF3]">
                          <ChevronDown
                            className={`h-3.5 w-3.5 shrink-0 text-[#9AA5B4] transition-transform duration-150 ${
                              segmentSectionOpen ? 'rotate-180' : ''
                            }`}
                          />
                          <span className="truncate">
                            1.{' '}
                            {activeDetectorModel?.capability === 'instance_segmentation'
                              ? 'Segment Text & Layout'
                              : 'Detect Text & Bubbles'}
                          </span>
                        </span>
                        <span className="shrink-0 font-mono-tabular text-[11px] text-[#9AA5B4]">
                          {cleaningState?.summary.detections_count ?? 0} found
                          {(cleaningState?.summary.segmentation_masks_count ?? 0) > 0
                            ? ` · ${cleaningState?.summary.segmentation_masks_count} masks`
                            : ''}
                        </span>
                      </button>

                      {segmentSectionOpen ? (
                        <div className="space-y-2">
                          {/* Inline Detection Model Selector */}
                          {detectorModels.length > 0 ? (
                            <div className="space-y-1.5">
                              <div className="flex items-center justify-between gap-2 text-[11px]">
                                <span className="truncate text-[#9AA5B4]">
                                  Model:{' '}
                                  <span className="font-medium text-[#E6EDF3]">
                                    {activeDetectorModel
                                      ? getModelDisplayName(activeDetectorModel)
                                      : 'None'}
                                  </span>
                                </span>
                                <button
                                  type="button"
                                  aria-expanded={isDetectorPickerVisible}
                                  onClick={() =>
                                    setDetectorPickerOpen(!isDetectorPickerVisible)
                                  }
                                  className="inline-flex shrink-0 items-center gap-1 text-[11px] text-[#93C5FD] transition-colors hover:text-[#BFDBFE]"
                                >
                                  <span>
                                    {isDetectorPickerVisible ? 'Hide models' : 'Change model'}
                                  </span>
                                  <ChevronDown
                                    className={`h-3 w-3 transition-transform duration-150 ${
                                      isDetectorPickerVisible ? 'rotate-180' : ''
                                    }`}
                                  />
                                </button>
                              </div>

                              {isDetectorPickerVisible ? (
                                <div className="space-y-1.5">
                                  {detectorModels.map((model) => {
                                    const isSelected =
                                      runtimeOverview?.config.detectorModelId === model.id;
                                    return (
                                      <InlineModelOptionCard
                                        key={model.id}
                                        model={toModelCardItemFromCleaning(model, isSelected)}
                                        busy={busyModelId === model.id}
                                        onSelect={() => void handleSelectDetectorModel(model.id)}
                                        onDownload={() =>
                                          void runCleaningModelAction(model.id, () =>
                                            dataService.phase7a.startModelDownload(model.id)
                                          )
                                        }
                                        onPause={() =>
                                          void runCleaningModelAction(model.id, () =>
                                            dataService.phase7a.pauseModelDownload(model.id)
                                          )
                                        }
                                        onCancel={() =>
                                          void runCleaningModelAction(model.id, () =>
                                            dataService.phase7a.cancelModelDownload(model.id)
                                          )
                                        }
                                        onValidate={() =>
                                          void runCleaningModelAction(model.id, () =>
                                            dataService.phase7a.validateModel(model.id)
                                          )
                                        }
                                        onRemove={() =>
                                          void runCleaningModelAction(
                                            model.id,
                                            () => dataService.phase7a.removeModel(model.id),
                                            `Removed local files for "${getModelDisplayName(model)}".`
                                          )
                                        }
                                      />
                                    );
                                  })}
                                </div>
                              ) : null}
                            </div>
                          ) : null}

                          <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
                            <Button
                              variant="secondary"
                              size="sm"
                              className="w-full justify-center"
                              disabled={
                                startingJob || hasRunningJob || !activeDetectorModel?.installed
                              }
                              title={
                                activeDetectorModel?.installed
                                  ? activeDetectorModel.capability === 'instance_segmentation'
                                    ? 'Run Koharu RF-DETR Seg 2XL to segment text, onomatopoeia, bubble, and panel contours'
                                    : 'Run RT-DETR-v2 bounding-box detection for text_bubble, text_free, and bubble regions'
                                  : 'Download the selected detector model above or select an installed alternative.'
                              }
                              onClick={() => void handleRunDetection()}
                            >
                              <ScanSearch className="h-3.5 w-3.5 shrink-0" />
                              <span className="truncate">
                                {activeDetectorModel?.capability === 'instance_segmentation'
                                  ? 'Detect & Segment'
                                  : 'Detect Regions'}
                              </span>
                            </Button>
                            <Button
                              variant="secondary"
                              size="sm"
                              className="w-full justify-center"
                              onClick={() => setBatchModalOpen(true)}
                              title="Run text detection and segmentation sequentially across all pages in this chapter or work"
                            >
                              <Layers className="h-3.5 w-3.5 shrink-0" />
                              <span className="truncate">
                                {batchJob && ACTIVE_BATCH_STATUSES.has(batchJob.status)
                                  ? `Batch (${batchJob.completed_pages + batchJob.skipped_pages + batchJob.failed_pages}/${batchJob.total_pages})`
                                  : 'Batch All Pages'}
                              </span>
                            </Button>
                          </div>
                        </div>
                      ) : null}
                    </div>
                  );
                })()}

                {/* Stage 2: Class Selection & Circular Mask Expansion (0–15 px) */}
                <div className="space-y-2 border-t border-[#222A36] pt-2.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-[#E6EDF3]">2. Mask Classes &amp; Expansion</span>
                    <span className="font-mono-tabular text-[11px] text-[#9AA5B4]">
                      {rebuildingMask
                        ? 'Updating...'
                        : cleaningState?.active_mask
                          ? cleaningState.active_mask.source_type === 'provider_generated'
                            ? 'Generated'
                            : cleaningState.active_mask.source_type === 'edited_from_provider'
                              ? 'Edited'
                              : 'Manual'
                          : 'No mask'}
                    </span>
                  </div>

                  {/* 4 Independent Class Toggles */}
                  <div className="grid grid-cols-2 gap-1.5 text-[11px]">
                    {(
                      [
                        {
                          key: 'text' as const,
                          label: 'Text',
                          count: cleaningState?.summary.text_detections_count ?? 0,
                          dot: 'bg-[#22C55E]',
                        },
                        {
                          key: 'onomatopoeia' as const,
                          label: 'Onomatopoeia',
                          count: cleaningState?.summary.onomatopoeia_detections_count ?? 0,
                          dot: 'bg-[#F59E0B]',
                        },
                        {
                          key: 'bubble' as const,
                          label: 'Bubble',
                          count: cleaningState?.summary.bubble_detections_count ?? 0,
                          dot: 'bg-[#06B6D4]',
                        },
                        {
                          key: 'panel' as const,
                          label: 'Panel',
                          count: cleaningState?.summary.panel_detections_count ?? 0,
                          dot: 'bg-[#A855F7]',
                        },
                      ] as const
                    ).map((item) => {
                      const checked = enabledClasses[item.key];
                      return (
                        <label
                          key={item.key}
                          className={`flex cursor-pointer items-center justify-between gap-1.5 rounded border px-2 py-1.5 transition-colors ${
                            checked
                              ? 'border-[#3B82F6]/60 bg-[#3B82F6]/10 text-[#E6EDF3]'
                              : 'border-[#222A36] bg-[#0B0D11] text-[#9AA5B4] hover:border-[#2B3544]'
                          }`}
                        >
                          <span className="flex items-center gap-1.5 min-w-0">
                            <input
                              type="checkbox"
                              checked={checked}
                              disabled={rebuildingMask || hasRunningJob}
                              onChange={() => handleToggleClass(item.key)}
                              className="h-3.5 w-3.5 shrink-0 accent-[#3B82F6]"
                            />
                            <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${item.dot}`} />
                            <span className="truncate">{item.label}</span>
                          </span>
                          <span className="font-mono-tabular text-[10px] text-[#6C7787]">
                            {item.count}
                          </span>
                        </label>
                      );
                    })}
                  </div>

                  {/* Safety warning when Bubble or Panel is explicitly enabled */}
                  {enabledClasses.bubble || enabledClasses.panel ? (
                    <div className="flex items-start gap-1.5 rounded border border-[#F59E0B]/40 bg-[#F59E0B]/10 px-2 py-1.5 text-[10px] leading-snug text-[#FDE68A]">
                      <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
                      <span>
                        {enabledClasses.bubble && enabledClasses.panel
                          ? 'Bubble & Panel masks can erase outlines/artwork. Text expansion is not applied to Bubble/Panel instances.'
                          : enabledClasses.bubble
                            ? 'Bubble masks cover full speech bubbles and may remove borders. Text expansion is not applied to Bubble instances.'
                            : 'Panel masks cover entire panel regions and may remove background artwork. Text expansion is not applied to Panel instances.'}
                      </span>
                    </div>
                  ) : null}

                    {/* Mask Expansion Slider (0–15 px, default 8 px, step 1 px) */}
                    <div className="space-y-1 rounded border border-[#222A36] bg-[#0B0D11] px-2.5 py-2">
                      <div className="flex items-center justify-between text-[11px]">
                        <label htmlFor="cleaning-mask-expansion" className="text-[#9AA5B4]">
                          Mask Expansion (Circular)
                        </label>
                        <span className="font-mono-tabular font-medium text-[#E6EDF3]">
                          {maskExpansionPx} px
                        </span>
                      </div>
                      <input
                        id="cleaning-mask-expansion"
                        type="range"
                        min={0}
                        max={15}
                        step={1}
                        value={maskExpansionPx}
                        disabled={hasRunningJob}
                        onChange={(e) => handleMaskExpansionChange(Number(e.target.value))}
                        className="w-full accent-[#3B82F6]"
                      />
                      <div className="flex items-center justify-between font-mono-tabular text-[10px] text-[#6C7787]">
                        <span>0 px (exact)</span>
                        <span>8 px (default)</span>
                        <span>15 px</span>
                      </div>
                    </div>

                  <Button
                    variant="secondary"
                    size="sm"
                    className="w-full justify-center"
                    disabled={
                      startingJob ||
                      hasRunningJob ||
                      rebuildingMask ||
                      ((cleaningState?.detections.length ?? 0) === 0 && !activeDetectorModel?.installed)
                    }
                    title="Rebuild binary mask from selected classes and cached detections (never auto-runs inpainting)"
                    onClick={() => void handleGenerateMask()}
                  >
                    <Wand2 className="h-3.5 w-3.5" />
                    <span>
                      {(cleaningState?.detections.length ?? 0) > 0
                        ? 'Rebuild Mask from Detections'
                        : 'Generate Mask from Text'}
                    </span>
                  </Button>
                  <p className="text-[10px] leading-snug text-[#6C7787]">
                    Adjusting classes or expansion recomputes from unexpanded detections and preserves all manual brush, straight-line, and Magic Wand edits.
                  </p>
                </div>

                {/* Stage 3: Inpainting Model Selection & Execution */}
                {(() => {
                  const activeInpaintingLabel =
                    selectedStrategy === 'flat_background_fill'
                      ? 'Flat-Background Fill'
                      : activeInpainterModel
                        ? getModelDisplayName(activeInpainterModel)
                        : 'Not installed';
                  const activeInpaintingReady =
                    selectedStrategy === 'flat_background_fill' ||
                    Boolean(activeInpainterModel?.installed);
                  const isInpainterPickerVisible =
                    inpainterPickerOpen ??
                    Boolean(
                      selectedStrategy !== 'flat_background_fill' &&
                        activeInpainterModel &&
                        !activeInpainterModel.installed
                    );
                  return (
                    <div className="space-y-2 border-t border-[#222A36] pt-2.5">
                      <button
                        type="button"
                        aria-expanded={inpaintingSectionOpen}
                        onClick={() => setInpaintingSectionOpen((prev) => !prev)}
                        className="flex w-full items-center justify-between gap-2 rounded py-0.5 text-left text-xs transition-colors hover:text-white focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#3B82F6]"
                      >
                        <span className="inline-flex min-w-0 items-center gap-1.5 font-medium text-[#E6EDF3]">
                          <ChevronDown
                            className={`h-3.5 w-3.5 shrink-0 text-[#9AA5B4] transition-transform duration-150 ${
                              inpaintingSectionOpen ? 'rotate-180' : ''
                            }`}
                          />
                          <span className="truncate">3. Run Inpainting</span>
                        </span>
                        <span
                          className={`max-w-[160px] shrink-0 truncate font-mono-tabular text-[11px] ${
                            inpaintingSectionOpen
                              ? 'text-[#6C7787]'
                              : activeInpaintingReady
                                ? 'text-[#9AA5B4]'
                                : 'text-[#FDE68A]'
                          }`}
                          title={activeInpaintingLabel}
                        >
                          {inpaintingSectionOpen
                            ? 'Uses current mask'
                            : activeInpaintingReady
                              ? activeInpaintingLabel
                              : 'Not installed'}
                        </span>
                      </button>

                      {inpaintingSectionOpen ? (
                        <div className="space-y-2">
                          {/* Compact Collapsible Inline Inpainting Model Selector */}
                          <div className="space-y-1.5">
                            <div className="flex items-center justify-between gap-2 text-[11px]">
                              <span className="truncate text-[#9AA5B4]">
                                Model:{' '}
                                <span className="font-medium text-[#E6EDF3]">
                                  {activeInpaintingLabel}
                                </span>
                              </span>
                              <button
                                type="button"
                                aria-expanded={isInpainterPickerVisible}
                                onClick={() =>
                                  setInpainterPickerOpen(!isInpainterPickerVisible)
                                }
                                className="inline-flex shrink-0 items-center gap-1 text-[11px] text-[#93C5FD] transition-colors hover:text-[#BFDBFE]"
                              >
                                <span>
                                  {isInpainterPickerVisible ? 'Hide models' : 'Change model'}
                                </span>
                                <ChevronDown
                                  className={`h-3 w-3 transition-transform duration-150 ${
                                    isInpainterPickerVisible ? 'rotate-180' : ''
                                  }`}
                                />
                              </button>
                            </div>

                            {isInpainterPickerVisible ? (
                              <div
                                className="space-y-1.5"
                                role="group"
                                aria-label="Inpainting models"
                              >
                                {inpainterModels.map((model) => {
                                  const isSelected =
                                    selectedStrategy !== 'flat_background_fill' &&
                                    (selectedStrategy === 'aot_inpainting_onnx'
                                      ? model.id === 'aot-inpainting-onnx'
                                      : model.id === 'lama-manga-onnx');
                                  return (
                                    <InlineModelOptionCard
                                      key={model.id}
                                      model={toModelCardItemFromCleaning(model, isSelected)}
                                      busy={busyModelId === model.id}
                                      onSelect={() => void handleSelectInpainterModel(model.id)}
                                      onDownload={() =>
                                        void runCleaningModelAction(model.id, () =>
                                          dataService.phase7a.startModelDownload(model.id)
                                        )
                                      }
                                      onPause={() =>
                                        void runCleaningModelAction(model.id, () =>
                                          dataService.phase7a.pauseModelDownload(model.id)
                                        )
                                      }
                                      onCancel={() =>
                                        void runCleaningModelAction(model.id, () =>
                                          dataService.phase7a.cancelModelDownload(model.id)
                                        )
                                      }
                                      onValidate={() =>
                                        void runCleaningModelAction(model.id, () =>
                                          dataService.phase7a.validateModel(model.id)
                                        )
                                      }
                                      onRemove={() =>
                                        void runCleaningModelAction(
                                          model.id,
                                          () => dataService.phase7a.removeModel(model.id),
                                          `Removed local files for "${getModelDisplayName(model)}".`
                                        )
                                      }
                                    />
                                  );
                                })}

                                <InlineBuiltInOptionCard
                                  name="Flat-Background Fill"
                                  description="Fast deterministic fill for solid speech bubbles with border protection. No download needed."
                                  details="Samples border pixels around each masked region and fills solid interiors cleanly without running neural inference. Regions with high border variance (textured artwork or screentones) are protected from flat overpainting; use LaMa or AOT for illustrated backgrounds."
                                  selected={selectedStrategy === 'flat_background_fill'}
                                  busy={busyModelId === 'flat_background_fill'}
                                  onSelect={() => void handleSelectFlatFill()}
                                />
                              </div>
                            ) : null}
                          </div>

                          <Button
                            variant="primary"
                            size="sm"
                            className="w-full justify-center"
                            disabled={
                              startingJob ||
                              hasRunningJob ||
                              (!cleaningState?.active_mask && !maskDirty) ||
                              (selectedStrategy !== 'flat_background_fill' &&
                                !activeInpainterModel?.installed)
                            }
                            title={
                              selectedStrategy !== 'flat_background_fill' &&
                              !activeInpainterModel?.installed
                                ? 'Download or select an installed inpainting model above, or select Flat-Background Fill.'
                                : !cleaningState?.active_mask && !maskDirty
                                  ? 'Generate or paint and save a mask first.'
                                  : 'Run inpainting on Original image using the current mask'
                            }
                            onClick={() => void handleRunInpainting()}
                          >
                            <Sparkles className="h-3.5 w-3.5" />
                            <span>
                              {selectedStrategy === 'flat_background_fill'
                                ? 'Run Flat-Background Fill'
                                : 'Run Neural Inpainting'}
                            </span>
                          </Button>
                        </div>
                      ) : null}
                    </div>
                  );
                })()}

                {/* Live / Recent Job Status Strip */}
                {latestJob ? (
                  <div className="space-y-1.5 rounded border border-[#222A36] bg-[#0B0D11] p-2.5">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-1.5 font-medium text-[#E6EDF3]">
                        {ACTIVE_JOB_STATUSES.has(latestJob.status) ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin text-[#3B82F6]" />
                        ) : latestJob.status === 'failed' ? (
                          <XCircle className="h-3.5 w-3.5 text-[#DC2626]" />
                        ) : latestJob.status === 'cancelled' ? (
                          <X className="h-3.5 w-3.5 text-[#9AA5B4]" />
                        ) : (
                          <CheckCircle2 className="h-3.5 w-3.5 text-[#22C55E]" />
                        )}
                        <span className="capitalize">{latestJob.status.replace('_', ' ')}</span>
                      </div>
                      <span className="font-mono-tabular text-[11px] text-[#9AA5B4]">
                        {Math.round(
                          latestJob.progress > 1 ? latestJob.progress : (latestJob.progress ?? 0) * 100
                        )}
                        %
                      </span>
                    </div>

                    <div className="h-1.5 w-full overflow-hidden rounded bg-[#12161D]">
                      <div
                        style={{
                          width: `${Math.min(
                            100,
                            Math.round(
                              latestJob.progress > 1
                                ? latestJob.progress
                                : (latestJob.progress ?? 0) * 100
                            )
                          )}%`,
                        }}
                        className={`h-full transition-all ${
                          latestJob.status === 'failed'
                            ? 'bg-[#DC2626]'
                            : latestJob.status === 'cancelled'
                              ? 'bg-[#6C7787]'
                              : 'bg-[#3B82F6]'
                        }`}
                      />
                    </div>

                    <div className="text-[11px] text-[#9AA5B4]">{latestJob.stage}</div>

                    {latestJob.error_message ? (
                      <div className="rounded border border-[#DC2626]/40 bg-[#DC2626]/10 px-2 py-1 text-[11px] text-[#FCA5A5]">
                        {latestJob.error_message}
                      </div>
                    ) : null}

                    <div className="flex items-center justify-between gap-2 pt-0.5">
                      <div className="flex items-center gap-1.5">
                        {ACTIVE_JOB_STATUSES.has(latestJob.status) ? (
                          <Button
                            variant="danger"
                            size="sm"
                            onClick={() => void handleCancelJob(latestJob.id)}
                          >
                            <X className="h-3 w-3" />
                            <span>Cancel</span>
                          </Button>
                        ) : null}
                        {latestJob.status === 'failed' || latestJob.status === 'cancelled' ? (
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() => void handleRetryJob(latestJob.id)}
                          >
                            <RotateCcw className="h-3 w-3" />
                            <span>Retry</span>
                          </Button>
                        ) : null}
                      </div>
                      {latestJob.logs ? (
                        <button
                          type="button"
                          onClick={() => setLogsExpanded((v) => !v)}
                          className="inline-flex items-center gap-1 text-[11px] text-[#9AA5B4] hover:text-[#E6EDF3]"
                        >
                          <span>Logs</span>
                          {logsExpanded ? (
                            <ChevronUp className="h-3 w-3" />
                          ) : (
                            <ChevronDown className="h-3 w-3" />
                          )}
                        </button>
                      ) : null}
                    </div>

                    {logsExpanded && latestJob.logs ? (
                      <pre className="max-h-36 overflow-auto rounded border border-[#222A36] bg-[#12161D] p-2 font-mono text-[10px] leading-relaxed text-[#9AA5B4] whitespace-pre-wrap">
                        {latestJob.logs}
                      </pre>
                    ) : null}
                  </div>
                ) : null}
              </>
            ) : (
              /* Clean Versions Tab (full scrollable height) */
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-[#E6EDF3]">
                    Page {selectedPage.page_number} Clean History
                  </span>
                  <span className="font-mono-tabular text-[10px] text-[#6C7787]">
                    {cleaningState &&
                    cleaningState.clean_versions.length >
                      (cleaningState.summary.clean_versions_count ?? 0)
                      ? `${cleaningState.clean_versions.length} total · Original preserved`
                      : 'Original preserved'}
                  </span>
                </div>

                {!cleaningState || cleaningState.clean_versions.length === 0 ? (
                  <div className="rounded border border-dashed border-[#222A36] bg-[#0B0D11] p-4 text-center text-xs text-[#6C7787]">
                    No clean versions yet. Run inpainting from the Pipeline tab or import an externally cleaned page.
                  </div>
                ) : (
                  <div className="space-y-2">
                    {cleaningState.clean_versions.map((ver) => {
                      const isRejected = ver.status === 'rejected';
                      const isPreviewed = !isRejected && inspectedCleanVersion?.id === ver.id;
                      return (
                        <div
                          key={ver.id}
                          className={`rounded border p-2.5 text-xs transition-colors ${
                            ver.is_approved && ver.status === 'approved'
                              ? 'border-[#22C55E]/50 bg-[#22C55E]/5'
                              : isRejected
                                ? 'border-[#222A36]/70 bg-[#0B0D11]/60 opacity-65'
                                : isPreviewed
                                  ? 'border-[#3B82F6]/60 bg-[#0B0D11]'
                                  : 'border-[#222A36] bg-[#0B0D11]'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span
                              className={`font-medium ${
                                isRejected ? 'text-[#9AA5B4] line-through' : 'text-[#E6EDF3]'
                              }`}
                            >
                              {ver.source_type === 'external_import'
                                ? 'External Import'
                                : `Inpainting (${ver.provider_id ?? 'provider'})`}
                            </span>
                            <span
                              className={`text-[11px] font-medium ${
                                ver.is_approved && ver.status === 'approved'
                                  ? 'text-[#86EFAC]'
                                  : isRejected
                                    ? 'text-[#9AA5B4] line-through'
                                    : 'text-[#60A5FA]'
                              }`}
                            >
                              {ver.is_approved && ver.status === 'approved'
                                ? 'Approved'
                                : isRejected
                                  ? 'Rejected'
                                  : 'Candidate'}
                            </span>
                          </div>

                          <div className="mt-1 flex items-center gap-2 font-mono-tabular text-[10px] text-[#9AA5B4]">
                            <span>
                              {ver.width ?? '?'}×{ver.height ?? '?'} px
                            </span>
                            <span>·</span>
                            <span>{new Date(ver.created_at).toLocaleTimeString()}</span>
                          </div>

                          {ver.dimension_mismatch ? (
                            <div className="mt-1 flex items-center gap-1 text-[10px] text-[#FDE68A]">
                              <AlertTriangle className="h-3 w-3 shrink-0" />
                              <span>Dimensions differ from original page</span>
                            </div>
                          ) : null}

                          {isRejected ? (
                            <div className="mt-1.5 text-[10px] text-[#6C7787]">
                              Discarded from active preview · archived in history
                            </div>
                          ) : (
                            <div className="mt-2 flex flex-wrap items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => {
                                  setPreviewVersionId(ver.id);
                                  setViewMode('side_by_side');
                                }}
                                className="rounded border border-[#2B3544] bg-[#12161D] px-2 py-0.5 text-[11px] text-[#E6EDF3] hover:border-[#3B82F6]"
                              >
                                Compare
                              </button>
                              {!ver.is_approved ? (
                                <button
                                  type="button"
                                  disabled={busyVersionId === ver.id}
                                  onClick={() => void handleApproveVersion(ver.id)}
                                  className="inline-flex items-center gap-1 rounded border border-[#22C55E]/50 bg-[#22C55E]/15 px-2 py-0.5 text-[11px] font-medium text-[#86EFAC] hover:bg-[#22C55E]/25 disabled:opacity-50"
                                >
                                  <Check className="h-3 w-3" />
                                  <span>Approve Clean Version</span>
                                </button>
                              ) : onOpenImageEditor ? (
                                <button
                                  type="button"
                                  onClick={onOpenImageEditor}
                                  className="inline-flex items-center gap-1 rounded border border-[#3B82F6]/60 bg-[#3B82F6]/15 px-2 py-0.5 text-[11px] font-medium text-[#93C5FD] hover:bg-[#3B82F6]/25"
                                >
                                  <ImageIcon className="h-3 w-3" />
                                  <span>Open in Typeset Editor</span>
                                </button>
                              ) : null}
                              <button
                                type="button"
                                disabled={busyVersionId === ver.id}
                                onClick={() => void handleRejectVersion(ver.id)}
                                className="rounded border border-[#2B3544] px-2 py-0.5 text-[11px] text-[#9AA5B4] hover:border-[#DC2626]/50 hover:text-[#FCA5A5] disabled:opacity-50"
                              >
                                Reject
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
        </aside>
          </>
        ) : null}
      </div>

      <WorkspaceStatusBar
        left={
          <>
            <span className="font-mono-tabular text-[#C9D3DF]">
              {imageDims.width > 0 ? `${imageDims.width} × ${imageDims.height}px` : 'Loading...'}
            </span>
            <span className="text-[#2D3748]">·</span>
            <span className="font-mono-tabular">
              {Math.round((viewMode === 'side_by_side' ? compareZoom : zoom) * 100)}%
            </span>
            {viewMode === 'mask_overlay' ? (
              <>
                <span className="text-[#2D3748]">·</span>
                <span className="inline-flex items-center gap-1.5 text-[#C9D3DF]">
                  <span
                    aria-hidden="true"
                    className="inline-block h-2.5 w-2.5 rounded-sm border border-white/30"
                    style={{ backgroundColor: maskOverlayColor }}
                  />
                  <span>
                    {brushTool === 'line_add'
                      ? 'Line Add'
                      : brushTool === 'line_erase'
                        ? 'Line Erase'
                        : brushTool === 'magic_wand'
                          ? 'Magic Wand'
                          : brushTool === 'erase'
                            ? 'Erase Brush'
                            : brushTool === 'pan'
                              ? 'Pan'
                              : 'Add Brush'}
                  </span>
                </span>
              </>
            ) : null}
          </>
        }
        right={
          <span className="hidden md:inline text-[#6C7787]">
            Scroll zoom · Space+Drag / Middle-drag pan
            {viewMode === 'mask_overlay' ? ' · Ctrl+Z/Y Undo/Redo' : ''}
          </span>
        }
      />

      <BatchDetectionModal
        open={batchModalOpen}
        onClose={() => setBatchModalOpen(false)}
        chapterPageCount={pages.length}
        detectorModelName={activeDetectorModel?.name ?? 'RF-DETR Seg 2XL'}
        detectorInstalled={Boolean(activeDetectorModel?.installed)}
        batch={batchJob}
        starting={startingBatch}
        cancelling={cancellingBatch}
        onStartBatch={handleStartBatchDetection}
        onCancelBatch={handleCancelBatchDetection}
        onRetryFailed={handleRetryFailedBatch}
        onJumpToPage={(pageId, targetChapterId) => {
          if (targetChapterId === chapterId) {
            void handleSelectPageSafe(pageId);
            setBatchModalOpen(false);
          }
        }}
      />

      <ConfirmDialog
        open={confirmClearOpen}
        onClose={() => setConfirmClearOpen(false)}
        onConfirm={() => void handleConfirmClearMask()}
        title="Clear Active Cleaning Mask"
        message={`Clear the active cleaning mask for Page ${selectedPage.page_number}? Existing clean versions and the original page image will remain untouched.`}
        confirmLabel="Clear Mask"
        destructive
      />
    </div>
  );
}
