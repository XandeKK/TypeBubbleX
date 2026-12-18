import { ImagePlus } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  PROJECT_FORMATS,
  PROJECT_FORMAT_LABELS,
  PROJECT_STATUSES,
  PROJECT_STATUS_LABELS,
  READING_DIRECTIONS,
  READING_DIRECTION_LABELS,
  SUPPORTED_LANGUAGES,
  type ProjectFormat,
  type ProjectStatus,
  type ReadingDirection,
} from '../../../../shared/constants/domain.ts';
import type { ProjectSummary, UpdateProjectInput } from '../../../../shared/types/project.ts';
import { dataService } from '../../services/httpDataService.ts';
import { Button } from '../ui/Button.tsx';
import { Modal } from '../ui/Modal.tsx';

interface EditProjectModalProps {
  open: boolean;
  project: ProjectSummary | null;
  onClose: () => void;
  onSubmit: (id: string, input: UpdateProjectInput, coverFile?: File | null) => Promise<void>;
}

export function EditProjectModal({
  open,
  project,
  onClose,
  onSubmit,
}: EditProjectModalProps) {
  const [title, setTitle] = useState('');
  const [author, setAuthor] = useState('');
  const [genre, setGenre] = useState('');
  const [description, setDescription] = useState('');
  const [format, setFormat] = useState<ProjectFormat>('manga');
  const [sourceLanguage, setSourceLanguage] = useState('ja');
  const [targetLanguage, setTargetLanguage] = useState('en');
  const [readingDirection, setReadingDirection] = useState<ReadingDirection>('rtl');
  const [status, setStatus] = useState<ProjectStatus>('active');
  const [coverFile, setCoverFile] = useState<File | null>(null);
  const [coverObjectUrl, setCoverObjectUrl] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!coverFile) {
      setCoverObjectUrl(null);
      return;
    }
    const objectUrl = URL.createObjectURL(coverFile);
    setCoverObjectUrl(objectUrl);
    return () => {
      URL.revokeObjectURL(objectUrl);
    };
  }, [coverFile]);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open && project) {
      setTitle(project.title);
      setAuthor(project.author);
      setGenre(project.genre);
      setDescription(project.description);
      setFormat(project.format);
      setSourceLanguage(project.source_language);
      setTargetLanguage(project.target_language);
      setReadingDirection(project.reading_direction);
      setStatus(project.status);
      setCoverFile(null);
      setError(null);
    }
  }, [open, project]);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!project) return;
    if (!title.trim()) {
      setError('Project title cannot be empty.');
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      await onSubmit(
        project.id,
        {
          title: title.trim(),
          author: author.trim(),
          genre: genre.trim(),
          description: description.trim(),
          format,
          source_language: sourceLanguage,
          target_language: targetLanguage,
          reading_direction: readingDirection,
          status,
        },
        coverFile
      );
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update project.');
    } finally {
      setSubmitting(false);
    }
  };

  const previewUrl = coverObjectUrl ?? dataService.getAssetUrl(project?.cover_asset_id);

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Edit & Rename Project"
      description="Updates metadata, cover artwork, and publication status in SQLite."
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {error ? (
          <div className="rounded-md border border-[#DC2626]/40 bg-[#DC2626]/10 px-3 py-2 text-xs text-[#FCA5A5]">
            {error}
          </div>
        ) : null}

        <div className="flex items-center gap-4">
          <div className="flex h-16 w-12 shrink-0 items-center justify-center overflow-hidden rounded border border-[#2B3544] bg-[#0B0D11]">
            {previewUrl ? (
              <img src={previewUrl} alt="Project cover" className="h-full w-full object-cover" />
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
              <span>{previewUrl ? 'Replace Cover Image' : 'Upload Cover Image'}</span>
            </Button>
          </div>
        </div>

        <div>
          <label htmlFor="edit-project-title" className="block text-xs font-medium text-[#9AA5B4]">
            Project Title
          </label>
          <input
            id="edit-project-title"
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            autoFocus
            className="mt-1.5 w-full rounded-md border border-[#2B3544] bg-[#0B0D11] px-3 py-2 text-sm text-[#E6EDF3] focus:border-[#3B82F6] focus:outline-none"
          />
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="edit-project-author" className="block text-xs font-medium text-[#9AA5B4]">
              Author
            </label>
            <input
              id="edit-project-author"
              type="text"
              value={author}
              onChange={(e) => setAuthor(e.target.value)}
              className="mt-1.5 w-full rounded-md border border-[#2B3544] bg-[#0B0D11] px-3 py-2 text-sm text-[#E6EDF3] focus:border-[#3B82F6] focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="edit-project-genre" className="block text-xs font-medium text-[#9AA5B4]">
              Genre
            </label>
            <input
              id="edit-project-genre"
              type="text"
              value={genre}
              onChange={(e) => setGenre(e.target.value)}
              className="mt-1.5 w-full rounded-md border border-[#2B3544] bg-[#0B0D11] px-3 py-2 text-sm text-[#E6EDF3] focus:border-[#3B82F6] focus:outline-none"
            />
          </div>
        </div>

        <div>
          <label htmlFor="edit-project-desc" className="block text-xs font-medium text-[#9AA5B4]">
            Description
          </label>
          <textarea
            id="edit-project-desc"
            rows={2}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            className="mt-1.5 w-full rounded-md border border-[#2B3544] bg-[#0B0D11] px-3 py-2 text-sm text-[#E6EDF3] focus:border-[#3B82F6] focus:outline-none"
          />
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div>
            <label htmlFor="edit-project-format" className="block text-xs font-medium text-[#9AA5B4]">
              Format
            </label>
            <select
              id="edit-project-format"
              value={format}
              onChange={(e) => setFormat(e.target.value as ProjectFormat)}
              className="mt-1.5 w-full rounded-md border border-[#2B3544] bg-[#0B0D11] px-2.5 py-2 text-sm text-[#E6EDF3] focus:border-[#3B82F6] focus:outline-none"
            >
              {PROJECT_FORMATS.map((item) => (
                <option key={item} value={item}>
                  {PROJECT_FORMAT_LABELS[item]}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="edit-project-dir" className="block text-xs font-medium text-[#9AA5B4]">
              Direction
            </label>
            <select
              id="edit-project-dir"
              value={readingDirection}
              onChange={(e) => setReadingDirection(e.target.value as ReadingDirection)}
              className="mt-1.5 w-full rounded-md border border-[#2B3544] bg-[#0B0D11] px-2.5 py-2 text-sm text-[#E6EDF3] focus:border-[#3B82F6] focus:outline-none"
            >
              {READING_DIRECTIONS.map((dir) => (
                <option key={dir} value={dir}>
                  {READING_DIRECTION_LABELS[dir]}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="edit-project-status" className="block text-xs font-medium text-[#9AA5B4]">
              Status
            </label>
            <select
              id="edit-project-status"
              value={status}
              onChange={(e) => setStatus(e.target.value as ProjectStatus)}
              className="mt-1.5 w-full rounded-md border border-[#2B3544] bg-[#0B0D11] px-2.5 py-2 text-sm text-[#E6EDF3] focus:border-[#3B82F6] focus:outline-none"
            >
              {PROJECT_STATUSES.map((st) => (
                <option key={st} value={st}>
                  {PROJECT_STATUS_LABELS[st]}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="edit-source-lang" className="block text-xs font-medium text-[#9AA5B4]">
              Original Language
            </label>
            <select
              id="edit-source-lang"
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
            <label htmlFor="edit-target-lang" className="block text-xs font-medium text-[#9AA5B4]">
              Target Language
            </label>
            <select
              id="edit-target-lang"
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
            {submitting ? 'Saving...' : 'Save Changes'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
