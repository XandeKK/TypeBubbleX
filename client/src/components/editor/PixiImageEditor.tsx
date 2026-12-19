import { AlertTriangle, Brush, Check, Eye, RotateCcw, Type, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { PageStatus } from '../../../../shared/constants/domain.ts';
import type {
  EditorDocumentData,
  PageBackgroundVersion,
  TextLayer,
} from '../../../../shared/types/editor.ts';
import {
  isItalicStyle,
  toTextFontWeight,
} from '../../../../shared/utils/fontFamilies.ts';
import { resolveTextBoxPadding } from '../../../../shared/utils/textBoxPadding.ts';
import type { PageDetail } from '../../../../shared/types/project.ts';
import { createEmptyDocument, type DocumentPoint } from '../../editor/EditorDocument.ts';
import { EditorEngine, type EditorEngineSnapshot } from '../../editor/EditorEngine.ts';
import { fontRegistry } from '../../editor/FontRegistry.ts';
import { useAutoDismissNotice } from '../../hooks/useAutoDismissNotice.ts';
import { dataService } from '../../services/httpDataService.ts';
import { FontManagerModal } from '../fonts/FontManagerModal.tsx';
import { NoticeBanner } from '../ui/NoticeBanner.tsx';
import { CanvasRulers } from './CanvasRulers.tsx';
import { EditorLayersPanel } from './EditorLayersPanel.tsx';
import { EditorPropertiesPanel } from './EditorPropertiesPanel.tsx';
import { EditorStatusBar } from './EditorStatusBar.tsx';
import { EditorToolbar } from './EditorToolbar.tsx';
import { EditorToolsPanel } from './EditorToolsPanel.tsx';
import { MaskBrushControls } from './MaskBrushControls.tsx';
import type { WorkspaceSaveStatus } from '../chapters/workspace/ChapterWorkspacePrimitives.tsx';

interface PixiImageEditorProps {
  projectId: string;
  chapterId: string;
  pages: PageDetail[];
  selectedPage: PageDetail | null;
  initialBackgroundVersion?: PageBackgroundVersion | null;
  onBackgroundVersionApplied?: () => void;
  onSaveStatusChange?: (status: WorkspaceSaveStatus | null) => void;
  onSelectPage: (pageId: string) => void;
  onImportChapterPages: () => void;
  onPageStatusChange: (pageId: string, status: PageStatus) => Promise<void>;
  onDeletePage?: (page: PageDetail) => void;
  onEditedPageUploaded: (pages: PageDetail[]) => void;
}

const FALLBACK_SNAPSHOT: EditorEngineSnapshot = {
  initialized: false,
  document: createEmptyDocument(),
  selectedIds: [],
  activeTool: 'select',
  effectiveTool: 'select',
  cursor: 'default',
  viewport: { x: 48, y: 36, scale: 0.45 },
  zoomPercent: 45,
  cursorDocPoint: null,
  brushSettings: { size: 42, hardness: 0.9, opacity: 0 },
  editingTextLayerId: null,
  selectedCurveNodeId: null,
  perspectiveEditLayerId: null,
  maskEditLayerId: null,
  canUndo: false,
  canRedo: false,
  undoLabel: null,
  redoLabel: null,
  hasClipboard: false,
  dirty: false,
  cachedTextures: 0,
  originalImagePreview: false,
  webglContextLost: false,
};

export function PixiImageEditor({
  projectId,
  chapterId,
  pages,
  selectedPage,
  initialBackgroundVersion = null,
  onBackgroundVersionApplied,
  onSaveStatusChange,
  onSelectPage,
  onImportChapterPages,
  onPageStatusChange,
  onDeletePage,
  onEditedPageUploaded,
}: PixiImageEditorProps) {
  const canvasHostRef = useRef<HTMLDivElement | null>(null);
  const imageLayerInputRef = useRef<HTMLInputElement | null>(null);

  const [engine, setEngine] = useState<EditorEngine | null>(null);
  const [loadingDoc, setLoadingDoc] = useState(false);
  const [savingDoc, setSavingDoc] = useState(false);
  const [exportingEdited, setExportingEdited] = useState(false);
  const [switchingBaseVersion, setSwitchingBaseVersion] = useState(false);
  const [editorError, setEditorError] = useState<string | null>(null);
  const [editorNotice, setEditorNotice, clearEditorNotice] = useAutoDismissNotice();
  const [lastSavedAt, setLastSavedAt] = useState<string | null>(null);
  const [fontModalOpen, setFontModalOpen] = useState(false);
  const [missingBannerDismissedKey, setMissingBannerDismissedKey] = useState<string | null>(null);
  const [replacingMissingFont, setReplacingMissingFont] = useState<string | null>(null);
  const fontSnapshot = useSyncExternalStore(fontRegistry.subscribe, fontRegistry.getSnapshot);

  const [toolsOpen, setToolsOpen] = useState(true);
  const [rightPanelOpen, setRightPanelOpen] = useState(true);
  const [propertiesCollapsed, setPropertiesCollapsed] = useState(false);
  const [layersCollapsed, setLayersCollapsed] = useState(false);
  const [rightPanelWidth, setRightPanelWidth] = useState(340);
  const [fullscreen, setFullscreen] = useState(false);

  const selectedPageRef = useRef<PageDetail | null>(selectedPage);
  selectedPageRef.current = selectedPage;

  const loadedPageIdRef = useRef<string | null>(null);
  const engineRef = useRef<EditorEngine | null>(null);
  engineRef.current = engine;

  const isMountedRef = useRef(true);
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const initialBackgroundVersionRef = useRef(initialBackgroundVersion);
  initialBackgroundVersionRef.current = initialBackgroundVersion;
  const onBackgroundVersionAppliedRef = useRef(onBackgroundVersionApplied);
  onBackgroundVersionAppliedRef.current = onBackgroundVersionApplied;
  const onSaveStatusChangeRef = useRef(onSaveStatusChange);
  onSaveStatusChangeRef.current = onSaveStatusChange;

  // Ensure custom font library metadata is available when the editor opens (skip redundant full fetches)
  useEffect(() => {
    if (fontRegistry.isLibraryLoaded()) return;
    void dataService.fonts
      .list()
      .then((payload) => {
        fontRegistry.syncFromLibrary(payload, dataService.getFontUrl);
      })
      .catch(() => {
        // Non-blocking
      });
  }, []);

  const saveQueueRef = useRef<Promise<void>>(Promise.resolve());
  const inFlightSavesRef = useRef(0);

  const persistDocument = useCallback(
    async (
      docData: EditorDocumentData,
      pageIdOverride?: string,
      targetEngine?: EditorEngine | null,
      savedVersion?: number,
      options?: { useLatestIfActive?: boolean; silent?: boolean }
    ) => {
      const targetPageId = pageIdOverride ?? selectedPageRef.current?.id;
      if (!targetPageId) return;
      const activeEngine = targetEngine ?? engineRef.current;
      const initialVersion = savedVersion ?? activeEngine?.getMutationVersion();

      if (activeEngine && (!pageIdOverride || pageIdOverride === loadedPageIdRef.current)) {
        activeEngine.cancelPendingAutoSave();
      }

      const trackUiState = !options?.silent && isMountedRef.current;
      if (trackUiState) {
        inFlightSavesRef.current += 1;
        setSavingDoc(true);
        setEditorError(null);
      }

      const runSave = async () => {
        try {
          let payloadDoc = docData;
          let versionToMark = initialVersion;

          // When executing a queued autosave for the still-active page, capture the latest
          // document state so queued saves never overwrite newer edits with stale snapshots.
          if (
            options?.useLatestIfActive &&
            activeEngine &&
            !activeEngine.isDestroyed() &&
            loadedPageIdRef.current === targetPageId
          ) {
            if (!activeEngine.getSnapshot().dirty) {
              return;
            }
            payloadDoc = activeEngine.document.cloneData();
            versionToMark = activeEngine.getMutationVersion();
            activeEngine.cancelPendingAutoSave();
          }

          const saved = await dataService.chapters.saveEditorDocument(
            projectId,
            chapterId,
            targetPageId,
            { document: payloadDoc }
          );

          if (isMountedRef.current && loadedPageIdRef.current === targetPageId) {
            setLastSavedAt(saved.updated_at);
          }
          if (
            activeEngine &&
            !activeEngine.isDestroyed() &&
            loadedPageIdRef.current === targetPageId
          ) {
            activeEngine.markClean(versionToMark);
          }
        } catch (err) {
          if (isMountedRef.current && !options?.silent) {
            setEditorError(err instanceof Error ? err.message : 'Failed to save editor document.');
          }
        } finally {
          if (trackUiState) {
            inFlightSavesRef.current = Math.max(0, inFlightSavesRef.current - 1);
            if (isMountedRef.current && inFlightSavesRef.current === 0) {
              setSavingDoc(false);
            }
          }
        }
      };

      const next = saveQueueRef.current.then(runSave, runSave);
      saveQueueRef.current = next;
      await next;
    },
    [projectId, chapterId]
  );

  // Flush any unsaved canvas edits deterministically before switching to another page
  const handleSelectPageSafe = useCallback(
    async (nextPageId: string) => {
      if (nextPageId === selectedPageRef.current?.id) return;
      const activeEngine = engineRef.current;
      const currentLoadedPageId = loadedPageIdRef.current;
      if (activeEngine && currentLoadedPageId && activeEngine.getSnapshot().dirty) {
        await persistDocument(activeEngine.document.cloneData(), currentLoadedPageId, activeEngine);
      }
      onSelectPage(nextPageId);
    },
    [persistDocument, onSelectPage]
  );

  const handleUploadAndInsertImages = useCallback(
    async (files: File[], dropPoint?: DocumentPoint) => {
      const valid = files.filter(
        (f) =>
          ['image/png', 'image/jpeg', 'image/jpg', 'image/webp'].includes(f.type.toLowerCase()) ||
          /\.(png|jpe?g|webp)$/i.test(f.name)
      );
      if (valid.length === 0) {
        setEditorError('Unsupported file format. Supported image formats: PNG, JPG, JPEG, WebP.');
        return;
      }

      setEditorError(null);
      try {
        for (const file of valid) {
          const asset = await dataService.chapters.uploadEditorAsset(projectId, chapterId, file);
          await engineRef.current?.addUploadedImageLayer({
            assetId: asset.id,
            fileName: asset.file_name,
            dropPoint,
          });
        }
        setEditorNotice(`Imported ${valid.length} image layer(s).`);
      } catch (err) {
        setEditorError(err instanceof Error ? err.message : 'Failed to import image layer.');
      }
    },
    [projectId, chapterId]
  );

  const handleUploadPatternImage = useCallback(
    async (file: File): Promise<string | null> => {
      setEditorError(null);
      try {
        const asset = await dataService.chapters.uploadEditorAsset(projectId, chapterId, file);
        const url = dataService.getAssetUrl(asset.id);
        if (url && engineRef.current) {
          await engineRef.current.assetManager.loadTexture(asset.id, url);
        }
        return asset.id;
      } catch (err) {
        setEditorError(err instanceof Error ? err.message : 'Failed to import pattern texture.');
        return null;
      }
    },
    [projectId, chapterId]
  );

  const persistRef = useRef(persistDocument);
  persistRef.current = persistDocument;
  const importFilesRef = useRef(handleUploadAndInsertImages);
  importFilesRef.current = handleUploadAndInsertImages;

  useEffect(() => {
    const host = canvasHostRef.current;
    if (!host) return;
    let cancelled = false;

    const instance = new EditorEngine({
      resolveAssetUrl: (assetId) => dataService.getAssetUrl(assetId),
      onAutoSave: (doc) =>
        persistRef.current(
          doc,
          loadedPageIdRef.current ?? undefined,
          instance,
          instance.getMutationVersion(),
          { useLatestIfActive: true }
        ),
      onImportImageFiles: (files, dropPoint) => importFilesRef.current(files, dropPoint),
    });

    setEngine(instance);

    void instance.mount(host).catch((err) => {
      if (!cancelled) {
        setEditorError(err instanceof Error ? err.message : 'Failed to initialize PixiJS canvas.');
      }
    });

    return () => {
      cancelled = true;
      const dirtyPageId = loadedPageIdRef.current;
      if (dirtyPageId && instance.getSnapshot().dirty) {
        const snapshotDoc = instance.document.cloneData();
        const capturedVersion = instance.getMutationVersion();
        void persistRef.current(snapshotDoc, dirtyPageId, null, capturedVersion, { silent: true });
      }
      loadedPageIdRef.current = null;
      instance.destroy();
      setEngine(null);
    };
  }, [projectId, chapterId]);

  const subscribe = useCallback(
    (listener: () => void) => (engine ? engine.subscribe(listener) : () => {}),
    [engine]
  );
  const getSnapshot = useCallback(
    () => (engine ? engine.getSnapshot() : FALLBACK_SNAPSHOT),
    [engine]
  );

  const snapshot = useSyncExternalStore(subscribe, getSnapshot);

  // Load page document ONLY when the active page or engine instance actually changes.
  // Never re-run on parent re-renders, save-status updates, or callback identity changes.
  useEffect(() => {
    const targetPageId = selectedPage?.id;
    if (!targetPageId || !engine) return;
    if (loadedPageIdRef.current === targetPageId) return;

    let active = true;

    const previousPageId = loadedPageIdRef.current;
    const pendingFlush =
      previousPageId && previousPageId !== targetPageId && engine.getSnapshot().dirty
        ? persistRef.current(
            engine.document.cloneData(),
            previousPageId,
            engine,
            engine.getMutationVersion(),
            { silent: true }
          )
        : Promise.resolve();

    setLoadingDoc(true);
    setEditorError(null);

    void pendingFlush
      .then(() => dataService.chapters.getEditorDocument(projectId, chapterId, targetPageId))
      .then(async (record) => {
        if (!active || engine.isDestroyed()) return;
        let finalRecord = record;
        const desiredVersion = initialBackgroundVersionRef.current;
        const bg = record.document.pageBackground;
        if (
          desiredVersion &&
          bg &&
          bg.activeVersion !== desiredVersion &&
          (desiredVersion === 'original' || Boolean(bg.cleanAssetId))
        ) {
          try {
            finalRecord = await dataService.chapters.setEditorBackground(
              projectId,
              chapterId,
              targetPageId,
              desiredVersion
            );
          } catch {
            // Fall back to fetched document if requested version is unavailable
          }
        }
        if (!active || engine.isDestroyed()) return;
        loadedPageIdRef.current = targetPageId;
        engine.loadDocument(finalRecord.document, true);
        setLastSavedAt(finalRecord.updated_at);
        if (desiredVersion) {
          onBackgroundVersionAppliedRef.current?.();
        }
      })
      .catch((err) => {
        if (!active) return;
        setEditorError(err instanceof Error ? err.message : 'Failed to load page editor state.');
      })
      .finally(() => {
        if (active) setLoadingDoc(false);
      });

    return () => {
      active = false;
    };
  }, [projectId, chapterId, selectedPage?.id, engine]);

  // If an explicit preferred background version arrives for the ALREADY-loaded page,
  // swap only the locked background texture in place without reloading/resetting the document.
  useEffect(() => {
    const targetPageId = selectedPage?.id;
    if (!initialBackgroundVersion || !targetPageId || !engine) return;
    if (loadedPageIdRef.current !== targetPageId) return;

    let active = true;
    const bg = engine.getPageBackground();
    if (
      !bg ||
      bg.activeVersion === initialBackgroundVersion ||
      (initialBackgroundVersion === 'clean' && !bg.cleanAssetId)
    ) {
      onBackgroundVersionAppliedRef.current?.();
      return;
    }

    void dataService.chapters
      .setEditorBackground(projectId, chapterId, targetPageId, initialBackgroundVersion)
      .then(async (updatedRecord) => {
        if (!active || engine.isDestroyed() || loadedPageIdRef.current !== targetPageId) return;
        if (updatedRecord.document.pageBackground) {
          engine.document.getData().pageBackground = { ...updatedRecord.document.pageBackground };
        }
        await engine.switchPageBackgroundVersion(initialBackgroundVersion, { markDirty: false });
        if (!active) return;
        setLastSavedAt(updatedRecord.updated_at);
        onBackgroundVersionAppliedRef.current?.();
      })
      .catch(() => {
        if (active) {
          onBackgroundVersionAppliedRef.current?.();
        }
      });

    return () => {
      active = false;
    };
  }, [initialBackgroundVersion, projectId, chapterId, selectedPage?.id, engine]);

  const handleExportEditedPage = async () => {
    if (!selectedPage || !engine) return;
    setExportingEdited(true);
    setEditorError(null);
    setEditorNotice(null);
    try {
      await persistDocument(engine.document.cloneData(), selectedPage.id, engine);
      const blob = await engine.exportFlattenedBlob('image/png');
      const file = new File([blob], `page-${selectedPage.page_number}-edited.png`, {
        type: 'image/png',
      });
      const updatedPages = await dataService.chapters.uploadEditedPage(
        projectId,
        chapterId,
        selectedPage.id,
        file
      );
      onEditedPageUploaded(updatedPages);
      setEditorNotice(`Rendered & saved edited output for Page ${selectedPage.page_number}.`);
    } catch (err) {
      setEditorError(err instanceof Error ? err.message : 'Failed to export edited page.');
    } finally {
      setExportingEdited(false);
    }
  };

  const rightResizeCleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    return () => {
      rightResizeCleanupRef.current?.();
      rightResizeCleanupRef.current = null;
    };
  }, []);

  const handleRightResizeStart = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    rightResizeCleanupRef.current?.();
    const startX = e.clientX;
    const startW = rightPanelWidth;

    const onMove = (ev: PointerEvent) => {
      const dx = startX - ev.clientX;
      setRightPanelWidth(Math.max(290, Math.min(480, startW + dx)));
    };
    const cleanup = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      if (rightResizeCleanupRef.current === cleanup) {
        rightResizeCleanupRef.current = null;
      }
    };
    const onUp = () => {
      cleanup();
    };
    rightResizeCleanupRef.current = cleanup;
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const rulersVisible = snapshot.document.viewport.showRulers;
  const editingTextLayer = snapshot.editingTextLayerId
    ? (snapshot.document.layers.find(
        (l): l is TextLayer => l.id === snapshot.editingTextLayerId && l.type === 'text'
      ) ?? null)
    : null;

  const pageBackground = snapshot.document.pageBackground;
  const approvedCleanAssetId =
    pageBackground?.cleanAssetId ??
    selectedPage?.cleaning_summary?.approved_clean_asset_id ??
    null;
  const activeBaseVersion: PageBackgroundVersion =
    pageBackground?.activeVersion === 'clean' && pageBackground?.cleanAssetId
      ? 'clean'
      : 'original';
  const activeBackgroundAssetId =
    activeBaseVersion === 'clean'
      ? approvedCleanAssetId
      : (pageBackground?.originalAssetId ?? selectedPage?.original_asset_id ?? null);
  const hasMissingActiveBackground = Boolean(
    selectedPage && !loadingDoc && !activeBackgroundAssetId
  );
  const hasOriginalPreview = Boolean(
    pageBackground?.originalAssetId ||
      selectedPage?.original_asset_id ||
      snapshot.document.layers.some((l) => l.type === 'image')
  );

  const handleSwitchBaseVersion = async (version: PageBackgroundVersion) => {
    if (!engine || !selectedPage) return;
    if (version === 'clean' && !approvedCleanAssetId) return;
    if (version === activeBaseVersion) return;

    setSwitchingBaseVersion(true);
    setEditorError(null);
    setEditorNotice(null);
    try {
      // Flush any unsaved editable layer changes first if dirty, then persist background choice
      if (engine.getSnapshot().dirty) {
        await persistDocument(engine.document.cloneData(), selectedPage.id, engine);
      }
      const updatedRecord = await dataService.chapters.setEditorBackground(
        projectId,
        chapterId,
        selectedPage.id,
        version
      );
      setLastSavedAt(updatedRecord.updated_at);

      // Keep the engine's structural pageBackground synchronized and swap ONLY the PixiJS
      // background texture without rebuilding the scene or altering any editable layers.
      const docData = engine.document.getData();
      if (updatedRecord.document.pageBackground) {
        docData.pageBackground = { ...updatedRecord.document.pageBackground };
      }
      await engine.switchPageBackgroundVersion(version, { markDirty: false });

      setEditorNotice(
        version === 'clean'
          ? 'Locked page background switched to Approved Clean. All editable layers, masks, and transforms preserved.'
          : 'Locked page background switched to Original. All editable layers, masks, and transforms preserved.'
      );
    } catch (err) {
      setEditorError(
        err instanceof Error ? err.message : 'Failed to switch locked page background in editor.'
      );
    } finally {
      setSwitchingBaseVersion(false);
    }
  };

  useEffect(() => {
    const notify = onSaveStatusChangeRef.current;
    if (!notify) return;
    if (exportingEdited) {
      notify({ tone: 'saving', label: 'Rendering page...' });
    } else if (savingDoc) {
      notify({ tone: 'saving', label: 'Saving document...' });
    } else if (snapshot.dirty) {
      notify({ tone: 'dirty', label: 'Unsaved changes' });
    } else if (lastSavedAt) {
      notify({ tone: 'saved', label: 'Saved' });
    } else {
      notify(null);
    }
  }, [exportingEdited, savingDoc, snapshot.dirty, lastSavedAt]);

  return (
    <div
      className={
        fullscreen
          ? 'fixed inset-0 z-40 flex flex-col bg-[#090B0F]'
          : 'flex min-h-0 flex-1 flex-col overflow-hidden bg-[#090B0F]'
      }
    >
      <input
        ref={imageLayerInputRef}
        type="file"
        multiple
        accept=".png,.jpg,.jpeg,.webp,image/png,image/jpeg,image/webp"
        className="hidden"
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            void handleUploadAndInsertImages(Array.from(e.target.files));
          }
          e.target.value = '';
        }}
      />

      <EditorToolbar
        pages={pages}
        selectedPage={selectedPage}
        onSelectPage={(nextPageId) => void handleSelectPageSafe(nextPageId)}
        onImportChapterPages={onImportChapterPages}
        onImportLayerImage={() => imageLayerInputRef.current?.click()}
        onPageStatusChange={(status) => {
          if (selectedPage) void onPageStatusChange(selectedPage.id, status);
        }}
        onDeletePage={selectedPage && onDeletePage ? () => onDeletePage(selectedPage) : undefined}
        canUndo={snapshot.canUndo}
        canRedo={snapshot.canRedo}
        undoLabel={snapshot.undoLabel}
        redoLabel={snapshot.redoLabel}
        onUndo={() => engine?.undo()}
        onRedo={() => engine?.redo()}
        zoomPercent={snapshot.zoomPercent}
        onZoomIn={() => engine?.zoomBy(1.25)}
        onZoomOut={() => engine?.zoomBy(1 / 1.25)}
        onFitToScreen={() => engine?.fitToScreen()}
        onActualSize={() => engine?.zoomActualSize()}
        onCenterCanvas={() => engine?.centerCanvas()}
        gridEnabled={snapshot.document.grid.enabled}
        onToggleGrid={() => engine?.updateGrid({ enabled: !snapshot.document.grid.enabled })}
        rulersEnabled={rulersVisible}
        onToggleRulers={() =>
          engine?.updateViewportSettings({ showRulers: !snapshot.document.viewport.showRulers })
        }
        guidesEnabled={snapshot.document.viewport.showGuides}
        onToggleGuides={() =>
          engine?.updateViewportSettings({ showGuides: !snapshot.document.viewport.showGuides })
        }
        toolsOpen={toolsOpen}
        onToggleTools={() => setToolsOpen((v) => !v)}
        rightPanelOpen={rightPanelOpen}
        onToggleRightPanel={() => setRightPanelOpen((v) => !v)}
        fullscreen={fullscreen}
        onToggleFullscreen={() => setFullscreen((v) => !v)}
        dirty={snapshot.dirty}
        savingDoc={savingDoc}
        exportingEdited={exportingEdited}
        onSaveDocument={() => {
          if (engine) void persistDocument(engine.document.cloneData(), undefined, engine);
        }}
        onExportEditedPage={() => void handleExportEditedPage()}
        hasCleanBaseOption={Boolean(approvedCleanAssetId)}
        activeBaseVersion={activeBaseVersion}
        switchingBaseVersion={switchingBaseVersion}
        onSwitchBaseVersion={(version) => void handleSwitchBaseVersion(version)}
        hasOriginalPreview={hasOriginalPreview}
        originalImagePreview={snapshot.originalImagePreview}
        onToggleOriginalPreview={() => engine?.toggleOriginalImagePreview()}
      />

      <NoticeBanner
        variant="error"
        message={editorError}
        onDismiss={() => setEditorError(null)}
      />
      <NoticeBanner
        variant="success"
        message={editorNotice}
        onDismiss={clearEditorNotice}
      />

      {hasMissingActiveBackground ? (
        <div
          data-testid="missing-background-banner"
          className="flex flex-wrap items-center justify-between gap-2 border-b border-[#F59E0B]/35 bg-[#F59E0B]/10 px-3 py-1.5 text-xs text-[#FDE68A]"
        >
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-[#F59E0B]" />
            <span>
              Page background image is no longer available (removed via Storage Cleanup). All text
              layers, fonts, styling, and padding remain preserved and editable.
            </span>
          </div>
          {approvedCleanAssetId && activeBaseVersion !== 'clean' ? (
            <button
              type="button"
              disabled={switchingBaseVersion}
              onClick={() => void handleSwitchBaseVersion('clean')}
              className="rounded border border-[#F59E0B]/50 bg-[#0B0D11]/80 px-2.5 py-0.5 text-[11px] font-medium text-[#FEF3C7] hover:bg-[#0B0D11] disabled:opacity-50"
            >
              Switch to Approved Clean
            </button>
          ) : null}
        </div>
      ) : null}

      {/* Consolidated Missing Font Notification (never repeats per layer; preserves original references) */}
      {(() => {
        const missingFonts = fontRegistry.detectMissingFonts(snapshot.document);
        const signature = `${selectedPage?.id ?? ''}:${missingFonts.map((m) => m.fontFamily).join('|')}`;
        if (missingFonts.length === 0 || missingBannerDismissedKey === signature) {
          return null;
        }
        const replacementOptions = fontRegistry.getAllSelectableFamilies();

        return (
          <div
            data-testid="missing-fonts-banner"
            className="border-b border-[#F59E0B]/40 bg-[#F59E0B]/10 px-3 py-2 text-xs text-[#FDE68A]"
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex min-w-0 items-start gap-2">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#F59E0B]" />
                <div className="min-w-0 space-y-1">
                  <div className="font-medium text-[#FEF3C7]">
                    {missingFonts.length === 1
                      ? `Missing font: "${missingFonts[0].storedLabel}"`
                      : `${missingFonts.length} missing fonts detected in this page`}
                  </div>
                  <p className="text-[11px] text-[#FDE68A]/90">
                    The original font file cannot currently be loaded. Affected text layers are
                    temporarily rendering with <span className="font-medium">DM Sans</span> as a
                    fallback while preserving their original font references.
                  </p>

                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 pt-0.5">
                    {missingFonts.map((item) => (
                      <div
                        key={item.fontFamily}
                        className="inline-flex flex-wrap items-center gap-1.5 text-[11px]"
                      >
                        <span className="font-medium text-[#FEF3C7]">{item.storedLabel}</span>
                        <span className="font-mono-tabular text-[#FDE68A]/80">
                          ({item.layerCount} {item.layerCount === 1 ? 'layer' : 'layers'})
                        </span>
                        {replacingMissingFont === item.fontFamily ? (
                          <select
                            aria-label={`Choose replacement font for ${item.storedLabel}`}
                            defaultValue=""
                            onChange={(e) => {
                              const nextFamily = e.target.value;
                              if (!nextFamily || !engine) return;
                              const pickedOpt = replacementOptions.find(
                                (o) => o.family === nextFamily
                              );
                              engine.updateLayerProperties(
                                item.layerIds,
                                {
                                  fontFamily: nextFamily,
                                  fontDisplayName: pickedOpt?.label ?? nextFamily,
                                  fontVariantId: undefined,
                                },
                                `Replace Missing Font (${item.storedLabel})`
                              );
                              setReplacingMissingFont(null);
                            }}
                            className="h-6 rounded border border-[#F59E0B]/50 bg-[#0B0D11] px-1.5 text-[11px] text-[#E6EDF3]"
                          >
                            <option value="" disabled>
                              Select replacement...
                            </option>
                            {replacementOptions.map((opt) => (
                              <option key={`${opt.isCustom ? 'c' : 's'}:${opt.family}`} value={opt.family}>
                                {opt.label}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setReplacingMissingFont(item.fontFamily)}
                            className="text-[11px] font-medium text-[#FEF3C7] underline decoration-[#F59E0B]/60 hover:text-white"
                          >
                            Replace
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-2">
                <button
                  type="button"
                  onClick={() => setFontModalOpen(true)}
                  className="inline-flex items-center gap-1 rounded border border-[#F59E0B]/50 bg-[#0B0D11]/80 px-2.5 py-1 text-[11px] font-medium text-[#FEF3C7] hover:bg-[#0B0D11]"
                >
                  <Type className="h-3 w-3" />
                  <span>Open Font Manager</span>
                </button>
                <button
                  type="button"
                  onClick={() => setMissingBannerDismissedKey(signature)}
                  aria-label="Dismiss missing font notification"
                  className="inline-flex h-6 w-6 items-center justify-center rounded text-[#FDE68A]/80 hover:bg-[#F59E0B]/20 hover:text-[#FEF3C7]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {engine && (snapshot.effectiveTool === 'brush' || Boolean(snapshot.maskEditLayerId)) ? (
        <div
          data-testid="mask-brush-toolbar"
          className="flex flex-wrap items-center justify-between gap-4 border-b border-[#222A36] bg-[#12161D] px-3 py-1.5 text-xs"
        >
          <div className="flex flex-wrap items-center gap-4">
            <div className="flex items-center gap-1.5 font-medium text-[#E6EDF3]">
              <Brush className="h-3.5 w-3.5 text-[#3B82F6]" />
              <span>Mask Brush</span>
              {snapshot.maskEditLayerId ? (
                <span className="text-[11px] font-normal text-[#9AA5B4]">
                  ({snapshot.document.layers.find((l) => l.id === snapshot.maskEditLayerId)?.name ?? 'Layer'})
                </span>
              ) : null}
            </div>

            <MaskBrushControls
              engine={engine}
              brushSettings={snapshot.brushSettings}
              layout="horizontal"
            />
          </div>

          {snapshot.maskEditLayerId ? (
            <button
              type="button"
              onClick={() => engine.exitMaskEditMode()}
              className="rounded border border-[#F59E0B]/50 bg-[#F59E0B]/15 px-2.5 py-0.5 text-[11px] font-semibold text-[#FCD34D] hover:bg-[#F59E0B]/25"
            >
              Done
            </button>
          ) : null}
        </div>
      ) : null}

      <div className="flex min-h-0 flex-1 overflow-hidden">
        {toolsOpen ? (
          <EditorToolsPanel
            activeTool={snapshot.activeTool}
            effectiveTool={snapshot.effectiveTool}
            hasSelection={snapshot.selectedIds.length > 0}
            onSelectTool={(tool) => engine?.setActiveTool(tool)}
            onAddImage={() => imageLayerInputRef.current?.click()}
            onAddText={() => engine?.addTextLayer()}
            onAddEffect={() => engine?.addEffectLayer('brightness')}
            onAddMask={() => engine?.addMaskLayer()}
            onAddGroup={() => engine?.createGroupFromSelection()}
            onDuplicateSelection={() => engine?.duplicateSelection()}
            onDeleteSelection={() => engine?.deleteSelection()}
          />
        ) : null}

        <div className="relative min-w-0 flex-1 overflow-hidden bg-[#090B0F]">
          {rulersVisible ? (
            <CanvasRulers
              viewport={snapshot.viewport}
              cursorDocPoint={snapshot.cursorDocPoint}
              width={snapshot.document.width}
              height={snapshot.document.height}
              onAddGuide={(orientation, position) => engine?.addGuideAt(orientation, position)}
            />
          ) : null}

          <div
            ref={canvasHostRef}
            tabIndex={0}
            style={{
              cursor: snapshot.cursor,
              top: rulersVisible ? '22px' : '0px',
              left: rulersVisible ? '22px' : '0px',
            }}
            className="absolute right-0 bottom-0 overflow-hidden focus:outline-none"
          />

          {/* WebGL Context Lost Recovery Overlay */}
          {snapshot.webglContextLost && engine ? (
            <div
              data-testid="webgl-context-lost-banner"
              className="pointer-events-auto absolute inset-0 z-40 flex items-center justify-center bg-[#0B0D11]/85 p-6"
            >
              <div className="w-full max-w-md rounded-lg border border-[#F59E0B]/40 bg-[#12161D] p-5 text-[#E6EDF3] shadow-2xl">
                <div className="flex items-start gap-3">
                  <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-[#F59E0B]" />
                  <div className="space-y-2">
                    <div className="text-sm font-semibold">
                      Graphics context was temporarily interrupted
                    </div>
                    <p className="text-xs leading-relaxed text-[#9AA5B4]">
                      Your page document and layers are preserved in memory. Click below to restore
                      the canvas renderer without losing your work.
                    </p>
                    <button
                      type="button"
                      onClick={() => void engine.recoverRenderer()}
                      className="inline-flex items-center gap-1.5 rounded-md bg-[#3B82F6] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#2563EB]"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      Recover Canvas
                    </button>
                  </div>
                </div>
              </div>
            </div>
          ) : null}

          {/* Original Image Preview status strip above canvas */}
          {snapshot.originalImagePreview && engine ? (
            <div
              data-testid="original-preview-banner"
              className="pointer-events-auto absolute top-2 left-1/2 z-30 flex -translate-x-1/2 items-center gap-2.5 rounded border border-[#F59E0B]/50 bg-[#12161D]/95 px-3 py-1.5 text-xs text-[#FCD34D] shadow-lg"
            >
              <Eye className="h-3.5 w-3.5 shrink-0" />
              <span className="whitespace-nowrap font-medium">
                Original Image Preview — drag to pan, scroll to zoom
              </span>
              <button
                type="button"
                onClick={() => engine.exitOriginalImagePreview()}
                className="rounded border border-[#F59E0B]/50 bg-[#F59E0B]/20 px-2 py-0.5 text-[11px] font-semibold text-[#FDE68A] hover:bg-[#F59E0B]/30"
              >
                Exit Preview (Esc)
              </button>
            </div>
          ) : null}

          {/* Synchronized HTML Text Input Overlay for real-time on-canvas typing */}
          {editingTextLayer && engine && !snapshot.originalImagePreview ? (
            <InlineCanvasTextOverlay
              key={editingTextLayer.id}
              layer={editingTextLayer}
              viewport={snapshot.viewport}
              rulerOffset={rulersVisible ? 22 : 0}
              onChangeText={(nextText) =>
                engine.updateLayerProperties(
                  [editingTextLayer.id],
                  { text: nextText },
                  'Edit Text',
                  `inline-text:${editingTextLayer.id}`
                )
              }
              onClose={() => engine.endInlineTextEdit()}
            />
          ) : null}

          {loadingDoc ? (
            <div className="pointer-events-none absolute inset-0 z-30 flex items-center justify-center bg-[#0B0D11]/60">
              <div className="rounded border border-[#222A36] bg-[#12161D] px-3 py-2 text-xs text-[#E6EDF3]">
                Loading PixiJS document...
              </div>
            </div>
          ) : null}
        </div>

        {rightPanelOpen && engine ? (
          <>
            <div
              onPointerDown={handleRightResizeStart}
              role="separator"
              aria-orientation="vertical"
              className="w-1 shrink-0 cursor-col-resize bg-[#1E2532] transition-colors hover:bg-[#3B82F6]"
            />
            <aside
              style={{ width: `${rightPanelWidth}px` }}
              className="flex h-full min-h-0 shrink-0 flex-col overflow-hidden bg-[#12161D]"
            >
              <div
                className={
                  propertiesCollapsed
                    ? 'shrink-0'
                    : layersCollapsed
                      ? 'flex min-h-0 flex-1 flex-col overflow-hidden'
                      : 'flex min-h-0 flex-[3] flex-col overflow-hidden'
                }
              >
                <EditorPropertiesPanel
                  engine={engine}
                  document={snapshot.document}
                  selectedIds={snapshot.selectedIds}
                  activeTool={snapshot.activeTool}
                  effectiveTool={snapshot.effectiveTool}
                  maskEditLayerId={snapshot.maskEditLayerId}
                  selectedCurveNodeId={snapshot.selectedCurveNodeId}
                  brushSettings={snapshot.brushSettings}
                  collapsed={propertiesCollapsed}
                  onToggleCollapse={() => setPropertiesCollapsed((v) => !v)}
                  onOpenFontManager={() => setFontModalOpen(true)}
                  onUploadPatternImage={handleUploadPatternImage}
                />
              </div>
              <div
                className={
                  layersCollapsed
                    ? 'shrink-0'
                    : propertiesCollapsed
                      ? 'flex min-h-0 flex-1 flex-col overflow-hidden'
                      : 'flex min-h-0 flex-[2] flex-col overflow-hidden'
                }
              >
                <EditorLayersPanel
                  engine={engine}
                  selectedIds={snapshot.selectedIds}
                  maskEditLayerId={snapshot.maskEditLayerId}
                  pageBackground={pageBackground}
                  switchingBackground={switchingBaseVersion}
                  onSwitchPageBackground={(version) => void handleSwitchBaseVersion(version)}
                  originalImagePreview={snapshot.originalImagePreview}
                  onToggleOriginalPreview={
                    hasOriginalPreview ? () => engine.toggleOriginalImagePreview() : undefined
                  }
                  collapsed={layersCollapsed}
                  onToggleCollapse={() => setLayersCollapsed((v) => !v)}
                  onAddImage={() => imageLayerInputRef.current?.click()}
                />
              </div>
            </aside>
          </>
        ) : null}
      </div>

      <EditorStatusBar
        docWidth={snapshot.document.width}
        docHeight={snapshot.document.height}
        zoomPercent={snapshot.zoomPercent}
        effectiveTool={snapshot.effectiveTool}
        maskEditLayerId={snapshot.maskEditLayerId}
        cursorDocPoint={snapshot.cursorDocPoint}
        selectedCount={snapshot.selectedIds.length}
        layerCount={snapshot.document.layers.length}
        dirty={snapshot.dirty}
        saving={savingDoc}
        lastSavedAt={lastSavedAt}
      />

      <FontManagerModal
        open={fontModalOpen}
        onClose={() => setFontModalOpen(false)}
        selectedFontFamily={(() => {
          const firstText = snapshot.selectedIds
            .map((id) => snapshot.document.layers.find((l) => l.id === id))
            .find((l): l is TextLayer => Boolean(l && l.type === 'text'));
          return firstText?.fontFamily;
        })()}
        onApplyFontSelection={(selection) => {
          if (!engine) return;
          const textIds = snapshot.selectedIds.filter(
            (id) => engine.document.getLayer(id)?.type === 'text'
          );
          if (textIds.length > 0) {
            const patch: Partial<TextLayer> = {
              fontFamily: selection.fontFamily,
              fontDisplayName: selection.fontDisplayName,
              fontVariantId: selection.variant?.id,
            };
            if (selection.variant) {
              patch.fontWeight = toTextFontWeight(selection.variant.weight_value);
              patch.italic = isItalicStyle(
                selection.variant.font_style,
                selection.variant.subfamily_name
              );
            }
            engine.updateLayerProperties(textIds, patch, 'Apply Font');
          }
        }}
      />
    </div>
  );
}

function InlineCanvasTextOverlay({
  layer,
  viewport,
  rulerOffset,
  onChangeText,
  onClose,
}: {
  layer: TextLayer;
  viewport: { x: number; y: number; scale: number };
  rulerOffset: number;
  onChangeText: (nextText: string) => void;
  onClose: () => void;
}) {
  const screenW = Math.max(180, layer.width * Math.abs(layer.scaleX) * viewport.scale);
  const screenH = Math.max(76, layer.height * Math.abs(layer.scaleY) * viewport.scale);
  const screenLeft = rulerOffset + viewport.x + layer.x * viewport.scale;
  const screenTop = rulerOffset + viewport.y + layer.y * viewport.scale;
  const resolved = fontRegistry.resolveTextLayerFont(layer);
  const pad = resolveTextBoxPadding(layer.width, layer.height, layer);
  const scaleX = Math.abs(layer.scaleX) * viewport.scale;
  const scaleY = Math.abs(layer.scaleY) * viewport.scale;
  const screenPadTop =
    pad.effectivePaddingTop > 0 ? Math.max(1, Math.round(pad.effectivePaddingTop * scaleY)) : 0;
  const screenPadBottom =
    pad.effectivePaddingBottom > 0
      ? Math.max(1, Math.round(pad.effectivePaddingBottom * scaleY))
      : 0;
  const screenPadLeft =
    pad.effectivePaddingLeft > 0 ? Math.max(1, Math.round(pad.effectivePaddingLeft * scaleX)) : 0;
  const screenPadRight =
    pad.effectivePaddingRight > 0 ? Math.max(1, Math.round(pad.effectivePaddingRight * scaleX)) : 0;

  return (
    <div
      style={{
        left: `${Math.round(screenLeft)}px`,
        top: `${Math.round(screenTop)}px`,
        width: `${Math.round(screenW)}px`,
        transform: `rotate(${layer.rotation}deg)`,
        transformOrigin: 'center center',
      }}
      className="absolute z-20 rounded border-2 border-[#3B82F6] bg-[#0B0D11]/92 shadow-xl backdrop-blur-xs"
    >
      <textarea
        autoFocus
        value={layer.text}
        onChange={(e) => onChangeText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault();
            onClose();
          }
        }}
        style={{
          height: `${Math.round(screenH)}px`,
          fontFamily: `"${resolved.cssFamily}", "DM Sans", sans-serif`,
          fontSize: `${Math.max(12, Math.min(28, Math.round(layer.fontSize * viewport.scale)))}px`,
          fontWeight: resolved.cssWeight,
          fontStyle: resolved.cssStyle,
          textAlign: layer.align,
          paddingLeft: `${screenPadLeft}px`,
          paddingRight: `${screenPadRight}px`,
          paddingTop: `${screenPadTop}px`,
          paddingBottom: `${screenPadBottom}px`,
        }}
        className="w-full resize-none bg-transparent text-[#E6EDF3] focus:outline-none"
      />
      <div className="flex items-center justify-between border-t border-[#222A36] bg-[#12161D] px-2 py-1 text-[10px] text-[#9AA5B4]">
        <span>Esc to finish</span>
        <button
          type="button"
          onClick={onClose}
          className="inline-flex items-center gap-1 rounded bg-[#3B82F6] px-2 py-0.5 font-medium text-white hover:bg-[#2563EB]"
        >
          <Check className="h-3 w-3" />
          <span>Done</span>
        </button>
      </div>
    </div>
  );
}
