import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  COLLECTION_VIEW_STORAGE_KEYS,
  DEFAULT_COLLECTION_VIEW_MODE,
  normalizeCollectionViewMode,
  resolveChapterPreviewAssetId,
} from '../../shared/utils/collectionViewMode.ts';
import { getDatabase } from '../db/connection.ts';
import { runMigrations } from '../db/migrator.ts';
import { assetRepository } from '../repositories/assetRepository.ts';
import { chapterRepository } from '../repositories/chapterRepository.ts';
import { pageRepository } from '../repositories/pageRepository.ts';
import { projectRepository } from '../repositories/projectRepository.ts';
import { settingsService } from '../services/settingsService.ts';

function runPureUtilityTests(): void {
  assert.equal(DEFAULT_COLLECTION_VIEW_MODE, 'grid');
  assert.equal(normalizeCollectionViewMode(undefined), 'grid');
  assert.equal(normalizeCollectionViewMode(null), 'grid');
  assert.equal(normalizeCollectionViewMode(''), 'grid');
  assert.equal(normalizeCollectionViewMode('unknown'), 'grid');
  assert.equal(normalizeCollectionViewMode('grid'), 'grid');
  assert.equal(normalizeCollectionViewMode('list'), 'list');

  assert.equal(COLLECTION_VIEW_STORAGE_KEYS.chapters, 'typebubblex.chapters_view_mode');
  assert.equal(COLLECTION_VIEW_STORAGE_KEYS.characters, 'typebubblex.characters_view_mode');
  assert.equal(COLLECTION_VIEW_STORAGE_KEYS.locations, 'typebubblex.locations_view_mode');

  assert.equal(
    resolveChapterPreviewAssetId({ cover_asset_id: 'cover-1', preview_asset_id: 'page-1' }),
    'cover-1'
  );
  assert.equal(
    resolveChapterPreviewAssetId({ cover_asset_id: null, preview_asset_id: 'page-1' }),
    'page-1'
  );
  assert.equal(
    resolveChapterPreviewAssetId({ cover_asset_id: null, preview_asset_id: null }),
    null
  );
}

function runSettingsPersistenceTests(): void {
  runMigrations();
  const db = getDatabase();
  const initial = settingsService.getSettingsMap();

  const origChapters = initial.chapters_view_mode;
  const origCharacters = initial.characters_view_mode;
  const origLocations = initial.locations_view_mode;

  try {
    // Clearing keys must default all three sections to 'grid'
    db.prepare(
      `DELETE FROM application_settings WHERE key IN ('chapters_view_mode', 'characters_view_mode', 'locations_view_mode')`
    ).run();

    const defaults = settingsService.getSettingsMap();
    assert.equal(defaults.chapters_view_mode, 'grid', 'Chapters must default to grid');
    assert.equal(defaults.characters_view_mode, 'grid', 'Characters must default to grid');
    assert.equal(defaults.locations_view_mode, 'grid', 'Locations must default to grid');

    // Independent updates must persist and not clobber each other
    settingsService.updateSettings({ chapters_view_mode: 'list' });
    let after = settingsService.getSettingsMap();
    assert.equal(after.chapters_view_mode, 'list');
    assert.equal(after.characters_view_mode, 'grid');
    assert.equal(after.locations_view_mode, 'grid');

    settingsService.updateSettings({ characters_view_mode: 'list', locations_view_mode: 'list' });
    after = settingsService.getSettingsMap();
    assert.equal(after.chapters_view_mode, 'list');
    assert.equal(after.characters_view_mode, 'list');
    assert.equal(after.locations_view_mode, 'list');

    settingsService.updateSettings({ characters_view_mode: 'grid' });
    after = settingsService.getSettingsMap();
    assert.equal(after.chapters_view_mode, 'list');
    assert.equal(after.characters_view_mode, 'grid');
    assert.equal(after.locations_view_mode, 'list');
  } finally {
    settingsService.updateSettings({
      chapters_view_mode: origChapters,
      characters_view_mode: origCharacters,
      locations_view_mode: origLocations,
    });
  }
}

function runChapterPreviewQueryTests(): void {
  runMigrations();
  const db = getDatabase();
  const now = new Date().toISOString();
  const projectId = `verify-grid-proj-${crypto.randomUUID()}`;
  const chapterId = `verify-grid-chap-${crypto.randomUUID()}`;
  const pageId = `verify-grid-page-${crypto.randomUUID()}`;
  const origAssetId = `verify-grid-orig-${crypto.randomUUID()}`;
  const editedAssetId = `verify-grid-edit-${crypto.randomUUID()}`;
  const coverAssetId = `verify-grid-cover-${crypto.randomUUID()}`;

  try {
    projectRepository.create({
      id: projectId,
      slug: `verify-grid-${crypto.randomUUID().slice(0, 8)}`,
      title: 'Verification Grid Test Work',
      description: '',
      author: '',
      genre: '',
      format: 'manga',
      source_language: 'ja',
      target_language: 'en',
      reading_direction: 'rtl',
      status: 'active',
      cover_asset_id: null,
      storage_path: `projects/${projectId}`,
      created_at: now,
      updated_at: now,
    });

    assetRepository.create({
      id: origAssetId,
      project_id: projectId,
      chapter_id: null,
      asset_type: 'original_page',
      file_name: 'p1.png',
      relative_path: 'tmp/p1.png',
      mime_type: 'image/png',
      size_bytes: 100,
      checksum_sha256: null,
      metadata_json: '{}',
      created_at: now,
    });
    assetRepository.create({
      id: editedAssetId,
      project_id: projectId,
      chapter_id: null,
      asset_type: 'edited_page',
      file_name: 'p1-ed.png',
      relative_path: 'tmp/p1-ed.png',
      mime_type: 'image/png',
      size_bytes: 100,
      checksum_sha256: null,
      metadata_json: '{}',
      created_at: now,
    });
    assetRepository.create({
      id: coverAssetId,
      project_id: projectId,
      chapter_id: null,
      asset_type: 'reference_image',
      file_name: 'cov.png',
      relative_path: 'tmp/cov.png',
      mime_type: 'image/png',
      size_bytes: 100,
      checksum_sha256: null,
      metadata_json: '{}',
      created_at: now,
    });

    chapterRepository.create({
      id: chapterId,
      project_id: projectId,
      chapter_number: 1,
      title: 'Pilot Chapter',
      description: '',
      cover_asset_id: null,
      sort_order: 0,
      status: 'not_started',
      notes: '',
      created_at: now,
      updated_at: now,
    });

    // 1. No cover and no pages -> preview_asset_id is null
    let summary = chapterRepository.findById(chapterId);
    assert.ok(summary);
    assert.equal(summary.preview_asset_id ?? null, null);

    // 2. Add page 1 with original asset -> preview_asset_id falls back to original_asset_id
    pageRepository.create({
      id: pageId,
      chapter_id: chapterId,
      page_number: 1,
      original_asset_id: origAssetId,
      edited_asset_id: null,
      width: 800,
      height: 1200,
      status: 'pending',
      created_at: now,
      updated_at: now,
    });
    summary = chapterRepository.findById(chapterId);
    assert.equal(summary?.preview_asset_id, origAssetId);

    // 3. Page 1 gets edited_asset_id -> preview_asset_id prefers edited page over original
    pageRepository.update(pageId, { edited_asset_id: editedAssetId });
    summary = chapterRepository.findById(chapterId);
    assert.equal(summary?.preview_asset_id, editedAssetId);

    // 4. Explicit chapter cover_asset_id takes highest precedence
    chapterRepository.update(chapterId, { cover_asset_id: coverAssetId });
    summary = chapterRepository.findById(chapterId);
    assert.equal(summary?.preview_asset_id, coverAssetId);
  } finally {
    projectRepository.delete(projectId);
  }
}

function runWiringAssertions(): void {
  const root = process.cwd();
  const charSrc = fs.readFileSync(
    path.resolve(root, 'client/src/components/content/CharacterManager.tsx'),
    'utf8'
  );
  const locSrc = fs.readFileSync(
    path.resolve(root, 'client/src/components/content/LocationManager.tsx'),
    'utf8'
  );
  const projSrc = fs.readFileSync(
    path.resolve(root, 'client/src/components/projects/ProjectWorkspaceView.tsx'),
    'utf8'
  );
  const appSrc = fs.readFileSync(path.resolve(root, 'client/src/App.tsx'), 'utf8');

  for (const [name, src] of [
    ['CharacterManager.tsx', charSrc],
    ['LocationManager.tsx', locSrc],
    ['ProjectWorkspaceView.tsx', projSrc],
  ] as const) {
    assert.ok(src.includes('<ViewModeToggle'), `${name} must render ViewModeToggle`);
    assert.ok(src.includes('data-view-mode="grid"'), `${name} must render grid view`);
    assert.ok(src.includes('data-view-mode="list"'), `${name} must preserve list view`);
    assert.ok(
      src.includes('sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4'),
      `${name} must use consistent responsive grid columns`
    );
    assert.ok(
      src.includes('referrerPolicy="no-referrer"'),
      `${name} must set referrerPolicy="no-referrer" on images`
    );
  }

  // Characters & Locations preserve ResizableSplitPane list view and Modal editor in grid view
  for (const [name, src] of [
    ['CharacterManager.tsx', charSrc],
    ['LocationManager.tsx', locSrc],
  ] as const) {
    assert.ok(src.includes('<ResizableSplitPane'), `${name} must preserve split-pane list view`);
    assert.ok(src.includes('<Modal'), `${name} must provide full editor modal from grid view`);
  }

  // Chapters uses representative preview asset fallback and preserves table list view
  assert.ok(
    projSrc.includes('resolveChapterPreviewAssetId'),
    'ProjectWorkspaceView.tsx must use resolveChapterPreviewAssetId for chapter thumbnails'
  );
  assert.ok(
    projSrc.includes('<table'),
    'ProjectWorkspaceView.tsx must preserve existing table List view for chapters'
  );

  // App wires persistent view preferences for all three sections
  for (const key of ['chapters_view_mode', 'characters_view_mode', 'locations_view_mode']) {
    assert.ok(appSrc.includes(key), `App.tsx must persist ${key}`);
  }
}

runPureUtilityTests();
runSettingsPersistenceTests();
runChapterPreviewQueryTests();
runWiringAssertions();
console.log('verifyCollectionGridAndListViews: ALL CHECKS PASSED');
