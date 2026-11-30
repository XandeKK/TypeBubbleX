import { ImagePlus, MapPin, MoreVertical, Pencil, Plus, Search, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import type { LocationEntity } from '../../../../shared/types/database.ts';
import type { CreateLocationInput } from '../../../../shared/types/project.ts';
import {
  readCachedCollectionViewMode,
  writeCachedCollectionViewMode,
  type CollectionViewMode,
} from '../../../../shared/utils/collectionViewMode.ts';
import { useAutoDismissNotice } from '../../hooks/useAutoDismissNotice.ts';
import { dataService } from '../../services/httpDataService.ts';
import { Button } from '../ui/Button.tsx';
import { ConfirmDialog } from '../ui/ConfirmDialog.tsx';
import { ContextMenu, type ContextMenuItem } from '../ui/ContextMenu.tsx';
import { Modal } from '../ui/Modal.tsx';
import { NoticeBanner } from '../ui/NoticeBanner.tsx';
import { ResizableSplitPane } from '../ui/ResizableSplitPane.tsx';
import { ViewModeToggle } from '../ui/ViewModeToggle.tsx';

interface LocationManagerProps {
  projectId: string;
  viewMode?: CollectionViewMode;
  onChangeViewMode?: (mode: CollectionViewMode) => void;
  onProjectDataChanged: () => void;
}

interface LocationFormState {
  name: string;
  original_name: string;
  alternative_names: string;
  description: string;
  translation_rules: string;
  notes: string;
}

const EMPTY_FORM: LocationFormState = {
  name: '',
  original_name: '',
  alternative_names: '',
  description: '',
  translation_rules: '',
  notes: '',
};

interface LocationImageFrameProps {
  name: string;
  imageUrl: string | null;
  variant: 'grid' | 'list' | 'form';
}

function LocationImageFrame({ name, imageUrl, variant }: LocationImageFrameProps) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const showImage = Boolean(imageUrl) && failedUrl !== imageUrl;

  if (variant === 'list') {
    return (
      <div className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded border border-[#222A36] bg-[#0B0D11]">
        {showImage && imageUrl ? (
          <img
            src={imageUrl}
            alt={name}
            loading="lazy"
            referrerPolicy="no-referrer"
            onError={() => setFailedUrl(imageUrl)}
            className="h-full w-full object-cover"
          />
        ) : (
          <MapPin className="h-4 w-4 text-[#6C7787]" />
        )}
      </div>
    );
  }

  if (variant === 'form') {
    return (
      <div className="flex h-14 w-20 shrink-0 items-center justify-center overflow-hidden rounded-md border border-[#2B3544] bg-[#0B0D11]">
        {showImage && imageUrl ? (
          <img
            src={imageUrl}
            alt={name || 'Location reference'}
            referrerPolicy="no-referrer"
            onError={() => setFailedUrl(imageUrl)}
            className="h-full w-full object-cover"
          />
        ) : (
          <MapPin className="h-5 w-5 text-[#6C7787]" />
        )}
      </div>
    );
  }

  return (
    <div className="relative aspect-[4/3] w-full overflow-hidden border-b border-[#222A36] bg-[#0B0D11]">
      {showImage && imageUrl ? (
        <img
          src={imageUrl}
          alt={name}
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => setFailedUrl(imageUrl)}
          className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.02]"
        />
      ) : (
        <div className="flex h-full w-full flex-col items-center justify-center gap-2.5 bg-gradient-to-b from-[#151A23] to-[#0B0D11] px-5 text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-lg border border-[#222A36] bg-[#12161D] text-[#6C7787]">
            <MapPin className="h-6 w-6" />
          </div>
          <span className="line-clamp-2 font-display text-xs font-medium text-[#9AA5B4]">
            {name}
          </span>
          <span className="text-[11px] text-[#6C7787]">No reference image</span>
        </div>
      )}
    </div>
  );
}

function getLocationMetaLine(loc: LocationEntity): string {
  return (
    [loc.original_name, loc.alternative_names].filter(Boolean).join(' · ') || 'No original name'
  );
}

function getLocationSummaryPreview(loc: LocationEntity): string {
  if (loc.description) return loc.description;
  if (loc.translation_rules) return `Rules: ${loc.translation_rules}`;
  if (loc.notes) return loc.notes;
  return 'Click to edit setting details and naming rules.';
}

export function LocationManager({
  projectId,
  viewMode: controlledViewMode,
  onChangeViewMode,
  onProjectDataChanged,
}: LocationManagerProps) {
  const [uncontrolledViewMode, setUncontrolledViewMode] = useState<CollectionViewMode>(() =>
    readCachedCollectionViewMode('locations')
  );
  const viewMode = controlledViewMode ?? uncontrolledViewMode;

  const handleViewModeChange = useCallback(
    (nextMode: CollectionViewMode) => {
      if (onChangeViewMode) {
        onChangeViewMode(nextMode);
      } else {
        setUncontrolledViewMode(nextMode);
        writeCachedCollectionViewMode('locations', nextMode);
      }
    },
    [onChangeViewMode]
  );

  const [locations, setLocations] = useState<LocationEntity[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice, clearNotice] = useAutoDismissNotice();
  const [searchQuery, setSearchQuery] = useState('');

  const [selectedId, setSelectedId] = useState<string | 'new' | null>(null);
  const [editorModalOpen, setEditorModalOpen] = useState(false);
  const [form, setForm] = useState<LocationFormState>(EMPTY_FORM);
  const [pendingFile, setPendingFile] = useState<File | null>(null);
  const [pendingPreviewUrl, setPendingPreviewUrl] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState<LocationEntity | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    item: LocationEntity;
  } | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!pendingFile) {
      setPendingPreviewUrl(null);
      return;
    }
    const objectUrl = URL.createObjectURL(pendingFile);
    setPendingPreviewUrl(objectUrl);
    return () => {
      URL.revokeObjectURL(objectUrl);
    };
  }, [pendingFile]);

  const loadLocations = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await dataService.locations.listByProject(projectId);
      setLocations(list);
      setSelectedId((prev) => {
        if (prev === 'new') return 'new';
        if (prev && list.some((l) => l.id === prev)) return prev;
        return list[0]?.id ?? null;
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load locations.');
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    void loadLocations();
  }, [loadLocations]);

  const selectedLocation = useMemo(
    () =>
      selectedId && selectedId !== 'new'
        ? locations.find((l) => l.id === selectedId) ?? null
        : null,
    [locations, selectedId]
  );

  useEffect(() => {
    setPendingFile(null);
    if (selectedId === 'new') {
      setForm(EMPTY_FORM);
    } else if (selectedLocation) {
      setForm({
        name: selectedLocation.name,
        original_name: selectedLocation.original_name,
        alternative_names: selectedLocation.alternative_names,
        description: selectedLocation.description,
        translation_rules: selectedLocation.translation_rules,
        notes: selectedLocation.notes,
      });
    }
  }, [selectedId, selectedLocation]);

  const filteredLocations = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return locations;
    return locations.filter(
      (l) =>
        l.name.toLowerCase().includes(q) ||
        l.original_name.toLowerCase().includes(q) ||
        l.alternative_names.toLowerCase().includes(q) ||
        l.description.toLowerCase().includes(q)
    );
  }, [locations, searchQuery]);

  const handleOpenLocation = (locationId: string) => {
    setSelectedId(locationId);
    setError(null);
    if (viewMode === 'grid') {
      setEditorModalOpen(true);
    }
  };

  const handleStartNew = () => {
    setSelectedId('new');
    setForm(EMPTY_FORM);
    setPendingFile(null);
    setNotice(null);
    setError(null);
    if (viewMode === 'grid') {
      setEditorModalOpen(true);
    }
  };

  const handleSwitchViewMode = (nextMode: CollectionViewMode) => {
    if (nextMode === 'list') {
      setEditorModalOpen(false);
    }
    handleViewModeChange(nextMode);
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!form.name.trim()) {
      setError('Location name is required.');
      return;
    }

    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const payload: CreateLocationInput = {
        name: form.name.trim(),
        original_name: form.original_name.trim(),
        alternative_names: form.alternative_names.trim(),
        description: form.description.trim(),
        translation_rules: form.translation_rules.trim(),
        notes: form.notes.trim(),
      };

      let saved: LocationEntity;
      if (selectedId === 'new' || !selectedLocation) {
        saved = await dataService.locations.create(projectId, payload);
        if (pendingFile) {
          saved = await dataService.locations.uploadImage(projectId, saved.id, pendingFile);
        }
        setNotice(`Location "${saved.name}" created.`);
      } else {
        saved = await dataService.locations.update(projectId, selectedLocation.id, payload);
        if (pendingFile) {
          saved = await dataService.locations.uploadImage(projectId, saved.id, pendingFile);
        }
        setNotice(`Location "${saved.name}" saved.`);
      }

      setPendingFile(null);
      await loadLocations();
      setSelectedId(saved.id);
      if (viewMode === 'grid') {
        setEditorModalOpen(false);
      }
      onProjectDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save location.');
    } finally {
      setSaving(false);
    }
  };

  const handleUploadDirect = async (file: File) => {
    if (!selectedLocation) {
      setPendingFile(file);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const updated = await dataService.locations.uploadImage(
        projectId,
        selectedLocation.id,
        file
      );
      setLocations((prev) => prev.map((l) => (l.id === updated.id ? updated : l)));
      setNotice('Reference image updated.');
      onProjectDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to upload reference image.');
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    setError(null);
    try {
      await dataService.locations.delete(projectId, deleteTarget.id);
      if (selectedId === deleteTarget.id) {
        setSelectedId(null);
        setEditorModalOpen(false);
      }
      setDeleteTarget(null);
      setNotice('Location deleted.');
      await loadLocations();
      onProjectDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete location.');
    } finally {
      setDeleting(false);
    }
  };

  const contextMenuItems: ContextMenuItem[] = contextMenu
    ? [
        {
          id: 'open',
          label: 'Open Location',
          onSelect: () => handleOpenLocation(contextMenu.item.id),
        },
        {
          id: 'delete',
          label: 'Delete Location',
          danger: true,
          dividerBefore: true,
          onSelect: () => setDeleteTarget(contextMenu.item),
        },
      ]
    : [];

  const activeImageUrl =
    pendingPreviewUrl ?? dataService.getAssetUrl(selectedLocation?.reference_asset_id);

  const renderLocationForm = (isModal: boolean) => (
    <form onSubmit={handleSubmit} className={isModal ? 'space-y-4' : 'space-y-4 p-5'}>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#222A36] pb-4">
        <div className="flex items-center gap-3">
          <LocationImageFrame
            name={form.name || 'Location reference'}
            imageUrl={activeImageUrl}
            variant="form"
          />
          <div>
            <h3 className="font-display text-sm font-semibold text-[#E6EDF3]">
              {selectedId === 'new' ? 'New Location' : selectedLocation?.name}
            </h3>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif,image/avif"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void handleUploadDirect(file);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="mt-1 inline-flex items-center gap-1.5 text-xs font-medium text-[#3B82F6] hover:underline"
            >
              <ImagePlus className="h-3.5 w-3.5" />
              <span>{activeImageUrl ? 'Replace Reference Image' : 'Upload Reference Image'}</span>
            </button>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {selectedLocation ? (
            <Button
              type="button"
              variant="danger"
              size="sm"
              onClick={() => setDeleteTarget(selectedLocation)}
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>Delete</span>
            </Button>
          ) : null}
          {isModal ? (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => setEditorModalOpen(false)}
              disabled={saving}
            >
              Cancel
            </Button>
          ) : null}
          <Button type="submit" variant="primary" size="sm" disabled={saving}>
            <span>
              {saving ? 'Saving...' : selectedId === 'new' ? 'Create Location' : 'Save Changes'}
            </span>
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="loc-name" className="block text-xs font-medium text-[#9AA5B4]">
            Name
          </label>
          <input
            id="loc-name"
            type="text"
            value={form.name}
            onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))}
            placeholder="Translated location name"
            className="mt-1 h-9 w-full rounded border border-[#2B3544] bg-[#0B0D11] px-3 text-sm text-[#E6EDF3] focus:border-[#3B82F6] focus:outline-none"
          />
        </div>

        <div>
          <label htmlFor="loc-orig" className="block text-xs font-medium text-[#9AA5B4]">
            Original Name
          </label>
          <input
            id="loc-orig"
            type="text"
            value={form.original_name}
            onChange={(e) => setForm((p) => ({ ...p, original_name: e.target.value }))}
            placeholder="Original script name"
            className="mt-1 h-9 w-full rounded border border-[#2B3544] bg-[#0B0D11] px-3 text-sm text-[#E6EDF3] focus:border-[#3B82F6] focus:outline-none"
          />
        </div>
      </div>

      <div>
        <label htmlFor="loc-alt" className="block text-xs font-medium text-[#9AA5B4]">
          Alternative Names
        </label>
        <input
          id="loc-alt"
          type="text"
          value={form.alternative_names}
          onChange={(e) => setForm((p) => ({ ...p, alternative_names: e.target.value }))}
          placeholder="Romanizations, historical names, or abbreviations"
          className="mt-1 h-9 w-full rounded border border-[#2B3544] bg-[#0B0D11] px-3 text-sm text-[#E6EDF3] focus:border-[#3B82F6] focus:outline-none"
        />
      </div>

      <div>
        <label htmlFor="loc-desc" className="block text-xs font-medium text-[#9AA5B4]">
          Description
        </label>
        <textarea
          id="loc-desc"
          rows={3}
          value={form.description}
          onChange={(e) => setForm((p) => ({ ...p, description: e.target.value }))}
          className="mt-1 w-full rounded border border-[#2B3544] bg-[#0B0D11] px-3 py-2 text-sm text-[#E6EDF3] focus:border-[#3B82F6] focus:outline-none"
        />
      </div>

      <div>
        <label htmlFor="loc-rules" className="block text-xs font-medium text-[#9AA5B4]">
          Translation Rules
        </label>
        <textarea
          id="loc-rules"
          rows={2}
          value={form.translation_rules}
          onChange={(e) => setForm((p) => ({ ...p, translation_rules: e.target.value }))}
          placeholder="e.g. Always keep 'Ward 7' capitalized; do not translate street suffix"
          className="mt-1 w-full rounded border border-[#2B3544] bg-[#0B0D11] px-3 py-2 text-sm text-[#E6EDF3] focus:border-[#3B82F6] focus:outline-none"
        />
      </div>

      <div>
        <label htmlFor="loc-notes" className="block text-xs font-medium text-[#9AA5B4]">
          Notes
        </label>
        <textarea
          id="loc-notes"
          rows={2}
          value={form.notes}
          onChange={(e) => setForm((p) => ({ ...p, notes: e.target.value }))}
          className="mt-1 w-full rounded border border-[#2B3544] bg-[#0B0D11] px-3 py-2 text-sm text-[#E6EDF3] focus:border-[#3B82F6] focus:outline-none"
        />
      </div>
    </form>
  );

  const leftPane = (
    <div className="flex h-full flex-col">
      <div className="flex-1 overflow-y-auto divide-y divide-[#222A36]">
        {loading ? (
          <div className="p-4 text-xs text-[#9AA5B4]">Loading locations...</div>
        ) : filteredLocations.length === 0 ? (
          <div className="p-6 text-center text-xs text-[#9AA5B4]">
            {locations.length === 0
              ? 'No locations recorded in this project yet.'
              : 'No locations match your search.'}
          </div>
        ) : (
          filteredLocations.map((loc) => {
            const thumbUrl = dataService.getAssetUrl(loc.reference_asset_id);
            const active = selectedId === loc.id;
            return (
              <div
                key={loc.id}
                onContextMenu={(e) => {
                  e.preventDefault();
                  setContextMenu({ x: e.clientX, y: e.clientY, item: loc });
                }}
                className={`flex items-center justify-between gap-2 px-3 py-2.5 transition-colors ${
                  active ? 'bg-[#1D2430]' : 'hover:bg-[#171C25]'
                }`}
              >
                <button
                  type="button"
                  onClick={() => setSelectedId(loc.id)}
                  className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                >
                  <LocationImageFrame name={loc.name} imageUrl={thumbUrl} variant="list" />
                  <div className="min-w-0">
                    <div className="truncate text-sm font-medium text-[#E6EDF3]">{loc.name}</div>
                    <div className="truncate text-xs text-[#9AA5B4]">
                      {loc.original_name || loc.alternative_names || 'No original name'}
                    </div>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={(e) => setContextMenu({ x: e.clientX, y: e.clientY, item: loc })}
                  aria-label={`Actions for ${loc.name}`}
                  className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded text-[#9AA5B4] hover:bg-[#222B3A] hover:text-[#E6EDF3]"
                >
                  <MoreVertical className="h-3.5 w-3.5" />
                </button>
              </div>
            );
          })
        )}
      </div>
    </div>
  );

  const rightPane =
    selectedId === null ? (
      <div className="flex h-full min-h-[360px] flex-col items-center justify-center p-8 text-center">
        <h3 className="font-display text-sm font-semibold text-[#E6EDF3]">
          Select or Add a Location
        </h3>
        <p className="mt-1 max-w-sm text-xs text-[#9AA5B4]">
          Keep setting names, geographic districts, and naming conventions consistent across
          chapters.
        </p>
        <Button variant="primary" size="sm" className="mt-4" onClick={handleStartNew}>
          <Plus className="h-3.5 w-3.5" />
          <span>New Location</span>
        </Button>
      </div>
    ) : (
      renderLocationForm(false)
    );

  return (
    <section className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative w-full sm:w-64">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#6C7787]" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search locations..."
              aria-label="Search locations"
              className="h-8 w-full rounded border border-[#222A36] bg-[#12161D] pl-8 pr-2.5 text-xs text-[#E6EDF3] placeholder-[#6C7787] focus:border-[#3B82F6] focus:outline-none"
            />
          </div>
          <span className="font-mono-tabular text-xs text-[#9AA5B4]">
            {filteredLocations.length} of {locations.length} location
            {locations.length === 1 ? '' : 's'}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <ViewModeToggle
            value={viewMode}
            onChange={handleSwitchViewMode}
            ariaLabel="Locations layout view"
          />
          <Button variant="primary" size="sm" onClick={handleStartNew}>
            <Plus className="h-3.5 w-3.5" />
            <span>New Location</span>
          </Button>
        </div>
      </div>

      <NoticeBanner variant="error" message={error} onDismiss={() => setError(null)} />
      <NoticeBanner message={notice} onDismiss={clearNotice} />

      {viewMode === 'grid' ? (
        loading ? (
          <div
            className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4"
            data-view-mode="grid"
          >
            {[1, 2, 3, 4].map((card) => (
              <div
                key={card}
                className="overflow-hidden rounded-lg border border-[#222A36] bg-[#12161D]"
              >
                <div className="aspect-[4/3] w-full animate-pulse bg-[#171C25]" />
                <div className="space-y-2 p-4">
                  <div className="h-4 w-2/3 animate-pulse rounded bg-[#1D2430]" />
                  <div className="h-3 w-1/2 animate-pulse rounded bg-[#1D2430]" />
                </div>
              </div>
            ))}
          </div>
        ) : locations.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-lg border border-[#222A36] bg-[#12161D] px-6 py-12 text-center">
            <h3 className="font-display text-sm font-semibold text-[#E6EDF3]">
              No locations recorded yet
            </h3>
            <p className="mt-1 max-w-sm text-xs text-[#9AA5B4]">
              Add reference visuals, districts, and naming conventions to keep settings consistent
              across chapters.
            </p>
            <Button variant="primary" size="sm" className="mt-4" onClick={handleStartNew}>
              <Plus className="h-3.5 w-3.5" />
              <span>Create First Location</span>
            </Button>
          </div>
        ) : filteredLocations.length === 0 ? (
          <div className="rounded-lg border border-[#222A36] bg-[#12161D] px-6 py-10 text-center">
            <p className="text-xs text-[#9AA5B4]">No locations match your search.</p>
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="mt-2 text-xs font-medium text-[#3B82F6] hover:underline"
            >
              Clear search
            </button>
          </div>
        ) : (
          <div
            className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4"
            data-view-mode="grid"
          >
            {filteredLocations.map((loc) => {
              const thumbUrl = dataService.getAssetUrl(loc.reference_asset_id);
              return (
                <article
                  key={loc.id}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    setContextMenu({ x: e.clientX, y: e.clientY, item: loc });
                  }}
                  className="group flex flex-col overflow-hidden rounded-lg border border-[#222A36] bg-[#12161D] transition-colors duration-150 hover:border-[#334155]"
                >
                  <button
                    type="button"
                    onClick={() => handleOpenLocation(loc.id)}
                    className="flex flex-1 flex-col text-left focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[#3B82F6]"
                  >
                    <LocationImageFrame name={loc.name} imageUrl={thumbUrl} variant="grid" />

                    <div className="flex flex-1 flex-col p-4 pb-3">
                      <h3 className="line-clamp-1 font-display text-base font-semibold leading-snug text-[#E6EDF3] transition-colors group-hover:text-[#3B82F6]">
                        {loc.name}
                      </h3>

                      <p className="mt-1 truncate text-xs text-[#9AA5B4]">
                        {getLocationMetaLine(loc)}
                      </p>

                      <p className="mt-1.5 line-clamp-2 text-xs leading-relaxed text-[#6C7787]">
                        {getLocationSummaryPreview(loc)}
                      </p>
                    </div>
                  </button>

                  <div className="flex items-center justify-between gap-2 border-t border-[#222A36] px-4 py-2">
                    <span className="min-w-0 truncate text-xs text-[#9AA5B4]">
                      {loc.translation_rules ? 'Translation rules set' : 'Location reference'}
                    </span>

                    <div className="flex items-center gap-0.5 shrink-0">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleOpenLocation(loc.id);
                        }}
                        aria-label={`Edit ${loc.name}`}
                        title="Edit location"
                        className="inline-flex h-7 w-7 items-center justify-center rounded-md text-[#9AA5B4] transition-colors hover:bg-[#1D2430] hover:text-[#E6EDF3]"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setDeleteTarget(loc);
                        }}
                        aria-label={`Delete ${loc.name}`}
                        title="Delete location"
                        className="inline-flex h-7 w-7 items-center justify-center rounded-md text-[#9AA5B4] transition-colors hover:bg-[#1D2430] hover:text-[#FCA5A5]"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setContextMenu({ x: e.clientX, y: e.clientY, item: loc });
                        }}
                        aria-label={`More actions for ${loc.name}`}
                        title="More actions"
                        className="inline-flex h-7 w-7 items-center justify-center rounded-md text-[#9AA5B4] transition-colors hover:bg-[#1D2430] hover:text-[#E6EDF3]"
                      >
                        <MoreVertical className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )
      ) : (
        <div data-view-mode="list">
          <ResizableSplitPane
            left={leftPane}
            right={rightPane}
            initialLeftPercent={34}
            className="min-h-[520px]"
          />
        </div>
      )}

      <Modal
        open={viewMode === 'grid' && editorModalOpen && selectedId !== null}
        onClose={() => setEditorModalOpen(false)}
        title={selectedId === 'new' ? 'New Location' : selectedLocation?.name || 'Edit Location'}
        description="Update setting name, reference artwork, description, and translation rules."
        maxWidthClass="max-w-2xl"
      >
        <div className="max-h-[75vh] overflow-y-auto pr-1">{renderLocationForm(true)}</div>
      </Modal>

      <ContextMenu
        open={Boolean(contextMenu)}
        x={contextMenu?.x ?? 0}
        y={contextMenu?.y ?? 0}
        items={contextMenuItems}
        onClose={() => setContextMenu(null)}
      />

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleConfirmDelete}
        title="Delete Location"
        message={
          deleteTarget ? `Delete location "${deleteTarget.name}" from this project?` : ''
        }
        confirmLabel="Delete Location"
        destructive
        busy={deleting}
      />
    </section>
  );
}
