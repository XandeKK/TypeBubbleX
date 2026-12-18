import { ImagePlus } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  PROJECT_FORMATS,
  PROJECT_FORMAT_LABELS,
  READING_DIRECTIONS,
  READING_DIRECTION_LABELS,
  SUPPORTED_LANGUAGES,
  type ProjectFormat,
  type ReadingDirection,
} from '../../../../shared/constants/domain.ts';
import type { CreateProjectInput } from '../../../../shared/types/project.ts';
import type { ApplicationSettingsMap } from '../../../../shared/types/storage.ts';
import { Button } from '../ui/Button.tsx';
import { Modal } from '../ui/Modal.tsx';

interface CreateProjectModalProps {
  open: boolean;
  onClose: () => void;
  onSubmit: (input: CreateProjectInput, coverFile?: File | null) => Promise<void>;
  defaults?: ApplicationSettingsMap | null;
}

export function CreateProjectModal({
  open,
  onClose,
  onSubmit,
  defaults,
}: CreateProjectModalProps) {
  const [title, setTitle] = useState('');
  const [author, setAuthor] = useState('');
  const [genre, setGenre] = useState('');
  const [description, setDescription] = useState('');
  const [format, setFormat] = useState<ProjectFormat>('manga');
  const [sourceLanguage, setSourceLanguage] = useState(defaults?.default_source_language ?? 'ja');
  const [targetLanguage, setTargetLanguage] = useState(defaults?.default_target_language ?? 'en');
  const [readingDirection, setReadingDirection] = useState<ReadingDirection>(
    (defaults?.default_reading_direction as ReadingDirection) ?? 'rtl'
  );
  const [coverFile, setCoverFile] = useState<File | null>(null);
  const [coverPreviewUrl, setCoverPreviewUrl] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!coverFile) {
      setCoverPreviewUrl(null);
      return;
    }
    const objectUrl = URL.createObjectURL(coverFile);
    setCoverPreviewUrl(objectUrl);
    return () => {
      URL.revokeObjectURL(objectUrl);
    };
  }, [coverFile]);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) {
      setTitle('');
      setAuthor('');
      setGenre('');
      setDescription('');
      setFormat('manga');
      setSourceLanguage(defaults?.default_source_language ?? 'ja');
      setTargetLanguage(defaults?.default_target_language ?? 'en');
      setReadingDirection((defaults?.default_reading_direction as ReadingDirection) ?? 'rtl');
      setCoverFile(null);
      setError(null);
    }
  }, [open, defaults]);

  const handleFormatChange = (nextFormat: ProjectFormat) => {
    setFormat(nextFormat);
    if (nextFormat === 'manga') {
      setReadingDirection('rtl');
    } else if (nextFormat === 'manhwa' || nextFormat === 'manhua' || nextFormat === 'webtoon') {
      setReadingDirection('vertical');
    } else {
      setReadingDirection('ltr');
    }
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!title.trim()) {
      setError('Project title is required.');
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      await onSubmit(
        {
          title: title.trim(),
          author: author.trim(),
          genre: genre.trim(),
          description: description.trim(),
          format,
          source_language: sourceLanguage,
          target_language: targetLanguage,
          reading_direction: readingDirection,
        },
        coverFile
      );
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create project.');
    } finally {
      setSubmitting(false);
    }
  };


  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Create Scanlation Project"
      description="Provisions a SQLite project record, default glossary categories, and dedicated local asset directories."
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {error ? (
          <div className="rounded-md border border-[#DC2626]/40 bg-[#DC2626]/10 px-3 py-2 text-xs text-[#FCA5A5]">
            {error}
          </div>
        ) : null}

        <div className="flex items-center gap-4">
          <div className="flex h-16 w-12 shrink-0 items-center justify-center overflow-hidden rounded border border-[#2B3544] bg-[#0B0D11]">
            {coverPreviewUrl ? (
              <img src={coverPreviewUrl} alt="Project cover preview" className="h-full w-full object-cover" />
            ) : (
              <ImagePlus className="h-4 w-4 text-[#6C7787]" />
            )}
          </div>
          <div>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif,image/avif"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) setCoverFile(file);
                e.target.value = '';
              }}
            />
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => fileInputRef.current?.click()}
            >
              <ImagePlus className="h-3.5 w-3.5" />
              <span>{coverFile ? 'Change Cover Image' : 'Optional Cover Image'}</span>
            </Button>
          </div>
        </div>

        <div>
          <label htmlFor="project-title" className="block text-xs font-medium text-[#9AA5B4]">
            Project Title
          </label>
          <input
            id="project-title"
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="e.g. Crimson Horizon Vol. 1"
            autoFocus
            className="mt-1.5 w-full rounded-md border border-[#2B3544] bg-[#0B0D11] px-3 py-2 text-sm text-[#E6EDF3] placeholder-[#6C7787] focus:border-[#3B82F6] focus:outline-none"
          />
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="project-author" className="block text-xs font-medium text-[#9AA5B4]">
              Author / Creator
            </label>
            <input
              id="project-author"
              type="text"
              value={author}
              onChange={(e) => setAuthor(e.target.value)}
              placeholder="e.g. Kenji Sato"
              className="mt-1.5 w-full rounded-md border border-[#2B3544] bg-[#0B0D11] px-3 py-2 text-sm text-[#E6EDF3] placeholder-[#6C7787] focus:border-[#3B82F6] focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="project-genre" className="block text-xs font-medium text-[#9AA5B4]">
              Genre
            </label>
            <input
              id="project-genre"
              type="text"
              value={genre}
              onChange={(e) => setGenre(e.target.value)}
              placeholder="e.g. Fantasy, Action, Drama"
              className="mt-1.5 w-full rounded-md border border-[#2B3544] bg-[#0B0D11] px-3 py-2 text-sm text-[#E6EDF3] placeholder-[#6C7787] focus:border-[#3B82F6] focus:outline-none"
            />
          </div>
        </div>

        <div>
          <label htmlFor="project-description" className="block text-xs font-medium text-[#9AA5B4]">
            Description / Synopsis
          </label>
          <textarea
            id="project-description"
            rows={2}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Optional synopsis or scanlation team guidelines"
            className="mt-1.5 w-full rounded-md border border-[#2B3544] bg-[#0B0D11] px-3 py-2 text-sm text-[#E6EDF3] placeholder-[#6C7787] focus:border-[#3B82F6] focus:outline-none"
          />
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="project-format" className="block text-xs font-medium text-[#9AA5B4]">
              Publication Format
            </label>
            <select
              id="project-format"
              value={format}
              onChange={(e) => handleFormatChange(e.target.value as ProjectFormat)}
              className="mt-1.5 w-full rounded-md border border-[#2B3544] bg-[#0B0D11] px-3 py-2 text-sm text-[#E6EDF3] focus:border-[#3B82F6] focus:outline-none"
            >
              {PROJECT_FORMATS.map((item) => (
                <option key={item} value={item}>
                  {PROJECT_FORMAT_LABELS[item]}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="project-direction" className="block text-xs font-medium text-[#9AA5B4]">
              Reading Direction
            </label>
            <select
              id="project-direction"
              value={readingDirection}
              onChange={(e) => setReadingDirection(e.target.value as ReadingDirection)}
              className="mt-1.5 w-full rounded-md border border-[#2B3544] bg-[#0B0D11] px-3 py-2 text-sm text-[#E6EDF3] focus:border-[#3B82F6] focus:outline-none"
            >
              {READING_DIRECTIONS.map((dir) => (
                <option key={dir} value={dir}>
                  {READING_DIRECTION_LABELS[dir]}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="source-lang" className="block text-xs font-medium text-[#9AA5B4]">
              Original Language
            </label>
            <select
              id="source-lang"
              value={sourceLanguage}
              onChange={(e) => setSourceLanguage(e.target.value)}
              className="mt-1.5 w-full rounded-md border border-[#2B3544] bg-[#0B0D11] px-3 py-2 text-sm text-[#E6EDF3] focus:border-[#3B82F6] focus:outline-none"
            >
              {SUPPORTED_LANGUAGES.map((lang) => (
                <option key={lang.code} value={lang.code}>
                  {lang.label} ({lang.code.toUpperCase()})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="target-lang" className="block text-xs font-medium text-[#9AA5B4]">
              Target Language
            </label>
            <select
              id="target-lang"
              value={targetLanguage}
              onChange={(e) => setTargetLanguage(e.target.value)}
              className="mt-1.5 w-full rounded-md border border-[#2B3544] bg-[#0B0D11] px-3 py-2 text-sm text-[#E6EDF3] focus:border-[#3B82F6] focus:outline-none"
            >
              {SUPPORTED_LANGUAGES.map((lang) => (
                <option key={lang.code} value={lang.code}>
                  {lang.label} ({lang.code.toUpperCase()})
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex items-center justify-end gap-3 border-t border-[#222A36] pt-4">
          <Button variant="secondary" onClick={onClose} disabled={submitting}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" disabled={submitting}>
            {submitting ? 'Creating...' : 'Create Project'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
