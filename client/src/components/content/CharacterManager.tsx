import { ImagePlus, MoreVertical, Pencil, Plus, Search, Trash2, User } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import type { CharacterEntity } from '../../../../shared/types/database.ts';
import type { CreateCharacterInput } from '../../../../shared/types/project.ts';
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

interface CharacterManagerProps {
  projectId: string;
  viewMode?: CollectionViewMode;
  onChangeViewMode?: (mode: CollectionViewMode) => void;
  onProjectDataChanged: () => void;
}

interface CharacterFormState {
  name: string;
  original_name: string;
  aliases: string;
  gender: string;
  pronouns: string;
  role: string;
  description: string;
  speech_style: string;
  translation_preferences: string;
  notes: string;
}

const EMPTY_FORM: CharacterFormState = {
  name: '',
  original_name: '',
  aliases: '',
  gender: '',
  pronouns: '',
  role: '',
  description: '',
  speech_style: '',
  translation_preferences: '',
  notes: '',
};

interface CharacterImageFrameProps {
  name: string;
  imageUrl: string | null;
  variant: 'grid' | 'list' | 'form';
}

function CharacterImageFrame({ name, imageUrl, variant }: CharacterImageFrameProps) {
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
            className="h-full w-full object-cover object-top"
          />
        ) : (
          <User className="h-4 w-4 text-[#6C7787]" />
        )}
      </div>
    );
  }

  if (variant === 'form') {
    return (
      <div className="flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-md border border-[#2B3544] bg-[#0B0D11]">
        {showImage && imageUrl ? (
          <img
            src={imageUrl}
            alt={name || 'Character profile'}
            referrerPolicy="no-referrer"
            onError={() => setFailedUrl(imageUrl)}
            className="h-full w-full object-cover object-top"
          />
        ) : (
          <User className="h-5 w-5 text-[#6C7787]" />
        )}
      </div>
    );
  }

  return (
    <div className="relative aspect-square w-full overflow-hidden border-b border-[#222A36] bg-[#0B0D11]">
      {showImage && imageUrl ? (
        <img
          src={imageUrl}
          alt={name}
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => setFailedUrl(imageUrl)}
          className="h-full w-full object-cover object-top transition-transform duration-200 group-hover:scale-[1.02]"
        />
      ) : (
        <div className="flex h-full w-full flex-col items-center justify-center gap-2.5 bg-gradient-to-b from-[#151A23] to-[#0B0D11] px-5 text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-lg border border-[#222A36] bg-[#12161D] text-[#6C7787]">
            <User className="h-6 w-6" />
          </div>
          <span className="line-clamp-2 font-display text-xs font-medium text-[#9AA5B4]">
            {name}
          </span>
          <span className="text-[11px] text-[#6C7787]">No portrait uploaded</span>
        </div>
      )}
    </div>
  );
}

function getCharacterMetaLine(char: CharacterEntity): string {
  return [char.original_name, char.role].filter(Boolean).join(' · ') || 'No role or original name';
}

function getCharacterSummaryPreview(char: CharacterEntity): string {
  if (char.speech_style) return `Tone: ${char.speech_style}`;
  if (char.description) return char.description;
  if (char.aliases) return `Aliases: ${char.aliases}`;
  return 'Click to edit character profile and translation notes.';
}

function getCharacterFooterLabel(char: CharacterEntity): string {
  const details = [char.pronouns, char.gender].filter(Boolean).join(' · ');
  if (details) return details;
  if (char.aliases) return char.aliases;
  return 'Character profile';
}

export function CharacterManager({
  projectId,
  viewMode: controlledViewMode,
  onChangeViewMode,
  onProjectDataChanged,
}: CharacterManagerProps) {
  const [uncontrolledViewMode, setUncontrolledViewMode] = useState<CollectionViewMode>(() =>
    readCachedCollectionViewMode('characters')
  );
  const viewMode = controlledViewMode ?? uncontrolledViewMode;

  const handleViewModeChange = useCallback(
    (nextMode: CollectionViewMode) => {
      if (onChangeViewMode) {
        onChangeViewMode(nextMode);
      } else {
        setUncontrolledViewMode(nextMode);
        writeCachedCollectionViewMode('characters', nextMode);
      }
    },
    [onChangeViewMode]
  );

  const [characters, setCharacters] = useState<CharacterEntity[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice, clearNotice] = useAutoDismissNotice();
  const [searchQuery, setSearchQuery] = useState('');

  const [selectedId, setSelectedId] = useState<string | 'new' | null>(null);
  const [editorModalOpen, setEditorModalOpen] = useState(false);
  const [form, setForm] = useState<CharacterFormState>(EMPTY_FORM);
  const [pendingFile, setPendingFile] = useState<File | null>(null);
  const [pendingPreviewUrl, setPendingPreviewUrl] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState<CharacterEntity | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    item: CharacterEntity;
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

  const loadCharacters = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await dataService.characters.listByProject(projectId);
      setCharacters(list);
      setSelectedId((prev) => {
        if (prev === 'new') return 'new';
        if (prev && list.some((c) => c.id === prev)) return prev;
        return list[0]?.id ?? null;
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load characters.');
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    void loadCharacters();
  }, [loadCharacters]);

  const selectedCharacter = useMemo(
    () =>
      selectedId && selectedId !== 'new'
        ? characters.find((c) => c.id === selectedId) ?? null
        : null,
    [characters, selectedId]
  );

  useEffect(() => {
    setPendingFile(null);
    if (selectedId === 'new') {
      setForm(EMPTY_FORM);
    } else if (selectedCharacter) {
      setForm({
        name: selectedCharacter.name,
        original_name: selectedCharacter.original_name,
        aliases: selectedCharacter.aliases,
        gender: selectedCharacter.gender,
        pronouns: selectedCharacter.pronouns,
        role: selectedCharacter.role,
        description: selectedCharacter.description,
        speech_style: selectedCharacter.speech_style,
        translation_preferences: selectedCharacter.translation_preferences,
        notes: selectedCharacter.notes,
      });
    }
  }, [selectedId, selectedCharacter]);

  const filteredCharacters = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return characters;
    return characters.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.original_name.toLowerCase().includes(q) ||
        c.aliases.toLowerCase().includes(q) ||
        c.role.toLowerCase().includes(q) ||
        c.speech_style.toLowerCase().includes(q)
    );
  }, [characters, searchQuery]);

  const handleOpenCharacter = (characterId: string) => {
    setSelectedId(characterId);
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
      setError('Character name is required.');
      return;
    }

    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const payload: CreateCharacterInput = {
        name: form.name.trim(),
        original_name: form.original_name.trim(),
        aliases: form.aliases.trim(),
        gender: form.gender.trim(),
        pronouns: form.pronouns.trim(),
        role: form.role.trim(),
        description: form.description.trim(),
        speech_style: form.speech_style.trim(),
        translation_preferences: form.translation_preferences.trim(),
        notes: form.notes.trim(),
      };

      let saved: CharacterEntity;
      if (selectedId === 'new' || !selectedCharacter) {
        saved = await dataService.characters.create(projectId, payload);
        if (pendingFile) {
          saved = await dataService.characters.uploadImage(projectId, saved.id, pendingFile);
        }
        setNotice(`Character "${saved.name}" created.`);
      } else {
        saved = await dataService.characters.update(projectId, selectedCharacter.id, payload);
        if (pendingFile) {
          saved = await dataService.characters.uploadImage(projectId, saved.id, pendingFile);
        }
        setNotice(`Character "${saved.name}" saved.`);
      }

      setPendingFile(null);
      await loadCharacters();
      setSelectedId(saved.id);
      if (viewMode === 'grid') {
        setEditorModalOpen(false);
      }
      onProjectDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save character.');
    } finally {
      setSaving(false);
    }
  };

  const handleUploadDirect = async (file: File) => {
    if (!selectedCharacter) {
      setPendingFile(file);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const updated = await dataService.characters.uploadImage(
        projectId,
        selectedCharacter.id,
        file
      );
      setCharacters((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));
      setNotice('Profile image updated.');
      onProjectDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to upload profile image.');
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    setError(null);
    try {
      await dataService.characters.delete(projectId, deleteTarget.id);
      if (selectedId === deleteTarget.id) {
        setSelectedId(null);
        setEditorModalOpen(false);
      }
      setDeleteTarget(null);
      setNotice('Character deleted.');
      await loadCharacters();
      onProjectDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete character.');
    } finally {
      setDeleting(false);
    }
  };

  const contextMenuItems: ContextMenuItem[] = contextMenu
    ? [
        {
          id: 'edit',
          label: 'Open Character',
          onSelect: () => handleOpenCharacter(contextMenu.item.id),
        },
        {
          id: 'delete',
          label: 'Delete Character',
          danger: true,
          dividerBefore: true,
          onSelect: () => setDeleteTarget(contextMenu.item),
        },
      ]
    : [];

  const activeImageUrl =
    pendingPreviewUrl ?? dataService.getAssetUrl(selectedCharacter?.reference_asset_id);

  const renderCharacterForm = (isModal: boolean) => (
    <form onSubmit={handleSubmit} className={isModal ? 'space-y-4' : 'space-y-4 p-5'}>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#222A36] pb-4">
        <div className="flex items-center gap-3">
          <CharacterImageFrame
            name={form.name || 'Character profile'}
            imageUrl={activeImageUrl}
            variant="form"
          />
          <div>
            <h3 className="font-display text-sm font-semibold text-[#E6EDF3]">
              {selectedId === 'new' ? 'New Character' : selectedCharacter?.name}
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
              <span>{activeImageUrl ? 'Replace Profile Image' : 'Upload Profile Image'}</span>
            </button>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {selectedCharacter ? (
            <Button
              type="button"
              variant="danger"
              size="sm"
              onClick={() => setDeleteTarget(selectedCharacter)}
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
              {saving ? 'Saving...' : selectedId === 'new' ? 'Create Character' : 'Save Changes'}
            </span>
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="char-name" className="block text-xs font-medium text-[#9AA5B4]">
            Name
          </label>
          <input
            id="char-name"
            type="text"
            value={form.name}
            onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))}
            placeholder="Romanized / translated name"
            className="mt-1 h-9 w-full rounded border border-[#2B3544] bg-[#0B0D11] px-3 text-sm text-[#E6EDF3] focus:border-[#3B82F6] focus:outline-none"
          />
        </div>

        <div>
          <label htmlFor="char-orig" className="block text-xs font-medium text-[#9AA5B4]">
            Original Name
          </label>
          <input
            id="char-orig"
            type="text"
            value={form.original_name}
            onChange={(e) => setForm((p) => ({ ...p, original_name: e.target.value }))}
            placeholder="e.g. 原名 / 원어"
            className="mt-1 h-9 w-full rounded border border-[#2B3544] bg-[#0B0D11] px-3 text-sm text-[#E6EDF3] focus:border-[#3B82F6] focus:outline-none"
          />
        </div>

        <div>
          <label htmlFor="char-aliases" className="block text-xs font-medium text-[#9AA5B4]">
            Alternative Names
          </label>
          <input
            id="char-aliases"
            type="text"
            value={form.aliases}
            onChange={(e) => setForm((p) => ({ ...p, aliases: e.target.value }))}
            placeholder="Comma-separated aliases or nicknames"
            className="mt-1 h-9 w-full rounded border border-[#2B3544] bg-[#0B0D11] px-3 text-sm text-[#E6EDF3] focus:border-[#3B82F6] focus:outline-none"
          />
        </div>

        <div>
          <label htmlFor="char-role" className="block text-xs font-medium text-[#9AA5B4]">
            Role
          </label>
          <input
            id="char-role"
            type="text"
            value={form.role}
            onChange={(e) => setForm((p) => ({ ...p, role: e.target.value }))}
            placeholder="e.g. Protagonist, Guild Master"
            className="mt-1 h-9 w-full rounded border border-[#2B3544] bg-[#0B0D11] px-3 text-sm text-[#E6EDF3] focus:border-[#3B82F6] focus:outline-none"
          />
        </div>

        <div>
          <label htmlFor="char-gender" className="block text-xs font-medium text-[#9AA5B4]">
            Gender
          </label>
          <input
            id="char-gender"
            type="text"
            value={form.gender}
            onChange={(e) => setForm((p) => ({ ...p, gender: e.target.value }))}
            placeholder="e.g. Female, Male, Non-binary"
            className="mt-1 h-9 w-full rounded border border-[#2B3544] bg-[#0B0D11] px-3 text-sm text-[#E6EDF3] focus:border-[#3B82F6] focus:outline-none"
          />
        </div>

        <div>
          <label htmlFor="char-pronouns" className="block text-xs font-medium text-[#9AA5B4]">
            Pronouns
          </label>
          <input
            id="char-pronouns"
            type="text"
            value={form.pronouns}
            onChange={(e) => setForm((p) => ({ ...p, pronouns: e.target.value }))}
            placeholder="e.g. she/her, he/him, they/them"
            className="mt-1 h-9 w-full rounded border border-[#2B3544] bg-[#0B0D11] px-3 text-sm text-[#E6EDF3] focus:border-[#3B82F6] focus:outline-none"
          />
        </div>
      </div>

      <div>
        <label htmlFor="char-desc" className="block text-xs font-medium text-[#9AA5B4]">
          Description
        </label>
        <textarea
          id="char-desc"
          rows={2}
          value={form.description}
          onChange={(e) => setForm((p) => ({ ...p, description: e.target.value }))}
          className="mt-1 w-full rounded border border-[#2B3544] bg-[#0B0D11] px-3 py-2 text-sm text-[#E6EDF3] focus:border-[#3B82F6] focus:outline-none"
        />
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="char-speech" className="block text-xs font-medium text-[#9AA5B4]">
            Speech Style / Tone
          </label>
          <textarea
            id="char-speech"
            rows={2}
            value={form.speech_style}
            onChange={(e) => setForm((p) => ({ ...p, speech_style: e.target.value }))}
            placeholder="Formal, archaic, slang, Kansai dialect..."
            className="mt-1 w-full rounded border border-[#2B3544] bg-[#0B0D11] px-3 py-2 text-sm text-[#E6EDF3] focus:border-[#3B82F6] focus:outline-none"
          />
        </div>

        <div>
          <label htmlFor="char-prefs" className="block text-xs font-medium text-[#9AA5B4]">
            Translation Preferences
          </label>
          <textarea
            id="char-prefs"
            rows={2}
            value={form.translation_preferences}
            onChange={(e) => setForm((p) => ({ ...p, translation_preferences: e.target.value }))}
            placeholder="Honorifics, name order, catchphrases..."
            className="mt-1 w-full rounded border border-[#2B3544] bg-[#0B0D11] px-3 py-2 text-sm text-[#E6EDF3] focus:border-[#3B82F6] focus:outline-none"
          />
        </div>
      </div>

      <div>
        <label htmlFor="char-notes" className="block text-xs font-medium text-[#9AA5B4]">
          Notes
        </label>
        <textarea
          id="char-notes"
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
          <div className="p-4 text-xs text-[#9AA5B4]">Loading characters...</div>
        ) : filteredCharacters.length === 0 ? (
          <div className="p-6 text-center text-xs text-[#9AA5B4]">
            {characters.length === 0
              ? 'No characters recorded in this project yet.'
              : 'No characters match your search.'}
          </div>
        ) : (
          filteredCharacters.map((char) => {
            const avatarUrl = dataService.getAssetUrl(char.reference_asset_id);
            const active = selectedId === char.id;
            return (
              <div
                key={char.id}
                onContextMenu={(e) => {
                  e.preventDefault();
                  setContextMenu({ x: e.clientX, y: e.clientY, item: char });
                }}
                className={`flex items-center justify-between gap-2 px-3 py-2.5 transition-colors ${
                  active ? 'bg-[#1D2430]' : 'hover:bg-[#171C25]'
                }`}
              >
                <button
                  type="button"
                  onClick={() => setSelectedId(char.id)}
                  className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                >
                  <CharacterImageFrame name={char.name} imageUrl={avatarUrl} variant="list" />
                  <div className="min-w-0">
                    <div className="truncate text-sm font-medium text-[#E6EDF3]">{char.name}</div>
                    <div className="truncate text-xs text-[#9AA5B4]">
                      {[char.original_name, char.role || char.pronouns].filter(Boolean).join(' · ') ||
                        'No metadata'}
                    </div>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={(e) => setContextMenu({ x: e.clientX, y: e.clientY, item: char })}
                  aria-label={`Actions for ${char.name}`}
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
          Select or Add a Character
        </h3>
        <p className="mt-1 max-w-sm text-xs text-[#9AA5B4]">
          Maintain character names, pronouns, speech styles, and translation rules for consistent
          scanlation across chapters.
        </p>
        <Button variant="primary" size="sm" className="mt-4" onClick={handleStartNew}>
          <Plus className="h-3.5 w-3.5" />
          <span>New Character</span>
        </Button>
      </div>
    ) : (
      renderCharacterForm(false)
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
              placeholder="Search characters..."
              aria-label="Search characters"
              className="h-8 w-full rounded border border-[#222A36] bg-[#12161D] pl-8 pr-2.5 text-xs text-[#E6EDF3] placeholder-[#6C7787] focus:border-[#3B82F6] focus:outline-none"
            />
          </div>
          <span className="font-mono-tabular text-xs text-[#9AA5B4]">
            {filteredCharacters.length} of {characters.length} character
            {characters.length === 1 ? '' : 's'}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <ViewModeToggle
            value={viewMode}
            onChange={handleSwitchViewMode}
            ariaLabel="Characters layout view"
          />
          <Button variant="primary" size="sm" onClick={handleStartNew}>
            <Plus className="h-3.5 w-3.5" />
            <span>New Character</span>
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
                <div className="aspect-square w-full animate-pulse bg-[#171C25]" />
                <div className="space-y-2 p-4">
                  <div className="h-4 w-2/3 animate-pulse rounded bg-[#1D2430]" />
                  <div className="h-3 w-1/2 animate-pulse rounded bg-[#1D2430]" />
                </div>
              </div>
            ))}
          </div>
        ) : characters.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-lg border border-[#222A36] bg-[#12161D] px-6 py-12 text-center">
            <h3 className="font-display text-sm font-semibold text-[#E6EDF3]">
              No characters recorded yet
            </h3>
            <p className="mt-1 max-w-sm text-xs text-[#9AA5B4]">
              Add character portraits, pronouns, roles, and speech notes so every translator stays
              consistent across chapters.
            </p>
            <Button variant="primary" size="sm" className="mt-4" onClick={handleStartNew}>
              <Plus className="h-3.5 w-3.5" />
              <span>Create First Character</span>
            </Button>
          </div>
        ) : filteredCharacters.length === 0 ? (
          <div className="rounded-lg border border-[#222A36] bg-[#12161D] px-6 py-10 text-center">
            <p className="text-xs text-[#9AA5B4]">No characters match your search.</p>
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
            {filteredCharacters.map((char) => {
              const avatarUrl = dataService.getAssetUrl(char.reference_asset_id);
              return (
                <article
                  key={char.id}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    setContextMenu({ x: e.clientX, y: e.clientY, item: char });
                  }}
                  className="group flex flex-col overflow-hidden rounded-lg border border-[#222A36] bg-[#12161D] transition-colors duration-150 hover:border-[#334155]"
                >
                  <button
                    type="button"
                    onClick={() => handleOpenCharacter(char.id)}
                    className="flex flex-1 flex-col text-left focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[#3B82F6]"
                  >
                    <CharacterImageFrame name={char.name} imageUrl={avatarUrl} variant="grid" />

                    <div className="flex flex-1 flex-col p-4 pb-3">
                      <h3 className="line-clamp-1 font-display text-base font-semibold leading-snug text-[#E6EDF3] transition-colors group-hover:text-[#3B82F6]">
                        {char.name}
                      </h3>

                      <p className="mt-1 truncate text-xs text-[#9AA5B4]">
                        {getCharacterMetaLine(char)}
                      </p>

                      <p className="mt-1.5 line-clamp-2 text-xs leading-relaxed text-[#6C7787]">
                        {getCharacterSummaryPreview(char)}
                      </p>
                    </div>
                  </button>

                  <div className="flex items-center justify-between gap-2 border-t border-[#222A36] px-4 py-2">
                    <span className="min-w-0 truncate text-xs text-[#9AA5B4]">
                      {getCharacterFooterLabel(char)}
                    </span>

                    <div className="flex items-center gap-0.5 shrink-0">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleOpenCharacter(char.id);
                        }}
                        aria-label={`Edit ${char.name}`}
                        title="Edit character"
                        className="inline-flex h-7 w-7 items-center justify-center rounded-md text-[#9AA5B4] transition-colors hover:bg-[#1D2430] hover:text-[#E6EDF3]"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setDeleteTarget(char);
                        }}
                        aria-label={`Delete ${char.name}`}
                        title="Delete character"
                        className="inline-flex h-7 w-7 items-center justify-center rounded-md text-[#9AA5B4] transition-colors hover:bg-[#1D2430] hover:text-[#FCA5A5]"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setContextMenu({ x: e.clientX, y: e.clientY, item: char });
                        }}
                        aria-label={`More actions for ${char.name}`}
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
            className="min-h-[540px]"
          />
        </div>
      )}

      <Modal
        open={viewMode === 'grid' && editorModalOpen && selectedId !== null}
        onClose={() => setEditorModalOpen(false)}
        title={selectedId === 'new' ? 'New Character' : selectedCharacter?.name || 'Edit Character'}
        description="Update character identity, portrait image, speech tone, and translation rules."
        maxWidthClass="max-w-2xl"
      >
        <div className="max-h-[75vh] overflow-y-auto pr-1">{renderCharacterForm(true)}</div>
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
        title="Delete Character"
        message={
          deleteTarget ? `Delete character "${deleteTarget.name}" from this project?` : ''
        }
        confirmLabel="Delete Character"
        destructive
        busy={deleting}
      />
    </section>
  );
}
