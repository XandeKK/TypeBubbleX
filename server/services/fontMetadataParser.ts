import crypto from 'node:crypto';
import path from 'node:path';
import zlib from 'node:zlib';
import type { FontFormat, FontStyleType } from '../../shared/types/font.ts';

export interface ParsedFontMetadata {
  format: FontFormat;
  mimeType: string;
  metadataFamilyName: string;
  subfamilyName: string;
  fullName: string;
  postscriptName: string;
  displayName: string;
  weightValue: number;
  fontStyle: FontStyleType;
  contentHash: string;
  extractedFromBinary: boolean;
}

const SUPPORTED_EXTENSIONS: Record<string, { format: FontFormat; mimeType: string }> = {
  '.ttf': { format: 'ttf', mimeType: 'font/ttf' },
  '.otf': { format: 'otf', mimeType: 'font/otf' },
  '.woff': { format: 'woff', mimeType: 'font/woff' },
  '.woff2': { format: 'woff2', mimeType: 'font/woff2' },
};

// WOFF2 known table tags (RFC / W3C WOFF2 Specification Table 2)
const WOFF2_KNOWN_TAGS = [
  'cmap', 'head', 'hhea', 'hmtx', 'maxp', 'name', 'OS/2', 'post',
  'cvt ', 'fpgm', 'glyf', 'loca', 'prep', 'CFF ', 'VORG', 'EBDT',
  'EBLC', 'gasp', 'hdmx', 'kern', 'LTSH', 'PCLT', 'VDMX', 'vhea',
  'vmtx', 'BASE', 'GDEF', 'GPOS', 'GSUB', 'EBSC', 'JSTF', 'MATH',
  'CBDT', 'CBLC', 'COLR', 'CPAL', 'SVG ', 'sbix', 'acnt', 'avar',
  'bdat', 'bloc', 'bsln', 'cvar', 'fdsc', 'feat', 'fmtx', 'fvar',
  'gvar', 'hsty', 'just', 'lcar', 'mort', 'morx', 'opbd', 'prop',
  'trak', 'Zapf', 'Silf', 'Glat', 'Gloc', 'Feat', 'Sill',
];

export function isSupportedFontExtension(fileName: string): boolean {
  const ext = path.extname(fileName).toLowerCase();
  return ext in SUPPORTED_EXTENSIONS;
}

export function getSupportedFontFormatInfo(
  fileName: string
): { format: FontFormat; mimeType: string } | null {
  const ext = path.extname(fileName).toLowerCase();
  return SUPPORTED_EXTENSIONS[ext] ?? null;
}

function sanitizeText(value: string): string {
  return value
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function decodeUtf16Be(buf: Buffer): string {
  if (buf.length < 2) return '';
  const chars: string[] = [];
  for (let i = 0; i + 1 < buf.length; i += 2) {
    chars.push(String.fromCharCode(buf.readUInt16BE(i)));
  }
  return sanitizeText(chars.join(''));
}

function decodeMacRoman(buf: Buffer): string {
  return sanitizeText(buf.toString('latin1'));
}

function parseNameTable(table: Buffer): Map<number, string> {
  const result = new Map<number, string>();
  if (table.length < 6) return result;

  const count = table.readUInt16BE(2);
  const stringOffset = table.readUInt16BE(4);
  if (stringOffset > table.length) return result;

  // Priority ranking: Windows Unicode English (3,1,0x0409) > Windows Unicode any > Unicode platform (0) > Mac English (1,0,0) > other
  const bestRank = new Map<number, number>();

  for (let i = 0; i < count; i++) {
    const recOffset = 6 + i * 12;
    if (recOffset + 12 > table.length) break;

    const platformId = table.readUInt16BE(recOffset);
    const encodingId = table.readUInt16BE(recOffset + 2);
    const languageId = table.readUInt16BE(recOffset + 4);
    const nameId = table.readUInt16BE(recOffset + 6);
    const length = table.readUInt16BE(recOffset + 8);
    const offset = table.readUInt16BE(recOffset + 10);

    if (![1, 2, 4, 6, 16, 17].includes(nameId)) continue;
    const absStart = stringOffset + offset;
    const absEnd = absStart + length;
    if (absStart < 0 || absEnd > table.length || length <= 0) continue;

    const slice = table.subarray(absStart, absEnd);
    let decoded = '';
    let rank = 1;

    if (platformId === 3 && (encodingId === 1 || encodingId === 10 || encodingId === 0)) {
      decoded = decodeUtf16Be(slice);
      rank = languageId === 0x0409 ? 100 : 80;
    } else if (platformId === 0) {
      decoded = decodeUtf16Be(slice);
      rank = 75;
    } else if (platformId === 1 && encodingId === 0) {
      decoded = decodeMacRoman(slice);
      rank = languageId === 0 ? 60 : 40;
    } else {
      continue;
    }

    if (!decoded) continue;
    const prevRank = bestRank.get(nameId) ?? -1;
    if (rank > prevRank) {
      bestRank.set(nameId, rank);
      result.set(nameId, decoded);
    }
  }

  return result;
}

function parseOs2Table(table: Buffer): {
  weightClass?: number;
  isItalic?: boolean;
  isOblique?: boolean;
  isBold?: boolean;
} {
  if (table.length < 64) return {};
  const weightClass = table.readUInt16BE(4);
  const fsSelection = table.readUInt16BE(62);
  return {
    weightClass: weightClass >= 100 && weightClass <= 1000 ? weightClass : undefined,
    isItalic: (fsSelection & 0x0001) !== 0,
    isBold: (fsSelection & 0x0020) !== 0,
    isOblique: (fsSelection & 0x0200) !== 0,
  };
}

function parseHeadTable(table: Buffer): { isBold?: boolean; isItalic?: boolean } {
  if (table.length < 46) return {};
  const macStyle = table.readUInt16BE(44);
  return {
    isBold: (macStyle & 0x0001) !== 0,
    isItalic: (macStyle & 0x0002) !== 0,
  };
}

function extractSfntTables(buffer: Buffer): Map<string, Buffer> | null {
  if (buffer.length < 12) return null;
  const tag = buffer.readUInt32BE(0);
  const validSfnt =
    tag === 0x00010000 || // TrueType
    tag === 0x4f54544f || // OTTO (OpenType CFF)
    tag === 0x74727565 || // true (Apple TrueType)
    tag === 0x74797031; // typ1
  if (!validSfnt) return null;

  const numTables = buffer.readUInt16BE(4);
  if (numTables === 0 || numTables > 256 || 12 + numTables * 16 > buffer.length) {
    return null;
  }

  const wanted = new Set(['name', 'OS/2', 'head']);
  const tables = new Map<string, Buffer>();

  for (let i = 0; i < numTables; i++) {
    const entryOffset = 12 + i * 16;
    const tableTag = buffer.toString('ascii', entryOffset, entryOffset + 4);
    if (!wanted.has(tableTag)) continue;
    const offset = buffer.readUInt32BE(entryOffset + 8);
    const length = buffer.readUInt32BE(entryOffset + 12);
    if (offset + length <= buffer.length && length > 0) {
      tables.set(tableTag, buffer.subarray(offset, offset + length));
    }
  }

  return tables;
}

function extractWoffTables(buffer: Buffer): Map<string, Buffer> | null {
  if (buffer.length < 44) return null;
  if (buffer.toString('ascii', 0, 4) !== 'wOFF') return null;

  const numTables = buffer.readUInt16BE(12);
  if (numTables === 0 || numTables > 256 || 44 + numTables * 20 > buffer.length) {
    return null;
  }

  const wanted = new Set(['name', 'OS/2', 'head']);
  const tables = new Map<string, Buffer>();

  for (let i = 0; i < numTables; i++) {
    const entryOffset = 44 + i * 20;
    const tableTag = buffer.toString('ascii', entryOffset, entryOffset + 4);
    if (!wanted.has(tableTag)) continue;
    const offset = buffer.readUInt32BE(entryOffset + 4);
    const compLength = buffer.readUInt32BE(entryOffset + 8);
    const origLength = buffer.readUInt32BE(entryOffset + 12);

    if (offset + compLength > buffer.length || origLength <= 0 || origLength > 10 * 1024 * 1024) {
      continue;
    }

    const slice = buffer.subarray(offset, offset + compLength);
    try {
      const tableBuf = compLength < origLength ? zlib.inflateSync(slice) : slice;
      tables.set(tableTag, tableBuf);
    } catch {
      // Ignore corrupt optional table
    }
  }

  return tables;
}

function readUIntBase128(buf: Buffer, state: { offset: number }): number | null {
  let accum = 0;
  for (let i = 0; i < 5; i++) {
    if (state.offset >= buf.length) return null;
    const dataByte = buf[state.offset++];
    if (i === 0 && dataByte === 0x80) return null; // No leading zeros allowed
    if ((accum & 0xfe000000) !== 0) return null; // Overflow
    accum = (accum << 7) | (dataByte & 0x7f);
    if ((dataByte & 0x80) === 0) return accum;
  }
  return null;
}

function extractWoff2Tables(buffer: Buffer): Map<string, Buffer> | null {
  if (buffer.length < 48) return null;
  if (buffer.toString('ascii', 0, 4) !== 'wOF2') return null;

  const numTables = buffer.readUInt16BE(12);
  const totalCompressedSize = buffer.readUInt32BE(20);
  if (numTables === 0 || numTables > 256) return null;

  const state = { offset: 48 };
  const entries: Array<{ tag: string; streamLength: number }> = [];

  for (let i = 0; i < numTables; i++) {
    if (state.offset >= buffer.length) return null;
    const flags = buffer[state.offset++];
    const tagIndex = flags & 0x3f;
    let tag: string;
    if (tagIndex === 63) {
      if (state.offset + 4 > buffer.length) return null;
      tag = buffer.toString('ascii', state.offset, state.offset + 4);
      state.offset += 4;
    } else {
      tag = WOFF2_KNOWN_TAGS[tagIndex] ?? '';
    }

    const origLength = readUIntBase128(buffer, state);
    if (origLength === null) return null;

    const transformVersion = (flags >> 6) & 0x03;
    const isTransformed =
      ((tag === 'glyf' || tag === 'loca') && transformVersion === 0) ||
      (tag !== 'glyf' && tag !== 'loca' && transformVersion !== 0);

    let streamLength = origLength;
    if (isTransformed) {
      const transformLength = readUIntBase128(buffer, state);
      if (transformLength === null) return null;
      streamLength = transformLength;
    }

    entries.push({ tag, streamLength });
  }

  const compressedStart = state.offset;
  const compressedEnd = compressedStart + totalCompressedSize;
  if (compressedEnd > buffer.length) {
    return new Map(); // Header valid, but cannot slice brotli stream cleanly
  }

  try {
    const decompressed = zlib.brotliDecompressSync(buffer.subarray(compressedStart, compressedEnd), {
      maxOutputLength: 64 * 1024 * 1024,
    });
    const wanted = new Set(['name', 'OS/2', 'head']);
    const tables = new Map<string, Buffer>();
    let cursor = 0;
    for (const entry of entries) {
      if (cursor + entry.streamLength > decompressed.length) break;
      if (wanted.has(entry.tag) && entry.streamLength > 0) {
        tables.set(entry.tag, decompressed.subarray(cursor, cursor + entry.streamLength));
      }
      cursor += entry.streamLength;
    }
    return tables;
  } catch {
    return new Map();
  }
}

function inferStyleFromString(input: string): { weight: number; style: FontStyleType; subfamily: string } {
  const lower = input.toLowerCase();
  const isItalic = /\b(italic|ital|oblique|obl)\b|italic$|oblique$/i.test(lower);
  const style: FontStyleType = /oblique/i.test(lower) ? 'oblique' : isItalic ? 'italic' : 'normal';

  let weight = 400;
  let weightLabel = 'Regular';

  if (/\b(thin|hairline)\b/i.test(lower)) {
    weight = 100;
    weightLabel = 'Thin';
  } else if (/\b(extralight|extra[\s-]?light|ultralight|ultra[\s-]?light)\b/i.test(lower)) {
    weight = 200;
    weightLabel = 'ExtraLight';
  } else if (/\b(light)\b/i.test(lower)) {
    weight = 300;
    weightLabel = 'Light';
  } else if (/\b(medium|med)\b/i.test(lower)) {
    weight = 500;
    weightLabel = 'Medium';
  } else if (/\b(semibold|semi[\s-]?bold|demibold|demi[\s-]?bold)\b/i.test(lower)) {
    weight = 600;
    weightLabel = 'SemiBold';
  } else if (/\b(extrabold|extra[\s-]?bold|ultrabold|ultra[\s-]?bold)\b/i.test(lower)) {
    weight = 800;
    weightLabel = 'ExtraBold';
  } else if (/\b(black|heavy)\b/i.test(lower)) {
    weight = 900;
    weightLabel = 'Black';
  } else if (/\b(bold)\b|bolditalic|boldoblique/i.test(lower)) {
    weight = 700;
    weightLabel = 'Bold';
  }

  const styleSuffix = style === 'oblique' ? 'Oblique' : style === 'italic' ? 'Italic' : '';
  const subfamily = styleSuffix
    ? weight === 400
      ? styleSuffix
      : `${weightLabel} ${styleSuffix}`
    : weightLabel;

  return { weight, style, subfamily };
}

function normalizeSnappedWeight(raw: number): number {
  const clamped = Math.max(100, Math.min(900, Math.round(raw / 100) * 100));
  return clamped;
}

export function parseAndValidateFontBuffer(fileName: string, buffer: Buffer): ParsedFontMetadata {
  const formatInfo = getSupportedFontFormatInfo(fileName);
  if (!formatInfo) {
    throw new Error(
      `Unsupported font extension for '${fileName}'. Supported formats: TTF, OTF, WOFF, WOFF2.`
    );
  }

  if (!Buffer.isBuffer(buffer) || buffer.length < 12) {
    throw new Error(`Font file '${fileName}' is empty or too small to be a valid font.`);
  }

  let tables: Map<string, Buffer> | null = null;
  if (formatInfo.format === 'ttf' || formatInfo.format === 'otf') {
    tables = extractSfntTables(buffer);
  } else if (formatInfo.format === 'woff') {
    tables = extractWoffTables(buffer);
  } else if (formatInfo.format === 'woff2') {
    tables = extractWoff2Tables(buffer);
  }

  if (!tables) {
    throw new Error(
      `Invalid or corrupted ${formatInfo.format.toUpperCase()} font header in '${fileName}'.`
    );
  }

  const nameTable = tables.get('name');
  const os2Table = tables.get('OS/2');
  const headTable = tables.get('head');

  const names = nameTable ? parseNameTable(nameTable) : new Map<number, string>();
  const os2 = os2Table ? parseOs2Table(os2Table) : {};
  const head = headTable ? parseHeadTable(headTable) : {};

  const fallbackBase = sanitizeText(
    path.basename(fileName, path.extname(fileName)).replace(/[_-]+/g, ' ')
  ) || 'Custom Font';

  // Prefer OpenType Typographic Family (ID 16) over Legacy Family (ID 1)
  // so multi-weight families (e.g. Thin/Light/Regular/Medium/SemiBold/Bold/ExtraBold) group under ONE family!
  const rawFamily = names.get(16) || names.get(1) || '';
  const rawSubfamily = names.get(17) || names.get(2) || '';
  const rawFullName = names.get(4) || '';
  const rawPostscript = names.get(6) || '';

  const extractedFromBinary = Boolean(rawFamily);
  const inferredFromSubOrFile = inferStyleFromString(rawSubfamily || rawFullName || fallbackBase);

  const metadataFamilyName = rawFamily || fallbackBase;
  const subfamilyName = rawSubfamily || inferredFromSubOrFile.subfamily;

  let weightValue = os2.weightClass
    ? normalizeSnappedWeight(os2.weightClass)
    : inferredFromSubOrFile.weight;
  if (!os2.weightClass && (os2.isBold || head.isBold) && weightValue < 600) {
    weightValue = 700;
  }

  let fontStyle: FontStyleType = 'normal';
  if (os2.isOblique || /\boblique\b/i.test(subfamilyName)) {
    fontStyle = 'oblique';
  } else if (os2.isItalic || head.isItalic || /\bitalic\b/i.test(subfamilyName)) {
    fontStyle = 'italic';
  }

  const fullName =
    rawFullName ||
    (subfamilyName.toLowerCase() === 'regular'
      ? metadataFamilyName
      : `${metadataFamilyName} ${subfamilyName}`);

  const displayName =
    subfamilyName.toLowerCase() === 'regular'
      ? metadataFamilyName
      : `${metadataFamilyName} ${subfamilyName}`;

  const contentHash = crypto.createHash('sha256').update(buffer).digest('hex');

  return {
    format: formatInfo.format,
    mimeType: formatInfo.mimeType,
    metadataFamilyName,
    subfamilyName,
    fullName,
    postscriptName: rawPostscript,
    displayName,
    weightValue,
    fontStyle,
    contentHash,
    extractedFromBinary,
  };
}
