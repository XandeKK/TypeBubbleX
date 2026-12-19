import { Application, Rectangle } from 'pixi.js';
import type { EditorDocumentData } from '../../../shared/types/editor.ts';
import type { ChapterExportSettings } from '../../../shared/types/phase6.ts';
import type { PageDetail } from '../../../shared/types/project.ts';
import { AssetManager } from './AssetManager.ts';
import { EditorDocument } from './EditorDocument.ts';
import { fontRegistry } from './FontRegistry.ts';
import { SceneManager } from './SceneManager.ts';

export interface RenderedPageOutput {
  blob: Blob;
  fileName: string;
  mimeType: string;
  width: number;
  height: number;
}

function getExtensionForFormat(format: ChapterExportSettings['format']): string {
  if (format === 'jpeg') return '.jpg';
  if (format === 'webp') return '.webp';
  return '.png';
}

export function getMimeTypeForFormat(
  format: ChapterExportSettings['format']
): 'image/png' | 'image/jpeg' | 'image/webp' {
  if (format === 'jpeg') return 'image/jpeg';
  if (format === 'webp') return 'image/webp';
  return 'image/png';
}

export function computeExportTargetDimensions(
  sourceWidth: number,
  sourceHeight: number,
  settings: ChapterExportSettings
): { width: number; height: number } {
  const safeW = Math.max(1, Math.round(sourceWidth));
  const safeH = Math.max(1, Math.round(sourceHeight));
  if (settings.resolutionMode !== 'custom') {
    return { width: safeW, height: safeH };
  }

  const reqW = settings.customWidth && settings.customWidth > 0 ? Math.round(settings.customWidth) : null;
  const reqH = settings.customHeight && settings.customHeight > 0 ? Math.round(settings.customHeight) : null;

  if (settings.maintainAspectRatio) {
    if (reqW && !reqH) {
      return { width: reqW, height: Math.max(1, Math.round((safeH / safeW) * reqW)) };
    }
    if (reqH && !reqW) {
      return { width: Math.max(1, Math.round((safeW / safeH) * reqH)), height: reqH };
    }
    if (reqW && reqH) {
      const ratio = Math.min(reqW / safeW, reqH / safeH);
      return {
        width: Math.max(1, Math.round(safeW * ratio)),
        height: Math.max(1, Math.round(safeH * ratio)),
      };
    }
  }

  return {
    width: reqW ?? safeW,
    height: reqH ?? safeH,
  };
}

export class BatchPixiExporter {
  private app: Application | null = null;
  private assetManager: AssetManager | null = null;
  private sceneManager: SceneManager | null = null;
  private resolveAssetUrl: (assetId: string) => string | null;

  constructor(resolveAssetUrl: (assetId: string) => string | null) {
    this.resolveAssetUrl = resolveAssetUrl;
  }

  public async init(): Promise<void> {
    if (this.app) return;
    const app = new Application();
    await app.init({
      width: 64,
      height: 64,
      backgroundAlpha: 0,
      antialias: true,
      resolution: 1,
      preference: 'webgl',
      preserveDrawingBuffer: true,
    });
    app.ticker.stop();

    const assetManager = new AssetManager();
    const sceneManager = new SceneManager(assetManager, this.resolveAssetUrl, () => {});
    sceneManager.attachToStage(app.stage);

    this.app = app;
    this.assetManager = assetManager;
    this.sceneManager = sceneManager;
  }

  public async renderDocument(
    docData: EditorDocumentData,
    page: PageDetail,
    chapterNumber: number,
    settings: ChapterExportSettings
  ): Promise<RenderedPageOutput> {
    if (!this.app || !this.assetManager || !this.sceneManager) {
      await this.init();
    }
    const app = this.app!;
    const assetManager = this.assetManager!;
    const sceneManager = this.sceneManager!;

    const doc = new EditorDocument(docData);
    const data = doc.getData();

    // Load ONLY the custom font variants referenced by this page before text rasterization
    await fontRegistry.ensureDocumentFontsLoaded(data);
    if (typeof document !== 'undefined' && document.fonts) {
      await document.fonts.ready;
    }

    // Preload all referenced textures for this page
    const assetIds = Array.from(doc.getReferencedAssetIds());
    await Promise.all(
      assetIds.map(async (assetId) => {
        const url = this.resolveAssetUrl(assetId);
        if (url) {
          await assetManager.loadTexture(assetId, url);
        }
      })
    );

    const mimeType = getMimeTypeForFormat(settings.format);
    const allowTransparent = settings.format !== 'jpeg' && settings.transparentBackground;

    // Sync scene purely in export mode (excludes grid, guides, selection outlines, mask brush previews)
    sceneManager.syncDocument(
      doc,
      { x: 0, y: 0, scale: 1 },
      [],
      null,
      undefined,
      true,
      {
        transparentBackground: allowTransparent,
        backgroundColor: settings.backgroundColor,
      }
    );
    app.renderer.render(app.stage);

    const srcW = Math.max(1, Math.round(data.width));
    const srcH = Math.max(1, Math.round(data.height));
    const targetDims = computeExportTargetDimensions(srcW, srcH, settings);

    const extracted = app.renderer.extract.canvas({
      target: sceneManager.getExportTarget(),
      frame: new Rectangle(0, 0, srcW, srcH),
      resolution: 1,
      antialias: true,
    }) as unknown as HTMLCanvasElement;

    let finalCanvas = extracted;
    if (
      targetDims.width !== srcW ||
      targetDims.height !== srcH ||
      mimeType === 'image/jpeg'
    ) {
      const canvas = document.createElement('canvas');
      canvas.width = targetDims.width;
      canvas.height = targetDims.height;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        if (mimeType === 'image/jpeg') {
          ctx.fillStyle = settings.backgroundColor || '#FFFFFF';
          ctx.fillRect(0, 0, targetDims.width, targetDims.height);
        }
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(extracted, 0, 0, srcW, srcH, 0, 0, targetDims.width, targetDims.height);
      }
      finalCanvas = canvas;
    }

    const q = Math.max(0.01, Math.min(1, settings.quality / 100));
    const blob = await new Promise<Blob>((resolve, reject) => {
      finalCanvas.toBlob(
        (b) => {
          if (b) resolve(b);
          else reject(new Error(`Failed to encode Page ${page.page_number} as ${settings.format}.`));
        },
        mimeType,
        q
      );
    });

    // Release page textures so batch exports don't accumulate GPU RAM across dozens of pages
    assetManager.pruneUnused(new Set());

    const padNum = String(page.page_number).padStart(3, '0');
    const ext = getExtensionForFormat(settings.format);
    return {
      blob,
      fileName: `ch${chapterNumber}-page-${padNum}${ext}`,
      mimeType,
      width: targetDims.width,
      height: targetDims.height,
    };
  }

  public destroy(): void {
    this.sceneManager?.destroy();
    this.sceneManager = null;
    this.assetManager?.destroy();
    this.assetManager = null;
    if (this.app) {
      this.app.destroy(true, { children: true });
      this.app = null;
    }
  }
}
