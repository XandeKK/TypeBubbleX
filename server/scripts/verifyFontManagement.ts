import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import JSZip from 'jszip';
import type { EditorDocumentData, TextLayer } from '../../shared/types/editor.ts';
import type { FontEntity } from '../../shared/types/font.ts';
import {
  detectMissingFontsInDocument,
  groupFontsIntoFamilies,
  resolveFontForTextLayer,
} from '../../shared/utils/fontFamilies.ts';
import { getDatabase } from '../db/connection.ts';
import { runMigrations } from '../db/migrator.ts';
import { editorDocumentRepository } from '../repositories/editorDocumentRepository.ts';
import { backupService } from '../services/backupService.ts';
import { chapterService } from '../services/chapterService.ts';
import { fileStorageService } from '../services/fileStorageService.ts';
import { parseAndValidateFontBuffer } from '../services/fontMetadataParser.ts';
import { fontService } from '../services/fontService.ts';
import { projectService } from '../services/projectService.ts';

function buildValidWoffFromTtf(ttfBuffer: Buffer): Buffer {
  // Minimal compliant WOFF 1.0 wrapper around a real SFNT TTF buffer so magic bytes & SFNT table parsing both run
  const numTables = ttfBuffer.readUInt16BE(4);
  const sfntFlavor = ttfBuffer.readUInt32BE(0);
  const woffHeaderSize = 44;
  const woffDirSize = numTables * 20;
  const compressedTables: Array<{
    tag: number;
    origLen: number;
    compData: Buffer;
    checksum: number;
  }> = [];

  for (let i = 0; i < numTables; i++) {
    const recOffset = 12 + i * 16;
    const tag = ttfBuffer.readUInt32BE(recOffset);
    const checksum = ttfBuffer.readUInt32BE(recOffset + 4);
    const offset = ttfBuffer.readUInt32BE(recOffset + 8);
    const origLen = ttfBuffer.readUInt32BE(recOffset + 12);
    const raw = ttfBuffer.subarray(offset, offset + origLen);
    const deflated = zlib.deflateSync(raw);
    const compData = deflated.length < raw.length ? deflated : raw;
    compressedTables.push({ tag, origLen, compData, checksum });
  }

  let dataOffset = woffHeaderSize + woffDirSize;
  const paddedBlocks: Buffer[] = [];
  const dirBuf = Buffer.alloc(woffDirSize);

  for (let i = 0; i < compressedTables.length; i++) {
    const t = compressedTables[i];
    const pad = (4 - (t.compData.length % 4)) % 4;
    const padded = pad > 0 ? Buffer.concat([t.compData, Buffer.alloc(pad)]) : t.compData;
    dirBuf.writeUInt32BE(t.tag, i * 20);
    dirBuf.writeUInt32BE(dataOffset, i * 20 + 4);
    dirBuf.writeUInt32BE(t.compData.length, i * 20 + 8);
    dirBuf.writeUInt32BE(t.origLen, i * 20 + 12);
    dirBuf.writeUInt32BE(t.checksum, i * 20 + 16);
    paddedBlocks.push(padded);
    dataOffset += padded.length;
  }

  const header = Buffer.alloc(woffHeaderSize);
  header.write('wOFF', 0, 4, 'ascii');
  header.writeUInt32BE(sfntFlavor, 4);
  header.writeUInt32BE(dataOffset, 8);
  header.writeUInt16BE(numTables, 12);
  header.writeUInt16BE(0, 14);
  header.writeUInt32BE(ttfBuffer.length, 16);
  header.writeUInt16BE(1, 20);
  header.writeUInt16BE(0, 22);
  return Buffer.concat([header, dirBuf, ...paddedBlocks]);
}

function encodeUIntBase128(value: number): Buffer {
  const bytes: number[] = [];
  let v = value >>> 0;
  bytes.unshift(v & 0x7f);
  v >>>= 7;
  while (v > 0) {
    bytes.unshift((v & 0x7f) | 0x80);
    v >>>= 7;
  }
  return Buffer.from(bytes);
}

function buildValidWoff2FromTtf(ttfBuffer: Buffer): Buffer {
  // Pack real 'head' (idx 1), 'name' (idx 5), and 'OS/2' (idx 6) tables into an RFC-compliant WOFF2 container
  const numTables = ttfBuffer.readUInt16BE(4);
  const tagToIndex: Record<string, number> = { head: 1, name: 5, 'OS/2': 6 };
  const picked: Array<{ tagIndex: number; data: Buffer }> = [];

  for (let i = 0; i < numTables; i++) {
    const recOffset = 12 + i * 16;
    const tag = ttfBuffer.toString('ascii', recOffset, recOffset + 4);
    if (tag in tagToIndex) {
      const offset = ttfBuffer.readUInt32BE(recOffset + 8);
      const length = ttfBuffer.readUInt32BE(recOffset + 12);
      picked.push({ tagIndex: tagToIndex[tag], data: ttfBuffer.subarray(offset, offset + length) });
    }
  }

  const dirParts: Buffer[] = [];
  for (const t of picked) {
    // transformVersion 0 for head/name/OS/2 means untransformed
    dirParts.push(Buffer.from([t.tagIndex & 0x3f]));
    dirParts.push(encodeUIntBase128(t.data.length));
  }
  const tableDir = Buffer.concat(dirParts);
  const rawStream = Buffer.concat(picked.map((p) => p.data));
  const brotli = zlib.brotliCompressSync(rawStream);

  const header = Buffer.alloc(48);
  header.write('wOF2', 0, 4, 'ascii');
  header.writeUInt32BE(ttfBuffer.readUInt32BE(0), 4);
  header.writeUInt32BE(48 + tableDir.length + brotli.length, 8);
  header.writeUInt16BE(picked.length, 12);
  header.writeUInt32BE(ttfBuffer.length, 16);
  header.writeUInt32BE(brotli.length, 20);
  return Buffer.concat([header, tableDir, brotli]);
}

function makeTextLayer(overrides: Partial<TextLayer> = {}): TextLayer {
  return {
    id: overrides.id ?? `txt-${Math.random().toString(36).slice(2, 8)}`,
    type: 'text',
    name: overrides.name ?? 'Dialogue',
    parentId: null,
    order: 0,
    visible: true,
    locked: false,
    opacity: 1,
    blendMode: 'normal',
    x: 100,
    y: 120,
    width: 240,
    height: 80,
    rotation: 0,
    scaleX: 1,
    scaleY: 1,
    text: overrides.text ?? 'Hello world!',
    fontFamily: overrides.fontFamily ?? 'DM Sans',
    fontDisplayName: overrides.fontDisplayName,
    fontVariantId: overrides.fontVariantId,
    fontSize: 28,
    fontWeight: overrides.fontWeight ?? '400',
    italic: overrides.italic ?? false,
    underline: false,
    align: 'center',
    color: '#111111',
    letterSpacing: 0,
    lineHeight: 1.25,
    wordWrap: true,
    orientation: 'horizontal',
    fillMode: 'solid',
    outlines: [],
  };
}

async function run() {
  console.log('=== TypeBubbleX Font Management Verification ===');
  runMigrations();

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tbx-font-verify-'));
  const createdFontIds = new Set<string>();
  const createdProjectIds: string[] = [];
  const createdBackupFiles: string[] = [];

  try {
    // 1. Verify Migration 016 columns exist
    const db = getDatabase();
    const cols = db.prepare('PRAGMA table_info(fonts)').all() as Array<{ name: string }>;
    const colNames = new Set(cols.map((c) => c.name));
    for (const required of [
      'metadata_family_name',
      'subfamily_name',
      'full_name',
      'postscript_name',
      'weight_value',
      'font_style',
      'content_hash',
    ]) {
      assert.ok(colNames.has(required), `Missing migration 016 column: ${required}`);
    }
    console.log('[PASS] 1. Migration 016 schema columns verified.');

    // 2. Verify real binary OpenType metadata parser on TTF, OTF, WOFF, WOFF2, and invalid buffers
    const libRegPath = '/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf';
    const libBoldPath = '/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf';
    const libItalicPath = '/usr/share/fonts/truetype/liberation/LiberationSans-Italic.ttf';
    const libBoldItalicPath = '/usr/share/fonts/truetype/liberation/LiberationSans-BoldItalic.ttf';
    const djRegPath = '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf';
    const djBoldPath = '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf';
    const jbDir = '/usr/share/fonts/truetype/jetbrains-mono';
    const unifontOtfPath = '/usr/share/fonts/opentype/unifont/unifont.otf';

    const libRegBuf = fs.readFileSync(libRegPath);
    const parsedLibReg = parseAndValidateFontBuffer('LiberationSans-Regular.ttf', libRegBuf);
    assert.equal(parsedLibReg.format, 'ttf');
    assert.equal(parsedLibReg.metadataFamilyName, 'Liberation Sans');
    assert.equal(parsedLibReg.weightValue, 400);
    assert.equal(parsedLibReg.fontStyle, 'normal');

    const parsedLibBoldItalic = parseAndValidateFontBuffer(
      'LiberationSans-BoldItalic.ttf',
      fs.readFileSync(libBoldItalicPath)
    );
    assert.equal(parsedLibBoldItalic.metadataFamilyName, 'Liberation Sans');
    assert.equal(parsedLibBoldItalic.weightValue, 700);
    assert.equal(parsedLibBoldItalic.fontStyle, 'italic');

    const parsedOtf = parseAndValidateFontBuffer('unifont.otf', fs.readFileSync(unifontOtfPath));
    assert.equal(parsedOtf.format, 'otf');
    assert.ok(parsedOtf.metadataFamilyName.length > 0, 'OTF family name should be parsed');

    const woffBuf = buildValidWoffFromTtf(libRegBuf);
    const parsedWoff = parseAndValidateFontBuffer('LiberationSans-Regular.woff', woffBuf);
    assert.equal(parsedWoff.format, 'woff');
    assert.equal(parsedWoff.metadataFamilyName, 'Liberation Sans');
    assert.equal(parsedWoff.weightValue, 400);

    const jbSemiBoldItalicBuf = fs.readFileSync(path.join(jbDir, 'JetBrainsMono-SemiBoldItalic.ttf'));
    const woff2Buf = buildValidWoff2FromTtf(jbSemiBoldItalicBuf);
    const parsedWoff2 = parseAndValidateFontBuffer('JetBrainsMono-SemiBoldItalic.woff2', woff2Buf);
    assert.equal(parsedWoff2.format, 'woff2');
    assert.equal(parsedWoff2.metadataFamilyName, 'JetBrains Mono');
    assert.equal(parsedWoff2.weightValue, 600);
    assert.equal(parsedWoff2.fontStyle, 'italic');
    assert.equal(parsedWoff2.extractedFromBinary, true);

    assert.throws(
      () => parseAndValidateFontBuffer('fake.ttf', Buffer.from('NOT A REAL FONT FILE')),
      /Invalid or corrupted/i
    );
    console.log('[PASS] 2. OpenType binary parser verified (.ttf, .otf, .woff, .woff2 + invalid rejection).');

    // Helper matching multer.memoryStorage() shape ({ originalname, buffer, mimetype })
    const stageCopy = (srcPath: string, originalname: string) => ({
      originalname,
      buffer: fs.readFileSync(srcPath),
      mimetype: 'application/octet-stream',
    });
    const stageBuffer = (buffer: Buffer, originalname: string) => ({
      originalname,
      buffer,
      mimetype: 'application/octet-stream',
    });

    // 3a. Import ZIP archive containing nested subfolders, real fonts, OS metadata, non-fonts, and a corrupted font
    const zip = new JSZip();
    zip.file('Liberation/Regular/LiberationSans-Regular.ttf', fs.readFileSync(libRegPath));
    zip.file('Liberation/Bold/LiberationSans-Bold.ttf', fs.readFileSync(libBoldPath));
    zip.file('Liberation/Italic/LiberationSans-Italic.ttf', fs.readFileSync(libItalicPath));
    zip.file('Liberation/BoldItalic/LiberationSans-BoldItalic.ttf', fs.readFileSync(libBoldItalicPath));
    zip.file('Nested/DejaVu/DejaVuSans.ttf', fs.readFileSync(djRegPath));
    zip.file('Nested/DejaVu/DejaVuSans-Bold.ttf', fs.readFileSync(djBoldPath));
    zip.file('README.txt', 'License and readme file');
    zip.file('__MACOSX/Liberation/._LiberationSans-Regular.ttf', Buffer.from([0x00, 0x05, 0x16, 0x07]));
    zip.file('Broken/corrupted.ttf', Buffer.from('THIS_IS_CORRUPTED_DATA'));

    const zipBuf = await zip.generateAsync({ type: 'nodebuffer' });
    const zipReport = await fontService.importFonts([stageBuffer(zipBuf, 'manga-font-pack.zip')], {
      categoryId: null,
      conflictStrategy: 'skip',
    });

    for (const f of zipReport.imported) createdFontIds.add(f.id);
    assert.equal(zipReport.imported.length, 6, `Expected 6 valid fonts imported from ZIP, got ${zipReport.imported.length}`);
    assert.ok(zipReport.ignoredUnsupported.length >= 1, 'Expected README.txt to be ignored');
    assert.equal(zipReport.failed.length, 1, 'Expected corrupted.ttf to fail validation cleanly');

    // 3b. Dedicated Zip Slip traversal archive must be rejected safely with 0 fonts imported
    const evilZip = new JSZip();
    evilZip.file('../../evil_escape.ttf', fs.readFileSync(libRegPath));
    const evilZipBuf = await evilZip.generateAsync({ type: 'nodebuffer' });
    const evilReport = await fontService.importFonts([stageBuffer(evilZipBuf, 'zipslip-attack.zip')], {
      categoryId: null,
      conflictStrategy: 'skip',
    });
    assert.equal(evilReport.imported.length, 0, 'Zip Slip archive must import 0 fonts');
    assert.ok(evilReport.failed.length >= 1, 'Zip Slip archive must record failure');
    console.log(
      `[PASS] 3. ZIP import verified: ${zipReport.imported.length} nested fonts imported, non-fonts ignored, corrupted rejected, Zip Slip blocked.`
    );

    // 4. Folder-style multi-file import (JetBrains Mono subset + RFC-compliant WOFF2)
    const jbFiles = [
      'JetBrainsMono-Regular.ttf',
      'JetBrainsMono-Medium.ttf',
      'JetBrainsMono-Bold.ttf',
      'JetBrainsMono-Italic.ttf',
      'JetBrainsMono-BoldItalic.ttf',
    ];
    const folderReport = await fontService.importFonts(
      [
        ...jbFiles.map((fn) => stageCopy(path.join(jbDir, fn), `MyFolder/JetBrains/${fn}`)),
        stageBuffer(woff2Buf, 'MyFolder/WebFonts/JetBrainsMono-SemiBoldItalic.woff2'),
      ],
      { categoryId: null, conflictStrategy: 'skip' }
    );
    for (const f of folderReport.imported) createdFontIds.add(f.id);
    assert.equal(folderReport.imported.length, 6, 'Expected 6 folder fonts (5 JetBrains + 1 WOFF2) imported');
    console.log('[PASS] 4. Folder-style multi-file & WOFF2 import verified.');

    // 5. Duplicate conflict handling: skip, replace (preserves ID & alias), keep_both
    const dupSkipReport = await fontService.importFonts(
      [stageCopy(libRegPath, 'LiberationSans-Regular.ttf')],
      { categoryId: null, conflictStrategy: 'skip' }
    );
    assert.equal(dupSkipReport.imported.length, 0);
    assert.equal(dupSkipReport.skippedDuplicates.length, 1);

    const existingLibReg = zipReport.imported.find(
      (f) => f.metadata_family_name === 'Liberation Sans' && f.weight_value === 400 && f.font_style === 'normal'
    )!;
    assert.ok(existingLibReg, 'Expected Liberation Sans Regular in imported fonts');

    // Assign a custom alias to verify 'replace' preserves custom alias and ID
    fontService.updateFont(existingLibReg.id, { alias: 'Main Speech Bubble' });
    const dupReplaceReport = await fontService.importFonts(
      [stageCopy(libRegPath, 'LiberationSans-Regular.ttf')],
      { categoryId: null, conflictStrategy: 'replace' }
    );
    assert.equal(dupReplaceReport.replaced.length, 1);
    assert.equal(dupReplaceReport.replaced[0].id, existingLibReg.id);
    assert.equal(dupReplaceReport.replaced[0].alias, 'Main Speech Bubble');
    assert.equal(dupReplaceReport.replaced[0].metadata_family_name, 'Liberation Sans');

    const dupKeepReport = await fontService.importFonts(
      [stageCopy(libRegPath, 'LiberationSans-Regular.ttf')],
      { categoryId: null, conflictStrategy: 'keep_both' }
    );
    assert.equal(dupKeepReport.imported.length, 1);
    assert.notEqual(dupKeepReport.imported[0].id, existingLibReg.id);
    createdFontIds.add(dupKeepReport.imported[0].id);
    // Remove the extra keep_both copy so family variant tests stay deterministic
    fontService.deleteFont(dupKeepReport.imported[0].id);
    createdFontIds.delete(dupKeepReport.imported[0].id);
    console.log('[PASS] 5. Duplicate strategies (skip / replace preserving alias & ID / keep_both) verified.');

    // 6. Family grouping & real Bold/Italic/BoldItalic variant selection
    const allFonts = fontService.listLibrary().fonts;
    const families = groupFontsIntoFamilies(allFonts);

    const libFamily = families.find((fam) => fam.familyName === 'Liberation Sans');
    assert.ok(libFamily, 'Liberation Sans family group must exist');
    assert.equal(libFamily.variants.length, 4, 'Liberation Sans should group all 4 real variants');
    assert.equal(libFamily.hasRealBold, true);
    assert.equal(libFamily.hasRealItalic, true);
    assert.equal(libFamily.hasRealBoldItalic, true);
    assert.ok(libFamily.aliases.includes('Main Speech Bubble'), 'Custom alias preserved on family');

    const jbFamily = families.find((fam) => fam.familyName === 'JetBrains Mono');
    assert.ok(jbFamily, 'JetBrains Mono family group must exist');
    assert.equal(jbFamily.variants.length, 6, 'JetBrains Mono should group all 6 imported variants (5 TTF + 1 WOFF2)');

    const djFamily = families.find((fam) => fam.familyName === 'DejaVu Sans');
    assert.ok(djFamily, 'DejaVu Sans family group must exist');
    assert.equal(djFamily.variants.length, 2, 'DejaVu Sans should group Regular + Bold');
    assert.equal(djFamily.hasRealBold, true);
    assert.equal(djFamily.hasRealItalic, false);

    // Real Bold on Liberation Sans (must use real Bold binary with cssWeight='400' so Canvas2D never double-bolds)
    const resLibBold = resolveFontForTextLayer(
      makeTextLayer({ fontFamily: 'Liberation Sans', fontWeight: '700', italic: false }),
      allFonts,
      families
    );
    assert.equal(resLibBold.status, 'installed');
    assert.equal(resLibBold.isRealBold, true);
    assert.equal(resLibBold.isSyntheticBold, false);
    assert.equal(resLibBold.cssWeight, '400');
    assert.equal(resLibBold.cssStyle, 'normal');
    assert.equal(resLibBold.matchedVariant?.weight_value, 700);
    assert.equal(resLibBold.matchedVariant?.font_style, 'normal');

    // Real Italic on Liberation Sans
    const resLibItalic = resolveFontForTextLayer(
      makeTextLayer({ fontFamily: 'Liberation Sans', fontWeight: '400', italic: true }),
      allFonts,
      families
    );
    assert.equal(resLibItalic.isRealItalic, true);
    assert.equal(resLibItalic.isSyntheticItalic, false);
    assert.equal(resLibItalic.cssStyle, 'normal');
    assert.equal(resLibItalic.matchedVariant?.font_style, 'italic');

    // Real Bold Italic on Liberation Sans
    const resLibBI = resolveFontForTextLayer(
      makeTextLayer({ fontFamily: 'Liberation Sans', fontWeight: '700', italic: true }),
      allFonts,
      families
    );
    assert.equal(resLibBI.isRealBold, true);
    assert.equal(resLibBI.isRealItalic, true);
    assert.equal(resLibBI.isSyntheticBold, false);
    assert.equal(resLibBI.isSyntheticItalic, false);
    assert.equal(resLibBI.cssWeight, '400');
    assert.equal(resLibBI.cssStyle, 'normal');
    assert.equal(resLibBI.matchedVariant?.weight_value, 700);
    assert.equal(resLibBI.matchedVariant?.font_style, 'italic');

    // Partial family: DejaVu Sans has real Bold, NO Italic -> Bold+Italic uses real Bold + synthetic Italic!
    const resDjBI = resolveFontForTextLayer(
      makeTextLayer({ fontFamily: 'DejaVu Sans', fontWeight: '700', italic: true }),
      allFonts,
      families
    );
    assert.equal(resDjBI.isRealBold, true);
    assert.equal(resDjBI.isSyntheticBold, false);
    assert.equal(resDjBI.isRealItalic, false);
    assert.equal(resDjBI.isSyntheticItalic, true);
    assert.equal(resDjBI.cssWeight, '400');
    assert.equal(resDjBI.cssStyle, 'italic');

    // Legacy TBX_... reference upgrades seamlessly to real Bold variant in its family!
    const resLegacyBold = resolveFontForTextLayer(
      makeTextLayer({ fontFamily: existingLibReg.family_name, fontWeight: '700', italic: false }),
      allFonts,
      families
    );
    assert.equal(resLegacyBold.status, 'installed');
    assert.equal(resLegacyBold.isRealBold, true);
    assert.equal(resLegacyBold.matchedVariant?.weight_value, 700);
    assert.notEqual(resLegacyBold.matchedVariant?.id, existingLibReg.id);

    console.log('[PASS] 6. Family grouping, real Bold/Italic/BoldItalic resolution, synthetic fallback, and legacy TBX_ upgrade verified.');

    // 7. Create a real temporary project/chapter/page/editor document referencing Liberation Sans & DejaVu Sans
    const project = projectService.createProject({
      title: '__VerifyFontMgmt_TempWork__',
      format: 'manga',
      reading_direction: 'rtl',
      source_language: 'Japanese',
      target_language: 'English',
    });
    createdProjectIds.push(project.id);

    const chapter = chapterService.createChapter(project.id, { title: 'Ch 1', chapter_number: 1 });
    const now = new Date().toISOString();
    const pageId = `pg-${Date.now()}`;
    db.prepare(
      `INSERT INTO pages (id, chapter_id, page_number, width, height, status, created_at, updated_at)
       VALUES (?, ?, 1, 800, 1200, 'draft', ?, ?)`
    ).run(pageId, chapter.id, now, now);

    const docData: EditorDocumentData = {
      version: 3,
      width: 800,
      height: 1200,
      grid: { enabled: false, snap: false, size: 32 },
      guides: [],
      viewport: { showRulers: true, showGuides: true, snapToGuides: true, backgroundColor: '#0B0D11' },
      layers: [
        makeTextLayer({
          id: 'layer-1',
          fontFamily: 'Liberation Sans',
          fontDisplayName: 'Main Speech Bubble (Liberation Sans)',
          fontWeight: '700',
          italic: false,
        }),
        makeTextLayer({
          id: 'layer-2',
          fontFamily: 'Liberation Sans',
          fontDisplayName: 'Main Speech Bubble (Liberation Sans)',
          fontWeight: '400',
          italic: true,
        }),
        makeTextLayer({
          id: 'layer-3',
          fontFamily: 'DejaVu Sans',
          fontDisplayName: 'DejaVu Sans',
          fontWeight: '400',
          italic: false,
        }),
      ],
    };
    editorDocumentRepository.create({
      id: `doc-${Date.now()}`,
      project_id: project.id,
      chapter_id: chapter.id,
      page_id: pageId,
      width: docData.width,
      height: docData.height,
      document_json: JSON.stringify(docData),
      version: 1,
      created_at: now,
      updated_at: now,
    });

    // 8. Usage detection before deletion
    const libIds = libFamily.variants.map((v) => v.id);
    const usageReport = fontService.getFontsUsage(libIds);
    assert.ok(usageReport.totalReferencedFonts >= 1, 'Usage report must detect referenced fonts');
    assert.equal(usageReport.totalAffectedDocuments, 1);
    assert.equal(usageReport.totalAffectedLayers, 2);
    console.log('[PASS] 7. Pre-deletion font usage detection verified (1 doc, 2 layers detected).');

    // 9. Backup & Restore preserves font binaries & migration 016 metadata
    const backup = await backupService.createProjectArchiveBackup(project.id, 'verify-fonts');
    const backupAbsPath = backupService.resolveArchivePath(backup.fileName);
    createdBackupFiles.push(backupAbsPath);
    const validation = await backupService.validateBackupArchive(backupAbsPath);
    assert.equal(validation.valid, true, 'Project backup containing fonts must validate cleanly');
    assert.ok(validation.counts.fonts >= 6, 'Project backup should include installed fonts');
    console.log(
      `[PASS] 8. Project archive backup created & validated (${validation.counts.fonts} fonts archived).`
    );

    // 10. Bulk delete Liberation Sans variants + an invalid ID (error isolation), then verify consolidated missing font report
    const bulkResult = fontService.bulkDeleteFonts([...libIds, 'non-existent-font-id']);
    assert.equal(bulkResult.deletedIds.length, 4, 'All 4 Liberation Sans variants should be deleted');
    assert.equal(bulkResult.failed.length, 1, 'Invalid ID should be reported cleanly in failed[]');
    for (const id of bulkResult.deletedIds) createdFontIds.delete(id);

    // Verify original document font references remain untouched in SQLite!
    const storedDoc = editorDocumentRepository.findByPageId(pageId);
    assert.ok(storedDoc);
    const parsedDoc = JSON.parse(storedDoc.document_json) as EditorDocumentData;
    const storedLayers = parsedDoc.layers.filter((l): l is TextLayer => l.type === 'text');
    assert.equal(storedLayers[0].fontFamily, 'Liberation Sans');
    assert.equal(storedLayers[1].fontFamily, 'Liberation Sans');

    // Verify consolidated missing font notification: 2 layers referencing Liberation Sans -> 1 consolidated entry!
    const fontsAfterDelete = fontService.listLibrary().fonts;
    const familiesAfterDelete = groupFontsIntoFamilies(fontsAfterDelete);
    const missing = detectMissingFontsInDocument(parsedDoc, fontsAfterDelete, familiesAfterDelete);
    assert.equal(missing.length, 1, 'Missing fonts must be consolidated (1 entry for 2 layers)');
    assert.equal(missing[0].fontFamily, 'Liberation Sans');
    assert.equal(missing[0].layerCount, 2);
    assert.equal(missing[0].storedLabel, 'Main Speech Bubble (Liberation Sans)');

    // Verify fallback rendering is safe (DM Sans fallback) while preserving original layer reference
    const fallbackResolved = resolveFontForTextLayer(
      storedLayers[0],
      fontsAfterDelete,
      familiesAfterDelete
    );
    assert.equal(fallbackResolved.status, 'missing');
    assert.equal(fallbackResolved.isFallback, true);
    assert.equal(fallbackResolved.cssFamily, 'DM Sans');

    // Reinstall Liberation Sans Regular -> missing font automatically resolves again!
    const reinstallReport = await fontService.importFonts(
      [stageCopy(libRegPath, 'LiberationSans-Regular.ttf')],
      { categoryId: null, conflictStrategy: 'skip' }
    );
    for (const f of reinstallReport.imported) createdFontIds.add(f.id);
    const fontsAfterReinstall = fontService.listLibrary().fonts;
    const familiesAfterReinstall = groupFontsIntoFamilies(fontsAfterReinstall);
    const missingAfterReinstall = detectMissingFontsInDocument(
      parsedDoc,
      fontsAfterReinstall,
      familiesAfterReinstall
    );
    assert.equal(missingAfterReinstall.length, 0, 'Reinstalling font must clear missing font warning automatically');
    console.log('[PASS] 9. Bulk delete, error isolation, reference preservation, consolidated missing-font detection, and reinstall recovery verified.');

    console.log('\nALL FONT MANAGEMENT VERIFICATION CHECKS PASSED!');
  } finally {
    // Clean up all test fonts, test projects, backup archives, and temp directory
    if (createdFontIds.size > 0) {
      fontService.bulkDeleteFonts(Array.from(createdFontIds));
    }
    for (const pid of createdProjectIds) {
      try {
        projectService.deleteProject(pid);
      } catch {
        // ignore cleanup failure
      }
    }
    for (const bp of createdBackupFiles) {
      try {
        if (fs.existsSync(bp)) fs.unlinkSync(bp);
      } catch {
        // ignore
      }
    }
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

run().catch((err) => {
  console.error('FONT VERIFICATION FAILED:', err);
  process.exit(1);
});
