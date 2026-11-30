import { closeDatabase, getDatabase } from '../db/connection.ts';
import { runMigrations } from '../db/migrator.ts';
import { backupService } from '../services/backupService.ts';
import { fileStorageService } from '../services/fileStorageService.ts';

async function main(): Promise<void> {
  try {
    fileStorageService.initializeStorage();
    getDatabase();
    runMigrations();
    const label = process.argv[2];
    const backup = await backupService.createBackup(label || 'manual');
    console.log(`[TypeBubbleX Backup] Created: ${backup.relativePath} (${backup.sizeBytes} bytes)`);
  } finally {
    closeDatabase();
  }
}

main().catch((error) => {
  console.error('[TypeBubbleX Backup] Failed:', error);
  process.exit(1);
});
