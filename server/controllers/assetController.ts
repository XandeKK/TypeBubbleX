import type { Request, Response } from 'express';
import { assetService } from '../services/assetService.ts';

const SAFE_INLINE_ASSET_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'image/avif',
  'font/ttf',
  'font/otf',
  'font/woff',
  'font/woff2',
]);

export function serveAssetFile(req: Request, res: Response): void {
  const { asset, absolutePath } = assetService.getAssetFile(String(req.params.assetId));
  const rawMime = (asset.mime_type || '').toLowerCase().trim();
  const normalizedMime = rawMime === 'image/jpg' ? 'image/jpeg' : rawMime;

  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'private, max-age=3600');

  if (SAFE_INLINE_ASSET_MIMES.has(normalizedMime)) {
    res.setHeader('Content-Type', normalizedMime);
  } else {
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Disposition', 'attachment');
  }

  res.sendFile(absolutePath);
}
