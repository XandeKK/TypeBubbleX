import { useEffect, useRef, type MouseEvent } from 'react';
import type { DocumentPoint } from '../../editor/EditorDocument.ts';
import type { ViewportTransform } from '../../editor/SceneManager.ts';

interface CanvasRulersProps {
  viewport: ViewportTransform;
  cursorDocPoint: DocumentPoint | null;
  width: number;
  height: number;
  onAddGuide: (orientation: 'horizontal' | 'vertical', position: number) => void;
}

function chooseTickStep(scale: number): number {
  const targetPx = 80;
  const raw = targetPx / Math.max(0.05, scale);
  const steps = [10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000];
  for (const s of steps) {
    if (s >= raw) return s;
  }
  return 2000;
}

export function CanvasRulers({
  viewport,
  cursorDocPoint,
  width,
  height,
  onAddGuide,
}: CanvasRulersProps) {
  const topCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const leftCanvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const topEl = topCanvasRef.current;
    if (!topEl) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, topEl.clientWidth);
    const h = 22;
    topEl.width = w * dpr;
    topEl.height = h * dpr;
    const ctx = topEl.getContext('2d');
    if (!ctx) return;

    ctx.scale(dpr, dpr);
    ctx.fillStyle = '#0F1319';
    ctx.fillRect(0, 0, w, h);

    const step = chooseTickStep(viewport.scale);
    const subStep = step / 5;
    const startDoc = Math.floor(-viewport.x / viewport.scale / step) * step - step;
    const endDoc = Math.ceil((w - viewport.x) / viewport.scale / step) * step + step;

    ctx.strokeStyle = '#364152';
    ctx.fillStyle = '#8B97A8';
    ctx.font = '10px "JetBrains Mono", monospace';

    for (let d = startDoc; d <= endDoc; d += subStep) {
      const sx = Math.round(d * viewport.scale + viewport.x) + 0.5;
      if (sx < 0 || sx > w) continue;
      const isMajor = Math.abs(Math.round(d / step) * step - d) < 0.001;
      ctx.beginPath();
      ctx.moveTo(sx, isMajor ? 2 : 14);
      ctx.lineTo(sx, h);
      ctx.stroke();

      if (isMajor) {
        ctx.fillText(String(Math.round(d)), sx + 3, 11);
      }
    }

    if (cursorDocPoint) {
      const cx = cursorDocPoint.x * viewport.scale + viewport.x;
      if (cx >= 0 && cx <= w) {
        ctx.strokeStyle = '#3B82F6';
        ctx.beginPath();
        ctx.moveTo(cx, 0);
        ctx.lineTo(cx, h);
        ctx.stroke();
      }
    }
  }, [viewport, cursorDocPoint, width]);

  useEffect(() => {
    const leftEl = leftCanvasRef.current;
    if (!leftEl) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = 22;
    const h = Math.max(1, leftEl.clientHeight);
    leftEl.width = w * dpr;
    leftEl.height = h * dpr;
    const ctx = leftEl.getContext('2d');
    if (!ctx) return;

    ctx.scale(dpr, dpr);
    ctx.fillStyle = '#0F1319';
    ctx.fillRect(0, 0, w, h);

    const step = chooseTickStep(viewport.scale);
    const subStep = step / 5;
    const startDoc = Math.floor(-viewport.y / viewport.scale / step) * step - step;
    const endDoc = Math.ceil((h - viewport.y) / viewport.scale / step) * step + step;

    ctx.strokeStyle = '#364152';
    ctx.fillStyle = '#8B97A8';
    ctx.font = '10px "JetBrains Mono", monospace';

    for (let d = startDoc; d <= endDoc; d += subStep) {
      const sy = Math.round(d * viewport.scale + viewport.y) + 0.5;
      if (sy < 0 || sy > h) continue;
      const isMajor = Math.abs(Math.round(d / step) * step - d) < 0.001;
      ctx.beginPath();
      ctx.moveTo(isMajor ? 2 : 14, sy);
      ctx.lineTo(w, sy);
      ctx.stroke();

      if (isMajor) {
        ctx.save();
        ctx.translate(11, sy + 3);
        ctx.rotate(-Math.PI / 2);
        ctx.fillText(String(Math.round(d)), -ctx.measureText(String(Math.round(d))).width, 0);
        ctx.restore();
      }
    }

    if (cursorDocPoint) {
      const cy = cursorDocPoint.y * viewport.scale + viewport.y;
      if (cy >= 0 && cy <= h) {
        ctx.strokeStyle = '#3B82F6';
        ctx.beginPath();
        ctx.moveTo(0, cy);
        ctx.lineTo(w, cy);
        ctx.stroke();
      }
    }
  }, [viewport, cursorDocPoint, height]);

  const handleTopClick = (e: MouseEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const localX = e.clientX - rect.left;
    const docX = Math.round((localX - viewport.x) / viewport.scale);
    onAddGuide('vertical', docX);
  };

  const handleLeftClick = (e: MouseEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const localY = e.clientY - rect.top;
    const docY = Math.round((localY - viewport.y) / viewport.scale);
    onAddGuide('horizontal', docY);
  };

  return (
    <>
      {/* Corner block */}
      <div
        className="pointer-events-none absolute top-0 left-0 z-20 flex h-[22px] w-[22px] items-center justify-center border-r border-b border-[#222A36] bg-[#0F1319] font-mono-tabular text-[9px] text-[#6C7787]"
        title="Ruler origin (px)"
      >
        px
      </div>

      {/* Top horizontal ruler */}
      <canvas
        ref={topCanvasRef}
        onClick={handleTopClick}
        title="Click top ruler to add vertical guide"
        className="absolute top-0 right-0 left-[22px] z-20 h-[22px] w-[calc(100%-22px)] cursor-crosshair border-b border-[#222A36]"
      />

      {/* Left vertical ruler */}
      <canvas
        ref={leftCanvasRef}
        onClick={handleLeftClick}
        title="Click left ruler to add horizontal guide"
        className="absolute top-[22px] bottom-0 left-0 z-20 h-[calc(100%-22px)] w-[22px] cursor-crosshair border-r border-[#222A36]"
      />
    </>
  );
}
