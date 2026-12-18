import fs from 'node:fs';
import path from 'node:path';
import type {
  AiModelArtifactSpec,
  AiModelArtifactStatus,
  AiModelCatalogEntry,
  AiModelCompatibilityStatus,
  AiModelStatusRecord,
  AiModelValidationDetails,
  PaddleOcrComponentsSummary,
  UnifiedModelsOverview,
} from '../../../shared/types/models.ts';
import type {
  CleaningExecutionProvider,
  CleaningModelDownloadState,
  CleaningModelOnnxMetadata,
  CleaningModelValidationStatus,
} from '../../../shared/types/phase7a.ts';
import { env } from '../../config/env.ts';
import { AppError } from '../../middleware/errorHandler.ts';
import {
  aiModelRepository,
  type InstalledAiModelRow,
  type StoredAiModelArtifactRecord,
} from '../../repositories/aiModelRepository.ts';
import {
  computeFileSha256,
  modelDownloadService,
  resolveSafeModelFilePath,
  type BundleDownloadArtifact,
} from '../cleaning/modelDownloadService.ts';
import { modelManager as cleaningModelManager } from '../cleaning/modelManager.ts';
import { onnxInferenceService } from '../cleaning/onnxInferenceService.ts';
import { getDetectionProvider } from '../detection/detectionProvider.ts';
import { fileStorageService } from '../fileStorageService.ts';
import { releaseOcrModelCachesForPath } from '../ocr/ocrProvider.ts';
import { settingsService } from '../settingsService.ts';
import {
  findUnifiedCatalogModelById,
  getUnifiedModelCatalog,
  YOLO_LOCAL_MODEL_ID,
} from './unifiedModelCatalog.ts';

function toPosixRelativeModelPath(artifact: AiModelArtifactSpec): string {
  const cleanSubDir = artifact.storageSubDir.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  return cleanSubDir ? `${cleanSubDir}/${artifact.fileName}` : artifact.fileName;
}

function normalizePathForCompare(rawPath: string): string {
  return rawPath.trim().replace(/\\/g, '/').replace(/^\.\//, '').replace(/^data\/models\//, '');
}

function resolveArtifactTargetDir(storageSubDir: string): string {
  const baseModelsDir = path.resolve(env.modelsDir);
  const resolved = path.resolve(baseModelsDir, storageSubDir);
  if (resolved !== baseModelsDir && !resolved.startsWith(baseModelsDir + path.sep)) {
    throw new AppError(400, 'INVALID_MODEL_DIR', 'Model storage subdirectory escapes models root.');
  }
  return resolved;
}

function resolveArtifactFilePath(artifact: AiModelArtifactSpec): string {
  const dir = resolveArtifactTargetDir(artifact.storageSubDir);
  return resolveSafeModelFilePath(dir, artifact.fileName);
}

function makeIdleDownloadState(totalBytes: number): CleaningModelDownloadState {
  return {
    status: 'idle',
    downloadedBytes: 0,
    totalBytes,
    progress: 0,
    speedBytesPerSec: 0,
    error: null,
    updatedAt: new Date().toISOString(),
  };
}

function toCleaningEp(ep: string): CleaningExecutionProvider {
  if (ep === 'cuda' || ep === 'dml' || ep === 'coreml') return ep;
  return 'cpu';
}

async function inspectOnnxFileMetadata(
  modelId: string,
  filePath: string,
  executionProvider: string
): Promise<CleaningModelOnnxMetadata> {
  return onnxInferenceService.inspectModel(modelId, filePath, toCleaningEp(executionProvider), false);
}

function countDictionaryLines(dictPath: string): string[] {
  const raw = fs.readFileSync(dictPath, 'utf8').replace(/^\uFEFF/, '');
  const tokens = raw.split(/\r?\n/);
  while (tokens.length > 0 && tokens[tokens.length - 1] === '') {
    tokens.pop();
  }
  return tokens;
}

function isArtifactReferencedByOtherInstalledModel(
  targetFilePath: string,
  excludingModelId: string
): boolean {
  const normalizedTarget = path.resolve(targetFilePath);
  for (const entry of getUnifiedModelCatalog()) {
    if (entry.id === excludingModelId || !entry.isDownloadable) continue;
    const usesTarget = entry.artifacts.some(
      (artifact) => path.resolve(resolveArtifactFilePath(artifact)) === normalizedTarget
    );
    if (!usesTarget) continue;

    // Check if the other model actually has its own non-shared artifacts installed
    const otherUniqueArtifacts = entry.artifacts.filter(
      (a) => path.resolve(resolveArtifactFilePath(a)) !== normalizedTarget
    );
    if (
      otherUniqueArtifacts.length > 0 &&
      otherUniqueArtifacts.every((a) => fs.existsSync(resolveArtifactFilePath(a)))
    ) {
      return true;
    }
  }
  return false;
}

export class UnifiedModelManager {
  public getModelsRootDir(): string {
    const root = path.resolve(env.modelsDir);
    fs.mkdirSync(root, { recursive: true });
    return root;
  }

  private buildBundleArtifacts(
    entry: AiModelCatalogEntry,
    overrideUrls?: Record<string, string>
  ): BundleDownloadArtifact[] {
    return entry.artifacts.map((artifact) => ({
      key: `${artifact.role}:${artifact.fileName}`,
      targetDir: resolveArtifactTargetDir(artifact.storageSubDir),
      fileName: artifact.fileName,
      downloadUrl: overrideUrls?.[artifact.fileName] ?? overrideUrls?.[artifact.role] ?? artifact.downloadUrl,
      sizeBytes: artifact.sizeBytes,
      sha256: artifact.sha256,
    }));
  }

  private computeIsActive(entry: AiModelCatalogEntry): boolean {
    if (entry.category === 'image_cleaning') {
      const cfg = settingsService.getCleaningConfig();
      if (entry.task === 'cleaning_detector') {
        return cfg.detectorModelId === entry.id;
      }
      if (entry.task === 'cleaning_inpainter') {
        return cfg.inpainterModelId === entry.id && cfg.inpaintStrategy !== 'flat_background_fill';
      }
      return false;
    }

    if (entry.provider === 'manga_ocr_onnx') {
      const ocrCfg = settingsService.getOcrConfig();
      if (ocrCfg.providerId !== 'manga_ocr_onnx') return false;
      const enc = entry.artifacts.find((a) => a.role === 'encoder_onnx');
      const dec = entry.artifacts.find((a) => a.role === 'decoder_onnx');
      if (!enc || !dec) return false;
      return (
        normalizePathForCompare(ocrCfg.mangaOcrEncoderPath) ===
          normalizePathForCompare(toPosixRelativeModelPath(enc)) &&
        normalizePathForCompare(ocrCfg.mangaOcrDecoderPath) ===
          normalizePathForCompare(toPosixRelativeModelPath(dec))
      );
    }

    if (entry.provider === 'paddle_ocr_onnx') {
      const ocrCfg = settingsService.getOcrConfig();
      if (ocrCfg.providerId !== 'paddle_ocr_onnx') return false;
      if (entry.task === 'paddle_ocr_det') {
        const det = entry.artifacts.find((a) => a.role === 'det_onnx');
        if (!det) return false;
        return (
          normalizePathForCompare(ocrCfg.paddleDetModelPath) ===
          normalizePathForCompare(toPosixRelativeModelPath(det))
        );
      }
      if (entry.task === 'paddle_ocr_rec') {
        const rec = entry.artifacts.find((a) => a.role === 'rec_onnx');
        const dict = entry.artifacts.find((a) => a.role === 'dict');
        if (!rec || !dict) return false;
        return (
          normalizePathForCompare(ocrCfg.paddleRecModelPath) ===
            normalizePathForCompare(toPosixRelativeModelPath(rec)) &&
          normalizePathForCompare(ocrCfg.paddleDictPath) ===
            normalizePathForCompare(toPosixRelativeModelPath(dict))
        );
      }
    }

    if (entry.id === YOLO_LOCAL_MODEL_ID) {
      const detCfg = settingsService.getDetectionConfig();
      return Boolean(detCfg.modelPath.trim());
    }

    return false;
  }

  private getCleaningModelStatus(entry: AiModelCatalogEntry): AiModelStatusRecord {
    const legacy = cleaningModelManager.getModelStatus(entry.id);
    const artifact = entry.artifacts[0];
    const artifactStatus: AiModelArtifactStatus = {
      role: artifact.role,
      label: artifact.label,
      fileName: artifact.fileName,
      relativeModelPath: toPosixRelativeModelPath(artifact),
      localPath: legacy.filePath,
      installed: legacy.installed,
      expectedSizeBytes: artifact.sizeBytes,
      actualSizeBytes: legacy.actualSizeBytes,
      expectedSha256: artifact.sha256,
      actualSha256: null,
      sha256Verified: legacy.sha256Verified,
      sharedArtifact: false,
    };

    const validationDetails: AiModelValidationDetails | null = legacy.onnxMetadata
      ? {
          graphs: [
            {
              role: artifact.role,
              fileName: artifact.fileName,
              metadata: legacy.onnxMetadata,
            },
          ],
        }
      : null;

    return {
      ...entry,
      installed: legacy.installed,
      partiallyInstalled: false,
      active: this.computeIsActive(entry),
      actualSizeBytes: legacy.actualSizeBytes,
      sha256Verified: legacy.sha256Verified,
      validationStatus: legacy.validationStatus,
      validationError: legacy.validationError,
      compatibilityStatus: legacy.compatibilityStatus,
      validationDetails,
      artifactStatuses: [artifactStatus],
      downloadState: legacy.downloadState,
      installedAt: legacy.installedAt,
      verifiedAt: legacy.verifiedAt,
    };
  }

  private getYoloLocalStatus(entry: AiModelCatalogEntry): AiModelStatusRecord {
    const detCfg = settingsService.getDetectionConfig();
    const provider = getDetectionProvider(detCfg.providerId);
    const availability = provider.checkAvailability(detCfg);
    const dbRow = aiModelRepository.findById(YOLO_LOCAL_MODEL_ID);
    const configuredPath = detCfg.modelPath.trim();

    let resolvedPath: string | null = null;
    let fileExists = false;
    let fileSize: number | null = null;
    if (configuredPath) {
      try {
        resolvedPath = fileStorageService.resolveModelFilePath(configuredPath);
        if (fs.existsSync(resolvedPath) && fs.statSync(resolvedPath).isFile()) {
          fileExists = true;
          fileSize = fs.statSync(resolvedPath).size;
        }
      } catch {
        fileExists = false;
      }
    }

    const dbMatchesPath =
      dbRow &&
      resolvedPath &&
      dbRow.artifacts[0]?.localPath &&
      path.resolve(dbRow.artifacts[0].localPath) === path.resolve(resolvedPath);

    let validationStatus: CleaningModelValidationStatus = 'unverified';
    let validationError: string | null = availability.available ? null : availability.reason;
    let validationDetails: AiModelValidationDetails | null = null;
    let compatibilityStatus: AiModelCompatibilityStatus = 'missing_config';

    if (!configuredPath) {
      compatibilityStatus = 'missing_config';
    } else if (!fileExists) {
      compatibilityStatus = 'not_installed';
    } else if (dbMatchesPath && dbRow) {
      validationStatus = dbRow.validation_status;
      validationError = dbRow.validation_error;
      validationDetails = dbRow.validation_details;
      compatibilityStatus =
        validationStatus === 'valid'
          ? 'compatible'
          : validationStatus === 'invalid' || validationStatus === 'corrupted'
            ? 'incompatible'
            : 'compatible';
    } else {
      compatibilityStatus = availability.available ? 'compatible' : 'incompatible';
    }

    const artifactStatuses: AiModelArtifactStatus[] = configuredPath
      ? [
          {
            role: 'onnx_model',
            label: `YOLO ONNX (${detCfg.modelVariant.toUpperCase()})`,
            fileName: path.basename(configuredPath),
            relativeModelPath: configuredPath,
            localPath: fileExists ? resolvedPath : null,
            installed: fileExists,
            expectedSizeBytes: fileSize ?? 0,
            actualSizeBytes: fileSize,
            expectedSha256: '',
            actualSha256: dbMatchesPath ? dbRow?.artifacts[0]?.actualSha256 ?? null : null,
            sha256Verified: false,
            sharedArtifact: false,
          },
        ]
      : [];

    const runtimeNote = !configuredPath
      ? 'No YOLO model path configured. Configure a local .onnx path in Text Region Detection Settings or train custom weights using docs/YOLO_CUSTOM_TRAINING_GUIDE.md.'
      : !fileExists
        ? `Configured file not found at "${configuredPath}". Place your trained YOLO .onnx file there or update the path in Detection Settings.`
        : `Using local ${detCfg.modelVariant.toUpperCase()} weights (${detCfg.inputSize}×${detCfg.inputSize}, EP: ${detCfg.executionProvider}). Existing Phase 5 YOLO detection workflow preserved unchanged.`;

    return {
      ...entry,
      name: `Configured YOLO Detector (${detCfg.modelVariant.toUpperCase()})`,
      version: detCfg.modelVariant,
      installed: fileExists,
      partiallyInstalled: false,
      active: fileExists && availability.available,
      actualSizeBytes: fileSize,
      totalSizeBytes: fileSize ?? 0,
      sha256Verified: false,
      validationStatus,
      validationError,
      compatibilityStatus,
      validationDetails,
      artifactStatuses,
      downloadState: makeIdleDownloadState(fileSize ?? 0),
      installedAt: fileExists && dbMatchesPath ? dbRow?.installed_at ?? null : null,
      verifiedAt: fileExists && dbMatchesPath ? dbRow?.verified_at ?? null : null,
      configuredPath: configuredPath || null,
      runtimeNote,
    };
  }

  private getManagedOcrModelStatus(entry: AiModelCatalogEntry): AiModelStatusRecord {
    const dbRow = aiModelRepository.findById(entry.id);
    const dbArtifactsByName = new Map(
      (dbRow?.artifacts ?? []).map((a) => [a.fileName, a] as const)
    );

    const artifactStatuses: AiModelArtifactStatus[] = entry.artifacts.map((artifact) => {
      const expectedPath = resolveArtifactFilePath(artifact);
      const exists = fs.existsSync(expectedPath) && fs.statSync(expectedPath).isFile();
      const actualSize = exists ? fs.statSync(expectedPath).size : null;
      const dbArt = dbArtifactsByName.get(artifact.fileName);

      return {
        role: artifact.role,
        label: artifact.label,
        fileName: artifact.fileName,
        relativeModelPath: toPosixRelativeModelPath(artifact),
        localPath: exists ? expectedPath : null,
        installed: exists,
        expectedSizeBytes: artifact.sizeBytes,
        actualSizeBytes: actualSize,
        expectedSha256: artifact.sha256,
        actualSha256: dbArt?.actualSha256 ?? null,
        sha256Verified: exists ? Boolean(dbArt?.sha256Verified) : false,
        sharedArtifact: Boolean(artifact.sharedArtifact),
      };
    });

    const installedCount = artifactStatuses.filter((a) => a.installed).length;
    const installed = installedCount === artifactStatuses.length && artifactStatuses.length > 0;
    const partiallyInstalled = installedCount > 0 && installedCount < artifactStatuses.length;
    const actualSizeBytes =
      installedCount > 0
        ? artifactStatuses.reduce((sum, a) => sum + (a.actualSizeBytes ?? 0), 0)
        : null;

    let validationStatus: CleaningModelValidationStatus = 'unverified';
    let validationError: string | null = null;
    let compatibilityStatus: AiModelCompatibilityStatus = 'not_installed';
    let sha256Verified = false;
    let validationDetails: AiModelValidationDetails | null = null;

    if (installed) {
      if (dbRow) {
        validationStatus = dbRow.validation_status;
        validationError = dbRow.validation_error;
        sha256Verified = dbRow.sha256_verified;
        validationDetails = dbRow.validation_details;
      }
      const anyEmpty = artifactStatuses.some(
        (a) => a.actualSizeBytes !== null && a.actualSizeBytes === 0
      );
      if (anyEmpty) {
        validationStatus = 'corrupted';
        validationError = 'One or more model files on disk are empty (0 bytes). Re-download required.';
      }

      if (validationStatus === 'valid') {
        compatibilityStatus = 'compatible';
      } else if (validationStatus === 'invalid' || validationStatus === 'corrupted') {
        compatibilityStatus = 'incompatible';
      } else {
        compatibilityStatus = 'compatible';
      }
    } else if (partiallyInstalled) {
      compatibilityStatus = 'not_installed';
      const missing = artifactStatuses
        .filter((a) => !a.installed)
        .map((a) => a.fileName)
        .join(', ');
      validationError = `Incomplete model bundle. Missing: ${missing}`;
    }

    const downloadState = modelDownloadService.getBundleDownloadState(
      entry.id,
      this.buildBundleArtifacts(entry)
    );

    return {
      ...entry,
      installed,
      partiallyInstalled,
      active: installed && this.computeIsActive(entry),
      actualSizeBytes,
      sha256Verified,
      validationStatus,
      validationError,
      compatibilityStatus,
      validationDetails,
      artifactStatuses,
      downloadState,
      installedAt: installed ? dbRow?.installed_at ?? null : null,
      verifiedAt: installed ? dbRow?.verified_at ?? null : null,
    };
  }

  public getModelStatus(modelId: string): AiModelStatusRecord {
    const entry = findUnifiedCatalogModelById(modelId);
    if (!entry) {
      throw new AppError(404, 'MODEL_NOT_FOUND', `Unknown AI model: ${modelId}`);
    }

    if (entry.category === 'image_cleaning') {
      return this.getCleaningModelStatus(entry);
    }
    if (entry.id === YOLO_LOCAL_MODEL_ID) {
      return this.getYoloLocalStatus(entry);
    }
    return this.getManagedOcrModelStatus(entry);
  }

  public listModelStatuses(): AiModelStatusRecord[] {
    return getUnifiedModelCatalog().map((entry) => this.getModelStatus(entry.id));
  }

  public getOverview(): UnifiedModelsOverview {
    const models = this.listModelStatuses();
    const cleaningCfg = settingsService.getCleaningConfig();
    const ocrCfg = settingsService.getOcrConfig();
    const detCfg = settingsService.getDetectionConfig();

    const activeManga = models.find((m) => m.task === 'manga_ocr' && m.active) ?? null;
    const activePaddleDet = models.find((m) => m.task === 'paddle_ocr_det' && m.active) ?? null;
    const activePaddleRec = models.find((m) => m.task === 'paddle_ocr_rec' && m.active) ?? null;

    const detPathResolved = ocrCfg.paddleDetModelPath.trim()
      ? fileStorageService.resolveModelFilePath(ocrCfg.paddleDetModelPath)
      : '';
    const recPathResolved = ocrCfg.paddleRecModelPath.trim()
      ? fileStorageService.resolveModelFilePath(ocrCfg.paddleRecModelPath)
      : '';
    const dictPathResolved = ocrCfg.paddleDictPath.trim()
      ? fileStorageService.resolveModelFilePath(ocrCfg.paddleDictPath)
      : '';

    const detectionInstalled = Boolean(
      (detPathResolved && fs.existsSync(detPathResolved)) ||
        models.some((m) => m.task === 'paddle_ocr_det' && m.installed)
    );
    const recognitionInstalled = Boolean(
      (recPathResolved &&
        dictPathResolved &&
        fs.existsSync(recPathResolved) &&
        fs.existsSync(dictPathResolved)) ||
        models.some((m) => m.task === 'paddle_ocr_rec' && m.installed)
    );

    const paddleOcrSummary: PaddleOcrComponentsSummary = {
      detectionInstalled,
      activeDetectionModelId: activePaddleDet?.id ?? null,
      activeDetectionPath: ocrCfg.paddleDetModelPath,
      recognitionInstalled,
      activeRecognitionModelId: activePaddleRec?.id ?? null,
      activeRecognitionPath: ocrCfg.paddleRecModelPath,
      activeDictPath: ocrCfg.paddleDictPath,
      orientationNote:
        'Vertical/horizontal line orientation is handled via TypeBubbleX orientation mode and crop rotation; no separate PaddleOCR cls ONNX model is required.',
    };

    const countByCategory = (category: AiModelCatalogEntry['category']) => {
      const subset = models.filter((m) => m.category === category);
      return {
        total: subset.length,
        installed: subset.filter((m) => m.installed).length,
      };
    };

    const ortVersion = onnxInferenceService.getRuntimeVersion();

    return {
      modelsDir: this.getModelsRootDir(),
      onnxRuntimeAvailable: ortVersion !== 'unknown',
      onnxRuntimeVersion: ortVersion,
      nodeVersion: process.version,
      categories: {
        image_cleaning: countByCategory('image_cleaning'),
        ocr: countByCategory('ocr'),
        object_detection: countByCategory('object_detection'),
      },
      activeSelections: {
        cleaningDetectorModelId: cleaningCfg.detectorModelId,
        cleaningInpainterModelId: cleaningCfg.inpainterModelId,
        ocrProviderId: ocrCfg.providerId,
        mangaOcrModelId: activeManga?.id ?? null,
        paddleDetModelId: activePaddleDet?.id ?? null,
        paddleRecModelId: activePaddleRec?.id ?? null,
        yoloConfiguredPath: detCfg.modelPath,
        yoloVariant: detCfg.modelVariant,
      },
      paddleOcrSummary,
      models,
    };
  }

  public startModelDownload(
    modelId: string,
    options?: {
      overrideUrl?: string;
      overrideArtifactUrls?: Record<string, string>;
      allowLocalhostForTest?: boolean;
    }
  ): AiModelStatusRecord {
    const entry = findUnifiedCatalogModelById(modelId);
    if (!entry) {
      throw new AppError(404, 'MODEL_NOT_FOUND', `Unknown AI model: ${modelId}`);
    }
    if (!entry.isDownloadable) {
      throw new AppError(
        400,
        'MODEL_NOT_DOWNLOADABLE',
        `Model "${entry.name}" is locally configured and does not support automatic download. Configure local weights in Settings or see ${entry.docsPath ?? 'documentation'}.`
      );
    }

    if (entry.category === 'image_cleaning') {
      cleaningModelManager.startModelDownload(modelId, {
        overrideUrl: options?.overrideUrl,
        allowLocalhostForTest: options?.allowLocalhostForTest,
      });
      return this.getModelStatus(modelId);
    }

    const bundleArtifacts = this.buildBundleArtifacts(entry, options?.overrideArtifactUrls);
    modelDownloadService.startBundleDownload(entry.id, bundleArtifacts, {
      allowLocalhostForTest: options?.allowLocalhostForTest,
      onCompleted: async (results) => {
        const now = new Date().toISOString();
        const storedArtifacts: StoredAiModelArtifactRecord[] = entry.artifacts.map((spec) => {
          const match = results.find((r) => r.key === `${spec.role}:${spec.fileName}`);
          return {
            role: spec.role,
            fileName: spec.fileName,
            localPath: match?.filePath ?? resolveArtifactFilePath(spec),
            expectedSha256: spec.sha256,
            actualSha256: match?.actualSha256 ?? null,
            sha256Verified: Boolean(match?.sha256Verified),
            sizeBytes: match?.actualSizeBytes ?? spec.sizeBytes,
          };
        });

        const totalActualBytes = storedArtifacts.reduce((s, a) => s + a.sizeBytes, 0);
        const allShaVerified = storedArtifacts.every((a) => a.sha256Verified);

        aiModelRepository.upsert({
          id: entry.id,
          category: entry.category,
          provider: entry.provider,
          task: entry.task,
          version: entry.version,
          repo_id: entry.repoId,
          revision: entry.revision,
          local_dir: entry.artifacts[0]?.storageSubDir ?? '',
          artifacts: storedArtifacts,
          size_bytes: totalActualBytes,
          license: entry.license,
          sha256_verified: allShaVerified,
          validation_status: 'unverified',
          validation_error: null,
          validation_details: null,
          installed_at: now,
          verified_at: null,
          updated_at: now,
        });

        // Automatically run ONNX Runtime graph + dict/vocab validation right after download completes
        try {
          await this.validateInstalledModel(entry.id, { skipSha256: true });
        } catch {
          // Validation status & error are persisted by validateInstalledModel
        }
      },
    });

    return this.getModelStatus(modelId);
  }

  public pauseModelDownload(modelId: string): AiModelStatusRecord {
    const entry = findUnifiedCatalogModelById(modelId);
    if (!entry) {
      throw new AppError(404, 'MODEL_NOT_FOUND', `Unknown AI model: ${modelId}`);
    }
    if (!entry.isDownloadable) {
      throw new AppError(400, 'MODEL_NOT_DOWNLOADABLE', 'This model is not downloadable.');
    }

    if (entry.category === 'image_cleaning') {
      cleaningModelManager.pauseModelDownload(modelId);
      return this.getModelStatus(modelId);
    }

    modelDownloadService.pauseBundleDownload(entry.id, this.buildBundleArtifacts(entry));
    return this.getModelStatus(modelId);
  }

  public cancelModelDownload(modelId: string): AiModelStatusRecord {
    const entry = findUnifiedCatalogModelById(modelId);
    if (!entry) {
      throw new AppError(404, 'MODEL_NOT_FOUND', `Unknown AI model: ${modelId}`);
    }
    if (!entry.isDownloadable) {
      throw new AppError(400, 'MODEL_NOT_DOWNLOADABLE', 'This model is not downloadable.');
    }

    if (entry.category === 'image_cleaning') {
      cleaningModelManager.cancelModelDownload(modelId);
      return this.getModelStatus(modelId);
    }

    modelDownloadService.cancelBundleDownload(entry.id, this.buildBundleArtifacts(entry));
    return this.getModelStatus(modelId);
  }

  public async validateInstalledModel(
    modelId: string,
    options?: { skipSha256?: boolean }
  ): Promise<AiModelStatusRecord> {
    const entry = findUnifiedCatalogModelById(modelId);
    if (!entry) {
      throw new AppError(404, 'MODEL_NOT_FOUND', `Unknown AI model: ${modelId}`);
    }

    if (entry.category === 'image_cleaning') {
      const validated = await cleaningModelManager.validateInstalledModel(modelId, {
        skipSha256: options?.skipSha256,
      });
      // Mirror into unified ai_model_registry so SQLite has a complete unified snapshot
      const now = new Date().toISOString();
      const art = entry.artifacts[0];
      aiModelRepository.upsert({
        id: entry.id,
        category: 'image_cleaning',
        provider: 'cleaning_onnx',
        task: entry.task,
        version: entry.version,
        repo_id: entry.repoId,
        revision: entry.revision,
        local_dir: art.storageSubDir,
        artifacts: [
          {
            role: art.role,
            fileName: art.fileName,
            localPath: validated.filePath ?? resolveArtifactFilePath(art),
            expectedSha256: art.sha256,
            actualSha256: null,
            sha256Verified: validated.sha256Verified,
            sizeBytes: validated.actualSizeBytes ?? art.sizeBytes,
          },
        ],
        size_bytes: validated.actualSizeBytes ?? art.sizeBytes,
        license: entry.license,
        sha256_verified: validated.sha256Verified,
        validation_status: validated.validationStatus,
        validation_error: validated.validationError,
        validation_details: validated.onnxMetadata
          ? {
              graphs: [
                {
                  role: art.role,
                  fileName: art.fileName,
                  metadata: validated.onnxMetadata,
                },
              ],
            }
          : null,
        installed_at: validated.installedAt ?? now,
        verified_at: validated.verifiedAt ?? now,
        updated_at: now,
      });
      return this.getModelStatus(modelId);
    }

    if (entry.id === YOLO_LOCAL_MODEL_ID) {
      return this.validateYoloLocalModel();
    }

    return this.validateManagedOcrModel(entry, options);
  }

  private async validateYoloLocalModel(): Promise<AiModelStatusRecord> {
    const detCfg = settingsService.getDetectionConfig();
    const configuredPath = detCfg.modelPath.trim();
    if (!configuredPath) {
      throw new AppError(
        400,
        'YOLO_MODEL_NOT_CONFIGURED',
        'No YOLO ONNX model path is configured in Detection Settings.'
      );
    }

    const resolvedPath = fileStorageService.resolveModelFilePath(configuredPath);
    if (!fs.existsSync(resolvedPath) || !fs.statSync(resolvedPath).isFile()) {
      throw new AppError(
        404,
        'YOLO_MODEL_NOT_FOUND',
        `Configured YOLO ONNX file not found: ${configuredPath}`
      );
    }

    const now = new Date().toISOString();
    const fileSize = fs.statSync(resolvedPath).size;
    const sha256 = await computeFileSha256(resolvedPath);
    const existingDb = aiModelRepository.findById(YOLO_LOCAL_MODEL_ID);

    try {
      const metadata = await inspectOnnxFileMetadata(
        YOLO_LOCAL_MODEL_ID,
        resolvedPath,
        detCfg.executionProvider
      );
      const hasInput = metadata.inputs.length >= 1;
      const hasOutput = metadata.outputs.length >= 1;
      const valid = hasInput && hasOutput;
      const details: AiModelValidationDetails = {
        graphs: [
          {
            role: 'onnx_model',
            fileName: path.basename(resolvedPath),
            metadata,
          },
        ],
        notes: [
          `Variant: ${detCfg.modelVariant.toUpperCase()}, configured inputSize=${detCfg.inputSize}`,
        ],
      };

      aiModelRepository.upsert({
        id: YOLO_LOCAL_MODEL_ID,
        category: 'object_detection',
        provider: 'yolo_onnx',
        task: 'yolo_detector',
        version: detCfg.modelVariant,
        repo_id: 'local-user-configured',
        revision: 'local',
        local_dir: path.dirname(configuredPath),
        artifacts: [
          {
            role: 'onnx_model',
            fileName: path.basename(resolvedPath),
            localPath: resolvedPath,
            expectedSha256: '',
            actualSha256: sha256,
            sha256Verified: false,
            sizeBytes: fileSize,
          },
        ],
        size_bytes: fileSize,
        license: 'User-provided',
        sha256_verified: false,
        validation_status: valid ? 'valid' : 'invalid',
        validation_error: valid
          ? null
          : 'YOLO ONNX graph is missing expected input or output tensors.',
        validation_details: details,
        installed_at: existingDb?.installed_at ?? now,
        verified_at: now,
        updated_at: now,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      aiModelRepository.upsert({
        id: YOLO_LOCAL_MODEL_ID,
        category: 'object_detection',
        provider: 'yolo_onnx',
        task: 'yolo_detector',
        version: detCfg.modelVariant,
        repo_id: 'local-user-configured',
        revision: 'local',
        local_dir: path.dirname(configuredPath),
        artifacts: [
          {
            role: 'onnx_model',
            fileName: path.basename(resolvedPath),
            localPath: resolvedPath,
            expectedSha256: '',
            actualSha256: sha256,
            sha256Verified: false,
            sizeBytes: fileSize,
          },
        ],
        size_bytes: fileSize,
        license: 'User-provided',
        sha256_verified: false,
        validation_status: 'corrupted',
        validation_error: `ONNX Runtime load failed: ${msg}`,
        validation_details: null,
        installed_at: existingDb?.installed_at ?? now,
        verified_at: now,
        updated_at: now,
      });
    }

    return this.getModelStatus(YOLO_LOCAL_MODEL_ID);
  }

  private async validateManagedOcrModel(
    entry: AiModelCatalogEntry,
    options?: { skipSha256?: boolean }
  ): Promise<AiModelStatusRecord> {
    const status = this.getManagedOcrModelStatus(entry);
    if (!status.installed) {
      throw new AppError(
        400,
        'MODEL_NOT_INSTALLED',
        `Model "${entry.name}" is not completely installed on disk.`
      );
    }

    const existingDb = aiModelRepository.findById(entry.id);
    const existingByName = new Map(
      (existingDb?.artifacts ?? []).map((a) => [a.fileName, a] as const)
    );
    const now = new Date().toISOString();

    const storedArtifacts: StoredAiModelArtifactRecord[] = [];
    let shaMismatchError: string | null = null;

    for (const spec of entry.artifacts) {
      const localPath = resolveArtifactFilePath(spec);
      const sizeBytes = fs.statSync(localPath).size;
      const prev = existingByName.get(spec.fileName);

      let actualSha256 = prev?.actualSha256 ?? null;
      let shaVerified = prev?.sha256Verified ?? false;

      if (!options?.skipSha256 || !actualSha256) {
        actualSha256 = await computeFileSha256(localPath);
        shaVerified =
          spec.sha256.length === 64 && actualSha256.toLowerCase() === spec.sha256.toLowerCase();
        if (spec.sha256.length === 64 && !shaVerified && !shaMismatchError) {
          shaMismatchError = `SHA-256 mismatch for ${spec.fileName} (expected ${spec.sha256.slice(0, 12)}..., got ${actualSha256.slice(0, 12)}...). Re-download the model.`;
        }
      }

      storedArtifacts.push({
        role: spec.role,
        fileName: spec.fileName,
        localPath,
        expectedSha256: spec.sha256,
        actualSha256,
        sha256Verified: shaVerified,
        sizeBytes,
      });
    }

    const totalSizeBytes = storedArtifacts.reduce((s, a) => s + a.sizeBytes, 0);
    const allShaVerified = storedArtifacts.every((a) => a.sha256Verified);

    const persist = (
      validationStatus: CleaningModelValidationStatus,
      validationError: string | null,
      validationDetails: AiModelValidationDetails | null
    ): AiModelStatusRecord => {
      const row: InstalledAiModelRow = {
        id: entry.id,
        category: entry.category,
        provider: entry.provider,
        task: entry.task,
        version: entry.version,
        repo_id: entry.repoId,
        revision: entry.revision,
        local_dir: entry.artifacts[0]?.storageSubDir ?? '',
        artifacts: storedArtifacts,
        size_bytes: totalSizeBytes,
        license: entry.license,
        sha256_verified: allShaVerified,
        validation_status: validationStatus,
        validation_error: validationError,
        validation_details: validationDetails,
        installed_at: existingDb?.installed_at ?? now,
        verified_at: now,
        updated_at: now,
      };
      aiModelRepository.upsert(row);
      return this.getModelStatus(entry.id);
    };

    if (shaMismatchError) {
      return persist('corrupted', shaMismatchError, null);
    }

    const ocrCfg = settingsService.getOcrConfig();
    const ep = ocrCfg.executionProvider || 'cpu';

    try {
      if (entry.task === 'manga_ocr') {
        const encArt = storedArtifacts.find((a) => a.role === 'encoder_onnx');
        const decArt = storedArtifacts.find((a) => a.role === 'decoder_onnx');
        const vocabArt = storedArtifacts.find((a) => a.role === 'vocab');
        if (!encArt || !decArt || !vocabArt) {
          return persist('invalid', 'Manga OCR bundle is missing encoder, decoder, or vocab.', null);
        }

        const vocabTokens = countDictionaryLines(vocabArt.localPath);
        if (vocabTokens.length < 100 || !vocabTokens.includes('[CLS]') || !vocabTokens.includes('[SEP]')) {
          return persist(
            'invalid',
            `Invalid Manga OCR vocab.txt (${vocabTokens.length} tokens; expected [CLS] and [SEP] tokens).`,
            null
          );
        }

        const [encMeta, decMeta] = await Promise.all([
          inspectOnnxFileMetadata(`${entry.id}:encoder`, encArt.localPath, ep),
          inspectOnnxFileMetadata(`${entry.id}:decoder`, decArt.localPath, ep),
        ]);

        const encOk = encMeta.inputs.length >= 1 && encMeta.outputs.length >= 1;
        const decInputs = decMeta.inputs.map((i) => i.name.toLowerCase());
        const decOk =
          decInputs.includes('input_ids') &&
          decInputs.some((n) => n.includes('encoder') || n.includes('hidden')) &&
          decMeta.outputs.length >= 1;

        const details: AiModelValidationDetails = {
          graphs: [
            { role: 'encoder_onnx', fileName: encArt.fileName, metadata: encMeta },
            { role: 'decoder_onnx', fileName: decArt.fileName, metadata: decMeta },
          ],
          vocabSize: vocabTokens.length,
        };

        if (!encOk || !decOk) {
          return persist(
            'invalid',
            `Incompatible Manga OCR ONNX graph. Encoder inputs=[${encMeta.inputs.map((i) => i.name).join(', ')}], Decoder inputs=[${decMeta.inputs.map((i) => i.name).join(', ')}].`,
            details
          );
        }

        return persist('valid', null, details);
      }

      if (entry.task === 'paddle_ocr_det') {
        const detArt = storedArtifacts.find((a) => a.role === 'det_onnx');
        if (!detArt) {
          return persist('invalid', 'Missing PaddleOCR detection ONNX artifact.', null);
        }
        const detMeta = await inspectOnnxFileMetadata(entry.id, detArt.localPath, ep);
        const detOk = detMeta.inputs.length >= 1 && detMeta.outputs.length >= 1;
        const details: AiModelValidationDetails = {
          graphs: [{ role: 'det_onnx', fileName: detArt.fileName, metadata: detMeta }],
        };
        if (!detOk) {
          return persist('invalid', 'Unexpected PaddleOCR detection ONNX signature.', details);
        }
        return persist('valid', null, details);
      }

      if (entry.task === 'paddle_ocr_rec') {
        const recArt = storedArtifacts.find((a) => a.role === 'rec_onnx');
        const dictArt = storedArtifacts.find((a) => a.role === 'dict');
        if (!recArt || !dictArt) {
          return persist('invalid', 'Missing PaddleOCR recognition ONNX or dictionary artifact.', null);
        }

        const dictTokens = countDictionaryLines(dictArt.localPath);
        if (dictTokens.length === 0) {
          return persist('invalid', 'PaddleOCR character dictionary is empty.', null);
        }

        const recMeta = await inspectOnnxFileMetadata(entry.id, recArt.localPath, ep);
        const outShape = recMeta.outputs[0]?.shape ?? [];
        const numClasses = Number(outShape[outShape.length - 1] ?? 0);
        const ctcAligned =
          numClasses > 0 &&
          (dictTokens.length + 2 === numClasses ||
            dictTokens.length + 1 === numClasses ||
            dictTokens.length === numClasses ||
            dictTokens.length + 3 === numClasses);

        const details: AiModelValidationDetails = {
          graphs: [{ role: 'rec_onnx', fileName: recArt.fileName, metadata: recMeta }],
          dictionaryEntries: dictTokens.length,
        };

        if (!ctcAligned) {
          return persist(
            'invalid',
            `PaddleOCR CTC dictionary mismatch: rec.onnx outputs ${numClasses} classes but ${dictArt.fileName} has ${dictTokens.length} entries.`,
            details
          );
        }

        return persist('valid', null, details);
      }

      return persist('invalid', `Unsupported validation task: ${entry.task}`, null);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'ONNX Runtime graph load failed.';
      return persist('corrupted', `ONNX load failed: ${msg}`, null);
    }
  }

  public activateModel(modelId: string): UnifiedModelsOverview {
    const entry = findUnifiedCatalogModelById(modelId);
    if (!entry) {
      throw new AppError(404, 'MODEL_NOT_FOUND', `Unknown AI model: ${modelId}`);
    }
    if (entry.id === YOLO_LOCAL_MODEL_ID) {
      throw new AppError(
        400,
        'YOLO_LOCAL_ONLY',
        'YOLO detection model paths are configured directly in Text Region Detection Settings.'
      );
    }

    const status = this.getModelStatus(modelId);
    if (!status.installed) {
      throw new AppError(
        400,
        'MODEL_NOT_INSTALLED',
        `Download "${entry.name}" before selecting it as the active model.`
      );
    }
    if (status.validationStatus === 'corrupted' || status.validationStatus === 'invalid') {
      throw new AppError(
        422,
        'MODEL_INVALID',
        `Cannot activate "${entry.name}" because validation failed: ${status.validationError ?? 'incompatible model'}.`
      );
    }

    if (entry.category === 'image_cleaning') {
      const cfg = settingsService.getCleaningConfig();
      if (entry.task === 'cleaning_detector') {
        settingsService.updateSettings({
          cleaning_config: {
            ...cfg,
            detectorModelId: entry.id,
          },
        });
      } else if (entry.task === 'cleaning_inpainter') {
        settingsService.updateSettings({
          cleaning_config: {
            ...cfg,
            inpainterModelId: entry.id,
            inpaintStrategy:
              entry.id === 'aot-inpainting-onnx' ? 'aot_inpainting_onnx' : 'lama_manga_onnx',
          },
        });
      }
      return this.getOverview();
    }

    if (entry.task === 'manga_ocr') {
      const ocrCfg = settingsService.getOcrConfig();
      const enc = entry.artifacts.find((a) => a.role === 'encoder_onnx');
      const dec = entry.artifacts.find((a) => a.role === 'decoder_onnx');
      const vocab = entry.artifacts.find((a) => a.role === 'vocab');
      if (!enc || !dec || !vocab) {
        throw new AppError(500, 'MODEL_SPEC_INVALID', 'Manga OCR artifact specification incomplete.');
      }
      settingsService.updateSettings({
        ocr_config: {
          ...ocrCfg,
          providerId: 'manga_ocr_onnx',
          mangaOcrEncoderPath: toPosixRelativeModelPath(enc),
          mangaOcrDecoderPath: toPosixRelativeModelPath(dec),
          mangaOcrVocabPath: toPosixRelativeModelPath(vocab),
        },
      });
      return this.getOverview();
    }

    if (entry.task === 'paddle_ocr_det') {
      const ocrCfg = settingsService.getOcrConfig();
      const det = entry.artifacts.find((a) => a.role === 'det_onnx');
      if (!det) {
        throw new AppError(500, 'MODEL_SPEC_INVALID', 'PaddleOCR det artifact missing.');
      }
      settingsService.updateSettings({
        ocr_config: {
          ...ocrCfg,
          paddleDetModelPath: toPosixRelativeModelPath(det),
        },
      });
      return this.getOverview();
    }

    if (entry.task === 'paddle_ocr_rec') {
      const ocrCfg = settingsService.getOcrConfig();
      const rec = entry.artifacts.find((a) => a.role === 'rec_onnx');
      const dict = entry.artifacts.find((a) => a.role === 'dict');
      if (!rec || !dict) {
        throw new AppError(500, 'MODEL_SPEC_INVALID', 'PaddleOCR rec/dict artifacts missing.');
      }
      settingsService.updateSettings({
        ocr_config: {
          ...ocrCfg,
          providerId: 'paddle_ocr_onnx',
          paddleRecModelPath: toPosixRelativeModelPath(rec),
          paddleDictPath: toPosixRelativeModelPath(dict),
        },
      });
      return this.getOverview();
    }

    return this.getOverview();
  }

  public async removeModel(modelId: string): Promise<AiModelStatusRecord> {
    const entry = findUnifiedCatalogModelById(modelId);
    if (!entry) {
      throw new AppError(404, 'MODEL_NOT_FOUND', `Unknown AI model: ${modelId}`);
    }
    if (!entry.isDownloadable) {
      throw new AppError(
        400,
        'MODEL_NOT_REMOVABLE',
        'Locally configured YOLO weights are not managed by TypeBubbleX and will not be deleted.'
      );
    }

    if (entry.category === 'image_cleaning') {
      await cleaningModelManager.removeModel(modelId);
      aiModelRepository.deleteById(modelId);
      return this.getModelStatus(modelId);
    }

    const bundleArtifacts = this.buildBundleArtifacts(entry);
    modelDownloadService.cancelBundleDownload(entry.id, bundleArtifacts);

    const modelsRoot = this.getModelsRootDir();
    for (const artifact of entry.artifacts) {
      const targetPath = resolveArtifactFilePath(artifact);
      if (!targetPath.startsWith(modelsRoot + path.sep)) {
        continue;
      }

      // Release cached ONNX sessions / dict caches before unlinking
      await releaseOcrModelCachesForPath(targetPath);

      // Protect shared files (such as Manga OCR vocab.txt) still used by another installed variant
      if (
        artifact.sharedArtifact &&
        isArtifactReferencedByOtherInstalledModel(targetPath, entry.id)
      ) {
        continue;
      }

      for (const candidate of [targetPath, `${targetPath}.part`]) {
        if (fs.existsSync(candidate)) {
          try {
            fs.unlinkSync(candidate);
          } catch {
            // Ignore unlink failure
          }
        }
      }
    }

    aiModelRepository.deleteById(entry.id);
    modelDownloadService.clearState(entry.id);
    return this.getModelStatus(modelId);
  }
}

export const unifiedModelManager = new UnifiedModelManager();
