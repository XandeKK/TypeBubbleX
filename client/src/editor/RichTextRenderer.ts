import type {
  CurvedTextConfig,
  CurvePathNode,
  EditorPoint2D,
  GradientConfig,
  GradientStop,
  MotionBlurConfig,
  PatternConfig,
  PatternPresetId,
  PerspectiveConfig,
  TextLayer,
  TextOutline,
} from '../../../shared/types/editor.ts';
import {
  extractTextBoxPadding,
  resolveTextBoxPadding,
} from '../../../shared/utils/textBoxPadding.ts';
import type { AssetManager } from './AssetManager.ts';
import { fontRegistry } from './FontRegistry.ts';

export interface TextBoundsRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface GradientPresetDescriptor {
  id: string;
  label: string;
  config: Omit<GradientConfig, 'presetId'>;
}

export function computePointsFromAngle(angleDeg: number): {
  startPoint: EditorPoint2D;
  endPoint: EditorPoint2D;
} {
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  // CSS linear-gradient box projection half-extent in [0,1]^2 unit square
  const halfLen = 0.5 * (Math.abs(cos) + Math.abs(sin));
  const dx = cos * halfLen;
  const dy = sin * halfLen;
  return {
    startPoint: {
      x: Math.round((0.5 - dx) * 1000) / 1000,
      y: Math.round((0.5 - dy) * 1000) / 1000,
    },
    endPoint: {
      x: Math.round((0.5 + dx) * 1000) / 1000,
      y: Math.round((0.5 + dy) * 1000) / 1000,
    },
  };
}

export function computeAngleFromPoints(start: EditorPoint2D, end: EditorPoint2D): number {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  if (Math.hypot(dx, dy) < 1e-5) return 90;
  const deg = (Math.atan2(dy, dx) * 180) / Math.PI + 90;
  return Math.round((((deg % 360) + 360) % 360) * 10) / 10;
}

export const GRADIENT_PRESETS: GradientPresetDescriptor[] = [
  {
    id: 'manga_fire',
    label: 'Manga Fire',
    config: {
      type: 'linear',
      angle: 135,
      opacity: 1,
      ...computePointsFromAngle(135),
      center: { x: 0.5, y: 0.5 },
      radius: 0.5,
      radiusX: 0.5,
      radiusY: 0.5,
      stops: [
        { id: 'fire-1', offset: 0, color: '#FDE047', opacity: 1 },
        { id: 'fire-2', offset: 0.5, color: '#F97316', opacity: 1 },
        { id: 'fire-3', offset: 1, color: '#DC2626', opacity: 1 },
      ],
    },
  },
  {
    id: 'cyber_cyan',
    label: 'Cyber Cyan',
    config: {
      type: 'linear',
      angle: 90,
      opacity: 1,
      ...computePointsFromAngle(90),
      center: { x: 0.5, y: 0.5 },
      radius: 0.5,
      radiusX: 0.5,
      radiusY: 0.5,
      stops: [
        { id: 'cyan-1', offset: 0, color: '#38BDF8', opacity: 1 },
        { id: 'cyan-2', offset: 0.55, color: '#3B82F6', opacity: 1 },
        { id: 'cyan-3', offset: 1, color: '#6366F1', opacity: 1 },
      ],
    },
  },
  {
    id: 'shadow_ink',
    label: 'Shadow Ink',
    config: {
      type: 'linear',
      angle: 180,
      opacity: 1,
      ...computePointsFromAngle(180),
      center: { x: 0.5, y: 0.5 },
      radius: 0.5,
      radiusX: 0.5,
      radiusY: 0.5,
      stops: [
        { id: 'ink-1', offset: 0, color: '#F8FAFC', opacity: 1 },
        { id: 'ink-2', offset: 0.65, color: '#94A3B8', opacity: 1 },
        { id: 'ink-3', offset: 1, color: '#334155', opacity: 1 },
      ],
    },
  },
  {
    id: 'gold_title',
    label: 'Gold Title',
    config: {
      type: 'linear',
      angle: 145,
      opacity: 1,
      ...computePointsFromAngle(145),
      center: { x: 0.5, y: 0.5 },
      radius: 0.5,
      radiusX: 0.5,
      radiusY: 0.5,
      stops: [
        { id: 'gold-1', offset: 0, color: '#FEF08A', opacity: 1 },
        { id: 'gold-2', offset: 0.45, color: '#F59E0B', opacity: 1 },
        { id: 'gold-3', offset: 1, color: '#92400E', opacity: 1 },
      ],
    },
  },
  {
    id: 'radial_impact',
    label: 'Radial Impact',
    config: {
      type: 'radial',
      angle: 0,
      opacity: 1,
      ...computePointsFromAngle(0),
      center: { x: 0.5, y: 0.5 },
      radius: 0.5,
      radiusX: 0.5,
      radiusY: 0.5,
      stops: [
        { id: 'rad-1', offset: 0, color: '#FFFFFF', opacity: 1 },
        { id: 'rad-2', offset: 0.65, color: '#F43F5E', opacity: 1 },
        { id: 'rad-3', offset: 1, color: '#4C0519', opacity: 1 },
      ],
    },
  },
];

export const PATTERN_PRESETS: Array<{ id: PatternPresetId; label: string }> = [
  { id: 'halftone', label: 'Manga Halftone' },
  { id: 'stripes', label: 'Diagonal Stripes' },
  { id: 'dots', label: 'Screen Dots' },
  { id: 'grid', label: 'Technical Grid' },
  { id: 'crosshatch', label: 'Crosshatch' },
];

export function createDefaultGradient(): GradientConfig {
  const preset = GRADIENT_PRESETS[0];
  return {
    type: preset.config.type,
    angle: preset.config.angle,
    opacity: preset.config.opacity,
    presetId: preset.id,
    startPoint: preset.config.startPoint ? { ...preset.config.startPoint } : { x: 0, y: 0 },
    endPoint: preset.config.endPoint ? { ...preset.config.endPoint } : { x: 1, y: 1 },
    center: preset.config.center ? { ...preset.config.center } : { x: 0.5, y: 0.5 },
    radius: preset.config.radius ?? 0.5,
    radiusX: preset.config.radiusX ?? 0.5,
    radiusY: preset.config.radiusY ?? 0.5,
    stops: preset.config.stops.map((s) => ({ ...s, id: crypto.randomUUID() })),
  };
}

export function normalizeGradient(raw?: Partial<GradientConfig>): GradientConfig {
  const base = createDefaultGradient();
  if (!raw) return base;
  const angle = raw.angle ?? base.angle;
  const computedPts = computePointsFromAngle(angle);
  const radius = Math.max(0.01, raw.radius ?? raw.radiusX ?? 0.5);
  return {
    type: raw.type ?? base.type,
    angle,
    opacity: raw.opacity !== undefined ? Math.max(0, Math.min(1, raw.opacity)) : base.opacity,
    presetId: raw.presetId,
    startPoint: raw.startPoint ?? computedPts.startPoint,
    endPoint: raw.endPoint ?? computedPts.endPoint,
    center: raw.center ?? { x: 0.5, y: 0.5 },
    radius,
    radiusX: Math.max(0.01, raw.radiusX ?? radius),
    radiusY: Math.max(0.01, raw.radiusY ?? radius),
    stops:
      raw.stops && raw.stops.length >= 2
        ? raw.stops.map((s) => ({
            id: s.id || crypto.randomUUID(),
            offset: Math.max(0, Math.min(1, s.offset)),
            color: s.color || '#FFFFFF',
            opacity: s.opacity !== undefined ? Math.max(0, Math.min(1, s.opacity)) : 1,
          }))
        : base.stops,
  };
}

export function createDefaultPattern(): PatternConfig {
  return {
    sourceType: 'preset',
    presetId: 'halftone',
    scale: 1,
    offsetX: 0,
    offsetY: 0,
    rotation: 0,
    opacity: 1,
    foregroundColor: '#111827',
    foregroundOpacity: 1,
    backgroundColor: '#E5E7EB',
    backgroundOpacity: 1,
    useAccentColor: false,
    accentColor: '#3B82F6',
    accentOpacity: 0.85,
    accentStop: 0.5,
  };
}

export function normalizePattern(raw?: Partial<PatternConfig>): PatternConfig {
  const base = createDefaultPattern();
  if (!raw) return base;
  return {
    ...base,
    ...raw,
    foregroundOpacity: raw.foregroundOpacity ?? 1,
    backgroundOpacity: raw.backgroundOpacity ?? 1,
    useAccentColor: raw.useAccentColor ?? false,
    accentColor: raw.accentColor ?? '#3B82F6',
    accentOpacity: raw.accentOpacity ?? 0.85,
    accentStop: raw.accentStop ?? 0.5,
  };
}

export function createDefaultMotionBlur(): MotionBlurConfig {
  return {
    enabled: false,
    intensity: 65,
    direction: 'bidirectional',
    angle: 0,
    distance: 24,
    horizontalBlur: 0,
    verticalBlur: 0,
  };
}

export function normalizeMotionBlur(raw?: Partial<MotionBlurConfig>): MotionBlurConfig {
  const base = createDefaultMotionBlur();
  if (!raw) return base;
  return {
    enabled: Boolean(raw.enabled),
    intensity: raw.intensity ?? base.intensity,
    direction: raw.direction ?? base.direction,
    angle: raw.angle ?? base.angle,
    distance: raw.distance ?? base.distance,
    horizontalBlur: raw.horizontalBlur ?? 0,
    verticalBlur: raw.verticalBlur ?? 0,
  };
}

export function createDefaultPerspective(): PerspectiveConfig {
  return {
    enabled: false,
    corners: [
      { x: 0, y: 0 },
      { x: 0, y: 0 },
      { x: 0, y: 0 },
      { x: 0, y: 0 },
    ],
    tiltX: 0,
    tiltY: 0,
    rotation: 0,
    showHandles: true,
    showQuadOutline: true,
  };
}

export function normalizePerspective(raw?: Partial<PerspectiveConfig>): PerspectiveConfig {
  const base = createDefaultPerspective();
  if (!raw) return base;
  const corners =
    Array.isArray(raw.corners) && raw.corners.length === 4
      ? (raw.corners.map((c) => ({ x: Number(c.x) || 0, y: Number(c.y) || 0 })) as PerspectiveConfig['corners'])
      : base.corners;
  return {
    enabled: Boolean(raw.enabled),
    corners,
    tiltX: raw.tiltX ?? 0,
    tiltY: raw.tiltY ?? 0,
    rotation: raw.rotation ?? 0,
    showHandles: raw.showHandles ?? true,
    showQuadOutline: raw.showQuadOutline ?? true,
  };
}

export function createDefaultCurvedText(width = 280, height = 110): CurvedTextConfig {
  const midY = Math.round(height * 0.55);
  const archOffset = Math.max(36, Math.round(height * 0.45));
  const p0 = { x: 16, y: midY };
  const p1 = { x: Math.round(width * 0.33), y: midY - archOffset };
  const p2 = { x: Math.round(width * 0.67), y: midY - archOffset };
  const p3 = { x: Math.max(32, width - 16), y: midY };

  const nodes: CurvePathNode[] = [
    {
      id: 'node-0',
      anchor: { ...p0 },
      handleIn: { x: 2 * p0.x - p1.x, y: 2 * p0.y - p1.y },
      handleOut: { ...p1 },
      pointType: 'smooth',
    },
    {
      id: 'node-1',
      anchor: { ...p3 },
      handleIn: { ...p2 },
      handleOut: { x: 2 * p3.x - p2.x, y: 2 * p3.y - p2.y },
      pointType: 'smooth',
    },
  ];

  return {
    enabled: false,
    points: [p0, p1, p2, p3],
    nodes,
    spacing: 1,
    align: 'center',
    reverse: false,
    offset: 0,
    wordWrap: false,
    wrapBy: 'width',
    maxWidth: 0,
    maxCharsPerLine: 18,
    lineSpacing: 1.2,
  };
}

export function normalizeCurvedText(
  raw: Partial<CurvedTextConfig> | undefined,
  width = 280,
  height = 110
): CurvedTextConfig {
  const base = createDefaultCurvedText(width, height);
  if (!raw) return base;

  let nodes: CurvePathNode[];
  if (Array.isArray(raw.nodes) && raw.nodes.length >= 2) {
    nodes = raw.nodes.map((n, idx) => ({
      id: n.id || `node-${idx}`,
      anchor: { x: n.anchor?.x ?? 0, y: n.anchor?.y ?? 0 },
      handleIn: { x: n.handleIn?.x ?? n.anchor?.x ?? 0, y: n.handleIn?.y ?? n.anchor?.y ?? 0 },
      handleOut: { x: n.handleOut?.x ?? n.anchor?.x ?? 0, y: n.handleOut?.y ?? n.anchor?.y ?? 0 },
      pointType: n.pointType === 'corner' ? 'corner' : 'smooth',
    }));
  } else if (Array.isArray(raw.points) && raw.points.length === 4) {
    const [p0, p1, p2, p3] = raw.points;
    nodes = [
      {
        id: 'node-0',
        anchor: { ...p0 },
        handleIn: { x: 2 * p0.x - p1.x, y: 2 * p0.y - p1.y },
        handleOut: { ...p1 },
        pointType: 'smooth',
      },
      {
        id: 'node-1',
        anchor: { ...p3 },
        handleIn: { ...p2 },
        handleOut: { x: 2 * p3.x - p2.x, y: 2 * p3.y - p2.y },
        pointType: 'smooth',
      },
    ];
  } else {
    nodes = base.nodes!;
  }

  const first = nodes[0];
  const last = nodes[nodes.length - 1];
  const points: [EditorPoint2D, EditorPoint2D, EditorPoint2D, EditorPoint2D] = [
    { ...first.anchor },
    { ...first.handleOut },
    { ...last.handleIn },
    { ...last.anchor },
  ];

  return {
    enabled: Boolean(raw.enabled),
    nodes,
    points,
    spacing: raw.spacing ?? base.spacing,
    align: raw.align ?? base.align,
    reverse: Boolean(raw.reverse),
    offset: raw.offset ?? 0,
    wordWrap: Boolean(raw.wordWrap),
    wrapBy: raw.wrapBy === 'chars' ? 'chars' : 'width',
    maxWidth: Math.max(0, raw.maxWidth ?? 0),
    maxCharsPerLine: Math.max(1, Math.round(raw.maxCharsPerLine ?? 18)),
    lineSpacing: Math.max(0.5, Math.min(4, raw.lineSpacing ?? 1.2)),
  };
}

export function createDefaultOutline(overrides?: Partial<TextOutline>): TextOutline {
  return {
    id: crypto.randomUUID(),
    enabled: true,
    color: '#FFFFFF',
    thickness: 4,
    position: 'outside',
    opacity: 1,
    blur: 0,
    fillMode: 'solid',
    gradient: createDefaultGradient(),
    ...overrides,
  };
}

export function normalizeTextLayer(layer: TextLayer): TextLayer {
  const pads = extractTextBoxPadding(layer);
  return {
    ...layer,
    italic: layer.italic ?? false,
    underline: layer.underline ?? false,
    letterSpacing: layer.letterSpacing ?? 0,
    paddingTop: pads.paddingTop,
    paddingBottom: pads.paddingBottom,
    paddingLeft: pads.paddingLeft,
    paddingRight: pads.paddingRight,
    paddingX: undefined,
    paddingY: undefined,
    orientation: layer.orientation ?? 'horizontal',
    fillMode: layer.fillMode ?? 'solid',
    gradient: normalizeGradient(layer.gradient),
    pattern: normalizePattern(layer.pattern),
    outlines: (layer.outlines ?? []).map((o) => ({
      ...o,
      gradient: o.gradient ? normalizeGradient(o.gradient) : undefined,
    })),
    motionBlur: normalizeMotionBlur(layer.motionBlur),
    perspective: normalizePerspective(layer.perspective),
    curvedText: normalizeCurvedText(layer.curvedText, layer.width, layer.height),
  };
}

export function hexToRgba(hex: string, alpha: number): string {
  const cleaned = hex.trim().replace('#', '');
  const clamped = Math.max(0, Math.min(1, alpha));
  if (/^[0-9a-fA-F]{6}$/.test(cleaned)) {
    const r = parseInt(cleaned.slice(0, 2), 16);
    const g = parseInt(cleaned.slice(2, 4), 16);
    const b = parseInt(cleaned.slice(4, 6), 16);
    return `rgba(${r}, ${g}, ${b}, ${clamped})`;
  }
  if (/^[0-9a-fA-F]{3}$/.test(cleaned)) {
    const r = parseInt(cleaned[0] + cleaned[0], 16);
    const g = parseInt(cleaned[1] + cleaned[1], 16);
    const b = parseInt(cleaned[2] + cleaned[2], 16);
    return `rgba(${r}, ${g}, ${b}, ${clamped})`;
  }
  return hex || `rgba(17, 24, 39, ${clamped})`;
}

export function computeTextLayerPadding(layer: TextLayer): number {
  const enabledOutlines = (layer.outlines ?? []).filter((o) => o.enabled && o.thickness > 0);
  let maxExtra = 0;
  for (const outline of enabledOutlines) {
    if (outline.position === 'outside') {
      maxExtra = Math.max(maxExtra, outline.thickness + outline.blur * 1.5);
    } else if (outline.position === 'center') {
      maxExtra = Math.max(maxExtra, outline.thickness * 0.5 + outline.blur * 1.5);
    } else {
      maxExtra = Math.max(maxExtra, outline.blur);
    }
  }
  // Extra vertical clearance when multi-line curved text offsets lines along curve normal
  if (layer.curvedText?.enabled && (layer.curvedText.wordWrap || layer.text.includes('\n'))) {
    maxExtra = Math.max(maxExtra, Math.ceil(layer.fontSize * 0.75));
  }
  if (maxExtra <= 0) return 4;
  return Math.min(96, Math.ceil(maxExtra) + 4);
}

/**
 * Layout-only signature: changes ONLY when glyph geometry, font, wrapping, curve, or box size changes.
 * Deliberately excludes solid color, gradient stops/angle/radii, outline color/opacity/gradient, and motion blur.
 */
export function getTextLayoutSignature(layer: TextLayer, fontVersion: number): string {
  const pad = computeTextLayerPadding(layer);
  const boxPad = extractTextBoxPadding(layer);
  return JSON.stringify({
    t: layer.text,
    ff: layer.fontFamily,
    fvid: layer.fontVariantId ?? '',
    fs: layer.fontSize,
    fw: layer.fontWeight,
    it: Boolean(layer.italic),
    ul: Boolean(layer.underline),
    al: layer.align,
    lh: layer.lineHeight,
    ls: layer.letterSpacing ?? 0,
    pt: boxPad.paddingTop,
    pb: boxPad.paddingBottom,
    pl: boxPad.paddingLeft,
    pr: boxPad.paddingRight,
    ww: layer.wordWrap,
    or: layer.orientation ?? 'horizontal',
    ct: layer.curvedText,
    pad,
    w: Math.round(layer.width * 10),
    h: Math.round(layer.height * 10),
    sx: Math.round(Math.abs(layer.scaleX) * 100),
    sy: Math.round(Math.abs(layer.scaleY) * 100),
    fv: fontVersion,
  });
}

export function getTextOutlineGeometrySignature(outline: TextOutline): string {
  return `${outline.enabled ? 1 : 0}|${outline.thickness}|${outline.position}|${outline.blur}`;
}

export function getTextRenderSignature(
  layer: TextLayer,
  fontVersion: number,
  assetLoadedFlag: boolean
): string {
  return JSON.stringify({
    layout: getTextLayoutSignature(layer, fontVersion),
    c: layer.color,
    fm: layer.fillMode ?? 'solid',
    gr: layer.gradient,
    pt: layer.pattern,
    ol: layer.outlines,
    aload: assetLoadedFlag,
  });
}

// --- Multi-point Cubic Bezier Path Utilities ---

export interface BezierSegment {
  p0: EditorPoint2D;
  p1: EditorPoint2D;
  p2: EditorPoint2D;
  p3: EditorPoint2D;
  startNodeIndex: number;
  endNodeIndex: number;
}

export interface PolylineSample {
  x: number;
  y: number;
  angle: number;
  len: number;
}

export interface MultiCurveLut {
  segments: BezierSegment[];
  samples: Array<{ segIndex: number; t: number; len: number }>;
  totalLen: number;
  polyline?: PolylineSample[];
}

export function evalCubicBezier(
  p0: EditorPoint2D,
  p1: EditorPoint2D,
  p2: EditorPoint2D,
  p3: EditorPoint2D,
  t: number
): EditorPoint2D {
  const u = 1 - t;
  const tt = t * t;
  const uu = u * u;
  const uuu = uu * u;
  const ttt = tt * t;
  return {
    x: uuu * p0.x + 3 * uu * t * p1.x + 3 * u * tt * p2.x + ttt * p3.x,
    y: uuu * p0.y + 3 * uu * t * p1.y + 3 * u * tt * p2.y + ttt * p3.y,
  };
}

export function evalCubicBezierTangent(
  p0: EditorPoint2D,
  p1: EditorPoint2D,
  p2: EditorPoint2D,
  p3: EditorPoint2D,
  t: number
): EditorPoint2D {
  const u = 1 - t;
  return {
    x:
      3 * u * u * (p1.x - p0.x) +
      6 * u * t * (p2.x - p1.x) +
      3 * t * t * (p3.x - p2.x),
    y:
      3 * u * u * (p1.y - p0.y) +
      6 * u * t * (p2.y - p1.y) +
      3 * t * t * (p3.y - p2.y),
  };
}

export function getCurveSegments(curve: CurvedTextConfig, applyReverse = false): BezierSegment[] {
  const normalized = normalizeCurvedText(curve);
  const rawNodes = normalized.nodes!;
  const orderedNodes =
    applyReverse && normalized.reverse
      ? [...rawNodes].reverse().map((n) => ({
          ...n,
          handleIn: n.handleOut,
          handleOut: n.handleIn,
        }))
      : rawNodes;

  const segments: BezierSegment[] = [];
  for (let i = 0; i < orderedNodes.length - 1; i++) {
    const a = orderedNodes[i];
    const b = orderedNodes[i + 1];
    segments.push({
      p0: a.anchor,
      p1: a.handleOut,
      p2: b.handleIn,
      p3: b.anchor,
      startNodeIndex: i,
      endNodeIndex: i + 1,
    });
  }
  return segments;
}

export function buildMultiCurveLut(curve: CurvedTextConfig, stepsPerSeg = 72): MultiCurveLut {
  const segments = getCurveSegments(curve, true);
  const samples: Array<{ segIndex: number; t: number; len: number }> = [];
  let totalLen = 0;
  let prev = segments[0]?.p0 ?? { x: 0, y: 0 };
  samples.push({ segIndex: 0, t: 0, len: 0 });

  for (let segIdx = 0; segIdx < segments.length; segIdx++) {
    const seg = segments[segIdx];
    for (let i = 1; i <= stepsPerSeg; i++) {
      const t = i / stepsPerSeg;
      const cur = evalCubicBezier(seg.p0, seg.p1, seg.p2, seg.p3, t);
      totalLen += Math.hypot(cur.x - prev.x, cur.y - prev.y);
      samples.push({ segIndex: segIdx, t, len: totalLen });
      prev = cur;
    }
  }

  return { segments, samples, totalLen };
}

function sampleBezierCore(
  lut: MultiCurveLut,
  clampedLen: number
): { point: EditorPoint2D; angle: number } {
  let low = 0;
  let high = lut.samples.length - 1;
  while (low < high - 1) {
    const mid = (low + high) >> 1;
    if (lut.samples[mid].len <= clampedLen) low = mid;
    else high = mid;
  }

  const a = lut.samples[low];
  const b = lut.samples[high];
  const segIdx = b.segIndex;
  const tStart = a.segIndex === segIdx ? a.t : 0;
  const tEnd = b.t;
  const segLen = b.len - a.len;
  const frac = segLen > 0.0001 ? (clampedLen - a.len) / segLen : 0;
  const t = Math.max(0, Math.min(1, tStart + (tEnd - tStart) * frac));

  const seg = lut.segments[segIdx];
  const point = evalCubicBezier(seg.p0, seg.p1, seg.p2, seg.p3, t);
  let tangent = evalCubicBezierTangent(seg.p0, seg.p1, seg.p2, seg.p3, t);

  if (Math.hypot(tangent.x, tangent.y) < 0.01) {
    const fallbackT = t < 0.5 ? Math.min(1, t + 0.01) : Math.max(0, t - 0.01);
    tangent = evalCubicBezierTangent(seg.p0, seg.p1, seg.p2, seg.p3, fallbackT);
  }
  const angle = Math.atan2(tangent.y, tangent.x);
  return { point, angle };
}

export function sampleMultiCurveAtArcLength(
  lut: MultiCurveLut,
  targetLen: number
): { point: EditorPoint2D; angle: number } {
  if (lut.polyline && lut.polyline.length > 0) {
    const poly = lut.polyline;
    if (poly.length === 1) {
      return {
        point: {
          x: poly[0].x + Math.cos(poly[0].angle) * targetLen,
          y: poly[0].y + Math.sin(poly[0].angle) * targetLen,
        },
        angle: poly[0].angle,
      };
    }
    if (targetLen < 0) {
      const p0 = poly[0];
      return {
        point: {
          x: p0.x + Math.cos(p0.angle) * targetLen,
          y: p0.y + Math.sin(p0.angle) * targetLen,
        },
        angle: p0.angle,
      };
    }
    if (targetLen > lut.totalLen) {
      const pEnd = poly[poly.length - 1];
      const extra = targetLen - lut.totalLen;
      return {
        point: {
          x: pEnd.x + Math.cos(pEnd.angle) * extra,
          y: pEnd.y + Math.sin(pEnd.angle) * extra,
        },
        angle: pEnd.angle,
      };
    }

    let low = 0;
    let high = poly.length - 1;
    while (low < high - 1) {
      const mid = (low + high) >> 1;
      if (poly[mid].len <= targetLen) low = mid;
      else high = mid;
    }
    const a = poly[low];
    const b = poly[high];
    const segLen = b.len - a.len;
    const frac = segLen > 1e-4 ? (targetLen - a.len) / segLen : 0;
    const dx = Math.cos(a.angle) + (Math.cos(b.angle) - Math.cos(a.angle)) * frac;
    const dy = Math.sin(a.angle) + (Math.sin(b.angle) - Math.sin(a.angle)) * frac;
    return {
      point: {
        x: a.x + (b.x - a.x) * frac,
        y: a.y + (b.y - a.y) * frac,
      },
      angle: Math.hypot(dx, dy) > 1e-4 ? Math.atan2(dy, dx) : a.angle,
    };
  }

  if (lut.segments.length === 0 || lut.samples.length === 0) {
    return { point: { x: 0, y: 0 }, angle: 0 };
  }

  // Linear tangent extrapolation beyond endpoints so characters never pile up
  if (targetLen < 0) {
    const start = sampleBezierCore(lut, 0);
    return {
      point: {
        x: start.point.x + Math.cos(start.angle) * targetLen,
        y: start.point.y + Math.sin(start.angle) * targetLen,
      },
      angle: start.angle,
    };
  }
  if (targetLen > lut.totalLen) {
    const end = sampleBezierCore(lut, lut.totalLen);
    const extra = targetLen - lut.totalLen;
    return {
      point: {
        x: end.point.x + Math.cos(end.angle) * extra,
        y: end.point.y + Math.sin(end.angle) * extra,
      },
      angle: end.angle,
    };
  }

  return sampleBezierCore(lut, targetLen);
}

/**
 * Generates a parallel offset curve along the base path's unit normal with
 * cusp/fold suppression on tight inner bends and clean arc-length re-parameterization.
 */
export function buildOffsetCurveLut(baseLut: MultiCurveLut, normalOffset: number): MultiCurveLut {
  if (Math.abs(normalOffset) < 0.05 || baseLut.totalLen <= 0.5) {
    return baseLut;
  }

  const sampleCount = Math.max(72, baseLut.segments.length * 64);
  const raw: Array<{ x: number; y: number; tx: number; ty: number; angle: number }> = [];

  for (let i = 0; i <= sampleCount; i++) {
    const s = (i / sampleCount) * baseLut.totalLen;
    const { point, angle } = sampleBezierCore(baseLut, s);
    const tx = Math.cos(angle);
    const ty = Math.sin(angle);
    const nx = -ty;
    const ny = tx;
    raw.push({
      x: point.x + nx * normalOffset,
      y: point.y + ny * normalOffset,
      tx,
      ty,
      angle,
    });
  }

  // Cusp / loop removal: prevent consecutive offset points from reversing against local tangent
  const filtered: typeof raw = [raw[0]];
  for (let i = 1; i < raw.length; i++) {
    const prev = filtered[filtered.length - 1];
    const cur = raw[i];
    const proj = (cur.x - prev.x) * cur.tx + (cur.y - prev.y) * cur.ty;
    if (proj > 0.25 || i === raw.length - 1) {
      if (proj <= 0.25 && i === raw.length - 1 && filtered.length >= 2) {
        // Clamp final endpoint softly forward along end tangent to avoid backward fold
        const dist = Math.hypot(cur.x - prev.x, cur.y - prev.y);
        if (dist > 0.01) {
          filtered.push({
            ...cur,
            x: prev.x + cur.tx * 0.5,
            y: prev.y + cur.ty * 0.5,
          });
        }
      } else {
        filtered.push(cur);
      }
    }
  }

  const polyline: PolylineSample[] = [];
  let accumLen = 0;
  for (let i = 0; i < filtered.length; i++) {
    const cur = filtered[i];
    if (i > 0) {
      accumLen += Math.hypot(cur.x - filtered[i - 1].x, cur.y - filtered[i - 1].y);
    }
    let angle = cur.angle;
    if (filtered.length >= 2) {
      const a = filtered[Math.max(0, i - 1)];
      const b = filtered[Math.min(filtered.length - 1, i + 1)];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      if (Math.hypot(dx, dy) > 0.1) {
        angle = Math.atan2(dy, dx);
      }
    }
    polyline.push({
      x: cur.x,
      y: cur.y,
      angle,
      len: accumLen,
    });
  }

  return {
    segments: baseLut.segments,
    samples: baseLut.samples,
    totalLen: Math.max(0.5, accumLen),
    polyline,
  };
}

export function findClosestPointOnCurve(
  curve: CurvedTextConfig,
  localPoint: EditorPoint2D
): { segIndex: number; t: number; point: EditorPoint2D; distance: number } | null {
  const segments = getCurveSegments(curve, false);
  if (segments.length === 0) return null;

  let best: { segIndex: number; t: number; point: EditorPoint2D; distance: number } | null = null;
  const steps = 64;
  for (let s = 0; s < segments.length; s++) {
    const seg = segments[s];
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const pt = evalCubicBezier(seg.p0, seg.p1, seg.p2, seg.p3, t);
      const dist = Math.hypot(pt.x - localPoint.x, pt.y - localPoint.y);
      if (!best || dist < best.distance) {
        best = { segIndex: s, t, point: pt, distance: dist };
      }
    }
  }
  return best;
}

function lerpPt(a: EditorPoint2D, b: EditorPoint2D, t: number): EditorPoint2D {
  return {
    x: Math.round((a.x + (b.x - a.x) * t) * 10) / 10,
    y: Math.round((a.y + (b.y - a.y) * t) * 10) / 10,
  };
}

export function insertCurveNodeOnSegment(
  curve: CurvedTextConfig,
  segIndex: number,
  t: number
): { nextCurve: CurvedTextConfig; insertedNodeId: string } {
  const normalized = normalizeCurvedText(curve);
  const nodes = normalized.nodes!.map((n) => ({
    ...n,
    anchor: { ...n.anchor },
    handleIn: { ...n.handleIn },
    handleOut: { ...n.handleOut },
  }));

  const safeSeg = Math.max(0, Math.min(nodes.length - 2, segIndex));
  const clampedT = Math.max(0.05, Math.min(0.95, t));

  const n0 = nodes[safeSeg];
  const n1 = nodes[safeSeg + 1];

  // De Casteljau split preserves exact Bezier geometry
  const p01 = lerpPt(n0.anchor, n0.handleOut, clampedT);
  const p12 = lerpPt(n0.handleOut, n1.handleIn, clampedT);
  const p23 = lerpPt(n1.handleIn, n1.anchor, clampedT);
  const p012 = lerpPt(p01, p12, clampedT);
  const p123 = lerpPt(p12, p23, clampedT);
  const splitPt = lerpPt(p012, p123, clampedT);

  n0.handleOut = p01;
  n1.handleIn = p23;

  const insertedNodeId = crypto.randomUUID();
  const newNode: CurvePathNode = {
    id: insertedNodeId,
    anchor: splitPt,
    handleIn: p012,
    handleOut: p123,
    pointType: 'smooth',
  };

  nodes.splice(safeSeg + 1, 0, newNode);
  return {
    nextCurve: normalizeCurvedText({ ...normalized, nodes }),
    insertedNodeId,
  };
}

export function removeCurveNodeByIndex(
  curve: CurvedTextConfig,
  nodeIndex: number
): CurvedTextConfig | null {
  const normalized = normalizeCurvedText(curve);
  const nodes = normalized.nodes!;
  if (nodes.length <= 2 || nodeIndex < 0 || nodeIndex >= nodes.length) {
    return null;
  }
  const nextNodes = nodes.filter((_, idx) => idx !== nodeIndex);
  return normalizeCurvedText({ ...normalized, nodes: nextNodes });
}

export function toggleCurveNodePointType(
  curve: CurvedTextConfig,
  nodeIndex: number
): CurvedTextConfig {
  const normalized = normalizeCurvedText(curve);
  const nodes = normalized.nodes!.map((n, idx) => {
    if (idx !== nodeIndex) return n;
    const nextType: 'smooth' | 'corner' = n.pointType === 'smooth' ? 'corner' : 'smooth';
    if (nextType === 'corner') {
      return { ...n, pointType: nextType };
    }
    const outDx = n.handleOut.x - n.anchor.x;
    const outDy = n.handleOut.y - n.anchor.y;
    const inLen = Math.hypot(n.handleIn.x - n.anchor.x, n.handleIn.y - n.anchor.y);
    const outLen = Math.hypot(outDx, outDy);
    if (outLen > 0.5) {
      const targetInLen = inLen > 0.5 ? inLen : outLen;
      return {
        ...n,
        pointType: nextType,
        handleIn: {
          x: Math.round((n.anchor.x - (outDx / outLen) * targetInLen) * 10) / 10,
          y: Math.round((n.anchor.y - (outDy / outLen) * targetInLen) * 10) / 10,
        },
      };
    }
    return {
      ...n,
      pointType: nextType,
      handleIn: { x: n.anchor.x - 36, y: n.anchor.y },
      handleOut: { x: n.anchor.x + 36, y: n.anchor.y },
    };
  });
  return normalizeCurvedText({ ...normalized, nodes });
}

export interface PlacedGlyph {
  char: string;
  x: number;
  y: number;
  angle: number;
  width: number;
  ascent: number;
  descent: number;
  leftExtent: number;
  rightExtent: number;
}

export interface UnderlineSegment {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  thickness: number;
}

export interface BuiltGlyphLayout {
  glyphs: PlacedGlyph[];
  underlines: UnderlineSegment[];
  textBounds: TextBoundsRect;
}

function buildFontString(layer: TextLayer): string {
  const resolved = fontRegistry.resolveTextLayerFont(layer);
  if (
    resolved.status === 'installed' &&
    resolved.matchedVariant &&
    !fontRegistry.isLoaded(resolved.matchedVariant.family_name)
  ) {
    void fontRegistry.ensureFontLoaded(resolved.matchedVariant, { purpose: 'active' });
  }
  const safeFamily = resolved.cssFamily.replace(/"/g, '');
  return `${resolved.cssStyle} ${resolved.cssWeight} ${Math.max(8, layer.fontSize)}px "${safeFamily}", "DM Sans", sans-serif`;
}

function measureStringWithSpacing(
  ctx: CanvasRenderingContext2D,
  text: string,
  letterSpacing: number
): number {
  if (!text) return 0;
  let total = 0;
  const chars = Array.from(text);
  for (let i = 0; i < chars.length; i++) {
    total += ctx.measureText(chars[i]).width;
    if (i < chars.length - 1) total += letterSpacing;
  }
  return total;
}

function wrapParagraphByChars(paragraph: string, maxChars: number): string[] {
  const limit = Math.max(1, Math.floor(maxChars));
  if (!paragraph) return [''];
  const tokens = paragraph.split(/(\s+)/);
  const lines: string[] = [];
  let current = '';

  for (const token of tokens) {
    if (!token) continue;
    const candidate = current + token;
    if (
      current.trim().length > 0 &&
      Array.from(candidate.trimEnd()).length > limit
    ) {
      lines.push(current.trimEnd());
      current = token.trimStart();
    } else {
      current = candidate;
    }
  }
  if (current.length > 0 || lines.length === 0) {
    lines.push(current.trimEnd());
  }

  const finalLines: string[] = [];
  for (const line of lines) {
    const chars = Array.from(line);
    if (chars.length <= limit) {
      finalLines.push(line);
      continue;
    }
    for (let i = 0; i < chars.length; i += limit) {
      finalLines.push(chars.slice(i, i + limit).join(''));
    }
  }
  return finalLines;
}

function wrapHorizontalParagraph(
  ctx: CanvasRenderingContext2D,
  paragraph: string,
  maxWidth: number,
  letterSpacing: number
): string[] {
  if (!paragraph) return [''];
  const tokens = paragraph.split(/(\s+)/);
  const lines: string[] = [];
  let current = '';

  for (const token of tokens) {
    if (!token) continue;
    const candidate = current + token;
    if (
      current.trim().length > 0 &&
      measureStringWithSpacing(ctx, candidate.trimEnd(), letterSpacing) > maxWidth
    ) {
      lines.push(current.trimEnd());
      current = token.trimStart();
    } else {
      current = candidate;
    }
  }
  if (current.length > 0 || lines.length === 0) {
    lines.push(current.trimEnd());
  }

  const finalLines: string[] = [];
  for (const line of lines) {
    if (measureStringWithSpacing(ctx, line, letterSpacing) <= maxWidth || Array.from(line).length <= 1) {
      finalLines.push(line);
      continue;
    }
    let slice = '';
    for (const ch of Array.from(line)) {
      const test = slice + ch;
      if (slice.length > 0 && measureStringWithSpacing(ctx, test, letterSpacing) > maxWidth) {
        finalLines.push(slice);
        slice = ch;
      } else {
        slice = test;
      }
    }
    if (slice.length > 0) finalLines.push(slice);
  }
  return finalLines;
}

export function wrapCurvedTextLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  curve: CurvedTextConfig,
  extraCharSpacing: number,
  pathTotalLen: number
): string[] {
  const rawParagraphs = text.split('\n');
  if (!curve.wordWrap) {
    return rawParagraphs;
  }

  const out: string[] = [];
  if (curve.wrapBy === 'chars') {
    const limit = Math.max(1, curve.maxCharsPerLine ?? 18);
    for (const p of rawParagraphs) {
      out.push(...wrapParagraphByChars(p, limit));
    }
    return out;
  }

  const maxWidth =
    curve.maxWidth && curve.maxWidth > 0 ? curve.maxWidth : Math.max(24, pathTotalLen);
  for (const p of rawParagraphs) {
    out.push(...wrapHorizontalParagraph(ctx, p, maxWidth, extraCharSpacing));
  }
  return out;
}

function measureGlyphExtents(
  ctx: CanvasRenderingContext2D,
  char: string,
  fontSize: number
): {
  width: number;
  ascent: number;
  descent: number;
  leftExtent: number;
  rightExtent: number;
} {
  const m = ctx.measureText(char);
  const width = m.width;
  const ascent =
    typeof m.actualBoundingBoxAscent === 'number' && m.actualBoundingBoxAscent > 0
      ? m.actualBoundingBoxAscent
      : fontSize * 0.44;
  const descent =
    typeof m.actualBoundingBoxDescent === 'number' && m.actualBoundingBoxDescent > 0
      ? m.actualBoundingBoxDescent
      : fontSize * 0.44;
  const leftExtent =
    typeof m.actualBoundingBoxLeft === 'number' && m.actualBoundingBoxLeft > 0
      ? m.actualBoundingBoxLeft
      : width * 0.5;
  const rightExtent =
    typeof m.actualBoundingBoxRight === 'number' && m.actualBoundingBoxRight > 0
      ? m.actualBoundingBoxRight
      : width * 0.5;
  return { width, ascent, descent, leftExtent, rightExtent };
}

function computeTightTextBounds(
  glyphs: PlacedGlyph[],
  underlines: UnderlineSegment[],
  fallbackW: number,
  fallbackH: number
): TextBoundsRect {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const g of glyphs) {
    if (g.char.trim().length === 0) continue;
    const l = -g.leftExtent;
    const r = g.rightExtent;
    const t = -g.ascent;
    const b = g.descent;
    if (Math.abs(g.angle) < 1e-4) {
      minX = Math.min(minX, g.x + l);
      maxX = Math.max(maxX, g.x + r);
      minY = Math.min(minY, g.y + t);
      maxY = Math.max(maxY, g.y + b);
    } else {
      const cos = Math.cos(g.angle);
      const sin = Math.sin(g.angle);
      const corners = [
        [l, t],
        [r, t],
        [r, b],
        [l, b],
      ];
      for (const [cx, cy] of corners) {
        const wx = g.x + cx * cos - cy * sin;
        const wy = g.y + cx * sin + cy * cos;
        minX = Math.min(minX, wx);
        maxX = Math.max(maxX, wx);
        minY = Math.min(minY, wy);
        maxY = Math.max(maxY, wy);
      }
    }
  }

  for (const u of underlines) {
    const halfT = u.thickness * 0.5;
    minX = Math.min(minX, u.x1 - halfT, u.x2 - halfT);
    maxX = Math.max(maxX, u.x1 + halfT, u.x2 + halfT);
    minY = Math.min(minY, u.y1 - halfT, u.y2 - halfT);
    maxY = Math.max(maxY, u.y1 + halfT, u.y2 + halfT);
  }

  if (!Number.isFinite(minX)) {
    return { x: 0, y: 0, width: Math.max(2, fallbackW), height: Math.max(2, fallbackH) };
  }

  return {
    x: minX,
    y: minY,
    width: Math.max(2, maxX - minX),
    height: Math.max(2, maxY - minY),
  };
}

function normalizeAngleDelta(delta: number): number {
  let d = delta;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

const ROTATE_IN_VERTICAL = new Set([
  'ー', '—', '–', '-', '…', '〜', '~', '(', ')', '[', ']', '「', '」', '『', '』', '（', '）',
]);

export function layoutTextGlyphs(
  ctx: CanvasRenderingContext2D,
  layer: TextLayer,
  w: number,
  h: number
): BuiltGlyphLayout {
  ctx.font = buildFontString(layer);
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'center';

  const glyphs: PlacedGlyph[] = [];
  const underlines: UnderlineSegment[] = [];
  const letterSpacing = layer.letterSpacing ?? 0;
  const underlineThick = Math.max(1.5, layer.fontSize * 0.075);

  // 1. Multi-point Curved Bezier path text layout (with wrapping & parallel offset curves)
  if (layer.curvedText?.enabled) {
    const curve = normalizeCurvedText(layer.curvedText, w, h);
    const baseLut = buildMultiCurveLut(curve, 72);
    const extraStep = letterSpacing + curve.spacing;
    const lines = wrapCurvedTextLines(ctx, layer.text, curve, extraStep, baseLut.totalLen);
    const lineStep = Math.max(8, layer.fontSize * (curve.lineSpacing ?? layer.lineHeight ?? 1.2));
    const dirSign = curve.reverse ? -1 : 1;

    for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
      const lineStr = lines[lineIdx];
      const normalOffset =
        lines.length === 1
          ? 0
          : (lineIdx - (lines.length - 1) / 2) * lineStep * dirSign;
      const lineLut = buildOffsetCurveLut(baseLut, normalOffset);
      const totalLen = lineLut.totalLen;

      const chars = Array.from(lineStr);
      const charMetrics = chars.map((ch) => measureGlyphExtents(ctx, ch, layer.fontSize));
      const totalAdvance =
        charMetrics.reduce((sum, cm) => sum + cm.width, 0) +
        Math.max(0, chars.length - 1) * extraStep;

      let startS = 0;
      if (curve.align === 'center') {
        startS = (totalLen - totalAdvance) / 2;
      } else if (curve.align === 'right') {
        startS = totalLen - totalAdvance;
      }
      startS += (curve.offset / 100) * totalLen;

      let cursorS = startS;
      let prevAngle: number | null = null;
      for (let i = 0; i < chars.length; i++) {
        const cm = charMetrics[i];
        const midS = cursorS + cm.width / 2;
        const { point, angle } = sampleMultiCurveAtArcLength(lineLut, midS);

        // Inner-bend collision compensation when curvature turns sharply concave
        let bendComp = 0;
        if (prevAngle !== null) {
          const turn = normalizeAngleDelta(angle - prevAngle);
          // For upward glyph ascenders (y = -fontSize*0.5 in local coords), negative turn bends inward
          if (turn < -0.04) {
            bendComp = Math.min(layer.fontSize * 0.35, Math.abs(turn) * layer.fontSize * 0.32);
          }
        }
        const finalSample =
          bendComp > 0.25 ? sampleMultiCurveAtArcLength(lineLut, midS + bendComp) : { point, angle };
        if (bendComp > 0.25) {
          cursorS += bendComp;
        }
        prevAngle = finalSample.angle;

        glyphs.push({
          char: chars[i],
          x: finalSample.point.x,
          y: finalSample.point.y,
          angle: finalSample.angle,
          ...cm,
        });

        if (layer.underline && chars[i] !== ' ') {
          const normalX = -Math.sin(finalSample.angle);
          const normalY = Math.cos(finalSample.angle);
          const ux = finalSample.point.x + normalX * (layer.fontSize * 0.45);
          const uy = finalSample.point.y + normalY * (layer.fontSize * 0.45);
          const tx = Math.cos(finalSample.angle) * (cm.width * 0.55);
          const ty = Math.sin(finalSample.angle) * (cm.width * 0.55);
          underlines.push({
            x1: ux - tx,
            y1: uy - ty,
            x2: ux + tx,
            y2: uy + ty,
            thickness: underlineThick,
          });
        }
        cursorS += cm.width + extraStep;
      }
    }

    return {
      glyphs,
      underlines,
      textBounds: computeTightTextBounds(glyphs, underlines, w, h),
    };
  }

  // 2. Vertical Manga RTL Column layout
  if (layer.orientation === 'vertical') {
    const rawCols = layer.text.split('\n');
    const pad = resolveTextBoxPadding(w, h, layer);
    const colAdvanceX = Math.max(layer.fontSize * 1.1, layer.fontSize * layer.lineHeight);
    const charStepY = Math.max(
      layer.fontSize * 0.8,
      layer.fontSize + letterSpacing + (layer.lineHeight - 1) * layer.fontSize * 0.25
    );
    const maxColHeight = Math.max(charStepY, pad.innerHeight);

    const columns: string[][] = [];
    for (const raw of rawCols) {
      const chars = Array.from(raw);
      if (!layer.wordWrap || chars.length === 0) {
        columns.push(chars);
        continue;
      }
      let bucket: string[] = [];
      for (const ch of chars) {
        if ((bucket.length + 1) * charStepY > maxColHeight && bucket.length > 0) {
          columns.push(bucket);
          bucket = [ch];
        } else {
          bucket.push(ch);
        }
      }
      columns.push(bucket);
    }

    const totalColsWidth = columns.length * colAdvanceX;
    let startRightX = pad.innerRight - colAdvanceX / 2;
    if (layer.align === 'center') {
      startRightX = pad.innerLeft + (pad.innerWidth + totalColsWidth) / 2 - colAdvanceX / 2;
    } else if (layer.align === 'left') {
      startRightX = pad.innerLeft + totalColsWidth - colAdvanceX / 2;
    }

    columns.forEach((chars, colIdx) => {
      const cx = startRightX - colIdx * colAdvanceX;
      const colHeight = chars.length * charStepY;
      let startY = pad.innerTop + charStepY / 2;
      if (layer.align === 'center') {
        startY = Math.max(
          pad.innerTop + charStepY / 2,
          pad.innerTop + (pad.innerHeight - colHeight) / 2 + charStepY / 2
        );
      } else if (layer.align === 'right') {
        startY = Math.max(
          pad.innerTop + charStepY / 2,
          pad.innerBottom - colHeight + charStepY / 2
        );
      }

      chars.forEach((ch, rowIdx) => {
        const cy = startY + rowIdx * charStepY;
        const angle = ROTATE_IN_VERTICAL.has(ch) ? Math.PI / 2 : 0;
        const cm = measureGlyphExtents(ctx, ch, layer.fontSize);
        glyphs.push({
          char: ch,
          x: cx,
          y: cy,
          angle,
          ...cm,
        });
      });

      if (layer.underline && chars.some((c) => c.trim().length > 0)) {
        underlines.push({
          x1: cx + layer.fontSize * 0.45,
          y1: startY - charStepY * 0.45,
          x2: cx + layer.fontSize * 0.45,
          y2: startY + (chars.length - 0.55) * charStepY,
          thickness: underlineThick,
        });
      }
    });

    return {
      glyphs,
      underlines,
      textBounds: computeTightTextBounds(glyphs, underlines, w, h),
    };
  }

  // 3. Standard Horizontal Layout
  const pad = resolveTextBoxPadding(w, h, layer);
  const maxWidth = Math.max(12, pad.innerWidth);
  const rawParagraphs = layer.text.split('\n');
  const lines: string[] = [];
  for (const p of rawParagraphs) {
    if (layer.wordWrap) {
      lines.push(...wrapHorizontalParagraph(ctx, p, maxWidth, letterSpacing));
    } else {
      lines.push(p);
    }
  }

  const lineAdvance = Math.max(8, layer.fontSize * layer.lineHeight);
  const totalHeight = lines.length * lineAdvance;
  const startY = Math.max(
    pad.innerTop + lineAdvance / 2,
    pad.innerTop + (pad.innerHeight - totalHeight) / 2 + lineAdvance / 2
  );

  lines.forEach((line, lineIdx) => {
    const cy = startY + lineIdx * lineAdvance;
    const lineW = measureStringWithSpacing(ctx, line, letterSpacing);

    let startX = pad.innerLeft;
    if (layer.align === 'center') {
      startX = pad.innerLeft + (pad.innerWidth - lineW) / 2;
    } else if (layer.align === 'right') {
      startX = pad.innerRight - lineW;
    }

    let cursorX = startX;
    const chars = Array.from(line);
    for (let i = 0; i < chars.length; i++) {
      const ch = chars[i];
      const cm = measureGlyphExtents(ctx, ch, layer.fontSize);
      glyphs.push({
        char: ch,
        x: cursorX + cm.width / 2,
        y: cy,
        angle: 0,
        ...cm,
      });
      cursorX += cm.width + letterSpacing;
    }

    if (layer.underline && line.trim().length > 0 && lineW > 0) {
      const uy = cy + layer.fontSize * 0.44;
      underlines.push({
        x1: startX,
        y1: uy,
        x2: startX + lineW,
        y2: uy,
        thickness: underlineThick,
      });
    }
  });

  return {
    glyphs,
    underlines,
    textBounds: computeTightTextBounds(glyphs, underlines, w, h),
  };
}

/**
 * Fills the entire target region using the gradient mapped strictly to `textBounds`
 * (used with `'source-in'` compositing on a white glyph mask so gradients never shift per glyph
 * or fragment on elliptical radial gradients).
 */
export function fillGradientAcrossTextBounds(
  ctx: CanvasRenderingContext2D,
  rawGradient: GradientConfig,
  textBounds: TextBoundsRect,
  canvasLogicalW: number,
  canvasLogicalH: number,
  alphaMul = 1
): void {
  const gradient = normalizeGradient(rawGradient);
  const stops: GradientStop[] = [...gradient.stops].sort((a, b) => a.offset - b.offset);

  const addStops = (cg: CanvasGradient) => {
    if (stops.length === 0) {
      cg.addColorStop(0, '#FFFFFF');
      cg.addColorStop(1, '#111827');
    } else {
      for (const stop of stops) {
        cg.addColorStop(Math.max(0, Math.min(1, stop.offset)), hexToRgba(stop.color, stop.opacity));
      }
    }
  };

  const tbX = textBounds.x;
  const tbY = textBounds.y;
  const tbW = Math.max(2, textBounds.width);
  const tbH = Math.max(2, textBounds.height);

  ctx.save();
  ctx.globalAlpha = Math.max(0, Math.min(1, gradient.opacity * alphaMul));

  if (gradient.type === 'radial') {
    const cx = tbX + (gradient.center?.x ?? 0.5) * tbW;
    const cy = tbY + (gradient.center?.y ?? 0.5) * tbH;
    const rx = Math.max(0.5, (gradient.radiusX ?? gradient.radius ?? 0.5) * tbW);
    const ry = Math.max(0.5, (gradient.radiusY ?? gradient.radius ?? 0.5) * tbH);

    // Transform coordinate frame so unit circle r=1 maps to the exact ellipse (rx, ry) at (cx, cy)
    ctx.translate(cx, cy);
    ctx.scale(rx, ry);
    const cg = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    addStops(cg);
    ctx.fillStyle = cg;
    ctx.fillRect(
      -cx / rx - 2,
      -cy / ry - 2,
      canvasLogicalW / rx + 4,
      canvasLogicalH / ry + 4
    );
    ctx.restore();
    return;
  }

  const sp = gradient.startPoint ?? computePointsFromAngle(gradient.angle).startPoint;
  const ep = gradient.endPoint ?? computePointsFromAngle(gradient.angle).endPoint;
  const x0 = tbX + sp.x * tbW;
  const y0 = tbY + sp.y * tbH;
  const x1 = tbX + ep.x * tbW;
  const y1 = tbY + ep.y * tbH;
  const len = Math.hypot(x1 - x0, y1 - y0);
  const cg = ctx.createLinearGradient(
    x0,
    y0,
    len < 0.5 ? x0 + 1 : x1,
    len < 0.5 ? y0 : y1
  );
  addStops(cg);
  ctx.fillStyle = cg;
  ctx.fillRect(0, 0, canvasLogicalW, canvasLogicalH);
  ctx.restore();
}

function buildProceduralPatternCanvas(rawPattern: PatternConfig): HTMLCanvasElement {
  const pattern = normalizePattern(rawPattern);
  const tile = document.createElement('canvas');
  const size = 32;
  tile.width = size;
  tile.height = size;
  const ctx = tile.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);

  const bgOpacity = pattern.backgroundOpacity ?? 1;
  const fgOpacity = pattern.foregroundOpacity ?? 1;
  if (bgOpacity > 0.001) {
    ctx.fillStyle = hexToRgba(pattern.backgroundColor || '#FFFFFF', bgOpacity);
    ctx.fillRect(0, 0, size, size);
  }

  let fgBrush: string | CanvasGradient = hexToRgba(pattern.foregroundColor || '#111827', fgOpacity);
  if (pattern.useAccentColor && pattern.accentColor) {
    const grad = ctx.createLinearGradient(0, 0, size, size);
    const stopPos = Math.max(0.05, Math.min(0.95, pattern.accentStop ?? 0.5));
    grad.addColorStop(0, hexToRgba(pattern.foregroundColor || '#111827', fgOpacity));
    grad.addColorStop(stopPos, hexToRgba(pattern.accentColor, pattern.accentOpacity ?? 0.85));
    grad.addColorStop(1, hexToRgba(pattern.foregroundColor || '#111827', fgOpacity));
    fgBrush = grad;
  }

  ctx.fillStyle = fgBrush;
  ctx.strokeStyle = fgBrush;

  if (pattern.presetId === 'halftone') {
    const step = 8;
    for (let y = 0; y < size; y += step) {
      for (let x = 0; x < size; x += step) {
        const offsetX = ((y / step) % 2) * (step / 2);
        ctx.beginPath();
        ctx.arc((x + offsetX) % size, y + step / 2, 2.3, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  } else if (pattern.presetId === 'stripes') {
    ctx.lineWidth = 4;
    for (let i = -size; i <= size * 2; i += 10) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i + size, size);
      ctx.stroke();
    }
  } else if (pattern.presetId === 'dots') {
    for (let y = 8; y < size; y += 16) {
      for (let x = 8; x < size; x += 16) {
        ctx.beginPath();
        ctx.arc(x, y, 4, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  } else if (pattern.presetId === 'grid') {
    ctx.lineWidth = 1.5;
    for (let i = 0; i < size; i += 8) {
      ctx.beginPath();
      ctx.moveTo(i + 0.5, 0);
      ctx.lineTo(i + 0.5, size);
      ctx.moveTo(0, i + 0.5);
      ctx.lineTo(size, i + 0.5);
      ctx.stroke();
    }
  } else {
    ctx.lineWidth = 1.5;
    for (let i = -size; i <= size * 2; i += 8) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i + size, size);
      ctx.moveTo(i + size, 0);
      ctx.lineTo(i, size);
      ctx.stroke();
    }
  }

  return tile;
}

function drawGlyphOps(
  ctx: CanvasRenderingContext2D,
  layout: BuiltGlyphLayout,
  mode: 'fill' | 'stroke',
  fontStr: string
): void {
  ctx.font = fontStr;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'center';

  for (const glyph of layout.glyphs) {
    ctx.save();
    ctx.translate(glyph.x, glyph.y);
    if (glyph.angle !== 0) {
      ctx.rotate(glyph.angle);
    }
    if (mode === 'stroke') {
      ctx.strokeText(glyph.char, 0, 0);
    } else {
      ctx.fillText(glyph.char, 0, 0);
    }
    ctx.restore();
  }

  for (const seg of layout.underlines) {
    ctx.save();
    if (mode === 'stroke') {
      ctx.lineWidth = ctx.lineWidth + seg.thickness;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(seg.x1, seg.y1);
      ctx.lineTo(seg.x2, seg.y2);
      ctx.stroke();
    } else {
      const len = Math.hypot(seg.x2 - seg.x1, seg.y2 - seg.y1);
      const ang = Math.atan2(seg.y2 - seg.y1, seg.x2 - seg.x1);
      ctx.translate(seg.x1, seg.y1);
      ctx.rotate(ang);
      ctx.fillRect(0, -seg.thickness / 2, len, seg.thickness);
    }
    ctx.restore();
  }
}

export interface CachedTextLayoutResult {
  fontStr: string;
  paddedLayout: BuiltGlyphLayout;
  padding: number;
  logicalWidth: number;
  logicalHeight: number;
  totalWidth: number;
  totalHeight: number;
  renderScale: number;
  fillMaskCanvas: HTMLCanvasElement;
  textBounds: TextBoundsRect;
  reusedCanvas: boolean;
}

function ensureSizedCanvas(
  existing: HTMLCanvasElement | undefined,
  pixelW: number,
  pixelH: number
): { canvas: HTMLCanvasElement; reused: boolean } {
  const targetW = Math.max(1, Math.round(pixelW));
  const targetH = Math.max(1, Math.round(pixelH));
  if (existing) {
    const reused = existing.width === targetW && existing.height === targetH;
    if (!reused) {
      existing.width = targetW;
      existing.height = targetH;
    }
    return { canvas: existing, reused };
  }
  const c = document.createElement('canvas');
  c.width = targetW;
  c.height = targetH;
  return { canvas: c, reused: false };
}

/**
 * Renders the white (#FFFFFF) glyph fill mask + exact `textBounds` onto a reusable canvas.
 * Re-run ONLY when text geometry/typography changes (not color, gradient, or outline color/opacity).
 */
export function renderTextFillMaskToCanvas(
  rawLayer: TextLayer,
  existingCanvas?: HTMLCanvasElement
): CachedTextLayoutResult {
  const layer = normalizeTextLayer(rawLayer);
  const w = Math.max(16, Math.round(layer.width));
  const h = Math.max(16, Math.round(layer.height));
  const padding = computeTextLayerPadding(layer);
  const totalW = w + padding * 2;
  const totalH = h + padding * 2;

  const maxDim = Math.max(totalW, totalH);
  const renderScale = maxDim * 2 <= 4096 ? 2 : maxDim <= 4096 ? 1 : 4096 / maxDim;

  const { canvas, reused } = ensureSizedCanvas(
    existingCanvas,
    totalW * renderScale,
    totalH * renderScale
  );
  const ctx = canvas.getContext('2d')!;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.scale(renderScale, renderScale);

  const fontStr = buildFontString(layer);
  const layout = layoutTextGlyphs(ctx, layer, w, h);

  const paddedLayout: BuiltGlyphLayout = {
    glyphs: layout.glyphs.map((g) => ({ ...g, x: g.x + padding, y: g.y + padding })),
    underlines: layout.underlines.map((u) => ({
      ...u,
      x1: u.x1 + padding,
      y1: u.y1 + padding,
      x2: u.x2 + padding,
      y2: u.y2 + padding,
    })),
    textBounds: {
      x: layout.textBounds.x + padding,
      y: layout.textBounds.y + padding,
      width: layout.textBounds.width,
      height: layout.textBounds.height,
    },
  };

  ctx.fillStyle = '#FFFFFF';
  drawGlyphOps(ctx, paddedLayout, 'fill', fontStr);

  return {
    fontStr,
    paddedLayout,
    padding,
    logicalWidth: w,
    logicalHeight: h,
    totalWidth: totalW,
    totalHeight: totalH,
    renderScale,
    fillMaskCanvas: canvas,
    textBounds: paddedLayout.textBounds,
    reusedCanvas: reused,
  };
}

/**
 * Renders a white (#FFFFFF) stroke mask for a single outline onto a reusable canvas.
 * Inside outlines are clipped against `layoutResult.fillMaskCanvas`.
 * Re-run ONLY when layout or outline thickness/position/blur changes (NOT outline color/opacity/gradient).
 */
export function renderOutlineMaskToCanvas(
  outline: TextOutline,
  layoutResult: CachedTextLayoutResult,
  existingCanvas?: HTMLCanvasElement
): { canvas: HTMLCanvasElement; reused: boolean } {
  const { canvas, reused } = ensureSizedCanvas(
    existingCanvas,
    layoutResult.fillMaskCanvas.width,
    layoutResult.fillMaskCanvas.height
  );
  const ctx = canvas.getContext('2d')!;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.scale(layoutResult.renderScale, layoutResult.renderScale);

  const lineWidth =
    outline.position === 'center' ? outline.thickness : outline.thickness * 2;

  ctx.save();
  ctx.lineWidth = Math.max(0.5, lineWidth);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.miterLimit = 2;
  if (outline.blur > 0) {
    ctx.filter = `blur(${outline.blur}px)`;
  }
  ctx.strokeStyle = '#FFFFFF';
  drawGlyphOps(ctx, layoutResult.paddedLayout, 'stroke', layoutResult.fontStr);
  ctx.restore();

  if (outline.position === 'inside') {
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = 'destination-in';
    ctx.drawImage(layoutResult.fillMaskCanvas, 0, 0);
    ctx.restore();
  }

  return { canvas, reused };
}

/**
 * Renders a pattern-filled glyph layer into a reusable canvas using the cached white fill mask.
 */
export function renderPatternFillToCanvas(
  rawLayer: TextLayer,
  layoutResult: CachedTextLayoutResult,
  assetManager?: AssetManager,
  existingCanvas?: HTMLCanvasElement
): { canvas: HTMLCanvasElement; reused: boolean } {
  const layer = normalizeTextLayer(rawLayer);
  const patCfg = normalizePattern(layer.pattern);
  const { canvas, reused } = ensureSizedCanvas(
    existingCanvas,
    layoutResult.fillMaskCanvas.width,
    layoutResult.fillMaskCanvas.height
  );
  const ctx = canvas.getContext('2d')!;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  let sourceImg: CanvasImageSource | null = null;
  if (patCfg.sourceType === 'asset' && patCfg.assetId && assetManager) {
    sourceImg = assetManager.getCached(patCfg.assetId)?.image ?? null;
  } else if (patCfg.sourceType === 'preset') {
    sourceImg = buildProceduralPatternCanvas(patCfg);
  }

  if (sourceImg) {
    ctx.drawImage(layoutResult.fillMaskCanvas, 0, 0);
    ctx.save();
    ctx.scale(layoutResult.renderScale, layoutResult.renderScale);
    ctx.globalCompositeOperation = 'source-in';
    ctx.globalAlpha = Math.max(0, Math.min(1, patCfg.opacity));
    const canvasPat = ctx.createPattern(sourceImg, 'repeat');
    if (canvasPat) {
      if (typeof DOMMatrix !== 'undefined' && typeof canvasPat.setTransform === 'function') {
        const matrix = new DOMMatrix()
          .translate(layoutResult.padding + patCfg.offsetX, layoutResult.padding + patCfg.offsetY)
          .rotate(patCfg.rotation)
          .scale(Math.max(0.1, patCfg.scale));
        canvasPat.setTransform(matrix);
      }
      ctx.fillStyle = canvasPat;
      ctx.fillRect(0, 0, layoutResult.totalWidth, layoutResult.totalHeight);
    }
    ctx.restore();
  } else {
    ctx.drawImage(layoutResult.fillMaskCanvas, 0, 0);
    ctx.save();
    ctx.globalCompositeOperation = 'source-in';
    ctx.fillStyle = layer.color || '#111827';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.restore();
  }

  return { canvas, reused };
}

function applyOutlineToContext(
  ctx: CanvasRenderingContext2D,
  outline: TextOutline,
  layout: BuiltGlyphLayout,
  fontStr: string,
  lineWidth: number,
  totalW: number,
  totalH: number,
  renderScale: number,
  textBounds: TextBoundsRect
): void {
  if (outline.fillMode === 'gradient' && outline.gradient) {
    // Render white stroke onto isolated canvas first, then composite gradient across textBounds
    const temp = document.createElement('canvas');
    temp.width = Math.max(1, Math.round(totalW * renderScale));
    temp.height = Math.max(1, Math.round(totalH * renderScale));
    const tCtx = temp.getContext('2d')!;
    tCtx.scale(renderScale, renderScale);
    tCtx.lineWidth = Math.max(0.5, lineWidth);
    tCtx.lineJoin = 'round';
    tCtx.lineCap = 'round';
    tCtx.miterLimit = 2;
    if (outline.blur > 0) {
      tCtx.filter = `blur(${outline.blur}px)`;
    }
    tCtx.strokeStyle = '#FFFFFF';
    drawGlyphOps(tCtx, layout, 'stroke', fontStr);

    tCtx.save();
    tCtx.globalCompositeOperation = 'source-in';
    fillGradientAcrossTextBounds(tCtx, outline.gradient, textBounds, totalW, totalH, 1);
    tCtx.restore();

    ctx.save();
    ctx.globalAlpha = Math.max(0, Math.min(1, outline.opacity));
    ctx.drawImage(temp, 0, 0, totalW, totalH);
    ctx.restore();
    return;
  }

  ctx.save();
  ctx.globalAlpha = Math.max(0, Math.min(1, outline.opacity));
  ctx.lineWidth = Math.max(0.5, lineWidth);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.miterLimit = 2;
  if (outline.blur > 0) {
    ctx.filter = `blur(${outline.blur}px)`;
  }
  ctx.strokeStyle = outline.color || '#FFFFFF';
  drawGlyphOps(ctx, layout, 'stroke', fontStr);
  ctx.restore();
}

export interface RenderedTextBitmap {
  canvas: HTMLCanvasElement;
  padding: number;
  logicalWidth: number;
  logicalHeight: number;
  textBounds: TextBoundsRect;
}

/**
 * Full single-canvas composited text renderer (used for PerspectiveQuad mode & CPU snapshot parity).
 */
export function renderTextLayerToCanvas(
  rawLayer: TextLayer,
  assetManager?: AssetManager,
  existingCanvas?: HTMLCanvasElement
): RenderedTextBitmap {
  const layer = normalizeTextLayer(rawLayer);
  const w = Math.max(16, Math.round(layer.width));
  const h = Math.max(16, Math.round(layer.height));
  const padding = computeTextLayerPadding(layer);
  const totalW = w + padding * 2;
  const totalH = h + padding * 2;

  const maxDim = Math.max(totalW, totalH);
  const renderScale = maxDim * 2 <= 4096 ? 2 : maxDim <= 4096 ? 1 : 4096 / maxDim;

  const { canvas: mainCanvas } = ensureSizedCanvas(
    existingCanvas,
    totalW * renderScale,
    totalH * renderScale
  );

  const mainCtx = mainCanvas.getContext('2d')!;
  mainCtx.setTransform(1, 0, 0, 1, 0, 0);
  mainCtx.clearRect(0, 0, mainCanvas.width, mainCanvas.height);
  mainCtx.scale(renderScale, renderScale);

  const fontStr = buildFontString(layer);
  const layout = layoutTextGlyphs(mainCtx, layer, w, h);

  const paddedLayout: BuiltGlyphLayout = {
    glyphs: layout.glyphs.map((g) => ({ ...g, x: g.x + padding, y: g.y + padding })),
    underlines: layout.underlines.map((u) => ({
      ...u,
      x1: u.x1 + padding,
      y1: u.y1 + padding,
      x2: u.x2 + padding,
      y2: u.y2 + padding,
    })),
    textBounds: {
      x: layout.textBounds.x + padding,
      y: layout.textBounds.y + padding,
      width: layout.textBounds.width,
      height: layout.textBounds.height,
    },
  };

  const enabledOutlines = (layer.outlines ?? []).filter((o) => o.enabled && o.thickness > 0);
  const outsideOutlines = enabledOutlines.filter((o) => o.position === 'outside').reverse();
  const insideOutlines = enabledOutlines.filter((o) => o.position === 'inside');
  const centerOutlines = enabledOutlines.filter((o) => o.position === 'center');

  // Step 1: Outside outlines
  for (const outline of outsideOutlines) {
    applyOutlineToContext(
      mainCtx,
      outline,
      paddedLayout,
      fontStr,
      outline.thickness * 2,
      totalW,
      totalH,
      renderScale,
      paddedLayout.textBounds
    );
  }

  // Step 2: Isolated fill + inside outlines
  const fillCanvas = document.createElement('canvas');
  fillCanvas.width = mainCanvas.width;
  fillCanvas.height = mainCanvas.height;
  const fillCtx = fillCanvas.getContext('2d')!;
  fillCtx.scale(renderScale, renderScale);

  const fillMode = layer.fillMode ?? 'solid';
  if (fillMode === 'gradient' && layer.gradient) {
    // Draw clean white glyph silhouette first, then composite gradient once across textBounds
    fillCtx.fillStyle = '#FFFFFF';
    drawGlyphOps(fillCtx, paddedLayout, 'fill', fontStr);
    fillCtx.save();
    fillCtx.globalCompositeOperation = 'source-in';
    fillGradientAcrossTextBounds(
      fillCtx,
      layer.gradient,
      paddedLayout.textBounds,
      totalW,
      totalH,
      1
    );
    fillCtx.restore();
  } else if (fillMode === 'pattern' && layer.pattern) {
    const patCfg = normalizePattern(layer.pattern);
    let sourceImg: CanvasImageSource | null = null;
    if (patCfg.sourceType === 'asset' && patCfg.assetId && assetManager) {
      sourceImg = assetManager.getCached(patCfg.assetId)?.image ?? null;
    } else if (patCfg.sourceType === 'preset') {
      sourceImg = buildProceduralPatternCanvas(patCfg);
    }

    if (sourceImg) {
      fillCtx.fillStyle = '#FFFFFF';
      drawGlyphOps(fillCtx, paddedLayout, 'fill', fontStr);

      fillCtx.save();
      fillCtx.globalCompositeOperation = 'source-in';
      fillCtx.globalAlpha = Math.max(0, Math.min(1, patCfg.opacity));
      const canvasPat = fillCtx.createPattern(sourceImg, 'repeat');
      if (canvasPat) {
        if (typeof DOMMatrix !== 'undefined' && typeof canvasPat.setTransform === 'function') {
          const matrix = new DOMMatrix()
            .translate(padding + patCfg.offsetX, padding + patCfg.offsetY)
            .rotate(patCfg.rotation)
            .scale(Math.max(0.1, patCfg.scale));
          canvasPat.setTransform(matrix);
        }
        fillCtx.fillStyle = canvasPat;
        fillCtx.fillRect(0, 0, totalW, totalH);
      }
      fillCtx.restore();
    } else {
      fillCtx.fillStyle = layer.color || '#111827';
      drawGlyphOps(fillCtx, paddedLayout, 'fill', fontStr);
    }
  } else {
    fillCtx.fillStyle = layer.color || '#111827';
    drawGlyphOps(fillCtx, paddedLayout, 'fill', fontStr);
  }

  // Step 3: Inside outlines
  if (insideOutlines.length > 0) {
    fillCtx.save();
    fillCtx.globalCompositeOperation = 'source-atop';
    for (const outline of insideOutlines) {
      applyOutlineToContext(
        fillCtx,
        outline,
        paddedLayout,
        fontStr,
        outline.thickness * 2,
        totalW,
        totalH,
        renderScale,
        paddedLayout.textBounds
      );
    }
    fillCtx.restore();
  }

  mainCtx.drawImage(fillCanvas, 0, 0, totalW, totalH);

  // Step 4: Center outlines
  for (const outline of centerOutlines) {
    applyOutlineToContext(
      mainCtx,
      outline,
      paddedLayout,
      fontStr,
      outline.thickness,
      totalW,
      totalH,
      renderScale,
      paddedLayout.textBounds
    );
  }

  return {
    canvas: mainCanvas,
    padding,
    logicalWidth: w,
    logicalHeight: h,
    textBounds: paddedLayout.textBounds,
  };
}
