import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  hexToHsv,
  hexToRgb,
  hsvToHex,
  normalizeHexColor,
  rgbToHex,
} from '../../shared/utils/colorMath.ts';
import { computeFloatingPopoverPosition } from '../../shared/utils/floatingPosition.ts';

function runFloatingPositionTests() {
  const viewport = { width: 1280, height: 720 };
  const margin = 10;

  // 1. Standard position (plenty of room below and right)
  const normal = computeFloatingPopoverPosition(
    { top: 180, bottom: 208, left: 950, right: 1240, width: 290, height: 28 },
    viewport,
    {
      width: 290,
      preferredHeight: 260,
      maxHeight: 280,
      preferredPlacement: 'bottom-start',
      gap: 4,
      margin,
      constrainHeightToSide: true,
    }
  );
  assert.equal(normal.side, 'bottom');
  assert.equal(normal.top, 212);
  assert.equal(normal.left, 950);
  assert.ok(normal.left + normal.width <= viewport.width - margin);
  assert.ok(normal.top + normal.maxHeight <= viewport.height - margin);

  // 2. Color picker triggered at far right edge -> shifts left to remain fully inside viewport
  const rightEdgePicker = computeFloatingPopoverPosition(
    { top: 200, bottom: 224, left: 1236, right: 1276, width: 40, height: 24 },
    viewport,
    {
      width: 248,
      preferredHeight: 316,
      preferredPlacement: 'bottom-end',
      gap: 6,
      margin,
      constrainHeightToSide: false,
    }
  );
  assert.equal(rightEdgePicker.side, 'bottom');
  assert.ok(rightEdgePicker.left >= margin);
  assert.ok(
    rightEdgePicker.left + rightEdgePicker.width <= viewport.width - margin,
    'Color picker must not extend past the right edge of viewport'
  );
  assert.ok(
    rightEdgePicker.top + 316 <= viewport.height - margin,
    'Color picker must not extend past the bottom edge of viewport'
  );

  // 3. Color picker triggered at bottom-right corner -> flips upward AND clamps right edge
  const bottomRightPicker = computeFloatingPopoverPosition(
    { top: 672, bottom: 696, left: 1230, right: 1270, width: 40, height: 24 },
    viewport,
    {
      width: 248,
      preferredHeight: 316,
      preferredPlacement: 'bottom-end',
      gap: 6,
      margin,
      constrainHeightToSide: false,
    }
  );
  assert.equal(bottomRightPicker.side, 'top');
  assert.ok(bottomRightPicker.top >= margin);
  assert.ok(
    bottomRightPicker.top + 316 <= 672 - 6,
    'Flipped color picker should sit cleanly above the bottom trigger'
  );
  assert.ok(bottomRightPicker.left + bottomRightPicker.width <= viewport.width - margin);

  // 4. Font dropdown near bottom edge -> flips above trigger and never clips top/bottom
  const bottomFontMenu = computeFloatingPopoverPosition(
    { top: 610, bottom: 638, left: 960, right: 1250, width: 290, height: 28 },
    viewport,
    {
      width: 290,
      preferredHeight: 280,
      maxHeight: 280,
      preferredPlacement: 'bottom-start',
      gap: 4,
      margin,
      constrainHeightToSide: true,
    }
  );
  assert.equal(bottomFontMenu.side, 'top');
  assert.ok(bottomFontMenu.top >= margin);
  assert.ok(bottomFontMenu.top + bottomFontMenu.maxHeight <= 610);
  assert.ok(bottomFontMenu.left + bottomFontMenu.width <= viewport.width - margin);

  // 5. Left-edge trigger -> clamps left >= margin
  const leftEdgePicker = computeFloatingPopoverPosition(
    { top: 100, bottom: 124, left: 4, right: 34, width: 30, height: 24 },
    viewport,
    {
      width: 248,
      preferredHeight: 316,
      preferredPlacement: 'bottom-end',
      gap: 6,
      margin,
      constrainHeightToSide: false,
    }
  );
  assert.equal(leftEdgePicker.left, margin);

  // 6. Very short viewport -> clamps strictly within [margin, viewport.height - margin]
  const shortViewport = { width: 1024, height: 320 };
  const crampedPicker = computeFloatingPopoverPosition(
    { top: 150, bottom: 174, left: 960, right: 1000, width: 40, height: 24 },
    shortViewport,
    {
      width: 248,
      preferredHeight: 316,
      preferredPlacement: 'bottom-end',
      gap: 6,
      margin,
      constrainHeightToSide: false,
    }
  );
  assert.ok(crampedPicker.top >= margin);
  assert.ok(crampedPicker.maxHeight <= shortViewport.height - margin * 2);
  assert.ok(crampedPicker.top + crampedPicker.maxHeight <= shortViewport.height - margin);

  // 7. Very narrow viewport -> shrinks width to fit within viewport
  const narrowViewport = { width: 220, height: 600 };
  const narrowPicker = computeFloatingPopoverPosition(
    { top: 100, bottom: 124, left: 170, right: 210, width: 40, height: 24 },
    narrowViewport,
    {
      width: 248,
      preferredHeight: 316,
      preferredPlacement: 'bottom-end',
      gap: 6,
      margin,
      constrainHeightToSide: false,
    }
  );
  assert.equal(narrowPicker.width, 200);
  assert.equal(narrowPicker.left, margin);
  assert.ok(narrowPicker.left + narrowPicker.width <= narrowViewport.width - margin);
}

function runColorMathTests() {
  assert.equal(normalizeHexColor('#ABC'), '#aabbcc');
  assert.equal(normalizeHexColor('3B82F6'), '#3b82f6');
  assert.equal(normalizeHexColor('invalid', '#112233'), '#112233');

  const samples = ['#000000', '#ffffff', '#ff0000', '#00ff00', '#0000ff', '#3b82f6', '#f59e0b', '#22c55e'];
  for (const sample of samples) {
    const rgb = hexToRgb(sample);
    assert.equal(rgbToHex(rgb.r, rgb.g, rgb.b), sample);

    const hsv = hexToHsv(sample);
    const roundTrip = hsvToHex(hsv.h, hsv.s, hsv.v);
    const rtRgb = hexToRgb(roundTrip);
    assert.ok(Math.abs(rtRgb.r - rgb.r) <= 1, `R drift for ${sample}`);
    assert.ok(Math.abs(rtRgb.g - rgb.g) <= 1, `G drift for ${sample}`);
    assert.ok(Math.abs(rtRgb.b - rgb.b) <= 1, `B drift for ${sample}`);
  }
}

function runStaticWiringChecks() {
  const root = process.cwd();
  const read = (relPath: string) => fs.readFileSync(path.join(root, relPath), 'utf8');

  // FontCombobox portals dropdown to document.body with fixed high-z floating positioning
  const fontComboboxSource = read('client/src/components/editor/FontCombobox.tsx');
  assert.match(fontComboboxSource, /createPortal\(/);
  assert.match(fontComboboxSource, /document\.body/);
  assert.match(fontComboboxSource, /computeFloatingPopoverPosition/);
  assert.match(fontComboboxSource, /position:\s*'fixed'/);
  assert.match(fontComboboxSource, /z-\[9999\]/);
  assert.match(fontComboboxSource, /data-testid="floating-font-dropdown"/);

  // ColorPicker portals popover to document.body with fixed high-z floating positioning
  const colorPickerSource = read('client/src/components/ui/ColorPicker.tsx');
  assert.match(colorPickerSource, /createPortal\(/);
  assert.match(colorPickerSource, /document\.body/);
  assert.match(colorPickerSource, /computeFloatingPopoverPosition/);
  assert.match(colorPickerSource, /position:\s*'fixed'/);
  assert.match(colorPickerSource, /z-\[9999\]/);
  assert.match(colorPickerSource, /data-testid="floating-color-picker"/);

  // All 4 Image Editing inspector files use <ColorPicker> and have zero raw type="color" inputs
  const editorColorFiles = [
    'client/src/components/editor/EditorPropertiesPanel.tsx',
    'client/src/components/editor/text/OutlineManagerSection.tsx',
    'client/src/components/editor/text/GradientEditorSection.tsx',
    'client/src/components/editor/text/PatternFillSection.tsx',
  ];
  for (const file of editorColorFiles) {
    const src = read(file);
    assert.match(src, /<ColorPicker/, `${file} must use floating ColorPicker`);
    assert.doesNotMatch(src, /type="color"/, `${file} must not retain unpositioned native type="color"`);
  }
}

runFloatingPositionTests();
runColorMathTests();
runStaticWiringChecks();

console.log(
  'ALL VERIFICATION CHECKS PASSED: floating FontCombobox portal and viewport-clamped ColorPicker verified.'
);
