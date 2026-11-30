import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as ort from 'onnxruntime-node';
import { createExpressApp } from '../app.ts';
import { runMigrations } from '../db/migrator.ts';
import { AppError } from '../middleware/errorHandler.ts';
import { onnxInferenceService } from '../services/cleaning/onnxInferenceService.ts';
import { PaddleOcrOnnxProvider } from '../services/ocr/ocrProvider.ts';
import {
  GPU_EP_ERROR_CODE,
  buildMinimalConvOnnxModel,
  gpuDiagnosticsService,
} from '../services/runtime/gpuDiagnosticsService.ts';
import {
  isCudaOutOfMemoryError,
  registerGpuSessionReleaser,
  releaseOtherGpuSessions,
} from '../services/runtime/gpuSessionCoordinator.ts';

async function main(): Promise<void> {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'typebubblex-gpu-verify-'));
  console.log('=== TypeBubbleX GPU / CUDA / cuDNN Verification Suite ===\n');

  try {
    // 1. Verify ONNX Runtime version & requirements metadata
    const liveSnap = gpuDiagnosticsService.getDiagnosticsSnapshot({ forceRefresh: true });
    assert.equal(
      liveSnap.onnxRuntimeVersion,
      '1.31.1',
      `Expected onnxruntime-node 1.31.1 without version drift, got ${liveSnap.onnxRuntimeVersion}`
    );
    assert.equal(liveSnap.expectedCudaVersion, '12.x', 'Expected CUDA 12.x requirement');
    assert.equal(liveSnap.expectedCudnnVersion, '9.x', 'Expected cuDNN 9.x requirement');
    console.log(
      `[PASS] ONNX Runtime v${liveSnap.onnxRuntimeVersion} -> requires CUDA ${liveSnap.expectedCudaVersion} + cuDNN ${liveSnap.expectedCudnnVersion}`
    );

    // 2. Verify all diagnostic states on synthetic Linux library layouts
    const mockEpPresent = {
      cudaEpBinaryFound: true,
      cudaEpBinaryPath: '/mock/libonnxruntime_providers_cuda.so',
      sharedEpBinaryFound: true,
    };
    const mockGpu = {
      gpuDetected: true,
      gpuName: 'NVIDIA GeForce RTX 4090',
      driverVersion: '550.54.15',
    };

    // 2a. Missing EP binary
    const diagMissingEp = gpuDiagnosticsService.getDiagnosticsSnapshot({
      platformOverride: 'linux',
      archOverride: 'x64',
      cudaEpBinaryOverride: {
        cudaEpBinaryFound: false,
        cudaEpBinaryPath: null,
        sharedEpBinaryFound: false,
      },
      gpuHardwareOverride: mockGpu,
      candidateDirsOverride: [],
      runtimeSearchPathsOverride: [],
      ldconfigPathsOverride: [],
    });
    assert.equal(diagMissingEp.status, 'missing_ep_binaries');
    assert.equal(diagMissingEp.cudaAvailable, false);

    // 2b. Missing CUDA 12
    const emptyLibDir = path.join(tempRoot, 'empty-libs');
    fs.mkdirSync(emptyLibDir, { recursive: true });
    const diagMissingCuda = gpuDiagnosticsService.getDiagnosticsSnapshot({
      platformOverride: 'linux',
      archOverride: 'x64',
      cudaEpBinaryOverride: mockEpPresent,
      gpuHardwareOverride: mockGpu,
      candidateDirsOverride: [emptyLibDir],
      runtimeSearchPathsOverride: [emptyLibDir],
      ldconfigPathsOverride: [],
    });
    assert.equal(diagMissingCuda.status, 'missing_cuda');

    // 2c. cuDNN 8 mismatch
    const cudnn8Dir = path.join(tempRoot, 'cudnn8-libs');
    fs.mkdirSync(cudnn8Dir, { recursive: true });
    for (const f of ['libcudart.so.12', 'libcublas.so.12', 'libcublasLt.so.12', 'libcudnn.so.8']) {
      fs.writeFileSync(path.join(cudnn8Dir, f), 'stub');
    }
    const diagCudnn8 = gpuDiagnosticsService.getDiagnosticsSnapshot({
      platformOverride: 'linux',
      archOverride: 'x64',
      cudaEpBinaryOverride: mockEpPresent,
      gpuHardwareOverride: mockGpu,
      candidateDirsOverride: [cudnn8Dir],
      runtimeSearchPathsOverride: [cudnn8Dir],
      ldconfigPathsOverride: [],
    });
    assert.equal(diagCudnn8.status, 'cudnn_version_mismatch');
    assert.ok(diagCudnn8.libraries.cudnn.incompatibleVersionFound?.includes('8'));

    // 2d. Missing unversioned libcudnn.so symlink (exact user failure mode!)
    const missingSymlinkDir = path.join(tempRoot, 'cudnn9-no-symlink');
    fs.mkdirSync(missingSymlinkDir, { recursive: true });
    for (const f of [
      'libcudart.so.12',
      'libcublas.so.12',
      'libcublasLt.so.12',
      'libcudnn.so.9',
      'libcudnn_cnn.so.9',
    ]) {
      fs.writeFileSync(path.join(missingSymlinkDir, f), 'stub');
    }
    const diagMissingSymlink = gpuDiagnosticsService.getDiagnosticsSnapshot({
      platformOverride: 'linux',
      archOverride: 'x64',
      cudaEpBinaryOverride: mockEpPresent,
      gpuHardwareOverride: mockGpu,
      candidateDirsOverride: [missingSymlinkDir],
      runtimeSearchPathsOverride: [missingSymlinkDir],
      ldconfigPathsOverride: [],
    });
    assert.equal(diagMissingSymlink.status, 'missing_cudnn_symlink');
    assert.equal(diagMissingSymlink.libraries.cudnn.found, true);
    assert.equal(diagMissingSymlink.libraries.cudnnUnversioned.found, false);
    assert.equal(diagMissingSymlink.libraries.cudnnUnversioned.symlinkMissing, true);

    // 2e. Verify scripts/cudaEnvHelper.mjs creates the libcudnn.so bridge symlink & updates LD_LIBRARY_PATH
    const { resolveLocalCudaEnvironment } = await import('../../scripts/cudaEnvHelper.mjs');
    const bridgeDir = path.join(tempRoot, 'bridge');
    const envRes = resolveLocalCudaEnvironment({
      platform: 'linux',
      baseEnv: { LD_LIBRARY_PATH: '' },
      candidateDirs: [missingSymlinkDir],
      ldconfigPaths: [],
      bridgeDir,
    });
    assert.equal(envRes.bridgeDir, path.resolve(bridgeDir));
    assert.ok(
      envRes.createdSymlinks.some((s: { link: string }) => path.basename(s.link) === 'libcudnn.so'),
      'Expected libcudnn.so symlink to be created'
    );
    assert.ok(
      envRes.createdSymlinks.some(
        (s: { link: string }) => path.basename(s.link) === 'libcudnn_cnn.so'
      ),
      'Expected libcudnn_cnn.so companion symlink to be created'
    );
    assert.ok(
      fs.lstatSync(path.join(bridgeDir, 'libcudnn.so')).isSymbolicLink(),
      'Expected real symlink at bridge/libcudnn.so'
    );
    const bridgedLdPaths = String(envRes.env.LD_LIBRARY_PATH).split(':');
    assert.ok(bridgedLdPaths.includes(path.resolve(bridgeDir)));
    assert.ok(bridgedLdPaths.includes(path.resolve(missingSymlinkDir)));

    // Re-run diagnostics with the bridged LD_LIBRARY_PATH -> must now be READY!
    const diagAfterBridge = gpuDiagnosticsService.getDiagnosticsSnapshot({
      platformOverride: 'linux',
      archOverride: 'x64',
      cudaEpBinaryOverride: mockEpPresent,
      gpuHardwareOverride: mockGpu,
      candidateDirsOverride: bridgedLdPaths,
      runtimeSearchPathsOverride: bridgedLdPaths,
      ldconfigPathsOverride: [],
    });
    assert.equal(diagAfterBridge.status, 'ready');
    assert.equal(diagAfterBridge.cudaAvailable, true);
    assert.equal(diagAfterBridge.libraries.cudnnUnversioned.found, true);

    // 2f. Unconfigured LD_LIBRARY_PATH (libs exist with symlink, but not in search path)
    const diagUnconfiguredPath = gpuDiagnosticsService.getDiagnosticsSnapshot({
      platformOverride: 'linux',
      archOverride: 'x64',
      cudaEpBinaryOverride: mockEpPresent,
      gpuHardwareOverride: mockGpu,
      candidateDirsOverride: bridgedLdPaths,
      runtimeSearchPathsOverride: [],
      ldconfigPathsOverride: [],
    });
    assert.equal(diagUnconfiguredPath.status, 'library_path_unconfigured');
    assert.ok(diagUnconfiguredPath.recommendedLdLibraryPath?.includes(path.resolve(bridgeDir)));

    // 2g. CUDA 13 / statically-linked cudart EP binary with missing cuDNN on Arch Linux (e.g. RTX 5050 + Driver 620.x)
    const diagStaticCudaMissingCudnn = gpuDiagnosticsService.getDiagnosticsSnapshot({
      platformOverride: 'linux',
      archOverride: 'x64',
      cudaEpBinaryOverride: mockEpPresent,
      elfInspectionOverride: {
        detectedCudaMajor: '13',
        cudartNeeded: false,
        cublasNeeded: false,
        cublasLtNeeded: false,
        resolvedPaths: [],
        missingSharedLibs: [],
      },
      gpuHardwareOverride: {
        gpuDetected: true,
        gpuName: 'NVIDIA GeForce RTX 5050',
        driverVersion: '620.73.04',
      },
      linuxDistroOverride: 'arch',
      candidateDirsOverride: [emptyLibDir],
      runtimeSearchPathsOverride: [],
      ldconfigPathsOverride: [],
    });
    assert.equal(diagStaticCudaMissingCudnn.expectedCudaVersion, '13.x');
    assert.equal(diagStaticCudaMissingCudnn.status, 'missing_cudnn');
    assert.equal(diagStaticCudaMissingCudnn.libraries.cudart.found, true);
    assert.equal(diagStaticCudaMissingCudnn.libraries.cudnn.found, false);
    assert.ok(diagStaticCudaMissingCudnn.recommendations[0]?.includes('pacman -S cudnn'));

    console.log(
      '[PASS] All 7 CUDA 12/13 & cuDNN diagnostic classifications + libcudnn.so symlink bridge verified'
    );

    // 3. Verify diagnostic formatting for the user's exact error message
    const userExactError = new Error(
      "Non-zero status code returned while running Conv node. Name:'Conv.0' Status Message: NOT_IMPLEMENTED: cuDNN is unavailable or disabled for CUDA Execution Provider: dlopen failed for libcudnn.so: libcudnn.so: cannot open shared object file: No such file or directory"
    );
    assert.equal(gpuDiagnosticsService.isGpuRuntimeError(userExactError), true);
    const formatted = gpuDiagnosticsService.formatGpuExecutionError(
      userExactError,
      'cuda',
      diagMissingSymlink
    );
    assert.ok(formatted.includes('CUDA 12.x + cuDNN 9.x'));
    assert.ok(formatted.includes('missing_cudnn_symlink'));
    assert.ok(formatted.includes('npm run dev:cuda'));
    assert.ok(formatted.includes('NOT silently switch to CPU'));
    console.log('[PASS] Actionable error formatting for exact Conv.0 libcudnn.so crash verified');

    // 3b. Verify CUDA OOM & CUBLAS failure 3 detection, VRAM diagnostic formatting, and cross-pipeline GPU eviction
    const cublasOomError = new Error(
      'CUBLAS failure 3: the resource allocation failed ; GPU=0 ; file=cuda_stream_handle.cc ; line=79 ; expr=cublasCreate(&cublas_handle_);'
    );
    const bfcOomError = new Error(
      'Exception during initialization: /onnxruntime_src/onnxruntime/core/framework/bfc_arena.cc:360 void* onnxruntime::BFCArena::AllocateRawInternal(size_t, bool, onnxruntime::Stream*) Failed to allocate memory for requested buffer of size 1769472'
    );
    assert.equal(isCudaOutOfMemoryError(cublasOomError), true);
    assert.equal(isCudaOutOfMemoryError(bfcOomError), true);
    assert.equal(gpuDiagnosticsService.isGpuRuntimeError(cublasOomError), true);
    assert.equal(gpuDiagnosticsService.isGpuRuntimeError(bfcOomError), true);
    const formattedOom = gpuDiagnosticsService.formatGpuExecutionError(bfcOomError, 'cuda', diagAfterBridge);
    assert.ok(formattedOom.includes('CUDA GPU out of memory'));
    assert.ok(!formattedOom.includes('npm run dev:cuda'), 'OOM message must not misdiagnose as cuDNN/LD_LIBRARY_PATH setup');

    let evictedMockCleaning = 0;
    let evictedMockOcr = 0;
    registerGpuSessionReleaser('mock_cleaning_test', async (keep) => {
      if (!keep?.has('rfdetr')) {
        evictedMockCleaning += 1;
        return 1;
      }
      return 0;
    });
    registerGpuSessionReleaser('mock_ocr_test', async (keep) => {
      if (!keep?.has('ocr_det')) {
        evictedMockOcr += 1;
        return 1;
      }
      return 0;
    });
    // When OCR loads, cleaning is evicted while preserved OCR key is kept
    await releaseOtherGpuSessions('mock_ocr_test', new Set(['ocr_det']));
    assert.equal(evictedMockCleaning, 1);
    assert.equal(evictedMockOcr, 0);
    // When cleaning loads, OCR is evicted while preserved cleaning key is kept
    await releaseOtherGpuSessions('mock_cleaning_test', new Set(['rfdetr']));
    assert.equal(evictedMockOcr, 1);
    console.log('[PASS] CUDA OOM / CUBLAS failure 3 diagnostics & cross-pipeline GPU session eviction verified');

    // 4. Verify live Conv.0 ONNX probe on CPU (real onnxruntime-node@1.31.1 execution)
    const cpuProbe = await gpuDiagnosticsService.runConvProbe('cpu');
    assert.equal(cpuProbe.passed, true, `Expected CPU Conv.0 probe to pass, got: ${cpuProbe.error}`);
    console.log(`[PASS] Live ONNX Runtime Conv.0 probe on CPU passed in ${cpuProbe.durationMs} ms`);

    // 5. Verify strict NO SILENT CPU FALLBACK in OnnxInferenceService
    const minimalConvPath = path.join(tempRoot, 'minimal_conv.onnx');
    fs.writeFileSync(minimalConvPath, buildMinimalConvOnnxModel());

    if (!liveSnap.cudaEpBinaryFound) {
      let strictRejected = false;
      try {
        await onnxInferenceService.getOrCreateSession('test-conv', minimalConvPath, 'cuda');
      } catch (err) {
        strictRejected = true;
        assert.ok(err instanceof AppError, 'Expected AppError on strict CUDA failure');
        assert.equal(err.code, GPU_EP_ERROR_CODE);
        assert.ok(err.message.includes('NOT silently switch to CPU'));
      }
      assert.equal(strictRejected, true, 'CUDA session MUST reject instead of silently using CPU');

      // Explicit fallback MUST surface a non-empty fallbackNotice
      const explicitEntry = await onnxInferenceService.getOrCreateSession(
        'test-conv',
        minimalConvPath,
        'cuda',
        { allowExplicitCpuFallback: true }
      );
      assert.equal(explicitEntry.activeEp, 'cpu');
      assert.ok(
        explicitEntry.fallbackNotice && explicitEntry.fallbackNotice.includes('Explicit CPU fallback'),
        'Expected explicit fallbackNotice when allowExplicitCpuFallback is true'
      );
      await onnxInferenceService.releaseSessionByKey(explicitEntry.key);
      console.log('[PASS] Strict no-silent-CPU-fallback & explicit fallbackNotice verified');
    }

    // 6. Verify real supported model inference (PaddleOCR v5 Det model) + OCR provider strict CUDA check
    const ppocrDetPath = path.resolve(process.cwd(), 'data/models/paddleocr/det/ppocr_v5_det.onnx');
    const ppocrRecPath = path.resolve(process.cwd(), 'data/models/paddleocr/rec/ppocr_v5_en_rec.onnx');
    if (fs.existsSync(ppocrDetPath)) {
      const entry = await onnxInferenceService.getOrCreateSession(
        'ppocr-v5-det-test',
        ppocrDetPath,
        'cpu'
      );
      const inputName = entry.session.inputNames[0];
      const out = await entry.session.run({
        [inputName]: new ort.Tensor('float32', new Float32Array(1 * 3 * 64 * 64), [1, 3, 64, 64]),
      });
      const outTensor = out[entry.session.outputNames[0]];
      assert.ok(outTensor && outTensor.dims.length >= 3, 'Expected valid PaddleOCR det output tensor');
      await onnxInferenceService.releaseSessionByKey(entry.key);
      console.log(
        `[PASS] Real supported model inference (ppocr_v5_det.onnx) succeeded · output=[${outTensor.dims.join(', ')}]`
      );
    }

    if (fs.existsSync(ppocrRecPath) && !liveSnap.cudaEpBinaryFound) {
      const dummyDict = path.join(tempRoot, 'dict.txt');
      fs.writeFileSync(dummyDict, 'a\nb\nc\n');
      const ocrProvider = new PaddleOcrOnnxProvider();
      const validation = await ocrProvider.validateModels({
        providerId: 'paddle_ocr_onnx',
        executionProvider: 'cuda',
        mangaOcrEncoderPath: '',
        mangaOcrDecoderPath: '',
        mangaOcrVocabPath: '',
        paddleRecModelPath: ppocrRecPath,
        paddleDetModelPath: fs.existsSync(ppocrDetPath) ? ppocrDetPath : '',
        paddleDictPath: dummyDict,
        preprocess: {
          paddingPx: 4,
          contrastBoost: 1,
          grayscale: false,
          upscaleSmallCrops: false,
          preserveVerticalOrientation: true,
        },
      });
      assert.equal(
        validation.available,
        false,
        'PaddleOCR validateModels MUST return available=false when CUDA is unavailable (no silent CPU fallback)'
      );
      assert.ok(validation.reason?.includes('CUDA 12.x + cuDNN 9.x'));
      console.log('[PASS] PaddleOCR validateModels rejects unavailable CUDA with diagnostic reason');
    }

    // 7. Verify Express runtime endpoints expose gpuDiagnostics
    runMigrations();
    const app = createExpressApp();
    const server = await new Promise<import('node:http').Server>((resolve) => {
      const srv = app.listen(0, '127.0.0.1', () => resolve(srv));
    });
    try {
      const addr = server.address() as { port: number };
      const base = `http://127.0.0.1:${addr.port}/api`;
      const getRes = await fetch(`${base}/cleaning/runtime`);
      assert.equal(getRes.status, 200);
      const getJson = (await getRes.json()) as {
        data: { gpuDiagnostics?: { onnxRuntimeVersion: string; status: string } };
      };
      assert.equal(getJson.data.gpuDiagnostics?.onnxRuntimeVersion, '1.31.1');

      const postRes = await fetch(`${base}/cleaning/runtime/test`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ executionProvider: 'cuda' }),
      });
      assert.equal(postRes.status, 200);
      const postJson = (await postRes.json()) as {
        data: { gpuDiagnostics?: { probe?: { attempted: boolean; executionProvider: string } } };
      };
      assert.equal(postJson.data.gpuDiagnostics?.probe?.attempted, true);
      assert.equal(postJson.data.gpuDiagnostics?.probe?.executionProvider, 'cuda');
      console.log('[PASS] Express GET /api/cleaning/runtime & POST /api/cleaning/runtime/test verified');
    } finally {
      server.close();
    }

    console.log('\nALL GPU DIAGNOSTICS & RUNTIME VERIFICATION CHECKS PASSED!');
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('[FAIL] Verification failed:', err);
  process.exit(1);
});
