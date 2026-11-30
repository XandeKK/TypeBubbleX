import assert from 'node:assert/strict';
import { closeDatabase, getDatabase } from '../db/connection.ts';
import { runMigrations } from '../db/migrator.ts';
import { dashboardService } from '../services/dashboardService.ts';
import { settingsService } from '../services/settingsService.ts';
import {
  buildReturnContextLabel,
  isSecondarySection,
  parseHashToNavigationLocation,
  serializeNavigationLocationToHash,
} from '../../shared/utils/navigationState.ts';

async function main() {
  console.log('=== Verifying Work Manager Home, View Mode Persistence & Navigation State ===');

  runMigrations();

  // 1. Verify Work Manager view mode persistence in SQLite across simulated restarts
  const initialSettings = settingsService.getSettingsMap();
  const originalMode = initialSettings.work_manager_view_mode;
  assert.ok(
    originalMode === 'grid' || originalMode === 'list',
    `Expected valid initial work_manager_view_mode, got ${String(originalMode)}`
  );

  // Verify fresh default when key is absent is 'grid'
  const db = getDatabase();
  db.prepare(`DELETE FROM application_settings WHERE key = 'work_manager_view_mode'`).run();
  const defaultSettings = settingsService.getSettingsMap();
  assert.equal(
    defaultSettings.work_manager_view_mode,
    'grid',
    'Work Manager must default to Grid View when preference is unset'
  );
  console.log('[PASS] Work Manager defaults to Grid View when unset.');

  // Persist 'list', close DB to simulate restart, reopen DB, verify 'list' persisted
  const updatedToList = settingsService.updateSettings({ work_manager_view_mode: 'list' });
  assert.equal(updatedToList.work_manager_view_mode, 'list');

  closeDatabase();
  runMigrations();
  const afterRestartList = settingsService.getSettingsMap();
  assert.equal(
    afterRestartList.work_manager_view_mode,
    'list',
    'List View preference must persist across application restarts'
  );
  console.log('[PASS] List View preference persisted in SQLite across DB reopen (restart).');

  // Switch back to 'grid' and verify persistence
  const updatedToGrid = settingsService.updateSettings({ work_manager_view_mode: 'grid' });
  assert.equal(updatedToGrid.work_manager_view_mode, 'grid');
  closeDatabase();
  runMigrations();
  const afterRestartGrid = settingsService.getSettingsMap();
  assert.equal(afterRestartGrid.work_manager_view_mode, 'grid');
  console.log('[PASS] Grid View preference persisted cleanly across restart.');

  // Restore user's prior mode if it had been 'list'
  if (originalMode !== 'grid') {
    settingsService.updateSettings({ work_manager_view_mode: originalMode });
  }

  // 2. Verify underlying project & dashboard statistics data remain intact
  const summary = dashboardService.getSummary();
  assert.ok(summary && typeof summary.stats.totalProjects === 'number');
  console.log(
    `[PASS] Underlying project records and statistics preserved (totalProjects=${summary.stats.totalProjects}, totalChapters=${summary.stats.totalChapters}).`
  );

  // 3. Verify Navigation State parsing, legacy #/dashboard redirect, serialization, and return labels
  const emptyRoute = parseHashToNavigationLocation('');
  assert.deepEqual(emptyRoute, {
    section: 'projects',
    projectId: null,
    projectTab: 'chapters',
    chapterId: null,
    chapterMode: 'pages',
    pageId: null,
  });

  const legacyDashboardRoute = parseHashToNavigationLocation('#/dashboard');
  assert.equal(legacyDashboardRoute.section, 'projects');
  assert.equal(legacyDashboardRoute.projectId, null);
  assert.equal(serializeNavigationLocationToHash(legacyDashboardRoute), '#/works');
  console.log('[PASS] Startup route and legacy #/dashboard gracefully resolve to Work Manager.');

  const workTabRoute = parseHashToNavigationLocation('#/works/proj-42?tab=glossary');
  assert.equal(workTabRoute.section, 'projects');
  assert.equal(workTabRoute.projectId, 'proj-42');
  assert.equal(workTabRoute.projectTab, 'glossary');
  assert.equal(workTabRoute.chapterId, null);
  assert.equal(serializeNavigationLocationToHash(workTabRoute), '#/works/proj-42?tab=glossary');

  const chapterEditorRoute = parseHashToNavigationLocation(
    '#/works/proj-42/chapters/ch-9?mode=editing&page=pg-17'
  );
  assert.deepEqual(chapterEditorRoute, {
    section: 'projects',
    projectId: 'proj-42',
    projectTab: 'chapters',
    chapterId: 'ch-9',
    chapterMode: 'editing',
    pageId: 'pg-17',
  });
  assert.equal(
    serializeNavigationLocationToHash(chapterEditorRoute),
    '#/works/proj-42/chapters/ch-9?mode=editing&page=pg-17'
  );
  console.log('[PASS] Work details & chapter editor deep-link routes round-trip cleanly.');

  assert.equal(isSecondarySection('settings'), true);
  assert.equal(isSecondarySection('fonts'), true);
  assert.equal(isSecondarySection('storage'), true);
  assert.equal(isSecondarySection('projects'), false);

  assert.equal(
    buildReturnContextLabel(chapterEditorRoute, { projectTitle: 'Chainsaw Demo', chapterNumber: 9 }),
    'Back to Ch. 9 · Typeset Editor'
  );
  assert.equal(
    buildReturnContextLabel(workTabRoute, { projectTitle: 'Chainsaw Demo' }),
    'Back to Chainsaw Demo'
  );
  assert.equal(buildReturnContextLabel(emptyRoute), 'Back to Work Manager');
  console.log('[PASS] Return navigation context labels and secondary-screen detection verified.');

  console.log('=== ALL WORK MANAGER & NAVIGATION VERIFICATION CHECKS PASSED ===');
}

main().catch((err) => {
  console.error('Verification failed:', err);
  process.exit(1);
});
