export const DEFAULT_TEXT_PADDING = 0;
export const DEFAULT_TEXT_PADDING_TOP = 0;
export const DEFAULT_TEXT_PADDING_BOTTOM = 0;
export const DEFAULT_TEXT_PADDING_LEFT = 0;
export const DEFAULT_TEXT_PADDING_RIGHT = 0;
export const MAX_TEXT_PADDING = 200;
export const MIN_INNER_TEXT_WIDTH = 16;
export const MIN_INNER_TEXT_HEIGHT = 16;

export interface TextBoxPaddingValues {
  paddingTop: number;
  paddingBottom: number;
  paddingLeft: number;
  paddingRight: number;
}

export interface TextBoxPaddingInput {
  paddingTop?: number | null;
  paddingBottom?: number | null;
  paddingLeft?: number | null;
  paddingRight?: number | null;
  /** Legacy shared horizontal/vertical fallbacks preserved for previously saved layers */
  paddingX?: number | null;
  paddingY?: number | null;
}

export interface ResolvedTextBoxPadding extends TextBoxPaddingValues {
  /** Effective per-side paddings after clamping so the inner area stays usable */
  effectivePaddingTop: number;
  effectivePaddingBottom: number;
  effectivePaddingLeft: number;
  effectivePaddingRight: number;
  /** Inner content box bounds in local text-box coordinates */
  innerLeft: number;
  innerTop: number;
  innerRight: number;
  innerBottom: number;
  innerWidth: number;
  innerHeight: number;
}

export function sanitizeTextPaddingValue(
  value: number | undefined | null,
  fallback = DEFAULT_TEXT_PADDING
): number {
  if (value === undefined || value === null || !Number.isFinite(value)) {
    return fallback;
  }
  return Math.max(0, Math.min(MAX_TEXT_PADDING, Math.round(value)));
}

/**
 * Extracts four independent side padding values, defaulting to 0 while preserving
 * any previously saved per-side or legacy shared horizontal/vertical padding values.
 */
export function extractTextBoxPadding(
  input?: TextBoxPaddingInput | null
): TextBoxPaddingValues {
  const legacyX = sanitizeTextPaddingValue(input?.paddingX, DEFAULT_TEXT_PADDING);
  const legacyY = sanitizeTextPaddingValue(input?.paddingY, DEFAULT_TEXT_PADDING);

  return {
    paddingTop: sanitizeTextPaddingValue(input?.paddingTop, legacyY),
    paddingBottom: sanitizeTextPaddingValue(input?.paddingBottom, legacyY),
    paddingLeft: sanitizeTextPaddingValue(input?.paddingLeft, legacyX),
    paddingRight: sanitizeTextPaddingValue(input?.paddingRight, legacyX),
  };
}

/**
 * Resolves independent top, bottom, left, and right internal text box paddings without
 * ever altering the external text box dimensions. When opposing sides exceed available
 * space on small boxes, clamps them proportionally while keeping zero sides at zero.
 */
export function resolveTextBoxPadding(
  boxWidth: number,
  boxHeight: number,
  input?: TextBoxPaddingInput | null
): ResolvedTextBoxPadding {
  const safeW = Math.max(1, Number.isFinite(boxWidth) ? boxWidth : 1);
  const safeH = Math.max(1, Number.isFinite(boxHeight) ? boxHeight : 1);

  const { paddingTop, paddingBottom, paddingLeft, paddingRight } =
    extractTextBoxPadding(input);

  const minInnerW = Math.min(safeW, MIN_INNER_TEXT_WIDTH);
  const minInnerH = Math.min(safeH, MIN_INNER_TEXT_HEIGHT);
  const maxHoriz = Math.max(0, safeW - minInnerW);
  const maxVert = Math.max(0, safeH - minInnerH);

  let effectivePaddingLeft = paddingLeft;
  let effectivePaddingRight = paddingRight;
  const totalHoriz = paddingLeft + paddingRight;
  if (totalHoriz > maxHoriz && totalHoriz > 0) {
    const ratio = maxHoriz / totalHoriz;
    effectivePaddingLeft = paddingLeft * ratio;
    effectivePaddingRight = paddingRight * ratio;
  }

  let effectivePaddingTop = paddingTop;
  let effectivePaddingBottom = paddingBottom;
  const totalVert = paddingTop + paddingBottom;
  if (totalVert > maxVert && totalVert > 0) {
    const ratio = maxVert / totalVert;
    effectivePaddingTop = paddingTop * ratio;
    effectivePaddingBottom = paddingBottom * ratio;
  }

  const innerLeft = effectivePaddingLeft;
  const innerTop = effectivePaddingTop;
  const innerWidth = Math.max(1, safeW - effectivePaddingLeft - effectivePaddingRight);
  const innerHeight = Math.max(1, safeH - effectivePaddingTop - effectivePaddingBottom);
  const innerRight = innerLeft + innerWidth;
  const innerBottom = innerTop + innerHeight;

  return {
    paddingTop,
    paddingBottom,
    paddingLeft,
    paddingRight,
    effectivePaddingTop,
    effectivePaddingBottom,
    effectivePaddingLeft,
    effectivePaddingRight,
    innerLeft,
    innerTop,
    innerRight,
    innerBottom,
    innerWidth,
    innerHeight,
  };
}
