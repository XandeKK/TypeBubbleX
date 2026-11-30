import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_MASK_OVERLAY_COLOR,
  hexToRgbaString,
  MASK_OVERLAY_COLOR_PRESETS,
  normalizeMaskOverlayColor,
  paintMaskOverlayPixels,
} from '../../shared/utils/maskVisualization.ts';
import { getDatabase } from '../db/connection.ts';
import { runMigrations } from '../db/migrator.ts';
import { settingsService } from '../services/settingsService.ts';

function runUnitTests(): void {
  // 1. Default & normalization
  assert.equal(DEFAULT_MASK_OVERLAY_COLOR, '#f43f5e');
  assert.equal(normalizeMaskOverlayColor(undefined), '#f43f5e');
  assert.equal(normalizeMaskOverlayColor(null), '#f43f5e');
  assert.equal(normalizeMaskOverlayColor('not-a-color'), '#f43f5e');
  assert.equal(normalizeMaskOverlayColor('#22C55E'), '#22c55e');
  assert.equal(normalizeMaskOverlayColor('06b6d4'), '#06b6d4');
  assert.equal(normalizeMaskOverlayColor('#0f0'), '#00ff00');
  assert.ok(MASK_OVERLAY_COLOR_PRESETS.includes('#f43f5e'));
  assert.ok(MASK_OVERLAY_COLOR_PRESETS.length >= 8);

  // 2. RGBA helper
  assert.equal(hexToRgbaString('#22c55e', 0.55), 'rgba(34, 197, 94, 0.55)');
  assert.equal(hexToRgbaString('#f43f5e', 1.5), 'rgba(244, 63, 94, 1)');
  assert.equal(hexToRgbaString('#06b6d4', -0.2), 'rgba(6, 182, 212, 0)');

  // 3. Pure pixel painting never mutates underlying binary mask data
  const originalMask = new Uint8Array([0, 127, 128, 255]);
  const snapshotBefore = new Uint8Array(originalMask);

  const redRgba = paintMaskOverlayPixels(originalMask, 2, 2, '#f43f5e');
  assert.deepEqual(Array.from(redRgba.slice(0, 4)), [0, 0, 0, 0]);
  assert.deepEqual(Array.from(redRgba.slice(4, 8)), [0, 0, 0, 0]);
  assert.deepEqual(Array.from(redRgba.slice(8, 12)), [244, 63, 94, 255]);
  assert.deepEqual(Array.from(redRgba.slice(12, 16)), [244, 63, 94, 255]);

  // Switch color to green into reused target buffer
  const greenRgba = paintMaskOverlayPixels(originalMask, 2, 2, '#22c55e', redRgba);
  assert.strictEqual(greenRgba, redRgba);
  assert.deepEqual(Array.from(greenRgba.slice(0, 4)), [0, 0, 0, 0]);
  assert.deepEqual(Array.from(greenRgba.slice(8, 12)), [34, 197, 94, 255]);
  assert.deepEqual(Array.from(greenRgba.slice(12, 16)), [34, 197, 94, 255]);

  // Switch color to cyan
  const cyanRgba = paintMaskOverlayPixels(originalMask, 2, 2, '#06b6d4');
  assert.deepEqual(Array.from(cyanRgba.slice(8, 12)), [6, 182, 212, 255]);

  // Underlying binary mask must remain byte-for-byte identical
  assert.deepEqual(Array.from(originalMask), Array.from(snapshotBefore));
}

function runSettingsPersistenceTests(): void {
  runMigrations();
  const db = getDatabase();
  const initial = settingsService.getSettingsMap();
  const origColor = initial.cleaning_mask_color;

  try {
    // Clearing key falls back to default red (#f43f5e)
    db.prepare(`DELETE FROM application_settings WHERE key = 'cleaning_mask_color'`).run();
    const defaults = settingsService.getSettingsMap();
    assert.equal(defaults.cleaning_mask_color, '#f43f5e');

    // Updating to green persists cleanly
    settingsService.updateSettings({ cleaning_mask_color: '#22C55E' });
    assert.equal(settingsService.getSettingsMap().cleaning_mask_color, '#22c55e');

    // Updating to cyan persists cleanly
    settingsService.updateSettings({ cleaning_mask_color: '#06b6d4' });
    assert.equal(settingsService.getSettingsMap().cleaning_mask_color, '#06b6d4');

    // Updating to yellow persists cleanly
    settingsService.updateSettings({ cleaning_mask_color: '#facc15' });
    assert.equal(settingsService.getSettingsMap().cleaning_mask_color, '#facc15');
  } finally {
    settingsService.updateSettings({ cleaning_mask_color: origColor });
  }
}

function runWiringAssertions(): void {
  const cleaningPath = path.resolve(
    process.cwd(),
    'client/src/components/chapters/CleaningWorkspaceView.tsx'
  );
  const src = fs.readFileSync(cleaningPath, 'utf8');

  assert.ok(
    src.includes('dataTestId="cleaning-mask-color-picker"'),
    'CleaningWorkspaceView must render the mask color selector'
  );
  assert.ok(
    src.includes('paintMaskOverlayPixels(eff, w, h, maskOverlayColorRef.current, outData.data)'),
    'renderMaskOverlayToCanvas must paint pixels using maskOverlayColorRef.current'
  );
  assert.ok(
    src.includes('cleaning_mask_color'),
    'CleaningWorkspaceView must persist and hydrate cleaning_mask_color from settings'
  );
  assert.ok(
    src.includes('style={{ opacity: maskOpacity }}'),
    'Mask overlay opacity rendering must be preserved'
  );
  assert.ok(
    !src.includes('Red = Remove/Inpaint'),
    'Bottom legend should reflect dynamic mask color rather than hardcoded Red'
  );
}

runUnitTests();
runSettingsPersistenceTests();
runWiringAssertions();
console.log('verifyMaskVisualizationColor: ALL CHECKS PASSED');
