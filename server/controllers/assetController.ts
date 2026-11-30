import type { Request, Response } from 'express';
import { assetService } from '../services/assetService.ts';

export function serveAssetFile(req: Request, res: Response): void {
  const { asset, absolutePath } = assetService.getAssetFile(String(req.params.assetId));
  res.setHeader('Content-Type', asset.mime_type);
  res.setHeader('Cache-Control', 'private, max-age=3600');
  res.sendFile(absolutePath);
}
