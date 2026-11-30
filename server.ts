import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { attachErrorMiddleware, createExpressApp } from './server/app.ts';
import { env } from './server/config/env.ts';
import { closeDatabase, getDatabase } from './server/db/connection.ts';
import { runMigrations } from './server/db/migrator.ts';
import { backupService } from './server/services/backupService.ts';
import { cleaningJobManager } from './server/services/cleaning/cleaningJobManager.ts';
import { onnxInferenceService } from './server/services/cleaning/onnxInferenceService.ts';
import { fileStorageService } from './server/services/fileStorageService.ts';
import { processingJobService } from './server/services/processingJobService.ts';
import { gpuDiagnosticsService } from './server/services/runtime/gpuDiagnosticsService.ts';
import { releaseAllGpuSessions } from './server/services/runtime/gpuSessionCoordinator.ts';
import { settingsService } from './server/services/settingsService.ts';

async function bootstrap(): Promise<void> {
  fileStorageService.initializeStorage();
  getDatabase();
  const migrationResult = runMigrations();

  const recoveredCleaningJobs = cleaningJobManager.recoverInterruptedJobsOnStartup();
  const recoveredProcessingJobs = processingJobService.recoverInterruptedJobsOnStartup();
  if (recoveredCleaningJobs > 0 || recoveredProcessingJobs > 0) {
    console.warn(
      `[TypeBubbleX] Recovered interrupted jobs from previous run: cleaning=${recoveredCleaningJobs}, processing=${recoveredProcessingJobs}`
    );
  }

  const currentSettings = settingsService.getSettingsMap();
  if (currentSettings.auto_backup_on_startup) {
    await backupService.createBackup('startup');
  }

  const configuredCuda =
    settingsService.getCleaningConfig().executionProvider === 'cuda' ||
    settingsService.getOcrConfig().executionProvider === 'cuda' ||
    settingsService.getDetectionConfig().executionProvider === 'cuda';
  if (configuredCuda) {
    const gpuDiag = gpuDiagnosticsService.getDiagnosticsSnapshot();
    if (gpuDiag.status !== 'ready') {
      console.warn(
        `[TypeBubbleX][GPU] CUDA Execution Provider is selected, but runtime check reported '${gpuDiag.status}': ${gpuDiag.summary}`
      );
      if (gpuDiag.recommendations[0]) {
        console.warn(`[TypeBubbleX][GPU] Fix: ${gpuDiag.recommendations[0]}`);
      }
    } else {
      console.log(`[TypeBubbleX][GPU] ${gpuDiag.summary}`);
    }
  }

  const app = createExpressApp();

  if (!env.isProduction && process.env.API_ONLY !== 'true') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else if (fs.existsSync(env.distDir)) {
    app.use(express.static(env.distDir));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api')) {
        next();
        return;
      }
      res.sendFile(path.join(env.distDir, 'index.html'));
    });
  }

  attachErrorMiddleware(app);

  const server = app.listen(env.port, env.host, () => {
    console.log(
      `[TypeBubbleX] Server listening on http://${env.host}:${env.port} (${env.nodeEnv}) · Migrations: ${migrationResult.totalApplied}`
    );
  });

  let shuttingDown = false;
  const shutdown = () => {
    if (shuttingDown) return;
    shuttingDown = true;
    server.close(() => {
      Promise.allSettled([
        onnxInferenceService.releaseAllSessions(),
        releaseAllGpuSessions(),
      ]).finally(() => {
        closeDatabase();
        process.exit(0);
      });
    });
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  process.on('unhandledRejection', (reason) => {
    console.error('[TypeBubbleX] Unhandled promise rejection:', reason);
  });
}

bootstrap().catch((error) => {
  console.error('[TypeBubbleX] Failed to start server:', error);
  closeDatabase();
  process.exit(1);
});
