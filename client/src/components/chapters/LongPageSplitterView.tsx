import {
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Check,
  Eye,
  Grid2x2,
  Hand,
  Layers,
  Lock,
  PanelLeft,
  PanelRight,
  Plus,
  Redo2,
  RefreshCw,
  Save,
  Scissors,
  Trash2,
  Undo2,
  Unlock,
  Upload,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import type { TextRegionRecord } from '../../../../shared/types/phase5.ts';
import type {
  LongPageSplitRecord,
  SequencePlacementMode,
  SplitCutLine,
  StitchAlignment,
  StitchSourceLayoutRef,
  StitchWidthPolicy,
} from '../../../../shared/types/phase6.ts';
import type { PageDetail } from '../../../../shared/types/project.ts';
import {
  addSplitCutLine,
  computeSplitSegments,
  generateAutomaticCuts,
  moveSplitCutLine,
  normalizeCutLines,
} from '../../../../shared/utils/splitCuts.ts';
import { useAutoDismissNotice } from '../../hooks/useAutoDismissNotice.ts';
import { dataService } from '../../services/httpDataService.ts';
import { Button } from '../ui/Button.tsx';
import { ConfirmDialog } from '../ui/ConfirmDialog.tsx';
import { Modal } from '../ui/Modal.tsx';
import { NoticeBanner } from '../ui/NoticeBanner.tsx';
import {
  ToolbarDivider,
  ToolbarIconButton,
  ToolbarSegmentedControl,
  ToolbarToggleButton,
  WorkspaceEmptyState,
  WorkspacePanelHeader,
  WorkspacePanelTabs,
  WorkspaceStatusBar,
  WorkspaceSubToolbar,
  WorkspaceToolbar,
  type WorkspaceSaveStatus,
} from './workspace/ChapterWorkspacePrimitives.tsx';

interface LongPageSplitterViewProps {
  projectId: string;
  chapterId: string;
  pages: PageDetail[];
  initialSelectedPageIds?: string[];
  onSaveStatusChange?: (status: WorkspaceSaveStatus | null) => void;
  onPagesCreated: (pages: PageDetail[]) => Promise<void> | void;
}

interface CutHistoryEntry {
  cuts: SplitCutLine[];
  segmentOrder: number[];
}

interface MappedOcrOverlayBox {
  id: string;
  reading_order: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

const BAND_HEIGHT = 1200;

export function LongPageSplitterView({
  projectId,
  chapterId,
  pages,
  initialSelectedPageIds,
  onSaveStatusChange,
  onPagesCreated,
}: LongPageSplitterViewProps) {
  const [splits, setSplits] = useState<LongPageSplitRecord[]>([]);
  const [activeSplit, setActiveSplit] = useState<LongPageSplitRecord | null>(null);
  const [stage, setStage] = useState<'stitch' | 'split'>('stitch');
  const [stitchInspectorTab, setStitchInspectorTab] = useState<'settings' | 'preview'>('settings');
  const [leftPanelOpen, setLeftPanelOpen] = useState(true);
  const [rightPanelOpen, setRightPanelOpen] = useState(true);
  const [loadingList, setLoadingList] = useState(true);
  const [stitching, setStitching] = useState(false);
  const [saving, setSaving] = useState(false);
  const [executing, setExecuting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice, clearNotice] = useAutoDismissNotice();

  // Stage 1: Source Page Selection & Stitch Settings
  const [stitchPageIds, setStitchPageIds] = useState<string[]>([]);
  const [rangeStartPageId, setRangeStartPageId] = useState<string>('');
  const [rangeEndPageId, setRangeEndPageId] = useState<string>('');
  const [stitchSpacing, setStitchSpacing] = useState(0);
  const [stitchAlignment, setStitchAlignment] = useState<StitchAlignment>('center');
  const [stitchWidthPolicy, setStitchWidthPolicy] = useState<StitchWidthPolicy>('native_max');
  const [stitchCustomWidth, setStitchCustomWidth] = useState<number>(800);
  const [stitchBgColor, setStitchBgColor] = useState('#000000');
  const [stitchPreviewReady, setStitchPreviewReady] = useState(false);

  // Stage 2: Split Controls & Workspace State
  const [cuts, setCuts] = useState<SplitCutLine[]>([]);
  const [segmentOrder, setSegmentOrder] = useState<number[]>([]);
  const [targetPageHeight, setTargetPageHeight] = useState(1600);
  const [finalPageHeightInput, setFinalPageHeightInput] = useState<string>('');
  const [adaptiveSpacing, setAdaptiveSpacing] = useState(true);
  const [placementMode, setPlacementMode] = useState<SequencePlacementMode>('replace_selected');
  const [selectedCutId, setSelectedCutId] = useState<string | null>(null);
  const [addCutMode, setAddCutMode] = useState(false);
  const [panMode, setPanMode] = useState(false);

  // Undo / Redo
  const [historyPast, setHistoryPast] = useState<CutHistoryEntry[]>([]);
  const [historyFuture, setHistoryFuture] = useState<CutHistoryEntry[]>([]);

  // Workspace zoom, viewport scroll & inspection
  const [viewTab, setViewTab] = useState<'workspace' | 'preview'>('workspace');
  const [zoomScale, setZoomScale] = useState(0.6);
  const [scrollTopPx, setScrollTopPx] = useState(0);
  const [viewportHeightPx, setViewportHeightPx] = useState(560);
  const [inspectionZoom, setInspectionZoom] = useState(1.8);
  const [debouncedCutY, setDebouncedCutY] = useState<number | null>(null);

  // Read-only OCR region reference overlay (mapped across stitched source pages)
  const [ocrOverlays, setOcrOverlays] = useState<MappedOcrOverlayBox[]>([]);
  const [showOcrOverlay, setShowOcrOverlay] = useState(false);

  // Modal zoom preview for an individual resulting segment
  const [inspectedSegment, setInspectedSegment] = useState<{
    outputOrder: number;
    yStart: number;
    yEnd: number;
    width: number;
    height: number;
  } | null>(null);

  // Confirmation & drag state
  const [confirmExecuteOpen, setConfirmExecuteOpen] = useState(false);
  const [replacePreviousOutputs, setReplacePreviousOutputs] = useState(true);
  const [deleteOriginalAssets, setDeleteOriginalAssets] = useState(false);
  const [dragCutState, setDragCutState] = useState<{
    cutId: string;
    startClientY: number;
    startCutY: number;
    snapshotBeforeDrag: CutHistoryEntry;
  } | null>(null);
  const [panDragState, setPanDragState] = useState<{
    startClientX: number;
    startClientY: number;
    startScrollLeft: number;
    startScrollTop: number;
  } | null>(null);

  const uploadInputRef = useRef<HTMLInputElement | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);

  const pageMap = useMemo(() => new Map(pages.map((p) => [p.id, p])), [pages]);

  // Synchronize initial Stitch page selection from Page Manager or all chapter pages
  useEffect(() => {
    const validIds = new Set(pages.map((p) => p.id));
    if (initialSelectedPageIds && initialSelectedPageIds.length > 0) {
      const filtered = initialSelectedPageIds.filter((id) => validIds.has(id));
      if (filtered.length > 0) {
        setStitchPageIds(filtered);
        setRangeStartPageId(filtered[0]);
        setRangeEndPageId(filtered[filtered.length - 1]);
        setStage('stitch');
        setStitchPreviewReady(false);
        return;
      }
    }
    setStitchPageIds((prev) => {
      const kept = prev.filter((id) => validIds.has(id));
      if (kept.length > 0) return kept;
      return pages.map((p) => p.id);
    });
    if (pages.length > 0) {
      setRangeStartPageId((prev) => (prev && validIds.has(prev) ? prev : pages[0].id));
      setRangeEndPageId((prev) =>
        prev && validIds.has(prev) ? prev : pages[pages.length - 1].id
      );
    }
  }, [pages, initialSelectedPageIds]);

  const hydrateSplit = useCallback(
    (split: LongPageSplitRecord, targetStage: 'stitch' | 'split' = 'split') => {
      setActiveSplit(split);
      setCuts(split.cuts);
      const segs = computeSplitSegments(
        split.image_width,
        split.image_height,
        split.cuts,
        split.segment_order
      );
      setSegmentOrder(segs.map((s) => s.segmentIndex));
      setTargetPageHeight(split.target_page_height);
      setFinalPageHeightInput(
        split.final_page_height !== null && split.final_page_height !== undefined
          ? String(split.final_page_height)
          : ''
      );
      setAdaptiveSpacing(split.adaptive_spacing);
      setPlacementMode(
        split.placement_mode ||
          (split.operation_mode === 'stitch_and_split' ? 'replace_selected' : 'append_end')
      );
      if (split.stitch_config) {
        setStitchSpacing(split.stitch_config.spacing ?? 0);
        setStitchAlignment(split.stitch_config.alignment ?? 'center');
        setStitchWidthPolicy(split.stitch_config.widthPolicy ?? 'native_max');
        if (split.stitch_config.customWidth) {
          setStitchCustomWidth(split.stitch_config.customWidth);
        }
        setStitchBgColor(split.stitch_config.backgroundColor ?? '#000000');
        const activeIds = split.stitch_config.pageIds.filter((id) =>
          pages.some((p) => p.id === id)
        );
        if (activeIds.length > 0) {
          setStitchPageIds(activeIds);
        }
      }
      setSelectedCutId(split.cuts[0]?.id ?? null);
      setHistoryPast([]);
      setHistoryFuture([]);
      setScrollTopPx(0);
      setStitchPreviewReady(true);
      setStage(targetStage);
      if (scrollContainerRef.current) {
        scrollContainerRef.current.scrollTop = 0;
      }
      const fitScale = Math.min(
        1,
        Math.max(0.15, Number((720 / Math.max(1, split.image_width)).toFixed(2)))
      );
      setZoomScale(fitScale);
    },
    [pages]
  );

  const loadSplits = useCallback(async () => {
    setLoadingList(true);
    setError(null);
    try {
      const list = await dataService.phase6.listSplits(projectId, chapterId);
      setSplits(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load split history.');
    } finally {
      setLoadingList(false);
    }
  }, [projectId, chapterId]);

  useEffect(() => {
    void loadSplits();
  }, [loadSplits]);

  // Load read-only OCR regions mapped onto the stitched image coordinates (or single image)
  useEffect(() => {
    if (!activeSplit) {
      setOcrOverlays([]);
      return;
    }

    let cancelled = false;

    const loadOverlays = async () => {
      const stitchSources = Array.isArray(activeSplit.metadata?.stitchSources)
        ? (activeSplit.metadata.stitchSources as StitchSourceLayoutRef[])
        : null;

      if (stitchSources && stitchSources.length > 0) {
        const mapped: MappedOcrOverlayBox[] = [];
        for (const src of stitchSources) {
          try {
            const regions: TextRegionRecord[] = await dataService.phase5.listRegions(
              projectId,
              chapterId,
              src.page_id
            );
            const scaleX = src.scaled_width / Math.max(1, src.orig_width);
            const scaleY = src.scaled_height / Math.max(1, src.orig_height);
            for (const reg of regions) {
              mapped.push({
                id: `${src.page_id}:${reg.id}`,
                reading_order: reg.reading_order,
                x: src.x_offset + reg.x * scaleX,
                y: src.y_offset + reg.y * scaleY,
                width: reg.width * scaleX,
                height: reg.height * scaleY,
              });
            }
          } catch {
            // Skip if page no longer active in chapter
          }
        }
        if (!cancelled) setOcrOverlays(mapped);
        return;
      }

      const matchingPage = pages.find(
        (p) =>
          p.original_asset_id === activeSplit.source_asset_id ||
          p.edited_asset_id === activeSplit.source_asset_id
      );
      if (!matchingPage) {
        if (!cancelled) setOcrOverlays([]);
        return;
      }
      try {
        const regions = await dataService.phase5.listRegions(
          projectId,
          chapterId,
          matchingPage.id
        );
        if (!cancelled) {
          setOcrOverlays(
            regions.map((r) => ({
              id: r.id,
              reading_order: r.reading_order,
              x: r.x,
              y: r.y,
              width: r.width,
              height: r.height,
            }))
          );
        }
      } catch {
        if (!cancelled) setOcrOverlays([]);
      }
    };

    void loadOverlays();
    return () => {
      cancelled = true;
    };
  }, [activeSplit, pages, projectId, chapterId]);

  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const updateHeight = () => setViewportHeightPx(Math.max(240, el.clientHeight));
    updateHeight();
    const ro = new ResizeObserver(updateHeight);
    ro.observe(el);
    return () => ro.disconnect();
  }, [activeSplit, viewTab, stage]);

  // Estimate stitched dimensions in Stage 1 before calling server
  const stitchEstimate = useMemo(() => {
    const selected = stitchPageIds
      .map((id) => pageMap.get(id))
      .filter((p): p is PageDetail => Boolean(p));
    if (selected.length === 0) {
      return { count: 0, width: 0, height: 0, mixedWidths: false };
    }
    const widths = selected.map((p) => p.width ?? 800);
    const heights = selected.map((p) => p.height ?? 1200);
    const minW = Math.min(...widths);
    const maxW = Math.max(...widths);
    const mixedWidths = minW !== maxW;

    let targetW: number | null = null;
    if (stitchWidthPolicy === 'fit_max') targetW = maxW;
    else if (stitchWidthPolicy === 'fit_min') targetW = minW;
    else if (stitchWidthPolicy === 'custom') targetW = Math.max(64, stitchCustomWidth || 800);

    const estHeights = selected.map((p, idx) => {
      const w = widths[idx];
      const h = heights[idx];
      if (targetW === null || w === targetW) return h;
      return Math.max(1, Math.round(h * (targetW / Math.max(1, w))));
    });
    const totalH =
      estHeights.reduce((a, b) => a + b, 0) +
      Math.max(0, stitchSpacing) * Math.max(0, selected.length - 1);

    return {
      count: selected.length,
      width: targetW ?? maxW,
      height: totalH,
      mixedWidths,
    };
  }, [stitchPageIds, pageMap, stitchWidthPolicy, stitchCustomWidth, stitchSpacing]);

  const segments = useMemo(() => {
    if (!activeSplit) return [];
    return computeSplitSegments(
      activeSplit.image_width,
      activeSplit.image_height,
      cuts,
      segmentOrder
    );
  }, [activeSplit, cuts, segmentOrder]);

  const selectedCut = useMemo(
    () => cuts.find((c) => c.id === selectedCutId) ?? null,
    [cuts, selectedCutId]
  );

  useEffect(() => {
    if (!selectedCut) {
      setDebouncedCutY(null);
      return;
    }
    const timer = window.setTimeout(() => {
      setDebouncedCutY(selectedCut.y);
    }, 90);
    return () => window.clearTimeout(timer);
  }, [selectedCut]);

  const toggleStitchPage = (pageId: string) => {
    setStitchPageIds((prev) =>
      prev.includes(pageId) ? prev.filter((id) => id !== pageId) : [...prev, pageId]
    );
    setStitchPreviewReady(false);
  };

  const moveStitchOrder = (idx: number, delta: -1 | 1) => {
    const target = idx + delta;
    if (target < 0 || target >= stitchPageIds.length) return;
    setStitchPageIds((prev) => {
      const next = [...prev];
      const [moved] = next.splice(idx, 1);
      next.splice(target, 0, moved);
      return next;
    });
    setStitchPreviewReady(false);
  };

  const handleApplyRange = () => {
    const idxA = pages.findIndex((p) => p.id === rangeStartPageId);
    const idxB = pages.findIndex((p) => p.id === rangeEndPageId);
    if (idxA === -1 || idxB === -1) return;
    const start = Math.min(idxA, idxB);
    const end = Math.max(idxA, idxB);
    setStitchPageIds(pages.slice(start, end + 1).map((p) => p.id));
    setStitchPreviewReady(false);
  };

  const handleSelectAllStitchPages = () => {
    setStitchPageIds(pages.map((p) => p.id));
    if (pages.length > 0) {
      setRangeStartPageId(pages[0].id);
      setRangeEndPageId(pages[pages.length - 1].id);
    }
    setStitchPreviewReady(false);
  };

  const handleStitchPages = async (proceedImmediately = false) => {
    if (stitchPageIds.length === 0) {
      setError('Select at least 1 chapter page to stitch.');
      return;
    }
    setStitching(true);
    setError(null);
    setNotice(null);
    try {
      const parsedFinal = finalPageHeightInput.trim() ? Number(finalPageHeightInput) : null;
      const payload = {
        pageIds: stitchPageIds,
        spacing: stitchSpacing,
        alignment: stitchAlignment,
        widthPolicy: stitchWidthPolicy,
        customWidth: stitchWidthPolicy === 'custom' ? stitchCustomWidth : null,
        backgroundColor: stitchBgColor,
        target_page_height: targetPageHeight,
        final_page_height: parsedFinal && Number.isFinite(parsedFinal) ? parsedFinal : null,
        adaptive_spacing: adaptiveSpacing,
      };

      let result: LongPageSplitRecord;
      if (
        activeSplit &&
        activeSplit.operation_mode === 'stitch_and_split' &&
        activeSplit.status === 'draft'
      ) {
        result = await dataService.phase6.restitchSplit(
          projectId,
          chapterId,
          activeSplit.id,
          payload
        );
        setSplits((prev) => prev.map((s) => (s.id === result.id ? result : s)));
      } else {
        result = await dataService.phase6.createStitchSplit(projectId, chapterId, payload);
        setSplits((prev) => [result, ...prev]);
      }

      hydrateSplit(result, proceedImmediately ? 'split' : 'stitch');
      setNotice(
        `Stitched ${stitchPageIds.length} page(s) into continuous ${result.image_width} × ${result.image_height} px image. Source pages remain untouched.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to stitch selected pages.');
    } finally {
      setStitching(false);
    }
  };

  const handleUploadExternalFallback = async (file: File) => {
    setStitching(true);
    setError(null);
    setNotice(null);
    try {
      const parsedFinal = finalPageHeightInput.trim() ? Number(finalPageHeightInput) : null;
      const created = await dataService.phase6.createSplitFromUpload(projectId, chapterId, file, {
        target_page_height: targetPageHeight,
        final_page_height: parsedFinal && Number.isFinite(parsedFinal) ? parsedFinal : null,
        adaptive_spacing: adaptiveSpacing,
      });
      setSplits((prev) => [created, ...prev]);
      hydrateSplit(created, 'split');
      setNotice(
        `Loaded "${created.source_file_name}" (${created.image_width} × ${created.image_height} px).`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load external image.');
    } finally {
      setStitching(false);
    }
  };

  const commitCutChange = useCallback(
    (nextCuts: SplitCutLine[], nextOrder?: number[], recordHistory = true) => {
      if (!activeSplit) return;
      if (recordHistory) {
        setHistoryPast((prev) => [...prev.slice(-49), { cuts, segmentOrder }]);
        setHistoryFuture([]);
      }
      const normalized = normalizeCutLines(nextCuts, activeSplit.image_height);
      const nextSegs = computeSplitSegments(
        activeSplit.image_width,
        activeSplit.image_height,
        normalized,
        nextOrder ?? segmentOrder
      );
      setCuts(normalized);
      setSegmentOrder(nextSegs.map((s) => s.segmentIndex));
    },
    [activeSplit, cuts, segmentOrder]
  );

  const handleUndo = useCallback(() => {
    if (historyPast.length === 0) return;
    const prev = historyPast[historyPast.length - 1];
    setHistoryFuture((f) => [{ cuts, segmentOrder }, ...f]);
    setHistoryPast((p) => p.slice(0, -1));
    setCuts(prev.cuts);
    setSegmentOrder(prev.segmentOrder);
  }, [historyPast, cuts, segmentOrder]);

  const handleRedo = useCallback(() => {
    if (historyFuture.length === 0) return;
    const next = historyFuture[0];
    setHistoryPast((p) => [...p, { cuts, segmentOrder }]);
    setHistoryFuture((f) => f.slice(1));
    setCuts(next.cuts);
    setSegmentOrder(next.segmentOrder);
  }, [historyFuture, cuts, segmentOrder]);

  const handleDistributeCuts = () => {
    if (!activeSplit) return;
    const parsedFinal = finalPageHeightInput.trim() ? Number(finalPageHeightInput) : null;
    const generated = generateAutomaticCuts(
      activeSplit.image_height,
      targetPageHeight,
      parsedFinal && Number.isFinite(parsedFinal) ? parsedFinal : null
    );
    commitCutChange(generated, generated.map((_, i) => i).concat([generated.length]));
    setSelectedCutId(generated[0]?.id ?? null);
    setNotice(
      `Distributed ${generated.length} cut line(s) across ${generated.length + 1} output page(s).`
    );
  };

  const handleAddCutAtY = (yPos: number) => {
    if (!activeSplit) return;
    const { cuts: added, addedId } = addSplitCutLine(cuts, yPos, activeSplit.image_height);
    commitCutChange(added);
    if (addedId) setSelectedCutId(addedId);
    setAddCutMode(false);
  };

  const handleMoveCutY = useCallback(
    (cutId: string, nextY: number, recordHistory = true) => {
      if (!activeSplit) return;
      const updated = moveSplitCutLine(
        cuts,
        cutId,
        nextY,
        activeSplit.image_height,
        targetPageHeight,
        adaptiveSpacing
      );
      if (recordHistory) {
        commitCutChange(updated);
      } else {
        setCuts(updated);
      }
    },
    [activeSplit, cuts, targetPageHeight, adaptiveSpacing, commitCutChange]
  );

  const handleDeleteCut = useCallback(
    (cutId: string) => {
      const next = cuts.filter((c) => c.id !== cutId);
      commitCutChange(next);
      if (selectedCutId === cutId) {
        setSelectedCutId(next[0]?.id ?? null);
      }
    },
    [cuts, selectedCutId, commitCutChange]
  );

  const handleToggleCutLock = (cutId: string) => {
    commitCutChange(cuts.map((c) => (c.id === cutId ? { ...c, locked: !c.locked } : c)));
  };

  // Dragging cut lines
  useEffect(() => {
    if (!dragCutState || !activeSplit) return;

    const handleMove = (e: PointerEvent) => {
      const deltaScreenY = e.clientY - dragCutState.startClientY;
      const deltaDocY = deltaScreenY / Math.max(0.05, zoomScale);
      const nextY = Math.round(dragCutState.startCutY + deltaDocY);
      const updated = moveSplitCutLine(
        dragCutState.snapshotBeforeDrag.cuts,
        dragCutState.cutId,
        nextY,
        activeSplit.image_height,
        targetPageHeight,
        adaptiveSpacing
      );
      setCuts(updated);
    };

    const handleUp = () => {
      setHistoryPast((prev) => [...prev.slice(-49), dragCutState.snapshotBeforeDrag]);
      setHistoryFuture([]);
      setDragCutState(null);
    };

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    return () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
    };
  }, [dragCutState, activeSplit, zoomScale, targetPageHeight, adaptiveSpacing]);

  // Drag-to-pan canvas
  useEffect(() => {
    if (!panDragState) return;
    const el = scrollContainerRef.current;
    if (!el) return;

    const handleMove = (e: MouseEvent) => {
      el.scrollLeft = panDragState.startScrollLeft - (e.clientX - panDragState.startClientX);
      el.scrollTop = panDragState.startScrollTop - (e.clientY - panDragState.startClientY);
    };
    const handleUp = () => setPanDragState(null);

    window.addEventListener('mousemove', handleMove);
    window.addEventListener('mouseup', handleUp);
    return () => {
      window.removeEventListener('mousemove', handleMove);
      window.removeEventListener('mouseup', handleUp);
    };
  }, [panDragState]);

  const handleWorkspaceKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (!activeSplit) return;
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      if (e.shiftKey) handleRedo();
      else handleUndo();
      return;
    }
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'y') {
      e.preventDefault();
      handleRedo();
      return;
    }
    if (!selectedCut) return;
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      const step = e.shiftKey ? 10 : 1;
      const delta = e.key === 'ArrowUp' ? -step : step;
      handleMoveCutY(selectedCut.id, selectedCut.y + delta);
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      handleDeleteCut(selectedCut.id);
    }
  };

  const handleSaveDraft = async () => {
    if (!activeSplit) return;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const parsedFinal = finalPageHeightInput.trim() ? Number(finalPageHeightInput) : null;
      const updated = await dataService.phase6.updateSplit(projectId, chapterId, activeSplit.id, {
        target_page_height: targetPageHeight,
        final_page_height: parsedFinal && Number.isFinite(parsedFinal) ? parsedFinal : null,
        adaptive_spacing: adaptiveSpacing,
        cuts,
        segment_order: segmentOrder,
        placement_mode: placementMode,
      });
      setActiveSplit(updated);
      setSplits((prev) => prev.map((s) => (s.id === updated.id ? updated : s)));
      setNotice('Stitch & Split operation draft saved.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save split draft.');
    } finally {
      setSaving(false);
    }
  };

  const canDeleteOriginals = Boolean(
    activeSplit &&
      (activeSplit.source_page_ids.length > 0 || activeSplit.operation_mode === 'single_image')
  );
  const willDeleteOriginals =
    canDeleteOriginals && placementMode === 'replace_selected' && deleteOriginalAssets;

  const handleExecuteSplit = async () => {
    if (!activeSplit) return;
    setExecuting(true);
    setError(null);
    setNotice(null);
    try {
      const parsedFinal = finalPageHeightInput.trim() ? Number(finalPageHeightInput) : null;
      const res = await dataService.phase6.executeSplit(projectId, chapterId, activeSplit.id, {
        cuts,
        segment_order: segmentOrder,
        target_page_height: targetPageHeight,
        final_page_height: parsedFinal && Number.isFinite(parsedFinal) ? parsedFinal : null,
        adaptive_spacing: adaptiveSpacing,
        placementMode,
        replacePreviousOutputs: activeSplit.output_pages.length > 0 && replacePreviousOutputs,
        deleteOriginalAssets: willDeleteOriginals,
      });
      setActiveSplit(res.split);
      setSplits((prev) => prev.map((s) => (s.id === res.split.id ? res.split : s)));
      setConfirmExecuteOpen(false);
      await onPagesCreated(res.allChapterPages);
      const delSummary = res.deletedOriginalAssets;
      if (willDeleteOriginals && delSummary) {
        const freedKb = (delSummary.freedBytes / 1024).toFixed(1);
        const skippedNote =
          delSummary.skippedReferences.length > 0
            ? ` ${delSummary.skippedReferences.length} original asset(s) were kept because they are still referenced elsewhere.`
            : '';
        setNotice(
          `Generated ${res.createdPages.length} new chapter page(s) and permanently deleted ${delSummary.deletedCount} original source image(s) (${freedKb} KB freed).${skippedNote}`
        );
      } else {
        setNotice(
          `Generated ${res.createdPages.length} new chapter page(s) (${placementMode.replace('_', ' ')}). All original source page assets remain preserved.`
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to generate split pages.');
    } finally {
      setExecuting(false);
    }
  };

  const moveSegmentOrder = (idx: number, delta: -1 | 1) => {
    const target = idx + delta;
    if (target < 0 || target >= segmentOrder.length) return;
    const next = [...segmentOrder];
    const [moved] = next.splice(idx, 1);
    next.splice(target, 0, moved);
    commitCutChange(cuts, next);
  };

  const scrollToDocY = (docY: number) => {
    const el = scrollContainerRef.current;
    if (!el || !activeSplit) return;
    const clampedY = Math.max(0, Math.min(activeSplit.image_height, docY));
    el.scrollTop = Math.max(0, clampedY * zoomScale - el.clientHeight * 0.4);
  };

  const visibleBands = useMemo(() => {
    if (!activeSplit) return [];
    const totalBands = Math.ceil(activeSplit.image_height / BAND_HEIGHT);
    const docViewTop = scrollTopPx / Math.max(0.05, zoomScale);
    const docViewBottom = (scrollTopPx + viewportHeightPx) / Math.max(0.05, zoomScale);
    const firstBand = Math.max(0, Math.floor((docViewTop - BAND_HEIGHT) / BAND_HEIGHT));
    const lastBand = Math.min(totalBands - 1, Math.floor((docViewBottom + BAND_HEIGHT) / BAND_HEIGHT));

    const bands: Array<{ index: number; top: number; height: number }> = [];
    for (let i = firstBand; i <= lastBand; i++) {
      const top = i * BAND_HEIGHT;
      const height = Math.min(BAND_HEIGHT, activeSplit.image_height - top);
      if (height > 0) {
        bands.push({ index: i, top, height });
      }
    }
    return bands;
  }, [activeSplit, scrollTopPx, viewportHeightPx, zoomScale]);

  const stageDisplayWidth = activeSplit ? Math.round(activeSplit.image_width * zoomScale) : 720;
  const stageDisplayHeight = activeSplit ? Math.round(activeSplit.image_height * zoomScale) : 800;
  const stitchSelectedSet = useMemo(() => new Set(stitchPageIds), [stitchPageIds]);

  useEffect(() => {
    if (!onSaveStatusChange) return;
    if (stitching) {
      onSaveStatusChange({ tone: 'saving', label: 'Stitching pages...' });
    } else if (executing) {
      onSaveStatusChange({ tone: 'saving', label: 'Generating pages...' });
    } else if (saving) {
      onSaveStatusChange({ tone: 'saving', label: 'Saving draft...' });
    } else {
      onSaveStatusChange(null);
    }
  }, [stitching, executing, saving, onSaveStatusChange]);

  useEffect(() => {
    if (stitchPreviewReady && stage === 'stitch') {
      setStitchInspectorTab('preview');
    }
  }, [stitchPreviewReady, stage]);

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-[#090B0F]">
      {/* Hidden external upload input shared across toolbar & settings */}
      <input
        ref={uploadInputRef}
        type="file"
        accept=".png,.jpg,.jpeg,.webp,image/png,image/jpeg,image/webp"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) void handleUploadExternalFallback(file);
          e.target.value = '';
        }}
      />

      {/* Unified Contextual Toolbar */}
      <WorkspaceToolbar
        left={
          <>
            {stage === 'split' && activeSplit ? (
              <ToolbarIconButton
                active={leftPanelOpen}
                onClick={() => setLeftPanelOpen((v) => !v)}
                title={leftPanelOpen ? 'Hide split controls' : 'Show split controls'}
              >
                <PanelLeft className="h-3.5 w-3.5" />
              </ToolbarIconButton>
            ) : null}

            <ToolbarSegmentedControl<'stitch' | 'split'>
              ariaLabel="Stitch and Split stage"
              value={stage}
              onChange={(next) => {
                if (next === 'split' && !activeSplit) return;
                setStage(next);
              }}
              options={[
                {
                  id: 'stitch',
                  label: '1. Select & Stitch',
                  icon: <Layers className="h-3.5 w-3.5" />,
                },
                {
                  id: 'split',
                  label: '2. Split Image',
                  icon: <Scissors className="h-3.5 w-3.5" />,
                  disabled: !activeSplit,
                },
              ]}
            />

            <Button
              variant="ghost"
              size="xs"
              onClick={() => {
                setActiveSplit(null);
                setStitchPreviewReady(false);
                setStitchInspectorTab('settings');
                handleSelectAllStitchPages();
                setStage('stitch');
              }}
            >
              <Plus className="h-3.5 w-3.5" />
              <span>New</span>
            </Button>
          </>
        }
        center={
          stage === 'split' && activeSplit ? (
            <div className="flex flex-wrap items-center gap-1.5">
              <ToolbarSegmentedControl<'workspace' | 'preview'>
                ariaLabel="Split workspace view"
                value={viewTab}
                onChange={setViewTab}
                options={[
                  { id: 'workspace', label: 'Cutting Workspace' },
                  { id: 'preview', label: `Split Preview (${segments.length})` },
                ]}
              />

              {viewTab === 'workspace' ? (
                <>
                  <ToolbarDivider />
                  <ToolbarToggleButton
                    active={addCutMode}
                    accent="blue"
                    onClick={() => {
                      setAddCutMode((v) => !v);
                      setPanMode(false);
                    }}
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>{addCutMode ? 'Click Image...' : 'Add Cut'}</span>
                  </ToolbarToggleButton>
                  <Button
                    variant="secondary"
                    size="xs"
                    onClick={() => {
                      const centerY = Math.round(
                        (scrollTopPx + viewportHeightPx / 2) / Math.max(0.05, zoomScale)
                      );
                      handleAddCutAtY(centerY);
                    }}
                  >
                    <span>+ Center</span>
                  </Button>
                  <ToolbarToggleButton
                    active={panMode}
                    accent="neutral"
                    onClick={() => {
                      setPanMode((v) => !v);
                      setAddCutMode(false);
                    }}
                    title="Drag to Pan"
                  >
                    <Hand className="h-3.5 w-3.5" />
                    <span>Pan</span>
                  </ToolbarToggleButton>

                  <ToolbarDivider />

                  <ToolbarIconButton
                    disabled={historyPast.length === 0}
                    onClick={handleUndo}
                    title="Undo (Ctrl+Z)"
                  >
                    <Undo2 className="h-3.5 w-3.5" />
                  </ToolbarIconButton>
                  <ToolbarIconButton
                    disabled={historyFuture.length === 0}
                    onClick={handleRedo}
                    title="Redo (Ctrl+Y)"
                  >
                    <Redo2 className="h-3.5 w-3.5" />
                  </ToolbarIconButton>

                  <ToolbarDivider />

                  <ToolbarIconButton
                    title="Zoom Out"
                    onClick={() =>
                      setZoomScale((z) => Math.max(0.1, Number((z - 0.1).toFixed(2))))
                    }
                  >
                    <ZoomOut className="h-3.5 w-3.5" />
                  </ToolbarIconButton>
                  <span className="w-10 text-center font-mono-tabular text-[11px] text-[#C9D3DF]">
                    {Math.round(zoomScale * 100)}%
                  </span>
                  <ToolbarIconButton
                    title="Zoom In"
                    onClick={() =>
                      setZoomScale((z) => Math.min(3, Number((z + 0.1).toFixed(2))))
                    }
                  >
                    <ZoomIn className="h-3.5 w-3.5" />
                  </ToolbarIconButton>
                </>
              ) : null}
            </div>
          ) : undefined
        }
        right={
          <>
            {splits.length > 0 ? (
              <select
                value={activeSplit?.id ?? ''}
                onChange={(e) => {
                  const found = splits.find((s) => s.id === e.target.value);
                  if (found) hydrateSplit(found, 'split');
                }}
                aria-label="Saved stitch & split operations"
                className="h-7 max-w-[200px] rounded border border-[#222A36] bg-[#0B0E14] px-2 text-[11px] text-[#E6EDF3] focus:border-[#3B82F6] focus:outline-none"
              >
                <option value="">
                  {loadingList ? 'Loading operations...' : 'Saved operations...'}
                </option>
                {splits.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} · {s.cuts.length + 1} pgs ({s.status})
                  </option>
                ))}
              </select>
            ) : null}

            {activeSplit ? (
              <ToolbarIconButton
                tone="danger"
                title="Delete saved operation record"
                onClick={() => {
                  void dataService.phase6
                    .deleteSplit(projectId, chapterId, activeSplit.id)
                    .then(() => {
                      const remaining = splits.filter((s) => s.id !== activeSplit.id);
                      setSplits(remaining);
                      if (remaining[0]) hydrateSplit(remaining[0], 'split');
                      else {
                        setActiveSplit(null);
                        setStage('stitch');
                      }
                    });
                }}
              >
                <Trash2 className="h-3.5 w-3.5" />
              </ToolbarIconButton>
            ) : null}

            {stage === 'stitch' ? (
              <Button
                variant="primary"
                size="xs"
                disabled={stitching || stitchPageIds.length === 0}
                onClick={() => void handleStitchPages(true)}
              >
                <Scissors className="h-3.5 w-3.5" />
                <span>{stitching ? 'Stitching...' : 'Stitch & Cut'}</span>
              </Button>
            ) : activeSplit ? (
              <>
                <Button
                  variant="secondary"
                  size="xs"
                  disabled={saving || executing}
                  onClick={() => void handleSaveDraft()}
                >
                  <Save className="h-3.5 w-3.5" />
                  <span>{saving ? 'Saving...' : 'Save Draft'}</span>
                </Button>
                <ToolbarIconButton
                  active={rightPanelOpen}
                  onClick={() => setRightPanelOpen((v) => !v)}
                  title={rightPanelOpen ? 'Hide cut inspector' : 'Show cut inspector'}
                >
                  <PanelRight className="h-3.5 w-3.5" />
                </ToolbarIconButton>
              </>
            ) : null}
          </>
        }
      />

      <NoticeBanner variant="error" message={error} onDismiss={() => setError(null)} />
      <NoticeBanner message={notice} onDismiss={clearNotice} />

      {/* =====================================================================
          STAGE 1: SOURCE PAGE SELECTION & VERTICAL STITCHING
         ===================================================================== */}
      {stage === 'stitch' ? (
        <div className="flex min-h-0 flex-1 overflow-hidden">
          {/* Center: Source Chapter Pages Selector */}
          <div className="flex min-w-0 flex-1 flex-col overflow-hidden bg-[#090B0F]">
            {pages.length > 0 ? (
              <WorkspaceSubToolbar
                left={
                  <>
                    <Button variant="secondary" size="xs" onClick={handleSelectAllStitchPages}>
                      All ({pages.length})
                    </Button>
                    <Button
                      variant="ghost"
                      size="xs"
                      onClick={() => {
                        setStitchPageIds([]);
                        setStitchPreviewReady(false);
                      }}
                    >
                      Clear
                    </Button>
                    <ToolbarDivider />
                    <span className="text-[11px] text-[#7B8797]">Range:</span>
                    <select
                      value={rangeStartPageId}
                      onChange={(e) => setRangeStartPageId(e.target.value)}
                      className="h-7 rounded border border-[#222A36] bg-[#0B0E14] px-2 text-[11px] text-[#E6EDF3]"
                    >
                      {pages.map((p) => (
                        <option key={p.id} value={p.id}>
                          Page #{p.page_number}
                        </option>
                      ))}
                    </select>
                    <span className="text-[11px] text-[#7B8797]">to</span>
                    <select
                      value={rangeEndPageId}
                      onChange={(e) => setRangeEndPageId(e.target.value)}
                      className="h-7 rounded border border-[#222A36] bg-[#0B0E14] px-2 text-[11px] text-[#E6EDF3]"
                    >
                      {pages.map((p) => (
                        <option key={p.id} value={p.id}>
                          Page #{p.page_number}
                        </option>
                      ))}
                    </select>
                    <Button variant="secondary" size="xs" onClick={handleApplyRange}>
                      Apply
                    </Button>
                  </>
                }
                right={
                  <span className="font-mono-tabular text-[11px] text-[#60A5FA]">
                    {stitchEstimate.count} selected · Est. {stitchEstimate.width} ×{' '}
                    {stitchEstimate.height}px
                  </span>
                }
              />
            ) : null}

            <div className="flex-1 overflow-y-auto p-4">
              {pages.length === 0 ? (
                <WorkspaceEmptyState
                  icon={<Layers className="h-5 w-5" />}
                  title="No chapter pages imported yet"
                  description="Import pages in Page Manager first, or load an external vertical strip to split directly."
                  actions={
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => uploadInputRef.current?.click()}
                      disabled={stitching}
                    >
                      <Upload className="h-3.5 w-3.5" />
                      <span>Load External Strip</span>
                    </Button>
                  }
                />
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-3">
                  {pages.map((page) => {
                    const isSel = stitchSelectedSet.has(page.id);
                    const orderIdx = stitchPageIds.indexOf(page.id);
                    const thumbUrl = dataService.getAssetUrl(
                      page.original_asset_id ?? page.edited_asset_id
                    );
                    return (
                      <button
                        key={page.id}
                        type="button"
                        onClick={() => toggleStitchPage(page.id)}
                        className={`group flex flex-col overflow-hidden rounded border text-left transition-colors ${
                          isSel
                            ? 'border-[#3B82F6] bg-[#151D2B] ring-1 ring-[#3B82F6]/45'
                            : 'border-[#1E2532] bg-[#12161D] opacity-80 hover:border-[#323E52] hover:opacity-100'
                        }`}
                      >
                        <div className="relative flex h-36 w-full items-center justify-center bg-[#0B0E14]">
                          {thumbUrl ? (
                            <img
                              src={thumbUrl}
                              alt={`Page ${page.page_number}`}
                              loading="lazy"
                              className="h-full w-full object-contain"
                            />
                          ) : null}
                          <span className="absolute left-1.5 top-1.5 rounded bg-[#090B0F]/88 px-1.5 py-0.5 font-mono-tabular text-[10px] font-semibold text-[#E6EDF3]">
                            #{page.page_number}
                          </span>
                          {isSel ? (
                            <span className="absolute right-1.5 top-1.5 rounded bg-[#3B82F6] px-1.5 py-0.5 font-mono-tabular text-[10px] font-semibold text-white">
                              {orderIdx + 1}
                            </span>
                          ) : null}
                        </div>
                        <div className="border-t border-[#1E2532] px-2 py-1 font-mono-tabular text-[10px] text-[#8B97A8]">
                          {page.width ?? '?'} × {page.height ?? '?'}px
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Right Inspector: Stitch Settings, Sequence Order & Continuous Preview */}
          <aside className="flex w-[360px] shrink-0 flex-col border-l border-[#1E2532] bg-[#12161D]">
            <WorkspacePanelTabs<'settings' | 'preview'>
              ariaLabel="Stitch inspector tabs"
              value={stitchInspectorTab}
              onChange={setStitchInspectorTab}
              tabs={[
                { id: 'settings', label: 'Settings & Order', count: stitchPageIds.length },
                { id: 'preview', label: 'Stitched Preview' },
              ]}
            />

            {stitchInspectorTab === 'settings' ? (
              <div className="flex-1 overflow-y-auto divide-y divide-[#1E2532]">
                {/* Vertical Stitch Settings */}
                <div className="space-y-2.5 p-3 text-xs">
                  <div className="text-[11px] font-semibold uppercase tracking-wide text-[#7B8797]">
                    Vertical Stitch Settings
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="mb-1 block text-[11px] text-[#8B97A8]">
                        Vertical Spacing (px)
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={2000}
                        value={stitchSpacing}
                        onChange={(e) => {
                          setStitchSpacing(Math.max(0, Number(e.target.value) || 0));
                          setStitchPreviewReady(false);
                        }}
                        className="h-7 w-full rounded border border-[#222A36] bg-[#0B0E14] px-2 font-mono-tabular text-xs text-[#E6EDF3]"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] text-[#8B97A8]">Background</label>
                      <input
                        type="color"
                        value={stitchBgColor}
                        onChange={(e) => {
                          setStitchBgColor(e.target.value);
                          setStitchPreviewReady(false);
                        }}
                        className="h-7 w-full rounded border border-[#222A36] bg-[#0B0E14] p-0.5"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="mb-1 block text-[11px] text-[#8B97A8]">Width Policy</label>
                    <select
                      value={stitchWidthPolicy}
                      onChange={(e) => {
                        setStitchWidthPolicy(e.target.value as StitchWidthPolicy);
                        setStitchPreviewReady(false);
                      }}
                      className="h-7 w-full rounded border border-[#222A36] bg-[#0B0E14] px-2 text-xs text-[#E6EDF3]"
                    >
                      <option value="native_max">Keep Native Width (No Stretch)</option>
                      <option value="fit_max">Scale to Widest Page</option>
                      <option value="fit_min">Scale to Narrowest Page</option>
                      <option value="custom">Custom Width (Keep Aspect)</option>
                    </select>
                  </div>

                  {stitchWidthPolicy === 'custom' ? (
                    <div>
                      <label className="mb-1 block text-[11px] text-[#8B97A8]">
                        Custom Canvas Width (px)
                      </label>
                      <input
                        type="number"
                        min={64}
                        max={20000}
                        value={stitchCustomWidth}
                        onChange={(e) => {
                          setStitchCustomWidth(Math.max(64, Number(e.target.value) || 800));
                          setStitchPreviewReady(false);
                        }}
                        className="h-7 w-full rounded border border-[#222A36] bg-[#0B0E14] px-2 font-mono-tabular text-xs text-[#E6EDF3]"
                      />
                    </div>
                  ) : null}

                  <div>
                    <label className="mb-1 block text-[11px] text-[#8B97A8]">
                      Horizontal Alignment
                    </label>
                    <select
                      value={stitchAlignment}
                      onChange={(e) => {
                        setStitchAlignment(e.target.value as StitchAlignment);
                        setStitchPreviewReady(false);
                      }}
                      className="h-7 w-full rounded border border-[#222A36] bg-[#0B0E14] px-2 text-xs text-[#E6EDF3]"
                    >
                      <option value="left">Left</option>
                      <option value="center">Center</option>
                      <option value="right">Right</option>
                    </select>
                  </div>
                </div>

                {/* Stitching Sequence List */}
                <div className="space-y-2 p-3 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-semibold uppercase tracking-wide text-[#7B8797]">
                      Stitch Sequence (Top → Bottom)
                    </span>
                    <span className="font-mono-tabular text-[11px] text-[#8B97A8]">
                      {stitchPageIds.length}
                    </span>
                  </div>

                  {stitchPageIds.length === 0 ? (
                    <p className="text-[11px] text-[#6C7787]">
                      Click pages on the left to build the vertical stitch sequence.
                    </p>
                  ) : (
                    <div className="max-h-48 overflow-y-auto rounded border border-[#1E2532] bg-[#0B0E14] divide-y divide-[#1E2532]">
                      {stitchPageIds.map((pid, idx) => {
                        const p = pageMap.get(pid);
                        if (!p) return null;
                        return (
                          <div
                            key={pid}
                            className="flex items-center justify-between px-2.5 py-1.5 text-xs"
                          >
                            <span className="font-mono-tabular text-[#E6EDF3]">
                              {idx + 1}. Page #{p.page_number}{' '}
                              <span className="text-[#6C7787]">
                                ({p.width ?? '?'}×{p.height ?? '?'})
                              </span>
                            </span>
                            <div className="flex items-center gap-0.5">
                              <button
                                type="button"
                                disabled={idx === 0}
                                onClick={() => moveStitchOrder(idx, -1)}
                                className="rounded p-1 text-[#8B97A8] hover:bg-[#1A212D] hover:text-[#E6EDF3] disabled:opacity-30"
                              >
                                <ArrowUp className="h-3 w-3" />
                              </button>
                              <button
                                type="button"
                                disabled={idx === stitchPageIds.length - 1}
                                onClick={() => moveStitchOrder(idx, 1)}
                                className="rounded p-1 text-[#8B97A8] hover:bg-[#1A212D] hover:text-[#E6EDF3] disabled:opacity-30"
                              >
                                <ArrowDown className="h-3 w-3" />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Stitch Actions */}
                <div className="space-y-2 p-3">
                  <Button
                    variant="secondary"
                    size="xs"
                    className="w-full"
                    disabled={stitching || stitchPageIds.length === 0}
                    onClick={() => void handleStitchPages(false)}
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${stitching ? 'animate-spin' : ''}`} />
                    <span>{stitching ? 'Stitching...' : 'Stitch & Preview'}</span>
                  </Button>
                  <Button
                    variant="primary"
                    size="xs"
                    className="w-full"
                    disabled={stitching || stitchPageIds.length === 0}
                    onClick={() => void handleStitchPages(true)}
                  >
                    <Scissors className="h-3.5 w-3.5" />
                    <span>Stitch &amp; Start Cutting</span>
                  </Button>
                  <Button
                    variant="ghost"
                    size="xs"
                    className="w-full"
                    onClick={() => uploadInputRef.current?.click()}
                    disabled={stitching}
                  >
                    <Upload className="h-3.5 w-3.5" />
                    <span>Or Load External Strip</span>
                  </Button>
                </div>
              </div>
            ) : (
              <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
                {activeSplit && stitchPreviewReady ? (
                  <>
                    <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[#1E2532] px-3 py-2 text-xs">
                      <span className="font-mono-tabular text-[#60A5FA]">
                        {activeSplit.image_width} × {activeSplit.image_height}px
                      </span>
                      <Button variant="primary" size="xs" onClick={() => setStage('split')}>
                        <span>Proceed to Split</span>
                        <ArrowRight className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                    <div className="flex-1 overflow-y-auto bg-[#090B0F] p-3 flex justify-center items-start">
                      <img
                        key={`${activeSplit.id}-${activeSplit.source_asset_id}-${activeSplit.updated_at}`}
                        src={dataService.phase6.getSplitOverviewUrl(
                          projectId,
                          chapterId,
                          activeSplit.id,
                          420
                        )}
                        alt="Stitched continuous chapter preview"
                        className="w-full max-w-[320px] rounded border border-[#1E2532]"
                      />
                    </div>
                  </>
                ) : (
                  <WorkspaceEmptyState
                    icon={<Layers className="h-5 w-5" />}
                    title="No stitched preview yet"
                    description={`Selected pages (${stitchEstimate.count}) will be combined seamlessly into a continuous vertical strip (${stitchEstimate.width} × ${stitchEstimate.height}px est.).`}
                    actions={
                      <Button
                        variant="secondary"
                        size="xs"
                        disabled={stitching || stitchPageIds.length === 0}
                        onClick={() => void handleStitchPages(false)}
                      >
                        <RefreshCw className={`h-3.5 w-3.5 ${stitching ? 'animate-spin' : ''}`} />
                        <span>Generate Preview</span>
                      </Button>
                    }
                  />
                )}
              </div>
            )}
          </aside>
        </div>
      ) : activeSplit ? (
        /* ===================================================================
           STAGE 2: FULL-HEIGHT 3-PANE SPLIT STUDIO
           =================================================================== */
        <div className="flex min-h-0 flex-1 overflow-hidden">
          {/* Left Panel: Auto Cut Distribution & Overview Minimap */}
          {leftPanelOpen ? (
            <aside className="flex w-[248px] shrink-0 flex-col border-r border-[#1E2532] bg-[#12161D]">
              <WorkspacePanelHeader
                title="Split Controls"
                meta={`${activeSplit.image_width}×${activeSplit.image_height}`}
              />

              <div className="flex-1 overflow-y-auto divide-y divide-[#1E2532]">
                {activeSplit.operation_mode === 'stitch_and_split' ? (
                  <div className="p-2.5">
                    <Button
                      variant="ghost"
                      size="xs"
                      className="w-full justify-start"
                      onClick={() => setStage('stitch')}
                    >
                      <ArrowLeft className="h-3.5 w-3.5" />
                      <span>Back to Stitch ({activeSplit.source_page_ids.length} pgs)</span>
                    </Button>
                  </div>
                ) : null}

                <div className="space-y-2 p-3 text-xs">
                  <div className="text-[11px] font-semibold uppercase tracking-wide text-[#7B8797]">
                    Auto Cut Distribution
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="mb-0.5 block text-[11px] text-[#8B97A8]">
                        Target H (px)
                      </label>
                      <input
                        type="number"
                        min={128}
                        max={activeSplit.image_height}
                        value={targetPageHeight}
                        onChange={(e) =>
                          setTargetPageHeight(Math.max(128, Number(e.target.value) || 1200))
                        }
                        className="h-7 w-full rounded border border-[#222A36] bg-[#0B0E14] px-2 font-mono-tabular text-xs text-[#E6EDF3]"
                      />
                    </div>
                    <div>
                      <label className="mb-0.5 block text-[11px] text-[#8B97A8]">
                        Final (opt)
                      </label>
                      <input
                        type="number"
                        min={64}
                        max={activeSplit.image_height}
                        placeholder="Auto"
                        value={finalPageHeightInput}
                        onChange={(e) => setFinalPageHeightInput(e.target.value)}
                        className="h-7 w-full rounded border border-[#222A36] bg-[#0B0E14] px-2 font-mono-tabular text-xs text-[#E6EDF3] placeholder-[#6C7787]"
                      />
                    </div>
                  </div>
                  <Button
                    variant="secondary"
                    size="xs"
                    className="w-full"
                    onClick={handleDistributeCuts}
                  >
                    <Grid2x2 className="h-3.5 w-3.5" />
                    <span>Distribute ({cuts.length + 1} Pages)</span>
                  </Button>
                </div>

                <div className="space-y-2 p-3 text-xs">
                  <label className="flex items-start gap-2 text-[#C9D3DF]">
                    <input
                      type="checkbox"
                      checked={adaptiveSpacing}
                      onChange={(e) => setAdaptiveSpacing(e.target.checked)}
                      className="mt-0.5 h-3.5 w-3.5 accent-[#3B82F6]"
                    />
                    <span className="leading-snug">
                      Adaptive spacing (adjust next unlocked cut)
                    </span>
                  </label>

                  {ocrOverlays.length > 0 ? (
                    <label className="flex items-start gap-2 text-[#FCD34D]">
                      <input
                        type="checkbox"
                        checked={showOcrOverlay}
                        onChange={(e) => setShowOcrOverlay(e.target.checked)}
                        className="mt-0.5 h-3.5 w-3.5 accent-[#F59E0B]"
                      />
                      <span className="leading-snug">
                        Show OCR regions ({ocrOverlays.length})
                      </span>
                    </label>
                  ) : null}
                </div>

                {/* Overview Minimap */}
                <div className="space-y-2 p-3">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-semibold uppercase tracking-wide text-[#7B8797]">
                      Minimap
                    </span>
                    <span className="text-[#6C7787]">Click to jump</span>
                  </div>
                  <div className="flex justify-center">
                    <div
                      className="relative max-h-[280px] overflow-y-auto rounded border border-[#1E2532] bg-[#090B0F] cursor-pointer"
                      onClick={(e) => {
                        const img = e.currentTarget.querySelector('img');
                        if (!img) return;
                        const imgRect = img.getBoundingClientRect();
                        const ratio = Math.max(
                          0,
                          Math.min(1, (e.clientY - imgRect.top) / Math.max(1, imgRect.height))
                        );
                        scrollToDocY(ratio * activeSplit.image_height);
                      }}
                    >
                      <div className="relative w-36">
                        <img
                          src={dataService.phase6.getSplitOverviewUrl(
                            projectId,
                            chapterId,
                            activeSplit.id,
                            160
                          )}
                          alt="Stitched strip overview"
                          className="block w-full select-none pointer-events-none"
                        />
                        {cuts.map((c) => {
                          const pct = (c.y / activeSplit.image_height) * 100;
                          const isSel = c.id === selectedCutId;
                          return (
                            <div
                              key={c.id}
                              style={{ top: `${pct}%` }}
                              className={`pointer-events-none absolute inset-x-0 h-[2px] ${
                                isSel ? 'bg-[#F59E0B]' : c.locked ? 'bg-[#22C55E]' : 'bg-[#EF4444]'
                              }`}
                            />
                          );
                        })}
                        <div
                          style={{
                            top: `${Math.max(
                              0,
                              Math.min(
                                100,
                                (scrollTopPx /
                                  Math.max(0.05, zoomScale) /
                                  activeSplit.image_height) *
                                  100
                              )
                            )}%`,
                            height: `${Math.max(
                              3,
                              Math.min(
                                100,
                                (viewportHeightPx /
                                  Math.max(0.05, zoomScale) /
                                  activeSplit.image_height) *
                                  100
                              )
                            )}%`,
                          }}
                          className="pointer-events-none absolute inset-x-0 border border-[#3B82F6] bg-[#3B82F6]/20"
                        />
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </aside>
          ) : null}

          {/* Center: Full-Height Virtualized Cutting Workspace / Split Preview */}
          <div className="flex min-w-0 flex-1 flex-col overflow-hidden bg-[#090B0F]">
            {viewTab === 'workspace' ? (
              <div
                ref={scrollContainerRef}
                tabIndex={0}
                onKeyDown={handleWorkspaceKeyDown}
                onScroll={(e) => setScrollTopPx(e.currentTarget.scrollTop)}
                onMouseDown={(e: ReactMouseEvent<HTMLDivElement>) => {
                  if (!panMode && e.button !== 1) return;
                  e.preventDefault();
                  setPanDragState({
                    startClientX: e.clientX,
                    startClientY: e.clientY,
                    startScrollLeft: e.currentTarget.scrollLeft,
                    startScrollTop: e.currentTarget.scrollTop,
                  });
                }}
                className={`relative min-h-0 flex-1 overflow-auto bg-[#090B0F] p-5 focus:outline-none ${
                  panMode ? 'cursor-grab active:cursor-grabbing' : ''
                }`}
              >
                <div
                  className={`relative mx-auto select-none bg-[#161B23] ${
                    addCutMode ? 'cursor-crosshair' : ''
                  }`}
                  style={{
                    width: `${stageDisplayWidth}px`,
                    height: `${stageDisplayHeight}px`,
                  }}
                  onClick={(e) => {
                    if (panMode || (!addCutMode && !e.shiftKey)) return;
                    const rect = e.currentTarget.getBoundingClientRect();
                    const yDoc = Math.round((e.clientY - rect.top) / Math.max(0.05, zoomScale));
                    handleAddCutAtY(yDoc);
                  }}
                >
                  {/* Virtualized image bands */}
                  {visibleBands.map((band) => (
                    <img
                      key={`${activeSplit.source_asset_id}-${band.index}`}
                      src={dataService.phase6.getSplitSliceUrl(
                        projectId,
                        chapterId,
                        activeSplit.id,
                        band.top,
                        band.height,
                        Math.max(800, Math.min(1800, stageDisplayWidth))
                      )}
                      alt=""
                      draggable={false}
                      style={{
                        position: 'absolute',
                        left: 0,
                        top: `${Math.round(band.top * zoomScale)}px`,
                        width: `${stageDisplayWidth}px`,
                        height: `${Math.round(band.height * zoomScale)}px`,
                      }}
                      className="block pointer-events-none"
                    />
                  ))}

                  {/* Optional read-only OCR Region overlay */}
                  {showOcrOverlay
                    ? ocrOverlays.map((reg) => (
                        <div
                          key={reg.id}
                          style={{
                            left: `${reg.x * zoomScale}px`,
                            top: `${reg.y * zoomScale}px`,
                            width: `${reg.width * zoomScale}px`,
                            height: `${reg.height * zoomScale}px`,
                          }}
                          title={`OCR Region #${reg.reading_order} (read-only)`}
                          className="pointer-events-none absolute border border-dashed border-[#F59E0B] bg-[#F59E0B]/10"
                        />
                      ))
                    : null}

                  {/* Horizontal Cut Lines */}
                  {cuts.map((cut, idx) => {
                    const topPx = Math.round(cut.y * zoomScale);
                    const isSelected = cut.id === selectedCutId;
                    return (
                      <div
                        key={cut.id}
                        style={{ top: `${topPx}px` }}
                        onPointerDown={(e: ReactPointerEvent<HTMLDivElement>) => {
                          if (panMode) return;
                          e.stopPropagation();
                          setSelectedCutId(cut.id);
                          if (cut.locked) return;
                          setDragCutState({
                            cutId: cut.id,
                            startClientY: e.clientY,
                            startCutY: cut.y,
                            snapshotBeforeDrag: {
                              cuts: cuts.map((c) => ({ ...c })),
                              segmentOrder: [...segmentOrder],
                            },
                          });
                        }}
                        className={`group absolute inset-x-0 z-10 -translate-y-1/2 py-2 ${
                          cut.locked ? 'cursor-not-allowed' : 'cursor-ns-resize'
                        }`}
                      >
                        <div
                          className={`h-[2px] w-full shadow ${
                            isSelected
                              ? 'bg-[#F59E0B] ring-2 ring-[#F59E0B]/40'
                              : cut.locked
                                ? 'bg-[#22C55E]'
                                : 'bg-[#EF4444]'
                          }`}
                        />
                        <div
                          className={`absolute left-2 -top-3 inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-mono-tabular text-[10px] font-semibold shadow ${
                            isSelected
                              ? 'bg-[#F59E0B] text-black'
                              : cut.locked
                                ? 'bg-[#22C55E] text-black'
                                : 'bg-[#EF4444] text-white'
                          }`}
                        >
                          <span>Cut #{idx + 1}</span>
                          <span>Y={cut.y}</span>
                          {cut.locked ? <Lock className="h-2.5 w-2.5" /> : null}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : (
              <div className="min-h-0 flex-1 overflow-y-auto bg-[#090B0F] p-4 space-y-3">
                <div className="flex items-center justify-between text-xs text-[#8B97A8]">
                  <span>
                    Total Resulting Pages:{' '}
                    <strong className="font-mono-tabular text-[#E6EDF3]">{segments.length}</strong>
                  </span>
                  <span>Zero gaps · Zero overlaps · Full resolution preserved</span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  {segments.map((seg, orderIdx) => (
                    <div
                      key={`${seg.segmentIndex}-${seg.yStart}`}
                      className="rounded border border-[#1E2532] bg-[#12161D] p-2.5 space-y-2"
                    >
                      <div className="flex items-center justify-between text-xs">
                        <div>
                          <span className="font-semibold text-[#E6EDF3]">
                            Output #{seg.outputOrder}
                          </span>
                          <span className="ml-2 font-mono-tabular text-[11px] text-[#60A5FA]">
                            {seg.width} × {seg.height}px
                          </span>
                        </div>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            disabled={orderIdx === 0}
                            onClick={() => moveSegmentOrder(orderIdx, -1)}
                            title="Move earlier"
                            className="rounded p-1 text-[#8B97A8] hover:bg-[#1A212D] hover:text-[#E6EDF3] disabled:opacity-30"
                          >
                            <ArrowUp className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={orderIdx === segments.length - 1}
                            onClick={() => moveSegmentOrder(orderIdx, 1)}
                            title="Move later"
                            className="rounded p-1 text-[#8B97A8] hover:bg-[#1A212D] hover:text-[#E6EDF3] disabled:opacity-30"
                          >
                            <ArrowDown className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setInspectedSegment(seg)}
                            title="Inspect page full size"
                            className="rounded p-1 text-[#8B97A8] hover:bg-[#1A212D] hover:text-[#E6EDF3]"
                          >
                            <Eye className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                      <div className="font-mono-tabular text-[10px] text-[#6C7787]">
                        Source span Y: {seg.yStart} → {seg.yEnd} (Segment #{seg.segmentIndex + 1})
                      </div>
                      <div className="flex h-48 items-center justify-center overflow-hidden rounded border border-[#1E2532] bg-[#0B0E14]">
                        <img
                          src={dataService.phase6.getSegmentPreviewUrl(
                            projectId,
                            chapterId,
                            activeSplit.id,
                            seg.yStart,
                            seg.yEnd,
                            480
                          )}
                          alt={`Result page ${seg.outputOrder}`}
                          loading="lazy"
                          className="h-full w-full object-contain"
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Right Inspector: Cut Magnifier, Cuts/Pages List, Placement & Execute */}
          {rightPanelOpen ? (
            <aside className="flex w-[300px] shrink-0 flex-col border-l border-[#1E2532] bg-[#12161D]">
              <WorkspacePanelHeader
                title="Cut & Output"
                meta={`${cuts.length} cuts · ${segments.length} pgs`}
              />

              <div className="flex-1 overflow-y-auto divide-y divide-[#1E2532]">
                {/* Cut Content Inspection */}
                <div className="space-y-2.5 p-3">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-[11px] font-semibold uppercase tracking-wide text-[#7B8797]">
                      Cut Inspection
                    </span>
                    {selectedCut ? (
                      <span className="font-mono-tabular text-[#FCD34D]">Y={selectedCut.y}</span>
                    ) : null}
                  </div>

                  {selectedCut ? (
                    <>
                      <div className="relative h-40 overflow-hidden rounded border border-[#F59E0B]/45 bg-[#090B0F]">
                        {debouncedCutY !== null ? (
                          <img
                            src={dataService.phase6.getCutInspectionUrl(
                              projectId,
                              chapterId,
                              activeSplit.id,
                              debouncedCutY,
                              Math.round(240 / inspectionZoom),
                              1200
                            )}
                            alt="High zoom cut inspection"
                            className="h-full w-full object-cover"
                          />
                        ) : null}
                        <div className="pointer-events-none absolute inset-x-0 top-1/2 -translate-y-1/2 border-t-2 border-[#F59E0B]" />
                        <span className="pointer-events-none absolute left-1.5 top-1.5 rounded bg-black/75 px-1.5 py-0.5 text-[10px] text-[#E6EDF3]">
                          Above
                        </span>
                        <span className="pointer-events-none absolute left-1.5 bottom-1.5 rounded bg-black/75 px-1.5 py-0.5 text-[10px] text-[#E6EDF3]">
                          Below
                        </span>
                      </div>

                      <div className="flex items-center justify-between gap-2 text-[11px] text-[#8B97A8]">
                        <span>Zoom ({inspectionZoom.toFixed(1)}×)</span>
                        <input
                          type="range"
                          min={1}
                          max={4}
                          step={0.2}
                          value={inspectionZoom}
                          onChange={(e) => setInspectionZoom(Number(e.target.value))}
                          className="w-28 accent-[#F59E0B]"
                        />
                      </div>

                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="mb-0.5 block text-[10px] text-[#8B97A8]">
                            Exact Y (px)
                          </label>
                          <input
                            type="number"
                            min={1}
                            max={activeSplit.image_height - 1}
                            disabled={selectedCut.locked}
                            value={selectedCut.y}
                            onChange={(e) => {
                              const val = Number(e.target.value);
                              if (Number.isFinite(val)) {
                                handleMoveCutY(selectedCut.id, val);
                              }
                            }}
                            className="h-7 w-full rounded border border-[#222A36] bg-[#0B0E14] px-2 font-mono-tabular text-xs text-[#E6EDF3] disabled:opacity-50"
                          />
                        </div>
                        <div className="flex items-end gap-1">
                          <Button
                            variant="secondary"
                            size="xs"
                            className="flex-1"
                            onClick={() => handleToggleCutLock(selectedCut.id)}
                          >
                            {selectedCut.locked ? (
                              <>
                                <Unlock className="h-3 w-3" />
                                <span>Unlock</span>
                              </>
                            ) : (
                              <>
                                <Lock className="h-3 w-3" />
                                <span>Lock</span>
                              </>
                            )}
                          </Button>
                          <Button
                            variant="danger"
                            size="xs"
                            onClick={() => handleDeleteCut(selectedCut.id)}
                          >
                            <Trash2 className="h-3 w-3" />
                          </Button>
                        </div>
                      </div>

                      <div className="grid grid-cols-4 gap-1">
                        {[-10, -1, 1, 10].map((delta) => (
                          <button
                            key={delta}
                            type="button"
                            disabled={selectedCut.locked}
                            onClick={() => handleMoveCutY(selectedCut.id, selectedCut.y + delta)}
                            className="h-6 rounded border border-[#222A36] bg-[#0B0E14] font-mono-tabular text-[11px] text-[#E6EDF3] hover:bg-[#1A212D] disabled:opacity-40"
                          >
                            {delta > 0 ? `+${delta}` : delta}
                          </button>
                        ))}
                      </div>
                    </>
                  ) : (
                    <div className="py-4 text-center text-xs text-[#6C7787]">
                      Select or add a cut line to inspect content above and below it.
                    </div>
                  )}
                </div>

                {/* Cuts & Resulting Pages Lists */}
                <div className="space-y-2 p-3">
                  <div className="text-[11px] font-semibold uppercase tracking-wide text-[#7B8797]">
                    Cuts &amp; Output Dimensions
                  </div>

                  <div className="max-h-32 overflow-y-auto rounded border border-[#1E2532] bg-[#0B0E14] divide-y divide-[#1E2532]">
                    {cuts.map((cut, idx) => (
                      <button
                        key={cut.id}
                        type="button"
                        onClick={() => {
                          setSelectedCutId(cut.id);
                          scrollToDocY(cut.y);
                        }}
                        className={`flex w-full items-center justify-between px-2.5 py-1.5 text-left text-xs ${
                          cut.id === selectedCutId
                            ? 'bg-[#F59E0B]/15 text-[#FCD34D]'
                            : 'text-[#8B97A8] hover:bg-[#151B25] hover:text-[#E6EDF3]'
                        }`}
                      >
                        <span className="font-mono-tabular">
                          Cut #{idx + 1} · Y={cut.y}px
                        </span>
                        <span className="text-[10px]">{cut.locked ? 'Locked' : 'Unlocked'}</span>
                      </button>
                    ))}
                  </div>

                  <div className="max-h-28 overflow-y-auto rounded border border-[#1E2532] bg-[#0B0E14] divide-y divide-[#1E2532]">
                    {segments.map((seg) => (
                      <div
                        key={`dim-${seg.segmentIndex}-${seg.yStart}`}
                        className="flex items-center justify-between px-2.5 py-1 font-mono-tabular text-[11px] text-[#8B97A8]"
                      >
                        <span>Page #{seg.outputOrder}</span>
                        <span className="text-[#E6EDF3]">
                          {seg.width} × {seg.height}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Placement Mode & Execute */}
                <div className="space-y-2.5 p-3">
                  {activeSplit.operation_mode === 'stitch_and_split' ||
                  activeSplit.source_page_ids.length > 0 ||
                  activeSplit.operation_mode === 'single_image' ? (
                    <div className="space-y-2">
                      <div>
                        <label className="mb-1 block text-[11px] text-[#8B97A8]">
                          Chapter Sequence Placement
                        </label>
                        <select
                          value={placementMode}
                          onChange={(e) => {
                            const next = e.target.value as SequencePlacementMode;
                            setPlacementMode(next);
                            if (next !== 'replace_selected') {
                              setDeleteOriginalAssets(false);
                            }
                          }}
                          className="h-7 w-full rounded border border-[#222A36] bg-[#0B0E14] px-2 text-xs text-[#E6EDF3]"
                        >
                          <option value="replace_selected">
                            Replace selected pages in sequence
                          </option>
                          <option value="insert_before">Insert before selected pages</option>
                          <option value="insert_after">Insert after selected pages</option>
                          <option value="append_end">Append at end of chapter</option>
                        </select>
                      </div>

                      <div
                        className={`rounded border p-2 text-xs transition-colors ${
                          willDeleteOriginals
                            ? 'border-[#F59E0B]/45 bg-[#F59E0B]/10'
                            : 'border-[#1E2532] bg-[#0B0E14]'
                        }`}
                      >
                        <label className="flex items-start gap-2 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={willDeleteOriginals}
                            onChange={(e) => {
                              const checked = e.target.checked;
                              if (checked && placementMode !== 'replace_selected') {
                                setPlacementMode('replace_selected');
                              }
                              setDeleteOriginalAssets(checked);
                            }}
                            className="mt-0.5 h-3.5 w-3.5 shrink-0 accent-[#F59E0B]"
                          />
                          <span className="leading-snug text-[#E6EDF3]">
                            <span className="font-medium">
                              Replace &amp; delete original image(s)
                            </span>
                            <span className="mt-0.5 block text-[11px] text-[#8B97A8]">
                              {willDeleteOriginals
                                ? `Deletes ${Math.max(1, activeSplit.source_page_ids.length)} source file(s) only after new pages save.`
                                : 'Off by default. Original files remain preserved.'}
                            </span>
                          </span>
                        </label>
                        {willDeleteOriginals ? (
                          <div className="mt-1.5 flex items-start gap-1.5 rounded border border-[#DC2626]/40 bg-[#DC2626]/10 px-2 py-1 text-[11px] text-[#FCA5A5]">
                            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                            <span>Permanent deletion cannot be undone.</span>
                          </div>
                        ) : null}
                      </div>
                    </div>
                  ) : null}

                  <Button
                    variant={willDeleteOriginals ? 'danger' : 'primary'}
                    size="xs"
                    className="w-full"
                    disabled={executing || segments.length === 0}
                    onClick={() => setConfirmExecuteOpen(true)}
                  >
                    <Check className="h-3.5 w-3.5" />
                    <span>
                      {willDeleteOriginals
                        ? `Replace & Delete Originals (${segments.length})`
                        : `Confirm & Generate (${segments.length} Pages)`}
                    </span>
                  </Button>
                </div>
              </div>
            </aside>
          ) : null}
        </div>
      ) : null}

      {/* Unified Bottom Status Bar */}
      <WorkspaceStatusBar
        left={
          stage === 'stitch' ? (
            <>
              <span>Stage 1 · Select &amp; Stitch</span>
              <span className="text-[#2D3748]">·</span>
              <span className="font-mono-tabular text-[#C9D3DF]">
                {stitchEstimate.count} / {pages.length} selected
              </span>
              <span className="text-[#2D3748]">·</span>
              <span className="font-mono-tabular">
                Est. {stitchEstimate.width} × {stitchEstimate.height}px
              </span>
            </>
          ) : activeSplit ? (
            <>
              <span>Stage 2 · Split Image</span>
              <span className="text-[#2D3748]">·</span>
              <span className="font-mono-tabular text-[#C9D3DF]">
                {activeSplit.image_width} × {activeSplit.image_height}px
              </span>
              <span className="text-[#2D3748]">·</span>
              <span className="font-mono-tabular">
                {cuts.length} cuts · {segments.length} pages
              </span>
              <span className="text-[#2D3748]">·</span>
              <span className="font-mono-tabular">{Math.round(zoomScale * 100)}%</span>
            </>
          ) : null
        }
        right={
          <span className="hidden md:inline text-[#6C7787]">
            {stage === 'split'
              ? 'Shift+Click add cut · Drag cut line to adjust · Ctrl+Z/Y undo/redo'
              : 'Originals stay untouched until you confirm split generation'}
          </span>
        }
      />

      {/* Individual Resulting Page Zoom Modal */}
      <Modal
        open={Boolean(inspectedSegment)}
        onClose={() => setInspectedSegment(null)}
        title={
          inspectedSegment
            ? `Split Page #${inspectedSegment.outputOrder} (${inspectedSegment.width} × ${inspectedSegment.height} px)`
            : ''
        }
        maxWidthClass="max-w-3xl"
      >
        {activeSplit && inspectedSegment ? (
          <div className="max-h-[75vh] overflow-auto rounded border border-[#222A36] bg-[#0B0D11] p-3 flex justify-center">
            <img
              src={dataService.phase6.getSegmentPreviewUrl(
                projectId,
                chapterId,
                activeSplit.id,
                inspectedSegment.yStart,
                inspectedSegment.yEnd,
                1400
              )}
              alt={`Split Page #${inspectedSegment.outputOrder}`}
              className="max-w-full object-contain"
            />
          </div>
        ) : null}
      </Modal>

      <ConfirmDialog
        open={confirmExecuteOpen}
        onClose={() => setConfirmExecuteOpen(false)}
        onConfirm={() => void handleExecuteSplit()}
        title={
          willDeleteOriginals
            ? 'Replace Pages & Permanently Delete Original Images'
            : 'Confirm Stitch & Split Page Generation'
        }
        message={
          activeSplit
            ? willDeleteOriginals
              ? `Extract ${segments.length} new chapter page(s) to replace the selected source page(s), and PERMANENTLY DELETE ${Math.max(1, activeSplit.source_page_ids.length)} original source image file(s) from disk after replacement succeeds? This deletion cannot be undone (any asset still referenced elsewhere will be kept safely).`
              : `Extract ${segments.length} new chapter page(s) at full native resolution (${placementMode.replace('_', ' ')})? All original source page image assets remain untouched and recoverable.`
            : ''
        }
        confirmLabel={willDeleteOriginals ? 'Replace & Delete Originals' : 'Generate New Pages'}
        destructive={willDeleteOriginals}
        busy={executing}
      />

      {activeSplit && activeSplit.output_pages.length > 0 && confirmExecuteOpen ? (
        <div className="fixed bottom-4 right-4 z-[60] rounded border border-[#2B3544] bg-[#12161D] px-3 py-2 text-xs text-[#E6EDF3] shadow-lg">
          <label className="inline-flex items-center gap-2">
            <input
              type="checkbox"
              checked={replacePreviousOutputs}
              onChange={(e) => setReplacePreviousOutputs(e.target.checked)}
              className="h-3.5 w-3.5 accent-[#3B82F6]"
            />
            <span>Replace {activeSplit.output_pages.length} page(s) from previous split run</span>
          </label>
        </div>
      ) : null}
    </div>
  );
}
