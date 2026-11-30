import { closeDatabase, getDatabase } from '../db/connection.ts';
import { runMigrations } from '../db/migrator.ts';
import { fileStorageService } from '../services/fileStorageService.ts';

function main(): void {
  try {
    fileStorageService.initializeStorage();
    getDatabase();
    const result = runMigrations();
    console.log(
      `[TypeBubbleX DB] Migrations complete. Newly applied: [${result.appliedVersions.join(', ')}]. Total applied: ${result.totalApplied}.`
    );
  } finally {
    closeDatabase();
  }
}

main();
