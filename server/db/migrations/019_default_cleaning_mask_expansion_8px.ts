import type Database from 'better-sqlite3';
import type { Migration } from './001_initial_schema.ts';

/**
 * Migration 019: Update default Cleaning Mask Expansion (Circular) from 3 px to 8 px.
 *
 * If an existing database persisted `cleaning_config` with the previous built-in
 * default (`maskExpansionPx: 3`), updates it once to `8` while leaving any other
 * user-customized expansion value untouched.
 */
export const migration019DefaultCleaningMaskExpansion8px: Migration = {
  version: 19,
  name: '019_default_cleaning_mask_expansion_8px',
  up(db: Database.Database) {
    const row = db
      .prepare("SELECT value FROM application_settings WHERE key = 'cleaning_config'")
      .get() as { value: string } | undefined;

    if (!row?.value) {
      return;
    }

    try {
      const parsed = JSON.parse(row.value) as Record<string, unknown>;
      if (parsed && typeof parsed === 'object' && parsed.maskExpansionPx === 3) {
        parsed.maskExpansionPx = 8;
        db.prepare(
          "UPDATE application_settings SET value = ?, updated_at = ? WHERE key = 'cleaning_config'"
        ).run(JSON.stringify(parsed), new Date().toISOString());
      }
    } catch {
      // Non-fatal: invalid JSON falls back to DEFAULT_CLEANING_CONFIG (8 px) at runtime
    }
  },
};
