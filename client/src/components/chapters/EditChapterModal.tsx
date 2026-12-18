import { ImagePlus } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  CHAPTER_STATUSES,
  CHAPTER_STATUS_LABELS,
  type ChapterStatus,
} from '../../../../shared/constants/domain.ts';
import type { ChapterSummary, CreateChapterInput, UpdateChapterInput } from '../../../../shared/types/project.ts';
import { dataService } from '../../services/httpDataService.ts';
import { Button } from '../ui/Button.tsx';
import { Modal } from '../ui/Modal.tsx';

interface EditChapterModalProps {
  open: boolean;
  projectId: string;
  chapter: ChapterSummary | null;
  suggestedNumber?: number;
  onClose: () => void;
  onCreated?: (created: ChapterSummary) => Promise<void>;
  onUpdated?: (updated: ChapterSummary) => Promise<void>;
}

export function EditChapterModal({
  open,
  projectId,
  chapter,
  suggestedNumber = 1,
  onClose,
  onCreated,
  onUpdated,
}: EditChapterModalProps) {
  const [chapterNumber, setChapterNumber] = useState(String(suggestedNumber));
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [status, setStatus] = useState<ChapterStatus>('not_started');
  const [notes, setNotes] = useState('');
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
    if (!open) return;
    setCoverFile(null);
    setError(null);
    if (chapter) {
      setChapterNumber(String(chapter.chapter_number));
      setTitle(chapter.title);
      setDescription(chapter.description);
      setStatus(chapter.status);
      setNotes(chapter.notes);
    } else {
      setChapterNumber(String(suggestedNumber));
      setTitle('');
      setDescription('');
      setStatus('not_started');
      setNotes('');
    }
  }, [open, chapter, suggestedNumber]);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const num = Number(chapterNumber);
    if (!Number.isFinite(num) || num < 0) {
      setError('Chapter number must be zero or positive.');
      return;
    }
    if (!title.trim()) {
      setError('Chapter title is required.');
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      if (chapter) {
        const patch: UpdateChapterInput = {
          chapter_number: num,
          title: title.trim(),
          description: description.trim(),
          status,
          notes: notes.trim(),
        };
        let saved = await dataService.chapters.update(projectId, chapter.id, patch);
        if (coverFile) {
          saved = await dataService.chapters.uploadCover(projectId, saved.id, coverFile);
        }
        await onUpdated?.(saved);
      } else {
        const input: CreateChapterInput = {
          chapter_number: num,
          title: title.trim(),
          description: description.trim(),
          status,
          notes: notes.trim(),
        };
        let saved = await dataService.chapters.create(projectId, input);
        if (coverFile) {
          saved = await dataService.chapters.uploadCover(projectId, saved.id, coverFile);
        }
        await onCreated?.(saved);
      }
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save chapter.');
    } finally {
      setSubmitting(false);
    }
  };

  const previewUrl = coverObjectUrl ?? dataService.getAssetUrl(chapter?.cover_asset_id);

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={chapter ? `Edit Chapter ${chapter.chapter_number}` : 'Create Chapter'}
      description="Configure chapter metadata, workflow status, and optional cover image."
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
              <img src={previewUrl} alt="Chapter cover" className="h-full w-full object-cover" />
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
              <span>{previewUrl ? 'Change Cover Image' : 'Upload Cover Image'}</span>
            </Button>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div>
            <label htmlFor="chap-num" className="block text-xs font-medium text-[#9AA5B4]">
              Chapter #
            </label>
            <input
              id="chap-num"
              type="number"
              step="0.1"
              min="0"
              value={chapterNumber}
              onChange={(e) => setChapterNumber(e.target.value)}
              className="mt-1 h-9 w-full rounded border border-[#2B3544] bg-[#0B0D11] px-3 font-mono-tabular text-sm text-[#E6EDF3] focus:border-[#3B82F6] focus:outline-none"
            />
          </div>

          <div className="sm:col-span-2">
            <label htmlFor="chap-status" className="block text-xs font-medium text-[#9AA5B4]">
              Status
            </label>
            <select
              id="chap-status"
              value={status}
              onChange={(e) => setStatus(e.target.value as ChapterStatus)}
              className="mt-1 h-9 w-full rounded border border-[#2B3544] bg-[#0B0D11] px-3 text-sm text-[#E6EDF3] focus:border-[#3B82F6] focus:outline-none"
            >
              {CHAPTER_STATUSES.map((st) => (
                <option key={st} value={st}>
                  {CHAPTER_STATUS_LABELS[st]}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div>
          <label htmlFor="chap-title" className="block text-xs font-medium text-[#9AA5B4]">
            Chapter Title
          </label>
          <input
            id="chap-title"
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="e.g. The First Gate"
            autoFocus
            className="mt-1 h-9 w-full rounded border border-[#2B3544] bg-[#0B0D11] px-3 text-sm text-[#E6EDF3] focus:border-[#3B82F6] focus:outline-none"
          />
        </div>

        <div>
          <label htmlFor="chap-desc" className="block text-xs font-medium text-[#9AA5B4]">
            Description
          </label>
          <textarea
            id="chap-desc"
            rows={2}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            className="mt-1 w-full rounded border border-[#2B3544] bg-[#0B0D11] px-3 py-2 text-sm text-[#E6EDF3] focus:border-[#3B82F6] focus:outline-none"
          />
        </div>

        <div>
          <label htmlFor="chap-notes" className="block text-xs font-medium text-[#9AA5B4]">
            Production Notes
          </label>
          <textarea
            id="chap-notes"
            rows={2}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            className="mt-1 w-full rounded border border-[#2B3544] bg-[#0B0D11] px-3 py-2 text-sm text-[#E6EDF3] focus:border-[#3B82F6] focus:outline-none"
          />
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-[#222A36] pt-4">
          <Button variant="secondary" onClick={onClose} disabled={submitting}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" disabled={submitting}>
            {submitting ? 'Saving...' : chapter ? 'Save Chapter' : 'Create Chapter'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
