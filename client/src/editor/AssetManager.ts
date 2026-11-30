import { Texture } from 'pixi.js';

export interface CachedAssetEntry {
  assetId: string;
  url: string;
  texture: Texture;
  image: HTMLImageElement;
  width: number;
  height: number;
  lastUsedAt: number;
}

/**
 * Manages PixiJS GPU textures with deduplicated loading, caching, and pruning
 * to prevent memory leaks when editing or switching between large manga pages.
 */
export class AssetManager {
  private cache = new Map<string, CachedAssetEntry>();
  private pending = new Map<string, Promise<CachedAssetEntry>>();
  private destroyed = false;

  public getCached(assetId: string): CachedAssetEntry | null {
    const entry = this.cache.get(assetId);
    if (entry && !entry.texture.destroyed && entry.texture.source) {
      entry.lastUsedAt = Date.now();
      return entry;
    }
    return null;
  }

  public async loadTexture(assetId: string, url: string): Promise<CachedAssetEntry> {
    if (this.destroyed) {
      throw new Error(`AssetManager is destroyed; cannot load asset '${assetId}'.`);
    }
    const existing = this.cache.get(assetId);
    if (existing && existing.url === url && !existing.texture.destroyed) {
      existing.lastUsedAt = Date.now();
      return existing;
    }

    const pendingKey = `${assetId}::${url}`;
    const inFlight = this.pending.get(pendingKey);
    if (inFlight) {
      return inFlight;
    }

    const loadPromise = new Promise<CachedAssetEntry>((resolve, reject) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.decoding = 'async';

      img.onload = () => {
        try {
          if (this.destroyed) {
            this.pending.delete(pendingKey);
            reject(new Error(`AssetManager destroyed while loading asset '${assetId}'.`));
            return;
          }
          if (existing && !existing.texture.destroyed) {
            existing.texture.destroy(true);
          }
          const texture = Texture.from(img);
          const entry: CachedAssetEntry = {
            assetId,
            url,
            texture,
            image: img,
            width: img.naturalWidth || texture.width || 1,
            height: img.naturalHeight || texture.height || 1,
            lastUsedAt: Date.now(),
          };
          this.cache.set(assetId, entry);
          this.pending.delete(pendingKey);
          resolve(entry);
        } catch (err) {
          this.pending.delete(pendingKey);
          reject(err);
        }
      };

      img.onerror = () => {
        this.pending.delete(pendingKey);
        reject(new Error(`Failed to decode image texture for asset '${assetId}'.`));
      };

      img.src = url;
    });

    this.pending.set(pendingKey, loadPromise);
    return loadPromise;
  }

  public pruneUnused(activeAssetIds: Set<string>): number {
    let unloaded = 0;
    for (const [assetId, entry] of this.cache.entries()) {
      if (!activeAssetIds.has(assetId)) {
        if (!entry.texture.destroyed) {
          entry.texture.destroy(true);
        }
        this.cache.delete(assetId);
        unloaded += 1;
      }
    }
    return unloaded;
  }

  public releaseAsset(assetId: string): void {
    const entry = this.cache.get(assetId);
    if (!entry) return;
    if (!entry.texture.destroyed) {
      entry.texture.destroy(true);
    }
    this.cache.delete(assetId);
  }

  public getStats(): { cachedTextures: number } {
    return {
      cachedTextures: this.cache.size,
    };
  }

  public destroy(): void {
    this.destroyed = true;
    for (const entry of this.cache.values()) {
      if (!entry.texture.destroyed) {
        entry.texture.destroy(true);
      }
    }
    this.cache.clear();
    this.pending.clear();
  }
}
