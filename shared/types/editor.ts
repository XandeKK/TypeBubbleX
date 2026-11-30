import type {
  OcrOrientationMode,
  TextAttributionType,
  TextRegionClass,
} from '../constants/domain.ts';

export type EditorLayerType = 'image' | 'text' | 'effect' | 'mask' | 'group';

export type EditorToolId =
  | 'select'
  | 'pan'
  | 'text'
  | 'brush'
  | 'perspective'
  | 'curve'
  | 'guide'
  | 'zoom';

export type BlendModeType = 'normal' | 'multiply' | 'screen' | 'overlay';

export type EffectType =
  | 'brightness'
  | 'contrast'
  | 'saturation'
  | 'blur'
  | 'motion_blur'
  | 'grayscale'
  | 'invert';

export type MaskShapeType = 'rect' | 'ellipse' | 'brush';

export type TextFillMode = 'solid' | 'gradient' | 'pattern';

export type TextOrientation = 'horizontal' | 'vertical';

export interface EditorPoint2D {
  x: number;
  y: number;
}

export interface GradientStop {
  id: string;
  offset: number; // 0..1
  color: string;
  opacity: number; // 0..1
}

export interface GradientConfig {
  type: 'linear' | 'radial';
  angle: number; // degrees
  opacity: number; // 0..1
  stops: GradientStop[];
  presetId?: string;
  /** Normalized 0..1 linear start & end handles */
  startPoint?: EditorPoint2D;
  endPoint?: EditorPoint2D;
  /** Normalized 0..1 radial center and elliptical radii */
  center?: EditorPoint2D;
  radius?: number;
  radiusX?: number;
  radiusY?: number;
}

export interface CustomGradientPreset {
  id: string;
  label: string;
  config: Omit<GradientConfig, 'presetId'>;
}

export type PatternPresetId = 'halftone' | 'stripes' | 'dots' | 'grid' | 'crosshatch';

export interface PatternConfig {
  sourceType: 'asset' | 'preset';
  assetId?: string;
  presetId: PatternPresetId;
  scale: number; // 0.1..5
  offsetX: number;
  offsetY: number;
  rotation: number; // degrees
  opacity: number; // 0..1
  foregroundColor: string;
  foregroundOpacity?: number; // 0..1
  backgroundColor: string;
  backgroundOpacity?: number; // 0..1
  useAccentColor?: boolean;
  accentColor?: string;
  accentOpacity?: number; // 0..1
  accentStop?: number; // 0..1
}

export interface TextOutline {
  id: string;
  enabled: boolean;
  color: string;
  thickness: number;
  position: 'outside' | 'center' | 'inside';
  opacity: number; // 0..1
  blur: number; // px
  fillMode: 'solid' | 'gradient';
  gradient?: GradientConfig;
}

export interface MotionBlurConfig {
  enabled: boolean;
  intensity: number; // 0..100
  direction: 'forward' | 'bidirectional' | 'backward';
  angle: number; // degrees
  distance: number; // px
  horizontalBlur: number; // 0..120 px
  verticalBlur: number; // 0..120 px
}

export interface PerspectiveConfig {
  enabled: boolean;
  /** Offset deltas relative to base [TL, TR, BR, BL] corners in local layer coords */
  corners: [EditorPoint2D, EditorPoint2D, EditorPoint2D, EditorPoint2D];
  tiltX: number;
  tiltY: number;
  rotation: number;
  showHandles?: boolean;
  showQuadOutline?: boolean;
}

export interface CurvePathNode {
  id: string;
  anchor: EditorPoint2D;
  handleIn: EditorPoint2D;
  handleOut: EditorPoint2D;
  pointType: 'smooth' | 'corner';
}

export interface CurvedTextConfig {
  enabled: boolean;
  /** Legacy 4-point single cubic Bezier [P0, P1, P2, P3] in local layer coords */
  points?: [EditorPoint2D, EditorPoint2D, EditorPoint2D, EditorPoint2D];
  /** Multi-point cubic Bezier path nodes in local layer coords */
  nodes?: CurvePathNode[];
  spacing: number; // px extra glyph advance
  align: 'left' | 'center' | 'right';
  reverse: boolean;
  offset: number; // -100..100 % along curve
  wordWrap?: boolean;
  wrapBy?: 'width' | 'chars';
  maxWidth?: number; // px (0 = auto-fit to path arc length)
  maxCharsPerLine?: number;
  lineSpacing?: number; // line height multiplier along curve normal
}

export interface MaskBrushStroke {
  id: string;
  tool: 'brush' | 'eraser';
  points: EditorPoint2D[];
  size: number;
  hardness: number; // 0..1
  opacity: number; // 0..1
}

export interface LayerMaskStroke {
  id: string;
  /** Normalized 0..1 coordinates inside owner layer local bounds */
  points: EditorPoint2D[];
  /** Brush diameter in owner reference pixels */
  size: number;
  hardness: number; // 0..1
  /** Direct target visibility in [0, 1]: 0 = hidden, 0.25 = 25% visible, 1 = completely visible */
  opacity: number;
  /** Owner width & height when stroke was painted so scaling/resizing preserves proportions */
  refWidth?: number;
  refHeight?: number;
}

export interface ElementMaskData {
  enabled: boolean;
  shape: MaskShapeType;
  baseFill: 'white' | 'black';
  inverted: boolean;
  cornerRadius: number;
  previewOverlay: boolean;
  bounds?: { x: number; y: number; width: number; height: number };
  strokes: LayerMaskStroke[];
}

export interface BaseLayer {
  id: string;
  name: string;
  type: EditorLayerType;
  parentId: string | null;
  order: number;
  visible: boolean;
  locked: boolean;
  opacity: number;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number; // degrees
  scaleX: number;
  scaleY: number;
  blendMode: BlendModeType;
  mask?: ElementMaskData;
}

export interface ImageLayer extends BaseLayer {
  type: 'image';
  assetId: string;
  fileName: string;
  naturalWidth: number;
  naturalHeight: number;
  tint: string;
  flipX: boolean;
  flipY: boolean;
  motionBlur?: MotionBlurConfig;
  perspective?: PerspectiveConfig;
}

export interface TextLayerRegionMetadata {
  regionId: string;
  readingOrder: number;
  regionClass: TextRegionClass;
  correctedSourceText: string;
  ocrRawText: string;
  ocrReconstructedText?: string;
  orientationMode?: OcrOrientationMode;
  rotation?: number;
  attributionType: TextAttributionType;
  speakerCharacterId: string | null;
  speakerLabel: string;
  importedTranslationSnapshot: string;
  importedAt: string;
}

export type TextFontWeight = '100' | '200' | '300' | '400' | '500' | '600' | '700' | '800' | '900';

export interface TextLayer extends BaseLayer {
  type: 'text';
  text: string;
  fontFamily: string;
  /** Optional explicit font variant entity ID when user picks a specific weight/style variant */
  fontVariantId?: string;
  /** Optional stored human-readable font name/alias so missing font warnings remain clear even after deletion */
  fontDisplayName?: string;
  fontSize: number;
  fontWeight: TextFontWeight;
  italic?: boolean;
  underline?: boolean;
  color: string;
  align: 'left' | 'center' | 'right';
  lineHeight: number;
  letterSpacing?: number;
  /** Independent internal text box paddings (px) */
  paddingTop?: number;
  paddingBottom?: number;
  paddingLeft?: number;
  paddingRight?: number;
  /** Legacy shared horizontal/vertical paddings kept for backwards-compatible document loading */
  paddingX?: number;
  paddingY?: number;
  wordWrap: boolean;
  orientation?: TextOrientation;
  fillMode?: TextFillMode;
  gradient?: GradientConfig;
  pattern?: PatternConfig;
  outlines?: TextOutline[];
  motionBlur?: MotionBlurConfig;
  perspective?: PerspectiveConfig;
  curvedText?: CurvedTextConfig;
  regionMetadata?: TextLayerRegionMetadata;
}

export interface EffectLayer extends BaseLayer {
  type: 'effect';
  effectType: EffectType;
  intensity: number; // -100..100 for adjustments, 0..30 for blur, 0..100 for grayscale/invert/motion_blur
  angle?: number;
  distance?: number;
  direction?: 'forward' | 'bidirectional' | 'backward';
  horizontalBlur?: number;
  verticalBlur?: number;
}

export interface MaskLayer extends BaseLayer {
  type: 'mask';
  shape: MaskShapeType;
  inverted: boolean;
  cornerRadius: number;
  targetLayerIds: string[];
  baseFill?: 'white' | 'black';
  strokes?: MaskBrushStroke[];
  previewOverlay?: boolean;
}

export interface GroupLayer extends BaseLayer {
  type: 'group';
  expanded: boolean;
  padding?: number;
  motionBlur?: MotionBlurConfig;
}

export type EditorLayer = ImageLayer | TextLayer | EffectLayer | MaskLayer | GroupLayer;

export interface EditorGuide {
  id: string;
  orientation: 'horizontal' | 'vertical';
  position: number;
}

export interface EditorGridSettings {
  enabled: boolean;
  size: number;
  snap: boolean;
}

export interface EditorViewportSettings {
  showRulers: boolean;
  showGuides: boolean;
  snapToGuides: boolean;
  backgroundColor: string;
}

export interface EditorMaskBrushSettings {
  size: number;
  opacity: number; // 0..1
}

export type PageBackgroundVersion = 'original' | 'clean';

export interface EditorPageBackground {
  activeVersion: PageBackgroundVersion;
  originalAssetId: string | null;
  originalFileName?: string | null;
  originalWidth?: number | null;
  originalHeight?: number | null;
  cleanAssetId: string | null;
  cleanVersionId?: string | null;
  cleanJobId?: string | null;
  cleanFileName?: string | null;
  cleanWidth?: number | null;
  cleanHeight?: number | null;
}

export interface EditorDocumentData {
  version: number;
  width: number;
  height: number;
  pageBackground?: EditorPageBackground;
  layers: EditorLayer[];
  guides: EditorGuide[];
  grid: EditorGridSettings;
  viewport: EditorViewportSettings;
  maskBrush?: EditorMaskBrushSettings;
}

export interface EditorDocumentEntity {
  id: string;
  project_id: string;
  chapter_id: string;
  page_id: string;
  width: number;
  height: number;
  document_json: string;
  version: number;
  created_at: string;
  updated_at: string;
}

export interface EditorDocumentRecord {
  id: string;
  project_id: string;
  chapter_id: string;
  page_id: string;
  version: number;
  document: EditorDocumentData;
  created_at: string;
  updated_at: string;
}

export interface SaveEditorDocumentInput {
  document: EditorDocumentData;
}

export interface SetEditorPageBackgroundInput {
  activeVersion: PageBackgroundVersion;
}
