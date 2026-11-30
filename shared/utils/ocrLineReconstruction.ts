import type { OcrOrientationMode, TextWritingDirection } from '../constants/domain.ts';
import type { OcrLineBox } from '../types/phase5.ts';

export interface ReconstructOcrLinesInput {
  rawText: string;
  lineBoxes?: OcrLineBox[] | null;
  orientationMode: OcrOrientationMode;
  writingDirection?: TextWritingDirection;
}

function isCjkOrKanaChar(ch: string): boolean {
  if (!ch) return false;
  const code = ch.charCodeAt(0);
  return (
    (code >= 0x3000 && code <= 0x30ff) || // CJK symbols/punctuation, Hiragana, Katakana
    (code >= 0x4e00 && code <= 0x9fff) || // CJK Unified Ideographs
    (code >= 0x3400 && code <= 0x4dbf) || // CJK Extension A
    (code >= 0xf900 && code <= 0xfaff) || // CJK Compatibility Ideographs
    (code >= 0xff00 && code <= 0xffef) || // Fullwidth forms
    (code >= 0xac00 && code <= 0xd7af) // Hangul syllables
  );
}

/**
 * Joins two inline segments from the same sentence/paragraph without adding artificial spaces
 * between CJK glyphs, while inserting a single space between Latin/numeric segments.
 */
function joinInlineSegments(left: string, right: string): string {
  const a = left.trimEnd();
  const b = right.trimStart();
  if (!a) return b;
  if (!b) return a;

  // Preserve hyphenation merge for alphabetic Latin words split across lines
  if (/[A-Za-z]-$/.test(a) && /^[A-Za-z]/.test(b)) {
    return `${a.slice(0, -1)}${b}`;
  }

  const lastChar = a[a.length - 1];
  const firstChar = b[0];
  if (isCjkOrKanaChar(lastChar) || isCjkOrKanaChar(firstChar)) {
    return `${a}${b}`;
  }
  return `${a} ${b}`;
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

function resolveEffectiveReadingAxis(
  orientationMode: OcrOrientationMode,
  writingDirection: TextWritingDirection | undefined,
  boxes: OcrLineBox[]
): 'horizontal_ltr' | 'horizontal_rtl' | 'vertical_rtl' | 'vertical_ltr' {
  if (orientationMode === 'horizontal') {
    return writingDirection === 'horizontal_rtl' ? 'horizontal_rtl' : 'horizontal_ltr';
  }
  if (orientationMode === 'vertical') {
    return writingDirection === 'vertical_ltr' ? 'vertical_ltr' : 'vertical_rtl';
  }

  // Free rotation / auto: inspect explicit writingDirection first, then line box geometry
  if (writingDirection === 'horizontal_rtl') return 'horizontal_rtl';
  if (writingDirection === 'horizontal_ltr') return 'horizontal_ltr';
  if (writingDirection === 'vertical_rtl') return 'vertical_rtl';
  if (writingDirection === 'vertical_ltr') return 'vertical_ltr';

  if (boxes.length > 0) {
    const verticalCount = boxes.filter((b) => b.cropBox.height > b.cropBox.width * 1.35).length;
    if (verticalCount > boxes.length / 2) {
      return 'vertical_rtl';
    }
  }
  return 'horizontal_ltr';
}

function reconstructFromRawText(rawText: string): string {
  const normalized = rawText.replace(/\r\n?/g, '\n').trim();
  if (!normalized) return '';

  // Split by intentional paragraph breaks (blank lines)
  const rawParagraphs = normalized.split(/\n{2,}/);
  const rebuiltParagraphs = rawParagraphs
    .map((para) => {
      const lines = para
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line.length > 0);
      if (lines.length === 0) return '';
      return lines.reduce((acc, line) => (acc ? joinInlineSegments(acc, line) : line), '');
    })
    .filter((p) => p.length > 0);

  return rebuiltParagraphs.join('\n\n');
}

/**
 * Reconstructs fragmented OCR lines within a single OCR region using bounding boxes and
 * reading orientation while preserving intentional paragraph breaks.
 */
export function reconstructOcrLines(input: ReconstructOcrLinesInput): string {
  const validBoxes = (input.lineBoxes ?? []).filter((b) => b.text.trim().length > 0);

  if (validBoxes.length === 0) {
    return reconstructFromRawText(input.rawText);
  }

  if (validBoxes.length === 1) {
    return reconstructFromRawText(validBoxes[0].text);
  }

  const axis = resolveEffectiveReadingAxis(
    input.orientationMode,
    input.writingDirection,
    validBoxes
  );
  const isVertical = axis === 'vertical_rtl' || axis === 'vertical_ltr';

  // Work in straightened crop coordinates so rotated regions have consistent rows/columns!
  interface Group {
    primaryCoord: number; // row Y for horizontal, col X for vertical
    minEdge: number;
    maxEdge: number;
    items: OcrLineBox[];
  }

  const groups: Group[] = [];

  if (isVertical) {
    const widths = validBoxes.map((b) => Math.max(1, b.cropBox.width));
    const medWidth = Math.max(8, median(widths));
    const colTolerance = medWidth * 0.6;

    const sortedByCol = [...validBoxes].sort((a, b) => {
      const acx = a.cropBox.x + a.cropBox.width / 2;
      const bcx = b.cropBox.x + b.cropBox.width / 2;
      return axis === 'vertical_rtl' ? bcx - acx : acx - bcx;
    });

    for (const box of sortedByCol) {
      const cx = box.cropBox.x + box.cropBox.width / 2;
      let target = groups.find((g) => Math.abs(g.primaryCoord - cx) <= colTolerance);
      if (!target) {
        target = {
          primaryCoord: cx,
          minEdge: box.cropBox.x,
          maxEdge: box.cropBox.x + box.cropBox.width,
          items: [box],
        };
        groups.push(target);
      } else {
        target.items.push(box);
        target.primaryCoord =
          target.items.reduce((sum, it) => sum + it.cropBox.x + it.cropBox.width / 2, 0) /
          target.items.length;
        target.minEdge = Math.min(target.minEdge, box.cropBox.x);
        target.maxEdge = Math.max(target.maxEdge, box.cropBox.x + box.cropBox.width);
      }
    }

    // Re-sort columns cleanly in RTL or LTR order, and items top-to-bottom within each column
    groups.sort((a, b) =>
      axis === 'vertical_rtl' ? b.primaryCoord - a.primaryCoord : a.primaryCoord - b.primaryCoord
    );
    for (const g of groups) {
      g.items.sort((a, b) => a.cropBox.y - b.cropBox.y);
    }

    const colGaps: number[] = [];
    for (let i = 1; i < groups.length; i++) {
      const prev = groups[i - 1];
      const curr = groups[i];
      const gap =
        axis === 'vertical_rtl' ? prev.minEdge - curr.maxEdge : curr.minEdge - prev.maxEdge;
      if (gap > 0) colGaps.push(gap);
    }
    const baseGap = colGaps.length > 0 ? Math.min(...colGaps) : 0;
    const paragraphGapThreshold = Math.max(medWidth * 0.9, baseGap * 1.85);

    const paragraphs: string[] = [];
    let currentParagraph = '';

    for (let i = 0; i < groups.length; i++) {
      const colText = groups[i].items
        .map((b) => reconstructFromRawText(b.text))
        .filter(Boolean)
        .reduce((acc, part) => (acc ? joinInlineSegments(acc, part) : part), '');

      if (!colText) continue;

      if (i === 0 || !currentParagraph) {
        currentParagraph = colText;
        continue;
      }

      const prev = groups[i - 1];
      const curr = groups[i];
      const gap =
        axis === 'vertical_rtl' ? prev.minEdge - curr.maxEdge : curr.minEdge - prev.maxEdge;

      if (gap > paragraphGapThreshold) {
        paragraphs.push(currentParagraph);
        currentParagraph = colText;
      } else {
        currentParagraph = joinInlineSegments(currentParagraph, colText);
      }
    }
    if (currentParagraph) {
      paragraphs.push(currentParagraph);
    }

    return paragraphs.join('\n\n');
  }

  // Horizontal layout (LTR or RTL)
  const heights = validBoxes.map((b) => Math.max(1, b.cropBox.height));
  const medHeight = Math.max(8, median(heights));
  const rowTolerance = medHeight * 0.55;

  const sortedByRow = [...validBoxes].sort((a, b) => {
    const acy = a.cropBox.y + a.cropBox.height / 2;
    const bcy = b.cropBox.y + b.cropBox.height / 2;
    return acy - bcy;
  });

  for (const box of sortedByRow) {
    const cy = box.cropBox.y + box.cropBox.height / 2;
    let target = groups.find((g) => Math.abs(g.primaryCoord - cy) <= rowTolerance);
    if (!target) {
      target = {
        primaryCoord: cy,
        minEdge: box.cropBox.y,
        maxEdge: box.cropBox.y + box.cropBox.height,
        items: [box],
      };
      groups.push(target);
    } else {
      target.items.push(box);
      target.primaryCoord =
        target.items.reduce((sum, it) => sum + it.cropBox.y + it.cropBox.height / 2, 0) /
        target.items.length;
      target.minEdge = Math.min(target.minEdge, box.cropBox.y);
      target.maxEdge = Math.max(target.maxEdge, box.cropBox.y + box.cropBox.height);
    }
  }

  groups.sort((a, b) => a.primaryCoord - b.primaryCoord);
  for (const g of groups) {
    g.items.sort((a, b) =>
      axis === 'horizontal_rtl' ? b.cropBox.x - a.cropBox.x : a.cropBox.x - b.cropBox.x
    );
  }

  const positiveRowGaps: number[] = [];
  for (let i = 1; i < groups.length; i++) {
    const gap = groups[i].minEdge - groups[i - 1].maxEdge;
    if (gap > 0) positiveRowGaps.push(gap);
  }
  const typicalRowGap = positiveRowGaps.length > 0 ? Math.min(...positiveRowGaps) : medHeight * 0.25;
  const paragraphRowGapThreshold = Math.max(medHeight * 0.75, typicalRowGap * 1.9);

  const paragraphs: string[] = [];
  let currentParagraph = '';

  for (let i = 0; i < groups.length; i++) {
    const rowText = groups[i].items
      .map((b) => reconstructFromRawText(b.text))
      .filter(Boolean)
      .reduce((acc, part) => (acc ? joinInlineSegments(acc, part) : part), '');

    if (!rowText) continue;

    if (i === 0 || !currentParagraph) {
      currentParagraph = rowText;
      continue;
    }

    const gap = groups[i].minEdge - groups[i - 1].maxEdge;
    if (gap > paragraphRowGapThreshold) {
      paragraphs.push(currentParagraph);
      currentParagraph = rowText;
    } else {
      currentParagraph = joinInlineSegments(currentParagraph, rowText);
    }
  }

  if (currentParagraph) {
    paragraphs.push(currentParagraph);
  }

  return paragraphs.join('\n\n');
}
