import fs from 'node:fs';
import path from 'node:path';
import type {
  CleaningExecutionProvider,
  CleaningModelCatalogEntry,
  CleaningModelOnnxMetadata,
  CleaningModelStatusRecord,
  CleaningModelValidationStatus,
} from '../../../shared/types/phase7a.ts';
import { env } from '../../config/env.ts';
import { cleaningRepository } from '../../repositories/cleaningRepository.ts';
import { settingsService } from '../settingsService.ts';
import { CLEANING_MODEL_CATALOG, findCatalogModelById } from './modelCatalog.ts';
import {
  computeFileSha256,
  modelDownloadService,
  resolveSafeModelFilePath,
} from './modelDownloadService.ts';
import { onnxInferenceService } from './onnxInferenceService.ts';
import { gpuDiagnosticsService } from '../runtime/gpuDiagnosticsService.ts';

function validateGraphCompatibility(
  model: CleaningModelCatalogEntry,
  metadata: CleaningModelOnnxMetadata
): { compatible: boolean; error: string | null } {
  const inputNames = metadata.inputs.map((i) => i.name.toLowerCase());
  const outputNames = metadata.outputs.map((o) => o.name.toLowerCase());

  if (model.kind === 'detector') {
    const isInstanceSeg = model.capability === 'instance_segmentation';
    if (isInstanceSeg) {
      const hasInput = inputNames.some(
        (n) => n === 'input' || n.includes('image') || n === 'pixel_values'
      );
      const hasDets = outputNames.some((n) => n === 'dets' || n.includes('box'));
      const hasLabels = outputNames.some((n) => n.includes('label') || n.includes('logit'));
      const hasMasks = outputNames.some((n) => n.includes('mask'));
      if (!hasInput || !hasDets || !hasLabels || !hasMasks) {
        return {
          compatible: false,
          error: `Unexpected RF-DETR instance-segmentation ONNX signature. Expected input + dets/labels/masks, got Inputs=[${metadata.inputs.map((i) => i.name).join(', ')}], Outputs=[${metadata.outputs.map((o) => o.name).join(', ')}].`,
        };
      }
      return { compatible: true, error: null };
    }

    const hasImages = inputNames.some((n) => n.includes('image') || n === 'pixel_values');
    const hasBoxes = outputNames.some((n) => n.includes('box'));
    const hasLabels = outputNames.some((n) => n.includes('label') || n.includes('logit'));
    const hasScores = outputNames.some((n) => n.includes('score') || n.includes('logit'));
    if (!hasImages || !hasBoxes || !hasLabels || !hasScores) {
      return {
        compatible: false,
        error: `Unexpected detector ONNX signature. Inputs=[${metadata.inputs.map((i) => i.name).join(', ')}], Outputs=[${metadata.outputs.map((o) => o.name).join(', ')}].`,
      };
    }
    return { compatible: true, error: null };
  }

  // Inpainter compatibility: expects image + mask inputs (or 4-channel combined input) and 1 image output
  const hasImageAndMask =
    metadata.inputs.length >= 2 &&
    inputNames.some((n) => n.includes('image') || n === 'img' || n === 'input') &&
    inputNames.some((n) => n.includes('mask'));
  const hasFourChannelSingle =
    metadata.inputs.length === 1 &&
    metadata.inputs[0].shape.length === 4 &&
    metadata.inputs[0].shape[1] === 4;

  if ((!hasImageAndMask && !hasFourChannelSingle) || metadata.outputs.length < 1) {
    return {
      compatible: false,
      error: `Unexpected inpainter ONNX signature. Inputs=[${metadata.inputs.map((i) => i.name).join(', ')}], Outputs=[${metadata.outputs.map((o) => o.name).join(', ')}].`,
    };
  }

  return { compatible: true, error: null };
}

export class ModelManager {
  public getModelsDir(): string {
    const dir = path.resolve(env.modelsDir, 'cleaning');
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  }

  public getCatalog(): CleaningModelCatalogEntry[] {
    return CLEANING_MODEL_CATALOG;
  }

  public getModelStatus(modelId: string): CleaningModelStatusRecord {
    const entry = findCatalogModelById(modelId);
    if (!entry) {
      throw new Error(`Unknown cleaning model: ${modelId}`);
    }

    const modelsDir = this.getModelsDir();
    const expectedPath = resolveSafeModelFilePath(modelsDir, entry.fileName);
    const dbRow = cleaningRepository.findInstalledModelById(entry.id);
    const downloadState = modelDownloadService.getDownloadState(entry, modelsDir);

    const diskPath = dbRow?.local_path && fs.existsSync(dbRow.local_path)
      ? dbRow.local_path
      : fs.existsSync(expectedPath)
        ? expectedPath
        : null;

    const installed = diskPath !== null && fs.statSync(diskPath).isFile();
    const actualSizeBytes = installed && diskPath ? fs.statSync(diskPath).size : null;

    let validationStatus: CleaningModelValidationStatus = 'unverified';
    let validationError: string | null = null;
    let compatibilityStatus: 'compatible' | 'incompatible' | 'not_installed' = 'not_installed';
    let sha256Verified = false;
    let onnxMetadata: CleaningModelOnnxMetadata | null = null;

    if (installed) {
      if (dbRow) {
        validationStatus = dbRow.validation_status;
        validationError = dbRow.validation_error;
        sha256Verified = dbRow.sha256_verified;
        onnxMetadata = dbRow.onnx_metadata;
      }
      if (actualSizeBytes !== null && actualSizeBytes < 1024) {
        validationStatus = 'corrupted';
        validationError = 'Model file on disk is unexpectedly small or truncated.';
      }
      if (validationStatus === 'valid') {
        compatibilityStatus = 'compatible';
      } else if (validationStatus === 'invalid' || validationStatus === 'corrupted') {
        compatibilityStatus = 'incompatible';
      } else {
        compatibilityStatus = 'compatible';
      }
    }

    return {
      ...entry,
      installed,
      filePath: diskPath,
      actualSizeBytes,
      sha256Verified,
      validationStatus,
      validationError,
      compatibilityStatus,
      onnxMetadata,
      downloadState,
      installedAt: installed ? dbRow?.installed_at ?? null : null,
      verifiedAt: installed ? dbRow?.verified_at ?? null : null,
    };
  }

  public listModelStatuses(): CleaningModelStatusRecord[] {
    return CLEANING_MODEL_CATALOG.map((entry) => this.getModelStatus(entry.id));
  }

  public startModelDownload(
    modelId: string,
    options?: { overrideUrl?: string; allowLocalhostForTest?: boolean }
  ): CleaningModelStatusRecord {
    const entry = findCatalogModelById(modelId);
    if (!entry) {
      throw new Error(`Unknown cleaning model: ${modelId}`);
    }

    const modelsDir = this.getModelsDir();
    modelDownloadService.startDownload(entry, {
      targetDir: modelsDir,
      overrideUrl: options?.overrideUrl,
      allowLocalhostForTest: options?.allowLocalhostForTest,
      onCompleted: async ({ filePath, actualSizeBytes, actualSha256, sha256Verified }) => {
        const now = new Date().toISOString();
        cleaningRepository.upsertInstalledModel({
          id: entry.id,
          kind: entry.kind,
          repo_id: entry.repoId,
          revision: entry.revision,
          file_name: entry.fileName,
          local_path: filePath,
          expected_sha256: entry.sha256,
          actual_sha256: actualSha256,
          sha256_verified: sha256Verified,
          size_bytes: actualSizeBytes,
          license: entry.license,
          validation_status: 'unverified',
          validation_error: null,
          onnx_metadata: null,
          installed_at: now,
          verified_at: null,
          updated_at: now,
        });

        // Automatically validate ONNX session graph after download completes
        try {
          await this.validateInstalledModel(entry.id, { skipSha256: true });
        } catch {
          // Validation status & error are persisted by validateInstalledModel
        }
      },
    });

    return this.getModelStatus(modelId);
  }

  public pauseModelDownload(modelId: string): CleaningModelStatusRecord {
    const entry = findCatalogModelById(modelId);
    if (!entry) throw new Error(`Unknown cleaning model: ${modelId}`);
    modelDownloadService.pauseDownload(entry, this.getModelsDir());
    return this.getModelStatus(modelId);
  }

  public cancelModelDownload(modelId: string): CleaningModelStatusRecord {
    const entry = findCatalogModelById(modelId);
    if (!entry) throw new Error(`Unknown cleaning model: ${modelId}`);
    modelDownloadService.cancelDownload(entry, this.getModelsDir());
    return this.getModelStatus(modelId);
  }

  /**
   * Registers an already-present local ONNX file (e.g., manually placed into data/models/cleaning
   * or used in automated test fixtures) and validates it.
   */
  public async registerLocalModelFile(
    modelId: string,
    localFilePath: string,
    options?: { skipSha256?: boolean }
  ): Promise<CleaningModelStatusRecord> {
    const entry = findCatalogModelById(modelId);
    if (!entry) throw new Error(`Unknown cleaning model: ${modelId}`);

    const resolved = path.resolve(localFilePath);
    if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
      throw new Error(`Model file not found at ${resolved}`);
    }

    const now = new Date().toISOString();
    cleaningRepository.upsertInstalledModel({
      id: entry.id,
      kind: entry.kind,
      repo_id: entry.repoId,
      revision: entry.revision,
      file_name: entry.fileName,
      local_path: resolved,
      expected_sha256: entry.sha256,
      actual_sha256: null,
      sha256_verified: false,
      size_bytes: fs.statSync(resolved).size,
      license: entry.license,
      validation_status: 'unverified',
      validation_error: null,
      onnx_metadata: null,
      installed_at: now,
      verified_at: null,
      updated_at: now,
    });

    return this.validateInstalledModel(modelId, options);
  }

  public async validateInstalledModel(
    modelId: string,
    options?: {
      skipSha256?: boolean;
      executionProvider?: CleaningExecutionProvider;
    }
  ): Promise<CleaningModelStatusRecord> {
    const entry = findCatalogModelById(modelId);
    if (!entry) throw new Error(`Unknown cleaning model: ${modelId}`);

    const status = this.getModelStatus(modelId);
    if (!status.installed || !status.filePath) {
      throw new Error(`Model "${entry.name}" is not installed locally.`);
    }

    const existingDb = cleaningRepository.findInstalledModelById(entry.id);
    const now = new Date().toISOString();
    const actualSizeBytes = fs.statSync(status.filePath).size;

    let actualSha256 = existingDb?.actual_sha256 ?? null;
    let sha256Verified = existingDb?.sha256_verified ?? false;

    if (!options?.skipSha256) {
      actualSha256 = await computeFileSha256(status.filePath);
      sha256Verified =
        entry.sha256.length === 64 && actualSha256.toLowerCase() === entry.sha256.toLowerCase();
      if (entry.sha256.length === 64 && !sha256Verified) {
        cleaningRepository.upsertInstalledModel({
          id: entry.id,
          kind: entry.kind,
          repo_id: entry.repoId,
          revision: entry.revision,
          file_name: entry.fileName,
          local_path: status.filePath,
          expected_sha256: entry.sha256,
          actual_sha256: actualSha256,
          sha256_verified: false,
          size_bytes: actualSizeBytes,
          license: entry.license,
          validation_status: 'corrupted',
          validation_error: `SHA-256 digest mismatch (expected ${entry.sha256.slice(0, 12)}..., got ${actualSha256.slice(0, 12)}...). Re-download the model.`,
          onnx_metadata: null,
          installed_at: existingDb?.installed_at ?? now,
          verified_at: now,
          updated_at: now,
        });
        return this.getModelStatus(modelId);
      }
    }

    const ep = options?.executionProvider ?? settingsService.getCleaningConfig().executionProvider;
    try {
      const onnxMetadata = await onnxInferenceService.inspectModel(
        entry.id,
        status.filePath,
        ep,
        false
      );
      const compat = validateGraphCompatibility(entry, onnxMetadata);

      cleaningRepository.upsertInstalledModel({
        id: entry.id,
        kind: entry.kind,
        repo_id: entry.repoId,
        revision: entry.revision,
        file_name: entry.fileName,
        local_path: status.filePath,
        expected_sha256: entry.sha256,
        actual_sha256: actualSha256,
        sha256_verified: sha256Verified,
        size_bytes: actualSizeBytes,
        license: entry.license,
        validation_status: compat.compatible ? 'valid' : 'invalid',
        validation_error: compat.error,
        onnx_metadata: onnxMetadata,
        installed_at: existingDb?.installed_at ?? now,
        verified_at: now,
        updated_at: now,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to initialize ONNX Runtime session.';
      const isGpuRuntimeErr = gpuDiagnosticsService.isGpuRuntimeError(err);
      cleaningRepository.upsertInstalledModel({
        id: entry.id,
        kind: entry.kind,
        repo_id: entry.repoId,
        revision: entry.revision,
        file_name: entry.fileName,
        local_path: status.filePath,
        expected_sha256: entry.sha256,
        actual_sha256: actualSha256,
        sha256_verified: sha256Verified,
        size_bytes: actualSizeBytes,
        license: entry.license,
        validation_status: isGpuRuntimeErr ? 'invalid' : 'corrupted',
        validation_error: isGpuRuntimeErr ? msg : `ONNX load failed: ${msg}`,
        onnx_metadata: null,
        installed_at: existingDb?.installed_at ?? now,
        verified_at: now,
        updated_at: now,
      });
    }

    return this.getModelStatus(modelId);
  }

  public async removeModel(modelId: string): Promise<CleaningModelStatusRecord> {
    const entry = findCatalogModelById(modelId);
    if (!entry) throw new Error(`Unknown cleaning model: ${modelId}`);

    modelDownloadService.cancelDownload(entry, this.getModelsDir());
    await onnxInferenceService.releaseSessionsForModel(modelId);

    const modelsDir = this.getModelsDir();
    const expectedPath = resolveSafeModelFilePath(modelsDir, entry.fileName);
    const dbRow = cleaningRepository.findInstalledModelById(modelId);

    // Only unlink files safely confined within the managed cleaning models directory
    const candidates = new Set<string>([expectedPath, `${expectedPath}.part`]);
    if (dbRow?.local_path && dbRow.local_path.startsWith(modelsDir + path.sep)) {
      candidates.add(dbRow.local_path);
    }
    for (const filePath of candidates) {
      if (fs.existsSync(filePath)) {
        try {
          fs.unlinkSync(filePath);
        } catch {
          // Ignore unlink errors
        }
      }
    }

    cleaningRepository.deleteInstalledModel(modelId);
    modelDownloadService.clearState(modelId);
    return this.getModelStatus(modelId);
  }
}

export const modelManager = new ModelManager();
