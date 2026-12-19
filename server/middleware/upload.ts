import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import multer from 'multer';
import { env } from '../config/env.ts';
import { AppError } from './errorHandler.ts';

const ALLOWED_IMAGE_MIME = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/gif',
  'image/avif',
]);

const ALLOWED_IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.avif']);

export const uploadImageMiddleware = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 100 * 1024 * 1024, // 100MB per image to accommodate extremely tall webtoon strips
    files: 200,
  },
  fileFilter: (_req, file, cb) => {
    const extMatch = /\.([a-z0-9]+)$/i.exec(file.originalname || '');
    const ext = extMatch ? `.${extMatch[1].toLowerCase()}` : '';
    const mime = (file.mimetype || '').toLowerCase().trim();

    const hasValidExt = ALLOWED_IMAGE_EXTENSIONS.has(ext);
    const hasValidMime = ALLOWED_IMAGE_MIME.has(mime);
    const hasGenericBinaryMime = !mime || mime === 'application/octet-stream';

    // Reject if a non-image extension is supplied, or if a non-image MIME (such as text/html or image/svg+xml) is supplied,
    // or if neither a recognized image extension nor image MIME is present.
    const allowed =
      (hasValidExt && (hasValidMime || hasGenericBinaryMime)) ||
      (!ext && hasValidMime);

    if (!allowed) {
      cb(
        new AppError(
          400,
          'UNSUPPORTED_IMAGE_TYPE',
          `Unsupported file type '${file.mimetype || ext || 'unknown'}'. Supported formats: PNG, JPG, JPEG, WebP, GIF, AVIF.`
        )
      );
      return;
    }
    cb(null, true);
  },
});

const ALLOWED_FONT_IMPORT_EXTENSIONS = new Set(['.ttf', '.otf', '.woff', '.woff2', '.zip']);

export const uploadFontMiddleware = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => {
      const tempDir = path.join(env.storageDir, 'temp', 'font-uploads');
      if (!fs.existsSync(tempDir)) {
        fs.mkdirSync(tempDir, { recursive: true });
      }
      cb(null, tempDir);
    },
    filename: (_req, file, cb) => {
      const extMatch = /\.([a-z0-9]+)$/i.exec(file.originalname || '');
      const ext = extMatch ? `.${extMatch[1].toLowerCase()}` : '.bin';
      cb(null, `font-upload-${crypto.randomUUID()}${ext}`);
    },
  }),
  limits: {
    fileSize: 150 * 1024 * 1024, // 150MB max for large font ZIP archives (individual fonts capped at 30MB in FontService)
    files: 250,
  },
  fileFilter: (_req, file, cb) => {
    const extMatch = /\.([a-z0-9]+)$/i.exec(file.originalname || '');
    const ext = extMatch ? `.${extMatch[1].toLowerCase()}` : '';
    if (!ALLOWED_FONT_IMPORT_EXTENSIONS.has(ext)) {
      cb(
        new AppError(
          400,
          'UNSUPPORTED_FONT_TYPE',
          `Unsupported font file '${file.originalname}'. Supported formats: TTF, OTF, WOFF, WOFF2, and ZIP archives.`
        )
      );
      return;
    }
    cb(null, true);
  },
});

export const uploadBackupArchiveMiddleware = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => {
      const tempDir = path.join(env.storageDir, 'temp');
      if (!fs.existsSync(tempDir)) {
        fs.mkdirSync(tempDir, { recursive: true });
      }
      cb(null, tempDir);
    },
    filename: (_req, _file, cb) => {
      cb(null, `backup-upload-${crypto.randomUUID()}.zip`);
    },
  }),
  limits: {
    fileSize: 512 * 1024 * 1024, // 512MB max archive upload
    files: 1,
  },
  fileFilter: (_req, file, cb) => {
    const extMatch = /\.([a-z0-9]+)$/i.exec(file.originalname || '');
    const ext = extMatch ? `.${extMatch[1].toLowerCase()}` : '';
    const mime = (file.mimetype || '').toLowerCase().trim();
    const allowedMime = new Set([
      '',
      'application/zip',
      'application/x-zip-compressed',
      'application/octet-stream',
    ]);
    if (ext !== '.zip' || !allowedMime.has(mime)) {
      cb(
        new AppError(
          400,
          'UNSUPPORTED_ARCHIVE_TYPE',
          'Backup archive must be a .zip file.'
        )
      );
      return;
    }
    cb(null, true);
  },
});
