import { Application, type Container, Rectangle } from 'pixi.js';

export interface RendererManagerCallbacks {
  onAfterResize?: () => void;
  onContextLost?: () => void;
  onContextRestored?: () => void;
}

export class RendererManager {
  private app: Application | null = null;
  private hostElement: HTMLElement | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private rafId: number | null = null;
  private renderPending = false;
  private onAfterResizeCallback: (() => void) | null = null;
  private onContextLostCallback: (() => void) | null = null;
  private onContextRestoredCallback: (() => void) | null = null;
  private contextLost = false;
  private destroyed = false;
  private lastHostWidth = 0;
  private lastHostHeight = 0;

  private readonly handleWebGLContextLost = (event: Event): void => {
    event.preventDefault();
    if (this.destroyed) return;
    this.contextLost = true;
    console.warn('[TypeBubbleX] WebGL context lost on PixiJS canvas; waiting for restoration.');
    this.onContextLostCallback?.();
  };

  private readonly handleWebGLContextRestored = (): void => {
    if (this.destroyed) return;
    this.contextLost = false;
    console.info('[TypeBubbleX] WebGL context restored on PixiJS canvas.');
    this.onContextRestoredCallback?.();
    this.requestRender();
  };

  public async init(
    hostElement: HTMLElement,
    callbacksOrResize?: (() => void) | RendererManagerCallbacks
  ): Promise<Application> {
    this.hostElement = hostElement;
    if (typeof callbacksOrResize === 'function') {
      this.onAfterResizeCallback = callbacksOrResize;
      this.onContextLostCallback = null;
      this.onContextRestoredCallback = null;
    } else {
      this.onAfterResizeCallback = callbacksOrResize?.onAfterResize ?? null;
      this.onContextLostCallback = callbacksOrResize?.onContextLost ?? null;
      this.onContextRestoredCallback = callbacksOrResize?.onContextRestored ?? null;
    }
    this.contextLost = false;
    this.destroyed = false;

    const app = new Application();
    await app.init({
      resizeTo: hostElement,
      backgroundAlpha: 0,
      antialias: true,
      autoDensity: true,
      resolution: Math.min(window.devicePixelRatio || 1, 2),
      preference: 'webgl',
      preserveDrawingBuffer: false,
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
    canvas.addEventListener('webglcontextlost', this.handleWebGLContextLost, false);
    canvas.addEventListener('webglcontextrestored', this.handleWebGLContextRestored, false);
    hostElement.appendChild(canvas);

    this.lastHostWidth = hostElement.clientWidth;
    this.lastHostHeight = hostElement.clientHeight;

    this.resizeObserver = new ResizeObserver(() => {
      if (!this.app || !this.hostElement || this.contextLost) return;
      const nextW = this.hostElement.clientWidth;
      const nextH = this.hostElement.clientHeight;
      if (nextW <= 0 || nextH <= 0) return;
      if (nextW === this.lastHostWidth && nextH === this.lastHostHeight) return;
      this.lastHostWidth = nextW;
      this.lastHostHeight = nextH;
      this.app.resize();
      this.onAfterResizeCallback?.();
      this.requestRender();
    });
    this.resizeObserver.observe(hostElement);

    this.app = app;
    this.requestRender();
    return app;
  }

  public isContextLost(): boolean {
    return this.contextLost;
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
    if (!this.app || this.destroyed || this.contextLost) return;
    if (this.renderPending) return;
    this.renderPending = true;
    this.rafId = window.requestAnimationFrame(() => {
      this.renderPending = false;
      this.rafId = null;
      if (this.app && !this.destroyed && !this.contextLost) {
        try {
          this.app.renderer.render(this.app.stage);
        } catch (err) {
          console.warn('[TypeBubbleX] PixiJS render frame failed:', err);
        }
      }
    });
  }

  public renderImmediate(): void {
    if (!this.app || this.destroyed || this.contextLost) return;
    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
      this.renderPending = false;
    }
    try {
      this.app.renderer.render(this.app.stage);
    } catch (err) {
      console.warn('[TypeBubbleX] PixiJS immediate render failed:', err);
    }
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
    if (this.contextLost) {
      throw new Error('WebGL rendering context is temporarily unavailable. Recover the canvas and retry.');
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
    this.contextLost = false;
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
      canvas.removeEventListener('webglcontextlost', this.handleWebGLContextLost, false);
      canvas.removeEventListener('webglcontextrestored', this.handleWebGLContextRestored, false);
      if (canvas.parentElement) {
        canvas.parentElement.removeChild(canvas);
      }
      this.app.destroy(true, { children: true });
      this.app = null;
    }
    this.hostElement = null;
  }
}
