import { Application, type Container, Rectangle } from 'pixi.js';

export class RendererManager {
  private app: Application | null = null;
  private hostElement: HTMLElement | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private rafId: number | null = null;
  private renderPending = false;
  private onAfterResizeCallback: (() => void) | null = null;
  private destroyed = false;

  public async init(hostElement: HTMLElement, onAfterResize?: () => void): Promise<Application> {
    this.hostElement = hostElement;
    this.onAfterResizeCallback = onAfterResize ?? null;
    this.destroyed = false;

    const app = new Application();
    await app.init({
      resizeTo: hostElement,
      backgroundAlpha: 0,
      antialias: true,
      autoDensity: true,
      resolution: Math.min(window.devicePixelRatio || 1, 2),
      preference: 'webgl',
      preserveDrawingBuffer: true,
    });

    if (this.destroyed) {
      app.destroy(true, { children: true });
      throw new Error('Renderer destroyed during initialization.');
    }

    // Use on-demand rendering to conserve GPU and battery when idle
    app.ticker.stop();

    const canvas = app.canvas;
    canvas.style.display = 'block';
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    canvas.style.touchAction = 'none';
    hostElement.appendChild(canvas);

    this.resizeObserver = new ResizeObserver(() => {
      if (!this.app || !this.hostElement) return;
      if (this.hostElement.clientWidth <= 0 || this.hostElement.clientHeight <= 0) return;
      this.app.resize();
      this.onAfterResizeCallback?.();
      this.requestRender();
    });
    this.resizeObserver.observe(hostElement);

    this.app = app;
    this.requestRender();
    return app;
  }

  public getApp(): Application | null {
    return this.app;
  }

  public getViewportSize(): { width: number; height: number } {
    if (!this.hostElement) return { width: 800, height: 600 };
    return {
      width: Math.max(1, this.hostElement.clientWidth),
      height: Math.max(1, this.hostElement.clientHeight),
    };
  }

  public requestRender(): void {
    if (!this.app || this.destroyed) return;
    if (this.renderPending) return;
    this.renderPending = true;
    this.rafId = window.requestAnimationFrame(() => {
      this.renderPending = false;
      this.rafId = null;
      if (this.app && !this.destroyed) {
        this.app.renderer.render(this.app.stage);
      }
    });
  }

  public renderImmediate(): void {
    if (!this.app || this.destroyed) return;
    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
      this.renderPending = false;
    }
    this.app.renderer.render(this.app.stage);
  }

  public async exportContainerToBlob(
    target: Container,
    width: number,
    height: number,
    mimeType: 'image/png' | 'image/jpeg' | 'image/webp' = 'image/png',
    options?: {
      quality?: number;
      targetWidth?: number;
      targetHeight?: number;
      backgroundColor?: string;
    }
  ): Promise<Blob> {
    if (!this.app) {
      throw new Error('PixiJS renderer is not initialized.');
    }

    const srcW = Math.max(1, Math.round(width));
    const srcH = Math.max(1, Math.round(height));

    const extracted = this.app.renderer.extract.canvas({
      target,
      frame: new Rectangle(0, 0, srcW, srcH),
      resolution: 1,
      antialias: true,
    }) as unknown as HTMLCanvasElement;

    const outW = options?.targetWidth ? Math.max(1, Math.round(options.targetWidth)) : srcW;
    const outH = options?.targetHeight ? Math.max(1, Math.round(options.targetHeight)) : srcH;

    let outputCanvas = extracted;
    if (outW !== srcW || outH !== srcH || mimeType === 'image/jpeg') {
      const scaledCanvas = document.createElement('canvas');
      scaledCanvas.width = outW;
      scaledCanvas.height = outH;
      const ctx = scaledCanvas.getContext('2d');
      if (ctx) {
        if (mimeType === 'image/jpeg') {
          ctx.fillStyle = options?.backgroundColor || '#FFFFFF';
          ctx.fillRect(0, 0, outW, outH);
        }
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(extracted, 0, 0, srcW, srcH, 0, 0, outW, outH);
      }
      outputCanvas = scaledCanvas;
    }

    const quality =
      options?.quality !== undefined
        ? Math.max(0.01, Math.min(1, options.quality > 1 ? options.quality / 100 : options.quality))
        : 0.95;

    return new Promise<Blob>((resolve, reject) => {
      outputCanvas.toBlob(
        (blob) => {
          if (blob) {
            resolve(blob);
          } else {
            reject(new Error('Failed to encode canvas output.'));
          }
        },
        mimeType,
        quality
      );
    });
  }

  public destroy(): void {
    this.destroyed = true;
    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.renderPending = false;
    if (this.resizeObserver) {
      this.resizeObserver.disconnect();
      this.resizeObserver = null;
    }
    if (this.app) {
      const canvas = this.app.canvas;
      if (canvas.parentElement) {
        canvas.parentElement.removeChild(canvas);
      }
      this.app.destroy(true, { children: true });
      this.app = null;
    }
    this.hostElement = null;
  }
}
