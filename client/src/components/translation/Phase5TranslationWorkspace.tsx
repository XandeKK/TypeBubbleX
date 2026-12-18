import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Check,
  ChevronLeft,
  ChevronRight,
  Cpu,
  Layers,
  ListOrdered,
  MessageSquare,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  ScanText,
  SquareDashedMousePointer,
  Trash2,
  XCircle,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  OCR_ORIENTATION_MODES,
  OCR_ORIENTATION_MODE_LABELS,
  REGION_TRANSLATION_STATUSES,
  REGION_TRANSLATION_STATUS_LABELS,
  SUPPORTED_LANGUAGES,
  TEXT_ATTRIBUTION_LABELS,
  TEXT_ATTRIBUTION_TYPES,
  TEXT_REGION_CLASSES,
  TEXT_REGION_CLASS_LABELS,
  TEXT_WRITING_DIRECTIONS,
  TEXT_WRITING_DIRECTION_LABELS,
  type OcrOrientationMode,
  type RegionTranslationStatus,
  type TextAttributionType,
  type TextRegionClass,
  type TextWritingDirection,
} from '../../../../shared/constants/domain.ts';
import type {
  CharacterEntity,
  GlossaryEntryEntity,
  LocationEntity,
  TranslationEntity,
} from '../../../../shared/types/database.ts';
import type {
  DetectedBubbleRecord,
  EditorSyncResult,
  PageBubblesResponse,
  Phase5ProvidersStatus,
  ProcessingJobRecord,
  TextRegionRecord,
  UpdateTextRegionBoundsInput,
} from '../../../../shared/types/phase5.ts';
import type { PageDetail, ProjectDetail } from '../../../../shared/types/project.ts';
import { normalizeRotationDegrees } from '../../../../shared/utils/regionGeometry.ts';
import {
  RegionTransformHistory,
  type RegionTransformSnapshot,
} from '../../../../shared/utils/regionTransformHistory.ts';
import {
  TranslationAutosaveController,
  type TranslationRegionSaveState,
  type TranslationSavePayload,
} from '../../../../shared/utils/translationAutosave.ts';
import { useAutoDismissNotice } from '../../hooks/useAutoDismissNotice.ts';
import { dataService } from '../../services/httpDataService.ts';
import { Button } from '../ui/Button.tsx';
import { NoticeBanner } from '../ui/NoticeBanner.tsx';
import { PageNavigator } from '../ui/PageNavigator.tsx';
import { ResizableSplitPane } from '../ui/ResizableSplitPane.tsx';
import { HighlightedSourceText } from './HighlightedSourceText.tsx';
import { RegionDetectionCanvas, type RegionCanvasTool } from './RegionDetectionCanvas.tsx';
import { TranslationModelsPanel } from './TranslationModelsPanel.tsx';
import {
  ToolbarDivider,
  WorkspacePanelTabs,
  WorkspaceStatusBar,
  WorkspaceToolbar,
  type WorkspaceSaveStatus,
} from '../chapters/workspace/ChapterWorkspacePrimitives.tsx';

interface Phase5TranslationWorkspaceProps {
  project: ProjectDetail;
  chapterId: string;
  pages: PageDetail[];
  selectedPage: PageDetail | null;
  onSelectPage: (pageId: string) => void;
  characters: CharacterEntity[];
  locations: LocationEntity[];
  glossary: GlossaryEntryEntity[];
  legacyTranslations: TranslationEntity[];
  onSaveStatusChange?: (status: WorkspaceSaveStatus | null) => void;
  onOpenProjectTab?: (tab: 'characters' | 'locations' | 'glossary') => void;
  onOpenAiSettings?: () => void;
  onOpenImageEditor?: () => void;
}

type ContextDrawerTab = 'neighbors' | 'glossary' | 'characters' | 'locations' | 'legacy';
type TranslationRightTab = 'translate' | 'regions' | 'reference' | 'models';

export function Phase5TranslationWorkspace({
  project,
  chapterId,
  pages,
  selectedPage,
  onSelectPage,
  characters,
  locations,
  glossary,
  legacyTranslations,
  onSaveStatusChange,
  onOpenProjectTab,
  onOpenAiSettings,
  onOpenImageEditor,
}: Phase5TranslationWorkspaceProps) {
  const [regions, setRegions] = useState<TextRegionRecord[]>([]);
  const [loadingRegions, setLoadingRegions] = useState(false);
  const [bubblesState, setBubblesState] = useState<PageBubblesResponse | null>(null);
  const [detectingBubbles, setDetectingBubbles] = useState(false);
  const [activeBubbleId, setActiveBubbleId] = useState<string | null>(null);
  const [showBubblesOverlay, setShowBubblesOverlay] = useState(true);
  const [providersStatus, setProvidersStatus] = useState<Phase5ProvidersStatus | null>(null);
  const [jobs, setJobs] = useState<ProcessingJobRecord[]>([]);

  const [canvasTool, setCanvasTool] = useState<RegionCanvasTool>('select');
  const [activeRegionId, setActiveRegionId] = useState<string | null>(null);
  const [selectedRegionIds, setSelectedRegionIds] = useState<string[]>([]);
  const [replaceAiOnDetect, setReplaceAiOnDetect] = useState(true);

  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice, clearNotice] = useAutoDismissNotice();

  // Active region editor drafts (synchronized cleanly when activeRegion changes)
  const [draftCorrectedSource, setDraftCorrectedSource] = useState('');
  const [draftWritingDir, setDraftWritingDir] = useState<TextWritingDirection>('auto');
  const [draftOrientationMode, setDraftOrientationMode] = useState<OcrOrientationMode>('horizontal');
  const [draftRotationInput, setDraftRotationInput] = useState('0');
  const [draftSourceReviewed, setDraftSourceReviewed] = useState(false);
  const [regionOcrLanguage, setRegionOcrLanguage] = useState(project.source_language || 'ja');

  const [draftAttrType, setDraftAttrType] = useState<TextAttributionType>('unknown_speaker');
  const [draftSpeakerCharId, setDraftSpeakerCharId] = useState<string>('');
  const [draftAttrLabel, setDraftAttrLabel] = useState('');

  const [draftTranslation, setDraftTranslation] = useState('');
  const [draftTranslationStatus, setDraftTranslationStatus] =
    useState<RegionTranslationStatus>('pending');
  const [draftTranslationNotes, setDraftTranslationNotes] = useState('');
  const [autosaveStateByRegion, setAutosaveStateByRegion] = useState<
    Record<string, TranslationRegionSaveState>
  >({});

  // Bulk attribution bar
  const [bulkAttrType, setBulkAttrType] = useState<TextAttributionType>('character');
  const [bulkSpeakerCharId, setBulkSpeakerCharId] = useState('');

  const [rightPaneTab, setRightPaneTab] = useState<TranslationRightTab>('translate');
  const [contextTab, setContextTab] = useState<ContextDrawerTab>('neighbors');
  const [contextSearch, setContextSearch] = useState('');
  const [savingSource, setSavingSource] = useState(false);
  const [reconstructingLines, setReconstructingLines] = useState(false);
  const [syncingEditor, setSyncingEditor] = useState(false);
  const [lastSyncResult, setLastSyncResult] = useState<EditorSyncResult | null>(null);

  const transformHistoryRef = useRef(new RegionTransformHistory(100));
  const [historyRevision, setHistoryRevision] = useState(0);

  const pageId = selectedPage?.id ?? null;
  const activeOriginalUrl = dataService.getAssetUrl(selectedPage?.original_asset_id);
  const projectIdRef = useRef(project.id);
  const chapterIdRef = useRef(chapterId);
  const activeRegionIdRef = useRef<string | null>(activeRegionId);
  const hydratedRegionIdRef = useRef<string | null>(null);
  projectIdRef.current = project.id;
  chapterIdRef.current = chapterId;
  activeRegionIdRef.current = activeRegionId;

  const loadProviders = useCallback(async () => {
    try {
      const status = await dataService.phase5.getProvidersStatus();
      setProvidersStatus(status);
    } catch {
      // Non-blocking
    }
  }, []);

  const loadPageRegionsAndJobs = useCallback(
    async (targetPageId: string) => {
      setLoadingRegions(true);
      try {
        const [regionList, jobList, bubblePayload] = await Promise.all([
          dataService.phase5.listRegions(project.id, chapterId, targetPageId),
          dataService.phase5.listJobs(project.id, chapterId, targetPageId),
          dataService.phase5.listBubbles(project.id, chapterId, targetPageId).catch(() => null),
        ]);
        setRegions(regionList);
        setJobs(jobList);
        setBubblesState(bubblePayload);
        setActiveBubbleId((prev) => {
          if (prev && bubblePayload?.bubbles.some((b) => b.id === prev)) return prev;
          return null;
        });
        setActiveRegionId((prev) => {
          if (prev && regionList.some((r) => r.id === prev)) return prev;
          return regionList[0]?.id ?? null;
        });
        setSelectedRegionIds((prev) => prev.filter((id) => regionList.some((r) => r.id === id)));
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to load page text regions.');
      } finally {
        setLoadingRegions(false);
      }
    },
    [project.id, chapterId]
  );

  useEffect(() => {
    void loadProviders();
  }, [loadProviders]);

  useEffect(() => {
    setError(null);
    setNotice(null);
    setLastSyncResult(null);
    setActiveBubbleId(null);
    transformHistoryRef.current.clear();
    setHistoryRevision((r) => r + 1);
    if (pageId) {
      void loadPageRegionsAndJobs(pageId);
    } else {
      setRegions([]);
      setBubblesState(null);
      setJobs([]);
      setActiveRegionId(null);
    }
    return () => {
      void autosaveControllerRef.current?.flush();
    };
  }, [pageId, loadPageRegionsAndJobs, setNotice]);

  const activeJob = useMemo(
    () => jobs.find((j) => j.status === 'queued' || j.status === 'running') ?? jobs[0] ?? null,
    [jobs]
  );
  const hasRunningJob = useMemo(
    () => jobs.some((j) => j.status === 'queued' || j.status === 'running'),
    [jobs]
  );

  // Poll job updates while queued/running
  useEffect(() => {
    if (!pageId || !hasRunningJob) return;
    const timer = window.setInterval(() => {
      void (async () => {
        try {
          const [latestJobs, latestRegions, latestBubbles] = await Promise.all([
            dataService.phase5.listJobs(project.id, chapterId, pageId),
            dataService.phase5.listRegions(project.id, chapterId, pageId),
            dataService.phase5.listBubbles(project.id, chapterId, pageId).catch(() => null),
          ]);
          setJobs(latestJobs);
          setRegions(latestRegions);
          if (latestBubbles) setBubblesState(latestBubbles);
          setActiveRegionId((prev) => prev ?? latestRegions[0]?.id ?? null);
        } catch {
          // Ignore transient poll errors
        }
      })();
    }, 900);
    return () => window.clearInterval(timer);
  }, [pageId, hasRunningJob, project.id, chapterId]);

  const activeRegion = useMemo(
    () => regions.find((r) => r.id === activeRegionId) ?? null,
    [regions, activeRegionId]
  );

  const activeRegionIndex = useMemo(() => {
    if (!activeRegion) return -1;
    return regions.findIndex((r) => r.id === activeRegion.id);
  }, [regions, activeRegion]);

  const replaceRegionInState = useCallback((updated: TextRegionRecord) => {
    setRegions((prev) =>
      prev
        .map((r) => (r.id === updated.id ? updated : r))
        .sort((a, b) => a.reading_order - b.reading_order)
    );
  }, []);

  const replaceRegionInStateRef = useRef(replaceRegionInState);
  replaceRegionInStateRef.current = replaceRegionInState;

  const autosaveControllerRef = useRef<TranslationAutosaveController<TextRegionRecord> | null>(
    null
  );
  if (!autosaveControllerRef.current) {
    autosaveControllerRef.current = new TranslationAutosaveController<TextRegionRecord>({
      debounceMs: 650,
      saveFn: (payload: TranslationSavePayload) =>
        dataService.phase5.updateTranslation(
          projectIdRef.current,
          chapterIdRef.current,
          payload.pageId,
          payload.regionId,
          {
            translated_text: payload.translated_text,
            translation_status: payload.translation_status,
            translation_notes: payload.translation_notes,
          }
        ),
      onStateChange: (regionId, state) => {
        setAutosaveStateByRegion((prev) => ({ ...prev, [regionId]: state }));
      },
      onSaved: (_payload, updated, isLatest) => {
        if (!isLatest) return;
        replaceRegionInStateRef.current(updated);
        if (updated.id === activeRegionIdRef.current) {
          setDraftTranslationStatus(updated.translation_status);
        }
      },
    });
  }

  // Flush any pending translation autosaves when unmounting the translation workspace
  useEffect(() => {
    return () => {
      void autosaveControllerRef.current?.flush();
    };
  }, []);

  // Sync drafts when activeRegion changes, without clobbering active typing during autosave
  useEffect(() => {
    if (!activeRegion) {
      hydratedRegionIdRef.current = null;
      setDraftCorrectedSource('');
      setDraftWritingDir('auto');
      setDraftOrientationMode('horizontal');
      setDraftRotationInput('0');
      setDraftSourceReviewed(false);
      setDraftAttrType('unknown_speaker');
      setDraftSpeakerCharId('');
      setDraftAttrLabel('');
      setDraftTranslation('');
      setDraftTranslationStatus('pending');
      setDraftTranslationNotes('');
      return;
    }

    const regionChanged = hydratedRegionIdRef.current !== activeRegion.id;
    hydratedRegionIdRef.current = activeRegion.id;

    setDraftCorrectedSource(activeRegion.corrected_source_text);
    setDraftWritingDir(activeRegion.writing_direction);
    setDraftOrientationMode(activeRegion.orientation_mode ?? 'horizontal');
    setDraftRotationInput(String(normalizeRotationDegrees(activeRegion.rotation ?? 0)));
    setDraftSourceReviewed(activeRegion.source_reviewed);
    setRegionOcrLanguage(activeRegion.ocr_language || project.source_language || 'ja');
    setDraftAttrType(activeRegion.attribution_type);
    setDraftSpeakerCharId(activeRegion.speaker_character_id ?? '');
    setDraftAttrLabel(activeRegion.attribution_label);

    const controller = autosaveControllerRef.current;
    const isLocallyEditing =
      !regionChanged &&
      controller !== null &&
      (controller.hasPendingOrDirty(activeRegion.id) ||
        controller.getState(activeRegion.id).status === 'saving');

    if (!isLocallyEditing) {
      setDraftTranslation(activeRegion.translated_text);
      setDraftTranslationStatus(activeRegion.translation_status);
      setDraftTranslationNotes(activeRegion.translation_notes);
    }
  }, [activeRegion, project.source_language]);

  const characterMap = useMemo(
    () => new Map(characters.map((c) => [c.id, c])),
    [characters]
  );

  const toTransformSnapshot = (region: TextRegionRecord): RegionTransformSnapshot => ({
    x: region.x,
    y: region.y,
    width: region.width,
    height: region.height,
    rotation: region.rotation ?? 0,
    orientation_mode: region.orientation_mode ?? 'horizontal',
    writing_direction: region.writing_direction ?? 'auto',
  });

  const switchActiveRegion = useCallback(
    (nextRegionId: string | null) => {
      const prevRegionId = activeRegionIdRef.current;
      if (prevRegionId && prevRegionId !== nextRegionId) {
        void autosaveControllerRef.current?.flush(prevRegionId);
      }
      setActiveRegionId(nextRegionId);
    },
    []
  );

  const handleSelectPageSafe = useCallback(
    (nextPageId: string) => {
      if (nextPageId === pageId) return;
      void (async () => {
        await autosaveControllerRef.current?.flush();
        onSelectPage(nextPageId);
      })();
    },
    [pageId, onSelectPage]
  );

  const handleSelectRegion = (regionId: string, additive: boolean) => {
    switchActiveRegion(regionId);
    if (additive) {
      setSelectedRegionIds((prev) =>
        prev.includes(regionId) ? prev.filter((id) => id !== regionId) : [...prev, regionId]
      );
    } else {
      setSelectedRegionIds([regionId]);
    }
  };

  const handleCreateManualRegion = async (bounds: {
    x: number;
    y: number;
    width: number;
    height: number;
  }) => {
    if (!pageId) return;
    setError(null);
    try {
      const created = await dataService.phase5.createRegion(project.id, chapterId, pageId, {
        origin: 'manual',
        region_class: 'speech_bubble',
        ...bounds,
      });
      setRegions((prev) => [...prev, created].sort((a, b) => a.reading_order - b.reading_order));
      setActiveRegionId(created.id);
      setSelectedRegionIds([created.id]);
      setCanvasTool('select');
      setNotice(`Created manual region #${created.reading_order} (${created.width}×${created.height}px).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create manual region.');
    }
  };

  const commitRegionTransform = useCallback(
    async (
      regionId: string,
      patch: UpdateTextRegionBoundsInput,
      historyLabel: string,
      recordHistory = true
    ) => {
      if (!pageId) return;
      const existing = regions.find((r) => r.id === regionId);
      setError(null);
      try {
        const updated = await dataService.phase5.updateRegionBounds(
          project.id,
          chapterId,
          pageId,
          regionId,
          patch
        );
        if (recordHistory && existing) {
          transformHistoryRef.current.push({
            regionId,
            label: historyLabel,
            before: toTransformSnapshot(existing),
            after: toTransformSnapshot(updated),
          });
          setHistoryRevision((r) => r + 1);
        }
        replaceRegionInState(updated);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to update region geometry.');
      }
    },
    [pageId, project.id, chapterId, regions, replaceRegionInState]
  );

  const handleUpdateRegionBounds = (
    regionId: string,
    bounds: { x: number; y: number; width: number; height: number; rotation?: number }
  ) => {
    void commitRegionTransform(regionId, bounds, 'Transform Region');
  };

  const handleUndoTransform = useCallback(async () => {
    if (!pageId) return;
    const entry = transformHistoryRef.current.undo();
    if (!entry) return;
    setHistoryRevision((r) => r + 1);
    setError(null);
    try {
      const updated = await dataService.phase5.updateRegionBounds(
        project.id,
        chapterId,
        pageId,
        entry.regionId,
        entry.before
      );
      replaceRegionInState(updated);
      setActiveRegionId(entry.regionId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to undo region transform.');
    }
  }, [pageId, project.id, chapterId, replaceRegionInState]);

  const handleRedoTransform = useCallback(async () => {
    if (!pageId) return;
    const entry = transformHistoryRef.current.redo();
    if (!entry) return;
    setHistoryRevision((r) => r + 1);
    setError(null);
    try {
      const updated = await dataService.phase5.updateRegionBounds(
        project.id,
        chapterId,
        pageId,
        entry.regionId,
        entry.after
      );
      replaceRegionInState(updated);
      setActiveRegionId(entry.regionId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to redo region transform.');
    }
  }, [pageId, project.id, chapterId, replaceRegionInState]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) {
        return;
      }
      const mod = e.ctrlKey || e.metaKey;
      if (!mod) return;
      if (e.key.toLowerCase() === 'z' && !e.shiftKey) {
        if (transformHistoryRef.current.canUndo()) {
          e.preventDefault();
          void handleUndoTransform();
        }
      } else if ((e.key.toLowerCase() === 'z' && e.shiftKey) || e.key.toLowerCase() === 'y') {
        if (transformHistoryRef.current.canRedo()) {
          e.preventDefault();
          void handleRedoTransform();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleUndoTransform, handleRedoTransform]);

  const handleChangeOrientationMode = (region: TextRegionRecord, mode: OcrOrientationMode) => {
    setDraftOrientationMode(mode);
    let nextWritingDirection = region.writing_direction;
    if (mode === 'vertical') {
      if (region.writing_direction !== 'vertical_ltr' && region.writing_direction !== 'vertical_rtl') {
        nextWritingDirection = 'vertical_rtl';
      }
    } else if (mode === 'horizontal') {
      if (region.writing_direction === 'vertical_rtl' || region.writing_direction === 'vertical_ltr') {
        nextWritingDirection = 'horizontal_ltr';
      }
    }
    setDraftWritingDir(nextWritingDirection);
    void commitRegionTransform(
      region.id,
      {
        orientation_mode: mode,
        writing_direction: nextWritingDirection,
      },
      `Orientation: ${OCR_ORIENTATION_MODE_LABELS[mode]}`
    );
  };

  const handleCommitRotationInput = (region: TextRegionRecord, rawValue: string) => {
    const parsed = Number(rawValue);
    if (!Number.isFinite(parsed)) {
      setDraftRotationInput(String(normalizeRotationDegrees(region.rotation ?? 0)));
      return;
    }
    const normalized = normalizeRotationDegrees(parsed);
    setDraftRotationInput(String(normalized));
    if (Math.abs(normalized - (region.rotation ?? 0)) < 0.05) return;
    void commitRegionTransform(
      region.id,
      { rotation: normalized },
      `Rotate ${normalized}°`
    );
  };

  const handleResetRotation = (region: TextRegionRecord) => {
    setDraftRotationInput('0');
    if (Math.abs(region.rotation ?? 0) < 0.05) return;
    void commitRegionTransform(region.id, { rotation: 0 }, 'Reset Rotation 0°');
  };

  const handleReconstructLines = async (applyToCorrectedSource = false) => {
    if (!pageId || !activeRegion) return;
    setReconstructingLines(true);
    setError(null);
    try {
      const updated = await dataService.phase5.reconstructLines(
        project.id,
        chapterId,
        pageId,
        activeRegion.id,
        {
          orientation_mode: draftOrientationMode,
          writing_direction: draftWritingDir,
          applyToCorrectedSource,
        }
      );
      replaceRegionInState(updated);
      if (applyToCorrectedSource) {
        setDraftCorrectedSource(updated.corrected_source_text);
        setNotice('Applied reconstructed OCR text to Corrected Source Text.');
      } else {
        setNotice('Reconstructed OCR lines within region.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to reconstruct OCR lines.');
    } finally {
      setReconstructingLines(false);
    }
  };

  const handleUpdateRegionClass = async (regionId: string, region_class: TextRegionClass) => {
    if (!pageId) return;
    setError(null);
    try {
      const updated = await dataService.phase5.updateRegionBounds(
        project.id,
        chapterId,
        pageId,
        regionId,
        { region_class }
      );
      replaceRegionInState(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update region classification.');
    }
  };

  const handleDeleteRegion = async (regionId: string) => {
    if (!pageId) return;
    setError(null);
    autosaveControllerRef.current?.clearRegion(regionId);
    try {
      await dataService.phase5.deleteRegion(project.id, chapterId, pageId, regionId);
      const remaining = regions.filter((r) => r.id !== regionId);
      setRegions(remaining);
      setSelectedRegionIds((prev) => prev.filter((id) => id !== regionId));
      if (activeRegionId === regionId) {
        setActiveRegionId(remaining[0]?.id ?? null);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete region.');
    }
  };

  const handleMoveReadingOrder = async (index: number, delta: -1 | 1) => {
    if (!pageId) return;
    const targetIdx = index + delta;
    if (targetIdx < 0 || targetIdx >= regions.length) return;
    const next = [...regions];
    const [moved] = next.splice(index, 1);
    next.splice(targetIdx, 0, moved);
    setError(null);
    try {
      const updated = await dataService.phase5.reorderRegions(
        project.id,
        chapterId,
        pageId,
        next.map((r) => r.id)
      );
      setRegions(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to reorder regions.');
    }
  };

  const handleSuggestOrder = async () => {
    if (!pageId) return;
    setError(null);
    try {
      const updated = await dataService.phase5.suggestReadingOrder(project.id, chapterId, pageId);
      setRegions(updated);
      setNotice(`Suggested reading order applied for ${project.reading_direction.toUpperCase()} layout.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to suggest reading order.');
    }
  };

  const handleDetectBubbles = async (forceRefresh = false) => {
    if (!pageId) return;
    setDetectingBubbles(true);
    setError(null);
    setNotice(null);
    try {
      const payload = await dataService.phase5.detectBubbles(
        project.id,
        chapterId,
        pageId,
        forceRefresh
      );
      setBubblesState(payload);
      setShowBubblesOverlay(true);
      await loadPageRegionsAndJobs(pageId);
      if (payload.bubbles.length > 0) {
        setActiveBubbleId(payload.bubbles[0].id);
      } else {
        setActiveBubbleId(null);
      }
      setNotice(
        payload.cache_hit
          ? `Loaded ${payload.bubbles.length} cached RF-DETR bubble(s) with segmentation masks.`
          : `Detected ${payload.bubbles.length} bubble(s) via Koharu RF-DETR Seg 2XL and inserted them into page regions.`
      );
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Failed to run RF-DETR bubble detection. Verify Koharu RF-DETR Seg 2XL is installed in Model Manager.'
      );
    } finally {
      setDetectingBubbles(false);
    }
  };

  const handleCreateRegionFromBubble = async (bubble: DetectedBubbleRecord) => {
    if (!pageId) return;
    setError(null);
    try {
      const created = await dataService.phase5.createRegion(project.id, chapterId, pageId, {
        origin: 'manual',
        region_class: 'speech_bubble',
        x: Math.round(bubble.x),
        y: Math.round(bubble.y),
        width: Math.max(8, Math.round(bubble.width)),
        height: Math.max(8, Math.round(bubble.height)),
      });
      setRegions((prev) => [...prev, created]);
      setActiveRegionId(created.id);
      setSelectedRegionIds([created.id]);
      const refreshedBubbles = await dataService.phase5
        .listBubbles(project.id, chapterId, pageId)
        .catch(() => null);
      if (refreshedBubbles) setBubblesState(refreshedBubbles);
      setNotice(`Created OCR region #${created.reading_order} from detected bubble.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create region from bubble.');
    }
  };

  const handleStartDetection = async () => {
    if (!pageId) return;
    setError(null);
    setNotice(null);
    try {
      const job = await dataService.phase5.startDetection(
        project.id,
        chapterId,
        pageId,
        replaceAiOnDetect
      );
      setJobs((prev) => [job, ...prev]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to start AI region detection.');
    }
  };

  const handleStartOcr = async (regionIds?: string[], languageOverride?: string) => {
    if (!pageId) return;
    setError(null);
    setNotice(null);
    try {
      const job = await dataService.phase5.startOcr(
        project.id,
        chapterId,
        pageId,
        regionIds,
        languageOverride
      );
      setJobs((prev) => [job, ...prev]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to start OCR extraction.');
    }
  };

  const handleSaveSourceReview = async (markReviewed?: boolean) => {
    if (!pageId || !activeRegion) return;
    setSavingSource(true);
    setError(null);
    try {
      const updated = await dataService.phase5.updateSourceReview(
        project.id,
        chapterId,
        pageId,
        activeRegion.id,
        {
          corrected_source_text: draftCorrectedSource,
          writing_direction: draftWritingDir,
          orientation_mode: draftOrientationMode,
          source_reviewed: markReviewed ?? draftSourceReviewed,
        }
      );
      replaceRegionInState(updated);
      setDraftSourceReviewed(updated.source_reviewed);
      setNotice('Source text review saved.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save source review.');
    } finally {
      setSavingSource(false);
    }
  };

  const handleSaveAttribution = async (
    targetRegionIds: string[],
    attribution_type: TextAttributionType,
    speaker_character_id: string | null,
    attribution_label = ''
  ) => {
    if (!pageId || targetRegionIds.length === 0) return;
    setError(null);
    try {
      const updatedList = await dataService.phase5.assignAttribution(
        project.id,
        chapterId,
        pageId,
        targetRegionIds,
        {
          attribution_type,
          speaker_character_id: attribution_type === 'character' ? speaker_character_id : null,
          attribution_label,
        }
      );
      setRegions((prev) => {
        const map = new Map(updatedList.map((u) => [u.id, u]));
        return prev.map((r) => map.get(r.id) ?? r);
      });
      setNotice(`Updated attribution for ${updatedList.length} region(s).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to assign attribution.');
    }
  };

  const scheduleTranslationAutosave = useCallback(
    (next: {
      translated_text: string;
      translation_status: RegionTranslationStatus;
      translation_notes: string;
    }) => {
      if (!pageId || !activeRegion) return;
      autosaveControllerRef.current?.schedule({
        pageId,
        regionId: activeRegion.id,
        translated_text: next.translated_text,
        translation_status: next.translation_status,
        translation_notes: next.translation_notes,
      });
    },
    [pageId, activeRegion]
  );

  const handleDraftTranslationChange = (nextText: string) => {
    setDraftTranslation(nextText);
    scheduleTranslationAutosave({
      translated_text: nextText,
      translation_status: draftTranslationStatus,
      translation_notes: draftTranslationNotes,
    });
  };

  const handleDraftTranslationStatusChange = (nextStatus: RegionTranslationStatus) => {
    setDraftTranslationStatus(nextStatus);
    scheduleTranslationAutosave({
      translated_text: draftTranslation,
      translation_status: nextStatus,
      translation_notes: draftTranslationNotes,
    });
  };

  const handleDraftTranslationNotesChange = (nextNotes: string) => {
    setDraftTranslationNotes(nextNotes);
    scheduleTranslationAutosave({
      translated_text: draftTranslation,
      translation_status: draftTranslationStatus,
      translation_notes: nextNotes,
    });
  };

  const handleRetryTranslationSave = async () => {
    if (!pageId || !activeRegion) return;
    await autosaveControllerRef.current?.retry(activeRegion.id, {
      pageId,
      regionId: activeRegion.id,
      translated_text: draftTranslation,
      translation_status: draftTranslationStatus,
      translation_notes: draftTranslationNotes,
    });
  };

  const activeTranslationSaveState: TranslationRegionSaveState = activeRegion
    ? (autosaveStateByRegion[activeRegion.id] ?? {
        status: 'idle',
        error: null,
        lastSavedAt: null,
      })
    : { status: 'idle', error: null, lastSavedAt: null };

  const handleSyncToEditor = async (regionIds?: string[]) => {
    if (!pageId) return;
    setSyncingEditor(true);
    setError(null);
    try {
      const flushed = await autosaveControllerRef.current?.flush();
      if (flushed === false) {
        setError('Could not save pending translation edits before syncing to the editor.');
        return;
      }
      const res = await dataService.phase5.syncToEditor(project.id, chapterId, pageId, regionIds);
      setLastSyncResult(res);
      await loadPageRegionsAndJobs(pageId);
      setNotice(
        `Synced to PixiJS Editor: ${res.createdLayerCount} created, ${res.updatedLayerCount} updated (doc v${res.documentVersion}).`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to sync regions to PixiJS editor.');
    } finally {
      setSyncingEditor(false);
    }
  };

  const translatedCount = useMemo(
    () =>
      regions.filter((r) => {
        if (r.id === activeRegionId) {
          return draftTranslation.trim().length > 0;
        }
        return r.translated_text.trim().length > 0;
      }).length,
    [regions, activeRegionId, draftTranslation]
  );

  const neighborRegions = useMemo(() => {
    if (!activeRegion) return [];
    const idx = regions.findIndex((r) => r.id === activeRegion.id);
    const sliceStart = Math.max(0, idx - 2);
    const sliceEnd = Math.min(regions.length, idx + 3);
    return regions.slice(sliceStart, sliceEnd);
  }, [regions, activeRegion]);

  const filteredGlossary = useMemo(() => {
    const q = contextSearch.trim().toLowerCase();
    if (!q) return glossary;
    return glossary.filter(
      (g) =>
        g.source_term.toLowerCase().includes(q) ||
        g.translated_term.toLowerCase().includes(q) ||
        g.definition.toLowerCase().includes(q)
    );
  }, [glossary, contextSearch]);

  const filteredCharacters = useMemo(() => {
    const q = contextSearch.trim().toLowerCase();
    if (!q) return characters;
    return characters.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.original_name.toLowerCase().includes(q) ||
        c.aliases.toLowerCase().includes(q)
    );
  }, [characters, contextSearch]);

  const filteredLocations = useMemo(() => {
    const q = contextSearch.trim().toLowerCase();
    if (!q) return locations;
    return locations.filter(
      (l) =>
        l.name.toLowerCase().includes(q) ||
        l.original_name.toLowerCase().includes(q) ||
        l.alternative_names.toLowerCase().includes(q)
    );
  }, [locations, contextSearch]);

  const activeAutosaveStatus = activeRegionId ? autosaveStateByRegion[activeRegionId] : undefined;

  useEffect(() => {
    if (!onSaveStatusChange) return;
    if (syncingEditor) {
      onSaveStatusChange({ tone: 'saving', label: 'Syncing to editor...' });
    } else if (savingSource || activeAutosaveStatus?.status === 'saving') {
      onSaveStatusChange({ tone: 'saving', label: 'Saving...' });
    } else if (activeAutosaveStatus?.status === 'error') {
      onSaveStatusChange({ tone: 'error', label: 'Save failed' });
    } else if (activeAutosaveStatus?.status === 'dirty') {
      onSaveStatusChange({ tone: 'dirty', label: 'Unsaved edits' });
    } else if (activeAutosaveStatus?.status === 'saved') {
      onSaveStatusChange({ tone: 'saved', label: 'Saved' });
    } else {
      onSaveStatusChange(null);
    }
  }, [syncingEditor, savingSource, activeAutosaveStatus?.status, onSaveStatusChange]);

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-[#090B0F]">
      {/* Unified Contextual Action & Provider Readiness Toolbar */}
      <WorkspaceToolbar
        left={
          <>
            <PageNavigator
              pages={pages}
              selectedPageId={selectedPage?.id ?? null}
              onSelectPage={handleSelectPageSafe}
              compact
            />

            <ToolbarDivider />

            <Button
              variant="primary"
              size="xs"
              onClick={() => void handleDetectBubbles(false)}
              disabled={!pageId || detectingBubbles || hasRunningJob}
              title={
                bubblesState?.model_reason ??
                'Detect speech bubbles (Class 2) with segmentation masks using Koharu RF-DETR Seg 2XL'
              }
            >
              {detectingBubbles ? (
                <RefreshCw className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <MessageSquare className="h-3.5 w-3.5" />
              )}
              <span>
                {detectingBubbles
                  ? 'Detecting...'
                  : bubblesState?.cache_valid
                    ? `Bubbles (${bubblesState.bubbles.length})`
                    : 'Detect Bubbles'}
              </span>
            </Button>

            <Button
              variant="secondary"
              size="xs"
              onClick={() => void handleStartDetection()}
              disabled={!pageId || hasRunningJob || detectingBubbles}
              title={
                providersStatus?.detection.reason ??
                'Detect speech bubble bounding boxes (Class 2) and standalone text regions via RF-DETR Seg 2XL'
              }
            >
              <Cpu className="h-3.5 w-3.5" />
              <span>Detect Text</span>
            </Button>

            <label className="inline-flex h-7 items-center gap-1.5 px-1 text-[11px] text-[#8B97A8] whitespace-nowrap">
              <input
                type="checkbox"
                checked={replaceAiOnDetect}
                onChange={(e) => setReplaceAiOnDetect(e.target.checked)}
                className="h-3.5 w-3.5 accent-[#3B82F6]"
              />
              <span>Replace AI</span>
            </label>

            <Button
              variant={canvasTool === 'draw' ? 'primary' : 'secondary'}
              size="xs"
              onClick={() => setCanvasTool((t) => (t === 'draw' ? 'select' : 'draw'))}
              disabled={!pageId}
            >
              <SquareDashedMousePointer className="h-3.5 w-3.5" />
              <span>{canvasTool === 'draw' ? 'Drawing...' : 'Manual Region'}</span>
            </Button>

            <Button
              variant="secondary"
              size="xs"
              onClick={() =>
                void handleStartOcr(selectedRegionIds.length > 0 ? selectedRegionIds : undefined)
              }
              disabled={!pageId || regions.length === 0 || hasRunningJob}
            >
              <ScanText className="h-3.5 w-3.5" />
              <span>
                {selectedRegionIds.length > 0
                  ? `Run OCR (${selectedRegionIds.length})`
                  : 'Run OCR'}
              </span>
            </Button>

            <Button
              variant="secondary"
              size="xs"
              onClick={() => void handleSuggestOrder()}
              disabled={!pageId || regions.length < 2}
            >
              <ListOrdered className="h-3.5 w-3.5" />
              <span>Order</span>
            </Button>
          </>
        }
        right={
          <>
            {providersStatus ? (
              <button
                type="button"
                onClick={() => setRightPaneTab('models')}
                className={`inline-flex h-7 items-center gap-1.5 rounded border px-2 text-[11px] transition-colors whitespace-nowrap ${
                  rightPaneTab === 'models'
                    ? 'border-[#3B82F6]/60 bg-[#141A24] text-[#E6EDF3]'
                    : 'border-[#222A36] bg-[#0B0E14] text-[#8B97A8] hover:border-[#323E52] hover:text-[#E6EDF3]'
                }`}
                title="Manage detection and OCR models directly in Translation"
              >
                <Cpu className="h-3 w-3 shrink-0" />
                <span>
                  RF-DETR:{' '}
                  <strong
                    className={
                      bubblesState?.model_installed ?? providersStatus.detection.available
                        ? 'text-[#4ADE80]'
                        : 'text-[#FBBF24]'
                    }
                  >
                    {(bubblesState?.model_installed ?? providersStatus.detection.available)
                      ? 'Ready'
                      : 'Missing'}
                  </strong>
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  OCR:{' '}
                  <strong
                    className={providersStatus.ocr.available ? 'text-[#4ADE80]' : 'text-[#FBBF24]'}
                  >
                    {providersStatus.ocr.available ? 'Ready' : 'No Weights'}
                  </strong>
                </span>
              </button>
            ) : null}

            <Button
              variant="secondary"
              size="xs"
              onClick={() => void handleSyncToEditor()}
              disabled={!pageId || translatedCount === 0 || syncingEditor}
            >
              <Layers className="h-3.5 w-3.5" />
              <span>
                {syncingEditor ? 'Syncing...' : `Sync to Editor (${translatedCount})`}
              </span>
            </Button>

            {lastSyncResult && onOpenImageEditor ? (
              <Button variant="primary" size="xs" onClick={onOpenImageEditor}>
                <span>Open Editor</span>
              </Button>
            ) : null}
          </>
        }
      />

      {/* Live Job Progress Banner */}
      {activeJob &&
      (activeJob.status === 'queued' ||
        activeJob.status === 'running' ||
        activeJob.status === 'failed') ? (
        <div
          className={`flex shrink-0 flex-wrap items-center justify-between gap-3 border-b px-3.5 py-1.5 text-xs ${
            activeJob.status === 'failed'
              ? 'border-[#DC2626]/35 bg-[#DC2626]/10 text-[#FCA5A5]'
              : 'border-[#3B82F6]/35 bg-[#3B82F6]/10 text-[#BFDBFE]'
          }`}
        >
          <div className="flex items-center gap-2">
            {activeJob.status === 'failed' ? (
              <XCircle className="h-3.5 w-3.5 shrink-0" />
            ) : (
              <RefreshCw className="h-3.5 w-3.5 shrink-0 animate-spin" />
            )}
            <div>
              <span className="font-medium">{activeJob.stage}</span>
              <span className="ml-2 font-mono-tabular opacity-80">
                ({activeJob.completed_items}/{activeJob.total_items})
              </span>
              {activeJob.error_message ? (
                <div className="mt-0.5 text-[11px]">{activeJob.error_message}</div>
              ) : null}
            </div>
          </div>
          <div className="flex items-center gap-2">
            {activeJob.status === 'queued' || activeJob.status === 'running' ? (
              <Button
                variant="secondary"
                size="xs"
                onClick={() =>
                  pageId &&
                  void dataService.phase5.cancelJob(project.id, chapterId, pageId, activeJob.id)
                }
              >
                Cancel
              </Button>
            ) : (
              <Button
                variant="secondary"
                size="xs"
                onClick={() =>
                  pageId &&
                  void dataService.phase5
                    .retryJob(project.id, chapterId, pageId, activeJob.id)
                    .then((j) => setJobs((prev) => [j, ...prev]))
                }
              >
                <RotateCcw className="h-3 w-3" />
                <span>Retry</span>
              </Button>
            )}
          </div>
        </div>
      ) : null}

      {bubblesState && !bubblesState.model_installed ? (
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[#F59E0B]/35 bg-[#F59E0B]/10 px-3.5 py-1.5 text-xs text-[#FDE68A]">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-[#FBBF24]" />
            <span>
              <strong>Koharu RF-DETR Seg 2XL</strong> is not installed. Bubble detection requires
              this model (no YOLO fallback or automatic download).
            </span>
          </div>
          <Button variant="secondary" size="xs" onClick={() => setRightPaneTab('models')}>
            <Cpu className="h-3.5 w-3.5" />
            <span>Manage Models</span>
          </Button>
        </div>
      ) : null}

      {providersStatus && providersStatus.detection.providerId !== 'rfdetr_seg_2xl' ? (
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[#3B82F6]/30 bg-[#3B82F6]/10 px-3.5 py-1.5 text-xs text-[#BFDBFE]">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-[#60A5FA]" />
            <span>
              Active detector (<strong>{providersStatus.detection.label}</strong>) does not provide
              RF-DETR Class-2 speech bubble bounding boxes; using its native detection bounds.
              Select <strong>Koharu RF-DETR Seg 2XL</strong> in Models for full bubble-bounded
              Translation regions.
            </span>
          </div>
          <Button variant="secondary" size="xs" onClick={() => setRightPaneTab('models')}>
            <Cpu className="h-3.5 w-3.5" />
            <span>Open Models</span>
          </Button>
        </div>
      ) : null}

      <NoticeBanner variant="error" message={error} onDismiss={() => setError(null)} />
      <NoticeBanner message={notice} onDismiss={clearNotice} />

      <ResizableSplitPane
        initialLeftPercent={48}
        minLeftPercent={28}
        maxLeftPercent={72}
        scrollPanes={false}
        seamless
        className="flex-1 min-h-0"
        left={
          <div className="flex h-full min-h-0 flex-col overflow-hidden bg-[#090B0F]">
            <div className="flex-1 min-h-0 overflow-hidden">
              <RegionDetectionCanvas
                key={`canvas-${historyRevision >= 0 ? (pageId ?? 'none') : 'none'}`}
                imageUrl={activeOriginalUrl}
                pageNumber={selectedPage?.page_number}
                pageWidth={selectedPage?.width}
                pageHeight={selectedPage?.height}
                regions={regions}
                activeRegionId={activeRegionId}
                selectedRegionIds={selectedRegionIds}
                bubbles={bubblesState?.bubbles ?? []}
                activeBubbleId={activeBubbleId}
                showBubbles={showBubblesOverlay}
                onToggleShowBubbles={() => setShowBubblesOverlay((v) => !v)}
                onSelectBubble={(bubbleId) => {
                  setActiveBubbleId(bubbleId);
                  setRightPaneTab('regions');
                }}
                tool={canvasTool}
                canUndo={transformHistoryRef.current.canUndo()}
                canRedo={transformHistoryRef.current.canRedo()}
                onUndo={() => void handleUndoTransform()}
                onRedo={() => void handleRedoTransform()}
                onChangeTool={setCanvasTool}
                onSelectRegion={handleSelectRegion}
                onCreateManualRegion={(bounds) => void handleCreateManualRegion(bounds)}
                onUpdateRegionBounds={(regionId, bounds) =>
                  handleUpdateRegionBounds(regionId, bounds)
                }
              />
            </div>
          </div>
        }
        right={
          <div className="flex h-full min-h-0 flex-col overflow-hidden bg-[#12161D]">
            {/* Unified Right-Pane Tab Bar & Persistent Region Stepper */}
            <WorkspacePanelTabs<TranslationRightTab>
              ariaLabel="Translation workspace tabs"
              value={rightPaneTab}
              onChange={setRightPaneTab}
              tabs={[
                { id: 'translate', label: 'Translate' },
                { id: 'regions', label: 'Regions & OCR', count: regions.length },
                { id: 'reference', label: 'Reference' },
                { id: 'models', label: 'Models' },
              ]}
              rightSlot={
                regions.length > 0 ? (
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      disabled={activeRegionIndex <= 0}
                      onClick={() => switchActiveRegion(regions[activeRegionIndex - 1].id)}
                      title="Previous region"
                      className="inline-flex h-6 items-center gap-0.5 rounded border border-[#222A36] bg-[#12161D] px-1.5 text-[11px] text-[#E6EDF3] hover:bg-[#1A212D] disabled:opacity-35"
                    >
                      <ChevronLeft className="h-3 w-3" />
                      <span>Prev</span>
                    </button>
                    <span className="px-1 font-mono-tabular text-[11px] text-[#8B97A8]">
                      {activeRegion ? `#${activeRegion.reading_order}` : '—'}/{regions.length}
                    </span>
                    <button
                      type="button"
                      disabled={activeRegionIndex < 0 || activeRegionIndex >= regions.length - 1}
                      onClick={() => switchActiveRegion(regions[activeRegionIndex + 1].id)}
                      title="Next region"
                      className="inline-flex h-6 items-center gap-0.5 rounded border border-[#222A36] bg-[#12161D] px-1.5 text-[11px] text-[#E6EDF3] hover:bg-[#1A212D] disabled:opacity-35"
                    >
                      <span>Next</span>
                      <ChevronRight className="h-3 w-3" />
                    </button>
                  </div>
                ) : undefined
              }
            />

            {/* TAB 1: Primary Manual Translation Workspace */}
            {rightPaneTab === 'translate' ? (
              <div className="flex-1 min-h-0 overflow-y-auto p-3.5 space-y-3">
                {/* Fast Single-Row Region Switcher Strip */}
                {regions.length > 0 ? (
                  <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                    <span className="shrink-0 text-[11px] font-medium text-[#6C7787]">Regions:</span>
                    {regions.map((r) => {
                      const isActive = r.id === activeRegionId;
                      const hasTrans = isActive
                        ? draftTranslation.trim().length > 0
                        : r.translated_text.trim().length > 0;
                      return (
                        <button
                          key={r.id}
                          type="button"
                          onClick={() => switchActiveRegion(r.id)}
                          title={r.corrected_source_text || r.ocr_raw_text || `Region #${r.reading_order}`}
                          className={`inline-flex shrink-0 items-center gap-1 rounded border px-2 py-0.5 font-mono-tabular text-[11px] font-medium transition-colors ${
                            isActive
                              ? 'border-[#3B82F6] bg-[#3B82F6]/20 text-[#E6EDF3]'
                              : 'border-[#222A36] bg-[#0B0D11] text-[#9AA5B4] hover:border-[#2B3544] hover:text-[#E6EDF3]'
                          }`}
                        >
                          <span
                            className={`h-1.5 w-1.5 rounded-full ${
                              hasTrans ? 'bg-[#22C55E]' : 'bg-[#475569]'
                            }`}
                          />
                          <span>#{r.reading_order}</span>
                        </button>
                      );
                    })}
                    <span className="ml-auto shrink-0 font-mono-tabular text-[11px] text-[#6C7787]">
                      {translatedCount}/{regions.length} translated
                    </span>
                  </div>
                ) : null}

                {loadingRegions ? (
                  <div className="py-12 text-center text-xs text-[#6C7787]">Loading regions...</div>
                ) : !activeRegion ? (
                  <div className="rounded-lg border border-dashed border-[#222A36] bg-[#0B0D11] p-8 text-center space-y-3">
                    <p className="text-xs text-[#9AA5B4]">
                      {regions.length === 0
                        ? 'No text regions on this page yet. Detect text regions automatically or draw a manual region directly on the page image.'
                        : 'Select a region on the page canvas or from the strip above to begin translating.'}
                    </p>
                    {regions.length === 0 ? (
                      <div className="flex flex-wrap items-center justify-center gap-2">
                        <Button
                          variant="primary"
                          size="sm"
                          onClick={() => setCanvasTool('draw')}
                          disabled={!pageId}
                        >
                          <SquareDashedMousePointer className="h-3.5 w-3.5" />
                          <span>Draw Manual Region</span>
                        </Button>
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => void handleStartDetection()}
                          disabled={!pageId || hasRunningJob || detectingBubbles}
                        >
                          <Cpu className="h-3.5 w-3.5" />
                          <span>Detect Text Regions</span>
                        </Button>
                      </div>
                    ) : null}
                  </div>
                ) : (
                  <>
                    {/* Active Region Compact Metadata & Quick OCR Bar */}
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-[#222A36] bg-[#0B0D11] px-2.5 py-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono-tabular text-xs font-semibold text-[#3B82F6]">
                          Region #{activeRegion.reading_order}
                        </span>
                        <select
                          value={activeRegion.region_class}
                          onChange={(e) =>
                            void handleUpdateRegionClass(
                              activeRegion.id,
                              e.target.value as TextRegionClass
                            )
                          }
                          aria-label="Region classification"
                          className="h-7 rounded border border-[#2B3544] bg-[#12161D] px-2 text-xs text-[#E6EDF3]"
                        >
                          {TEXT_REGION_CLASSES.map((cls) => (
                            <option key={cls} value={cls}>
                              {TEXT_REGION_CLASS_LABELS[cls]}
                            </option>
                          ))}
                        </select>
                        <span className="font-mono-tabular text-[11px] text-[#6C7787]">
                          {Math.round(activeRegion.width)}×{Math.round(activeRegion.height)}px
                          {Math.abs(activeRegion.rotation ?? 0) >= 0.05
                            ? ` · ${activeRegion.rotation}°`
                            : ''}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        <select
                          value={regionOcrLanguage}
                          onChange={(e) => setRegionOcrLanguage(e.target.value)}
                          aria-label="OCR source language"
                          className="h-7 rounded border border-[#2B3544] bg-[#12161D] px-1.5 text-[11px] text-[#E6EDF3]"
                        >
                          {SUPPORTED_LANGUAGES.map((lang) => (
                            <option key={lang.code} value={lang.code}>
                              {lang.code.toUpperCase()}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          onClick={() => void handleStartOcr([activeRegion.id], regionOcrLanguage)}
                          disabled={hasRunningJob}
                          className="inline-flex h-7 items-center gap-1 rounded border border-[#2B3544] bg-[#12161D] px-2 text-[11px] font-medium text-[#60A5FA] hover:border-[#3B82F6] hover:text-[#93C5FD] disabled:opacity-40 whitespace-nowrap"
                        >
                          <Play className="h-3 w-3" />
                          <span>Run OCR</span>
                        </button>
                        <label className="inline-flex cursor-pointer items-center gap-1.5 pl-1 text-[11px] text-[#E6EDF3]">
                          <input
                            type="checkbox"
                            checked={draftSourceReviewed}
                            onChange={(e) => {
                              setDraftSourceReviewed(e.target.checked);
                              void handleSaveSourceReview(e.target.checked);
                            }}
                            className="h-3.5 w-3.5 accent-[#22C55E]"
                          />
                          <span>Reviewed</span>
                        </label>
                      </div>
                    </div>

                    {/* Source Text Review + Crop Preview Side-by-Side */}
                    <div className="rounded border border-[#222A36] bg-[#0B0D11]/70 p-3 space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <label
                          htmlFor="phase5-corrected-source"
                          className="text-xs font-semibold text-[#E6EDF3]"
                        >
                          Source Text ({project.source_language.toUpperCase()})
                        </label>
                        <div className="flex items-center gap-1.5">
                          {activeRegion.ocr_confidence !== null ? (
                            <span className="font-mono-tabular text-[10px] text-[#9AA5B4]">
                              OCR {Math.round(activeRegion.ocr_confidence * 100)}%
                            </span>
                          ) : null}
                          <button
                            type="button"
                            onClick={() => setRightPaneTab('regions')}
                            className="text-[11px] text-[#9AA5B4] hover:text-[#E6EDF3] underline-offset-2 hover:underline"
                          >
                            Geometry &amp; Raw OCR
                          </button>
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() => void handleSaveSourceReview()}
                            disabled={savingSource}
                          >
                            <Check className="h-3 w-3" />
                            <span>{savingSource ? 'Saving...' : 'Save Source'}</span>
                          </Button>
                        </div>
                      </div>

                      <div className="flex flex-col gap-2.5 sm:flex-row">
                        {pageId ? (
                          <div className="flex w-full shrink-0 items-center justify-center rounded border border-[#222A36] bg-[#090B0F] p-1.5 sm:w-32">
                            <img
                              src={dataService.phase5.getCropUrl(
                                project.id,
                                chapterId,
                                pageId,
                                activeRegion.id,
                                activeRegion.updated_at
                              )}
                              alt={`Crop ${activeRegion.reading_order}`}
                              className="max-h-28 max-w-full rounded object-contain"
                            />
                          </div>
                        ) : null}

                        <div className="min-w-0 flex-1 space-y-2">
                          <textarea
                            id="phase5-corrected-source"
                            rows={3}
                            value={draftCorrectedSource}
                            onChange={(e) => setDraftCorrectedSource(e.target.value)}
                            placeholder="Review or manually type extracted dialogue / text..."
                            className="w-full rounded border border-[#2B3544] bg-[#12161D] px-3 py-2 text-sm leading-relaxed text-[#E6EDF3] focus:border-[#3B82F6] focus:outline-none"
                          />
                        </div>
                      </div>

                      {/* Live Glossary / Character / Location Reference Highlights */}
                      <HighlightedSourceText
                        text={draftCorrectedSource}
                        glossary={glossary}
                        characters={characters}
                        locations={locations}
                        onOpenProjectTab={onOpenProjectTab}
                      />
                    </div>

                    {/* Primary Manual Translation Editor (Strictly User-Written, Auto-Saved) */}
                    <div className="space-y-2.5 rounded border border-[#3B82F6]/35 bg-[#0B0D11] p-3.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <label
                          htmlFor="phase5-manual-translation"
                          className="text-xs font-semibold text-[#E6EDF3]"
                        >
                          Manual Translation ({project.target_language.toUpperCase()})
                        </label>
                        <div className="flex items-center gap-2">
                          {/* Subtle inline autosave status indicator */}
                          {activeTranslationSaveState.status === 'saving' ? (
                            <span
                              role="status"
                              className="inline-flex items-center gap-1 text-[11px] text-[#93C5FD]"
                            >
                              <RefreshCw className="h-3 w-3 animate-spin" />
                              <span>Saving...</span>
                            </span>
                          ) : activeTranslationSaveState.status === 'dirty' ? (
                            <span
                              role="status"
                              className="inline-flex items-center gap-1 text-[11px] text-[#FDE68A]"
                            >
                              <span className="h-1.5 w-1.5 rounded-full bg-[#F59E0B]" />
                              <span>Unsaved changes...</span>
                            </span>
                          ) : activeTranslationSaveState.status === 'saved' ? (
                            <span
                              role="status"
                              className="inline-flex items-center gap-1 text-[11px] text-[#86EFAC]"
                            >
                              <Check className="h-3 w-3" />
                              <span>Saved</span>
                            </span>
                          ) : activeTranslationSaveState.status === 'error' ? (
                            <span
                              role="alert"
                              title={activeTranslationSaveState.error ?? 'Failed to save translation.'}
                              className="inline-flex items-center gap-1.5 text-[11px] text-[#FCA5A5]"
                            >
                              <AlertTriangle className="h-3 w-3 shrink-0" />
                              <span>Save failed</span>
                              <button
                                type="button"
                                onClick={() => void handleRetryTranslationSave()}
                                className="rounded border border-[#DC2626]/50 bg-[#DC2626]/15 px-1.5 py-0.5 text-[10px] font-medium text-[#FECACA] hover:bg-[#DC2626]/25"
                              >
                                Retry
                              </button>
                            </span>
                          ) : (
                            <span className="text-[11px] text-[#6C7787]">Auto-save</span>
                          )}

                          <select
                            value={draftTranslationStatus}
                            onChange={(e) =>
                              handleDraftTranslationStatusChange(
                                e.target.value as RegionTranslationStatus
                              )
                            }
                            aria-label="Translation status"
                            className="h-7 rounded border border-[#2B3544] bg-[#12161D] px-2 text-[11px] text-[#E6EDF3]"
                          >
                            {REGION_TRANSLATION_STATUSES.map((st) => (
                              <option key={st} value={st}>
                                {REGION_TRANSLATION_STATUS_LABELS[st]}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>

                      {activeTranslationSaveState.status === 'error' &&
                      activeTranslationSaveState.error ? (
                        <div className="flex items-center justify-between gap-2 rounded border border-[#DC2626]/40 bg-[#DC2626]/10 px-2.5 py-1.5 text-[11px] text-[#FCA5A5]">
                          <span>{activeTranslationSaveState.error} Your edits are preserved.</span>
                          <button
                            type="button"
                            onClick={() => void handleRetryTranslationSave()}
                            className="shrink-0 rounded border border-[#DC2626]/50 bg-[#DC2626]/20 px-2 py-0.5 font-medium text-[#FECACA] hover:bg-[#DC2626]/30"
                          >
                            Retry Save
                          </button>
                        </div>
                      ) : null}

                      {activeRegion.source_modified_after_translation ? (
                        <div className="flex items-center gap-2 rounded border border-[#F59E0B]/40 bg-[#F59E0B]/10 px-2.5 py-1.5 text-[11px] text-[#FDE68A]">
                          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                          <span>
                            Corrected source text changed after this translation was saved. Please review your manual translation.
                          </span>
                        </div>
                      ) : null}

                      <textarea
                        id="phase5-manual-translation"
                        rows={5}
                        value={draftTranslation}
                        onChange={(e) => handleDraftTranslationChange(e.target.value)}
                        onKeyDown={(e) => {
                          if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
                            e.preventDefault();
                            void autosaveControllerRef.current?.flush(activeRegion.id);
                          }
                        }}
                        placeholder="Write your manual translation here (automatically saved; line breaks are preserved on PixiJS import)..."
                        className="min-h-[112px] w-full rounded border border-[#2B3544] bg-[#12161D] px-3 py-2.5 text-sm leading-relaxed text-[#E6EDF3] focus:border-[#3B82F6] focus:outline-none"
                      />

                      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                        <input
                          type="text"
                          value={draftTranslationNotes}
                          onChange={(e) => handleDraftTranslationNotesChange(e.target.value)}
                          onKeyDown={(e) => {
                            if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
                              e.preventDefault();
                              void autosaveControllerRef.current?.flush(activeRegion.id);
                            }
                          }}
                          placeholder="Translator / typesetter notes (optional, auto-saved)..."
                          className="h-8 flex-1 rounded border border-[#2B3544] bg-[#12161D] px-2.5 text-xs text-[#E6EDF3]"
                        />
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => void handleSyncToEditor([activeRegion.id])}
                          disabled={
                            syncingEditor ||
                            (draftTranslation.trim().length === 0 &&
                              activeRegion.translated_text.trim().length === 0)
                          }
                          title="Automatically saves pending edits and imports or updates the linked TextLayer in the PixiJS Editor"
                        >
                          <Layers className="h-3.5 w-3.5" />
                          <span>
                            {activeRegion.editor_layer_id ? 'Sync Layer' : 'Import to Editor'}
                          </span>
                        </Button>
                      </div>
                    </div>

                    {/* Compact Speaker / Source Attribution Row */}
                    <div className="space-y-2 rounded border border-[#222A36] bg-[#0B0D11]/70 p-3">
                      <div className="text-[11px] font-medium text-[#9AA5B4]">
                        Speaker / Source Attribution (Manual)
                      </div>
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                        <select
                          value={draftAttrType}
                          onChange={(e) => setDraftAttrType(e.target.value as TextAttributionType)}
                          aria-label="Attribution type"
                          className="h-8 rounded border border-[#2B3544] bg-[#12161D] px-2 text-xs text-[#E6EDF3]"
                        >
                          {TEXT_ATTRIBUTION_TYPES.map((t) => (
                            <option key={t} value={t}>
                              {TEXT_ATTRIBUTION_LABELS[t]}
                            </option>
                          ))}
                        </select>

                        {draftAttrType === 'character' ? (
                          <select
                            value={draftSpeakerCharId}
                            onChange={(e) => setDraftSpeakerCharId(e.target.value)}
                            aria-label="Speaker character"
                            className="h-8 rounded border border-[#2B3544] bg-[#12161D] px-2 text-xs text-[#E6EDF3]"
                          >
                            <option value="">Select character...</option>
                            {characters.map((c) => (
                              <option key={c.id} value={c.id}>
                                {c.name} {c.original_name ? `(${c.original_name})` : ''}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <input
                            type="text"
                            value={draftAttrLabel}
                            onChange={(e) => setDraftAttrLabel(e.target.value)}
                            placeholder="Optional custom speaker/source label"
                            className="h-8 rounded border border-[#2B3544] bg-[#12161D] px-2.5 text-xs text-[#E6EDF3]"
                          />
                        )}

                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() =>
                            void handleSaveAttribution(
                              [activeRegion.id],
                              draftAttrType,
                              draftSpeakerCharId || null,
                              draftAttrLabel
                            )
                          }
                        >
                          Assign Attribution
                        </Button>
                      </div>
                    </div>
                  </>
                )}
              </div>
            ) : rightPaneTab === 'regions' ? (
              /* TAB 2: Ordered Regions List, Bulk Attribution, RF-DETR Bubbles & OCR Geometry Details */
              <div className="flex-1 min-h-0 overflow-y-auto p-3.5 space-y-4">
                {/* Ordered Region Sequence + Bulk Attribution */}
                <section className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[#E6EDF3]">
                      Detected &amp; Manual Regions ({regions.length})
                    </span>
                    {selectedRegionIds.length > 0 ? (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <select
                          value={bulkAttrType}
                          onChange={(e) => setBulkAttrType(e.target.value as TextAttributionType)}
                          aria-label="Bulk attribution type"
                          className="h-7 rounded border border-[#2B3544] bg-[#0B0D11] px-1.5 text-[11px] text-[#E6EDF3]"
                        >
                          {TEXT_ATTRIBUTION_TYPES.map((t) => (
                            <option key={t} value={t}>
                              {TEXT_ATTRIBUTION_LABELS[t]}
                            </option>
                          ))}
                        </select>
                        {bulkAttrType === 'character' ? (
                          <select
                            value={bulkSpeakerCharId}
                            onChange={(e) => setBulkSpeakerCharId(e.target.value)}
                            aria-label="Bulk character"
                            className="h-7 rounded border border-[#2B3544] bg-[#0B0D11] px-1.5 text-[11px] text-[#E6EDF3]"
                          >
                            <option value="">Character...</option>
                            {characters.map((c) => (
                              <option key={c.id} value={c.id}>
                                {c.name}
                              </option>
                            ))}
                          </select>
                        ) : null}
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() =>
                            void handleSaveAttribution(
                              selectedRegionIds,
                              bulkAttrType,
                              bulkSpeakerCharId || null
                            )
                          }
                        >
                          Apply ({selectedRegionIds.length})
                        </Button>
                      </div>
                    ) : null}
                  </div>

                  {loadingRegions ? (
                    <div className="py-3 text-xs text-[#6C7787]">Loading regions...</div>
                  ) : regions.length === 0 ? (
                    <div className="rounded border border-dashed border-[#222A36] p-3 text-xs text-[#9AA5B4]">
                      No text regions on this page yet. Run <strong className="text-[#E6EDF3]">Detect Text Regions</strong> or click <strong className="text-[#E6EDF3]">New Manual Region</strong> to draw boxes directly on the page.
                    </div>
                  ) : (
                    <div className="space-y-1">
                      {regions.map((region, idx) => {
                        const isActive = region.id === activeRegionId;
                        const isChecked = selectedRegionIds.includes(region.id);
                        const charName = region.speaker_character_id
                          ? characterMap.get(region.speaker_character_id)?.name
                          : null;
                        return (
                          <div
                            key={region.id}
                            className={`flex items-center gap-2 rounded border px-2.5 py-1.5 text-xs transition-colors ${
                              isActive
                                ? 'border-[#3B82F6] bg-[#171C25]'
                                : 'border-[#222A36] bg-[#0B0D11] hover:bg-[#171C25]'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={isChecked}
                              onChange={(e) => {
                                if (e.target.checked) {
                                  setSelectedRegionIds((prev) =>
                                    prev.includes(region.id) ? prev : [...prev, region.id]
                                  );
                                } else {
                                  setSelectedRegionIds((prev) =>
                                    prev.filter((id) => id !== region.id)
                                  );
                                }
                              }}
                              aria-label={`Select region ${region.reading_order}`}
                              className="h-3.5 w-3.5 accent-[#3B82F6]"
                            />

                            <button
                              type="button"
                              onClick={() => switchActiveRegion(region.id)}
                              onDoubleClick={() => {
                                switchActiveRegion(region.id);
                                setRightPaneTab('translate');
                              }}
                              className="flex min-w-0 flex-1 items-center gap-2 text-left"
                            >
                              <span className="font-mono-tabular font-semibold text-[#60A5FA]">
                                #{region.reading_order}
                              </span>
                              <span className="rounded bg-[#12161D] px-1.5 py-0.5 text-[10px] uppercase text-[#9AA5B4]">
                                {region.origin}
                              </span>
                              <span className="truncate text-[#CBD5E1]">
                                {region.corrected_source_text ||
                                  region.ocr_raw_text ||
                                  TEXT_REGION_CLASS_LABELS[region.region_class]}
                              </span>
                              {charName ? (
                                <span className="shrink-0 rounded bg-[#3B82F6]/15 px-1.5 py-0.5 text-[10px] text-[#93C5FD]">
                                  {charName}
                                </span>
                              ) : null}
                              {region.translated_text.trim() ? (
                                <span className="ml-auto shrink-0 rounded bg-[#22C55E]/15 px-1.5 py-0.5 text-[10px] text-[#86EFAC]">
                                  Translated
                                </span>
                              ) : null}
                            </button>

                            <div className="flex items-center gap-0.5 shrink-0">
                              <button
                                type="button"
                                disabled={idx <= 0}
                                onClick={() => void handleMoveReadingOrder(idx, -1)}
                                aria-label="Move region earlier"
                                className="rounded p-1 text-[#9AA5B4] hover:bg-[#1D2430] hover:text-[#E6EDF3] disabled:opacity-30"
                              >
                                <ArrowUp className="h-3 w-3" />
                              </button>
                              <button
                                type="button"
                                disabled={idx >= regions.length - 1}
                                onClick={() => void handleMoveReadingOrder(idx, 1)}
                                aria-label="Move region later"
                                className="rounded p-1 text-[#9AA5B4] hover:bg-[#1D2430] hover:text-[#E6EDF3] disabled:opacity-30"
                              >
                                <ArrowDown className="h-3 w-3" />
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleDeleteRegion(region.id)}
                                aria-label="Delete region"
                                className="rounded p-1 text-[#9AA5B4] hover:bg-[#DC2626]/20 hover:text-[#FCA5A5]"
                              >
                                <Trash2 className="h-3 w-3" />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>

                {/* Active Region Geometry, Orientation, Raw OCR & Line Reconstruction */}
                {activeRegion ? (
                  <section className="space-y-3 border-t border-[#222A36] pt-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs font-semibold text-[#E6EDF3]">
                          Active Region #{activeRegion.reading_order} — Geometry &amp; OCR Details
                        </span>
                        <span className="font-mono-tabular text-[10px] text-[#9AA5B4]">
                          ({Math.round(activeRegion.x)}, {Math.round(activeRegion.y)}){' '}
                          {Math.round(activeRegion.width)}×{Math.round(activeRegion.height)}px
                        </span>
                        {activeRegion.associated_text_detections &&
                        activeRegion.associated_text_detections.length > 0 ? (
                          <span className="rounded border border-[#14B8A6]/35 bg-[#14B8A6]/10 px-1.5 py-0.5 font-mono-tabular text-[10px] text-[#5EEAD4]">
                            {activeRegion.associated_text_detections.length} associated text box
                            {activeRegion.associated_text_detections.length === 1 ? '' : 'es'}
                          </span>
                        ) : null}
                      </div>
                      <button
                        type="button"
                        onClick={() => setRightPaneTab('translate')}
                        className="text-[11px] font-medium text-[#60A5FA] hover:text-[#93C5FD]"
                      >
                        Back to Translate →
                      </button>
                    </div>

                    {/* Region Orientation, Rotation & Writing Direction */}
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-[#222A36] bg-[#0B0D11] px-2.5 py-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[11px] text-[#9AA5B4]">Orientation:</span>
                        {OCR_ORIENTATION_MODES.map((mode) => (
                          <button
                            key={mode}
                            type="button"
                            onClick={() => handleChangeOrientationMode(activeRegion, mode)}
                            className={`rounded border px-2 py-0.5 text-[11px] font-medium transition-colors ${
                              draftOrientationMode === mode
                                ? 'border-[#3B82F6] bg-[#3B82F6]/20 text-[#E6EDF3]'
                                : 'border-[#2B3544] bg-[#12161D] text-[#9AA5B4] hover:text-[#E6EDF3]'
                            }`}
                          >
                            {OCR_ORIENTATION_MODE_LABELS[mode]}
                          </button>
                        ))}
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <div className="flex items-center gap-1">
                          <label
                            htmlFor="phase5-region-rotation"
                            className="text-[11px] text-[#9AA5B4]"
                          >
                            Angle:
                          </label>
                          <input
                            id="phase5-region-rotation"
                            type="number"
                            step={0.5}
                            min={-180}
                            max={180}
                            value={draftRotationInput}
                            onChange={(e) => setDraftRotationInput(e.target.value)}
                            onBlur={() => handleCommitRotationInput(activeRegion, draftRotationInput)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.currentTarget.blur();
                              }
                            }}
                            className="h-7 w-16 rounded border border-[#2B3544] bg-[#12161D] px-1.5 text-right font-mono-tabular text-xs text-[#E6EDF3] focus:border-[#3B82F6] focus:outline-none"
                          />
                          <span className="text-[11px] text-[#6C7787]">°</span>
                          <button
                            type="button"
                            onClick={() => handleResetRotation(activeRegion)}
                            disabled={Math.abs(activeRegion.rotation ?? 0) < 0.05}
                            title="Reset region angle to 0°"
                            className="rounded border border-[#2B3544] bg-[#12161D] px-2 py-0.5 text-[11px] text-[#9AA5B4] hover:text-[#E6EDF3] disabled:opacity-40"
                          >
                            0°
                          </button>
                        </div>

                        <label className="inline-flex items-center gap-1.5 text-[11px] text-[#9AA5B4]">
                          <span>Writing:</span>
                          <select
                            value={draftWritingDir}
                            onChange={(e) => {
                              const nextWd = e.target.value as TextWritingDirection;
                              setDraftWritingDir(nextWd);
                              void commitRegionTransform(
                                activeRegion.id,
                                { writing_direction: nextWd },
                                `Writing: ${TEXT_WRITING_DIRECTION_LABELS[nextWd]}`
                              );
                            }}
                            className="h-7 rounded border border-[#2B3544] bg-[#12161D] px-2 text-[11px] text-[#E6EDF3]"
                          >
                            {TEXT_WRITING_DIRECTIONS.map((wd) => (
                              <option key={wd} value={wd}>
                                {TEXT_WRITING_DIRECTION_LABELS[wd]}
                              </option>
                            ))}
                          </select>
                        </label>
                      </div>
                    </div>

                    {/* Raw OCR Output (Read-Only) */}
                    <div className="space-y-1.5 rounded border border-[#222A36] bg-[#0B0D11] p-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#9AA5B4]">
                        <span className="font-medium text-[#CBD5E1]">Raw OCR Output (Untouched)</span>
                        <div className="flex items-center gap-2 font-mono-tabular text-[10px]">
                          {activeRegion.ocr_provider ? <span>{activeRegion.ocr_provider}</span> : null}
                          {activeRegion.ocr_confidence !== null ? (
                            <span>{Math.round(activeRegion.ocr_confidence * 100)}%</span>
                          ) : null}
                          {activeRegion.ocr_line_boxes && activeRegion.ocr_line_boxes.length > 0 ? (
                            <span>{activeRegion.ocr_line_boxes.length} line(s)</span>
                          ) : null}
                          {activeRegion.ocr_raw_text ? (
                            <button
                              type="button"
                              onClick={() => {
                                setDraftCorrectedSource(activeRegion.ocr_raw_text);
                                setRightPaneTab('translate');
                              }}
                              className="rounded border border-[#2B3544] bg-[#12161D] px-1.5 py-0.5 text-[10px] text-[#93C5FD] hover:border-[#3B82F6]"
                            >
                              Use Raw OCR
                            </button>
                          ) : null}
                        </div>
                      </div>
                      <div className="min-h-[44px] rounded border border-[#1E2633] bg-[#12161D]/60 px-2.5 py-1.5 text-xs text-[#9AA5B4] whitespace-pre-wrap">
                        {activeRegion.ocr_raw_text || 'Not extracted via OCR yet.'}
                      </div>
                    </div>

                    {/* Geometry-Aware Within-Region Line Reconstruction */}
                    <div className="space-y-1.5 rounded border border-[#222A36] bg-[#0B0D11] p-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-1.5 text-[11px] text-[#9AA5B4]">
                        <span className="font-medium text-[#CBD5E1]">
                          Line Reconstruction (Within Region)
                        </span>
                        <div className="flex flex-wrap items-center gap-1">
                          <button
                            type="button"
                            disabled={!activeRegion.ocr_raw_text.trim() || reconstructingLines}
                            onClick={() => void handleReconstructLines(false)}
                            className="rounded border border-[#2B3544] bg-[#12161D] px-2 py-0.5 text-[10px] text-[#93C5FD] hover:border-[#3B82F6] disabled:opacity-40"
                          >
                            {reconstructingLines ? 'Reconstructing...' : 'Reconstruct'}
                          </button>
                          <button
                            type="button"
                            disabled={
                              !(activeRegion.ocr_reconstructed_text || activeRegion.ocr_raw_text).trim()
                            }
                            onClick={() => {
                              setDraftCorrectedSource(
                                activeRegion.ocr_reconstructed_text || activeRegion.ocr_raw_text
                              );
                              setRightPaneTab('translate');
                            }}
                            className="rounded border border-[#2B3544] bg-[#12161D] px-2 py-0.5 text-[10px] text-[#E6EDF3] hover:border-[#3B82F6] disabled:opacity-40"
                          >
                            Use Reconstructed
                          </button>
                        </div>
                      </div>
                      <div className="min-h-[34px] rounded border border-[#1E2633] bg-[#12161D]/60 px-2.5 py-1.5 text-xs text-[#CBD5E1] whitespace-pre-wrap">
                        {activeRegion.ocr_reconstructed_text ||
                          activeRegion.ocr_raw_text ||
                          'Reconstructed lines will appear after OCR extraction.'}
                      </div>
                    </div>
                  </section>
                ) : null}

                {/* RF-DETR Detected Bubbles (Class ID 2) */}
                {bubblesState && (bubblesState.bubbles.length > 0 || bubblesState.cache_valid) ? (
                  <section className="space-y-2 border-t border-[#222A36] pt-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <MessageSquare className="h-3.5 w-3.5 text-[#2DD4BF]" />
                        <span className="text-xs font-semibold text-[#E6EDF3]">
                          RF-DETR Bubbles ({bubblesState.bubbles.length})
                        </span>
                        <span className="rounded border border-[#14B8A6]/30 bg-[#14B8A6]/10 px-1.5 py-0.5 font-mono-tabular text-[10px] text-[#5EEAD4]">
                          Class 2 · {bubblesState.cache_valid ? 'Cached' : 'Fresh'}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleDetectBubbles(true)}
                        disabled={detectingBubbles || !bubblesState.model_installed}
                        className="rounded border border-[#2B3544] bg-[#0B0D11] px-2 py-0.5 text-[10px] text-[#9AA5B4] hover:border-[#2DD4BF] hover:text-[#E6EDF3] disabled:opacity-40"
                        title="Force fresh RF-DETR Seg 2XL inference on this page"
                      >
                        Re-detect
                      </button>
                    </div>

                    {bubblesState.bubbles.length === 0 ? (
                      <div className="text-[11px] text-[#6C7787]">
                        No class-2 bubbles detected on this page.
                      </div>
                    ) : (
                      <div className="flex flex-wrap gap-1.5">
                        {bubblesState.bubbles.map((bubble, idx) => {
                          const isActive = bubble.id === activeBubbleId;
                          return (
                            <button
                              key={bubble.id}
                              type="button"
                              onClick={() => setActiveBubbleId(isActive ? null : bubble.id)}
                              className={`inline-flex items-center gap-1 rounded border px-2 py-1 text-[11px] transition-colors ${
                                isActive
                                  ? 'border-[#2DD4BF] bg-[#14B8A6]/20 text-[#CCFBF1]'
                                  : 'border-[#222A36] bg-[#0B0D11] text-[#9AA5B4] hover:border-[#14B8A6]/60 hover:text-[#E6EDF3]'
                              }`}
                            >
                              <span className="font-mono-tabular font-semibold text-[#5EEAD4]">
                                B{idx + 1}
                              </span>
                              <span className="font-mono-tabular text-[10px]">
                                {Math.round(bubble.confidence * 100)}%
                              </span>
                              {bubble.has_mask ? (
                                <span className="text-[9px] text-[#34D399]">seg</span>
                              ) : null}
                              {bubble.associated_region_ids.length > 0 ? (
                                <span className="font-mono-tabular text-[9px] text-[#93C5FD]">
                                  ·{bubble.associated_region_ids.length}r
                                </span>
                              ) : null}
                            </button>
                          );
                        })}
                      </div>
                    )}

                    {(() => {
                      const inspected =
                        bubblesState.bubbles.find((b) => b.id === activeBubbleId) ?? null;
                      if (!inspected) return null;
                      const inspectedIdx = bubblesState.bubbles.findIndex((b) => b.id === inspected.id);
                      const linkedRegions = regions.filter((r) =>
                        inspected.associated_region_ids.includes(r.id)
                      );
                      return (
                        <div className="flex flex-wrap items-start justify-between gap-2 rounded border border-[#14B8A6]/40 bg-[#0B0D11] p-2.5 text-[11px]">
                          <div className="space-y-1 min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-mono-tabular font-semibold text-[#5EEAD4]">
                                Bubble B{inspectedIdx + 1}
                              </span>
                              <span className="font-mono-tabular text-[10px] text-[#9AA5B4]">
                                ID: {inspected.id.slice(0, 8)} · Class {inspected.class_id} (bubble) ·{' '}
                                {Math.round(inspected.confidence * 100)}%
                              </span>
                            </div>
                            <div className="font-mono-tabular text-[10px] text-[#9AA5B4]">
                              BBox: ({Math.round(inspected.x)}, {Math.round(inspected.y)}){' '}
                              {Math.round(inspected.width)}×{Math.round(inspected.height)}px · Mask:{' '}
                              {inspected.has_mask
                                ? `${inspected.mask_pixel_count.toLocaleString()} px (${inspected.mask_polygon?.length ?? 0} pts)`
                                : 'box only'}
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                              {linkedRegions.length > 0 ? (
                                linkedRegions.map((lr) => (
                                  <button
                                    key={lr.id}
                                    type="button"
                                    onClick={() => {
                                      setActiveRegionId(lr.id);
                                      setSelectedRegionIds([lr.id]);
                                      setRightPaneTab('translate');
                                    }}
                                    className="rounded border border-[#3B82F6]/40 bg-[#3B82F6]/15 px-1.5 py-0.5 font-mono-tabular text-[10px] text-[#93C5FD] hover:bg-[#3B82F6]/25"
                                  >
                                    OCR Region #{lr.reading_order}
                                  </button>
                                ))
                              ) : (
                                <>
                                  <span className="text-[10px] text-[#6C7787]">
                                    Removed from regions
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => void handleCreateRegionFromBubble(inspected)}
                                    className="inline-flex items-center gap-1 rounded border border-[#14B8A6]/40 bg-[#14B8A6]/15 px-1.5 py-0.5 text-[10px] font-medium text-[#5EEAD4] hover:bg-[#14B8A6]/25"
                                  >
                                    <Plus className="h-2.5 w-2.5" />
                                    <span>Recreate Region</span>
                                  </button>
                                </>
                              )}
                            </div>
                          </div>
                          {inspected.has_mask && pageId ? (
                            <img
                              src={dataService.phase5.getBubbleMaskUrl(
                                project.id,
                                chapterId,
                                pageId,
                                inspected.id,
                                inspected.updated_at
                              )}
                              alt={`Bubble B${inspectedIdx + 1} segmentation mask`}
                              className="h-14 w-14 shrink-0 rounded border border-[#222A36] bg-black object-contain"
                            />
                          ) : null}
                        </div>
                      );
                    })()}
                  </section>
                ) : null}
              </div>
            ) : rightPaneTab === 'reference' ? (
              /* TAB 3: Full-Height Reference Context (Neighbors, Glossary, Characters, Locations, Legacy) */
              <div className="flex flex-1 min-h-0 flex-col overflow-hidden bg-[#0B0D11]/60">
                <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[#222A36] bg-[#12161D] px-3 py-2">
                  <div className="flex flex-wrap items-center gap-1">
                    {(
                      [
                        { id: 'neighbors', label: 'Neighbors' },
                        { id: 'glossary', label: `Glossary (${glossary.length})` },
                        { id: 'characters', label: `Characters (${characters.length})` },
                        { id: 'locations', label: `Locations (${locations.length})` },
                        ...(legacyTranslations.length > 0
                          ? [{ id: 'legacy', label: `Legacy (${legacyTranslations.length})` }]
                          : []),
                      ] as Array<{ id: ContextDrawerTab; label: string }>
                    ).map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => setContextTab(t.id)}
                        className={`rounded px-2.5 py-1 text-[11px] font-medium whitespace-nowrap transition-colors ${
                          contextTab === t.id
                            ? 'bg-[#1D2430] text-[#E6EDF3]'
                            : 'text-[#9AA5B4] hover:text-[#E6EDF3]'
                        }`}
                      >
                        {t.label}
                      </button>
                    ))}
                  </div>
                  {contextTab !== 'neighbors' && contextTab !== 'legacy' ? (
                    <input
                      type="search"
                      value={contextSearch}
                      onChange={(e) => setContextSearch(e.target.value)}
                      placeholder={`Filter ${contextTab}...`}
                      className="h-7 w-48 rounded border border-[#222A36] bg-[#0B0D11] px-2.5 text-xs text-[#E6EDF3] focus:border-[#3B82F6] focus:outline-none"
                    />
                  ) : null}
                </div>

                <div className="flex-1 min-h-0 overflow-y-auto p-3.5 text-xs">
                  {contextTab === 'neighbors' ? (
                    neighborRegions.length === 0 ? (
                      <p className="text-[#6C7787]">Select a region to inspect neighboring lines.</p>
                    ) : (
                      <div className="space-y-2">
                        {neighborRegions.map((n) => (
                          <button
                            key={n.id}
                            type="button"
                            onClick={() => {
                              setActiveRegionId(n.id);
                              setRightPaneTab('translate');
                            }}
                            className={`flex w-full items-start gap-2.5 rounded border px-3 py-2 text-left transition-colors ${
                              n.id === activeRegionId
                                ? 'border-[#3B82F6] bg-[#171C25]'
                                : 'border-[#222A36] bg-[#12161D] hover:bg-[#171C25]'
                            }`}
                          >
                            <span className="font-mono-tabular font-semibold text-[#60A5FA]">
                              #{n.reading_order}
                            </span>
                            <div className="min-w-0 flex-1 space-y-0.5">
                              <div className="text-[#9AA5B4]">
                                {n.corrected_source_text || n.ocr_raw_text || '(empty source)'}
                              </div>
                              {n.translated_text ? (
                                <div className="font-medium text-[#E6EDF3]">{n.translated_text}</div>
                              ) : null}
                            </div>
                          </button>
                        ))}
                      </div>
                    )
                  ) : contextTab === 'glossary' ? (
                    filteredGlossary.length === 0 ? (
                      <p className="text-[#6C7787]">No matching glossary entries.</p>
                    ) : (
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        {filteredGlossary.map((g) => (
                          <div
                            key={g.id}
                            className="flex items-center justify-between gap-2 rounded border border-[#222A36] bg-[#12161D] px-2.5 py-2"
                          >
                            <span className="truncate text-[#FDE68A]">{g.source_term}</span>
                            <span className="truncate font-medium text-[#E6EDF3]">
                              {g.translated_term}
                            </span>
                          </div>
                        ))}
                      </div>
                    )
                  ) : contextTab === 'characters' ? (
                    filteredCharacters.length === 0 ? (
                      <p className="text-[#6C7787]">No matching characters.</p>
                    ) : (
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        {filteredCharacters.map((c) => (
                          <div
                            key={c.id}
                            className="rounded border border-[#222A36] bg-[#12161D] px-2.5 py-2"
                          >
                            <div className="font-medium text-[#93C5FD]">{c.name}</div>
                            <div className="truncate text-[11px] text-[#9AA5B4]">
                              {[c.original_name, c.aliases].filter(Boolean).join(' · ') || c.role}
                            </div>
                          </div>
                        ))}
                      </div>
                    )
                  ) : contextTab === 'locations' ? (
                    filteredLocations.length === 0 ? (
                      <p className="text-[#6C7787]">No matching locations.</p>
                    ) : (
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        {filteredLocations.map((l) => (
                          <div
                            key={l.id}
                            className="rounded border border-[#222A36] bg-[#12161D] px-2.5 py-2"
                          >
                            <div className="font-medium text-[#6EE7B7]">{l.name}</div>
                            <div className="truncate text-[11px] text-[#9AA5B4]">
                              {[l.original_name, l.alternative_names].filter(Boolean).join(' · ') ||
                                l.description}
                            </div>
                          </div>
                        ))}
                      </div>
                    )
                  ) : (
                    <div className="space-y-2">
                      {legacyTranslations.map((tr) => (
                        <div
                          key={tr.id}
                          className="rounded border border-[#222A36] bg-[#12161D] px-3 py-2"
                        >
                          <span className="font-mono-tabular text-[#3B82F6]">#{tr.region_index}</span>{' '}
                          <span className="text-[#9AA5B4]">{tr.source_text}</span> →{' '}
                          <span className="text-[#E6EDF3]">{tr.translated_text}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <TranslationModelsPanel
                providersStatus={providersStatus}
                onModelsUpdated={async () => {
                  await loadProviders();
                  if (pageId) {
                    const bubblePayload = await dataService.phase5
                      .listBubbles(project.id, chapterId, pageId)
                      .catch(() => null);
                    if (bubblePayload) {
                      setBubblesState(bubblePayload);
                    }
                  }
                }}
                onOpenAiSettings={onOpenAiSettings}
              />
            )}
          </div>
        }
      />

      <WorkspaceStatusBar
        left={
          <>
            {selectedPage && (selectedPage.width ?? 0) > 0 && (selectedPage.height ?? 0) > 0 ? (
              <>
                <span className="font-mono-tabular text-[#C9D3DF]">
                  {selectedPage.width} × {selectedPage.height}px
                </span>
                <span className="text-[#2D3748]">·</span>
              </>
            ) : null}
            <span className="font-mono-tabular">
              {regions.length} {regions.length === 1 ? 'region' : 'regions'}
            </span>
            <span className="text-[#2D3748]">·</span>
            <span className="font-mono-tabular text-[#86EFAC]">
              {translatedCount}/{regions.length} translated
            </span>
          </>
        }
        right={
          <span className="hidden md:inline text-[#6C7787]">
            Scroll zoom · Space+Drag pan · Click region to translate · Ctrl+Z/Shift+Z undo/redo
          </span>
        }
      />
    </div>
  );
}
