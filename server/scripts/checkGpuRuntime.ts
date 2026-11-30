import fs from 'node:fs';
import path from 'node:path';
import * as ort from 'onnxruntime-node';
import { gpuDiagnosticsService } from '../services/runtime/gpuDiagnosticsService.ts';
import {
  buildOrtSessionOptions,
  disposeOrtTensor,
  queryGpuVramSnapshot,
} from '../services/runtime/gpuSessionCoordinator.ts';

function formatLibStatus(label: string, lib: {
  name: string;
  found: boolean;
  inRuntimeSearchPath: boolean;
  foundPaths: string[];
  symlinkMissing?: boolean;
  incompatibleVersionFound?: string | null;
}): string {
  if (lib.found && lib.inRuntimeSearchPath) {
    return `  [OK]   ${label.padEnd(20)} ${lib.name} -> ${lib.foundPaths[0]}`;
  }
  if (lib.found && !lib.inRuntimeSearchPath) {
    return `  [WARN] ${label.padEnd(20)} ${lib.name} found at ${lib.foundPaths[0]} (NOT in LD_LIBRARY_PATH / ldconfig)`;
  }
  if (lib.symlinkMissing) {
    return `  [FAIL] ${label.padEnd(20)} ${lib.name} MISSING (libcudnn.so.9 exists, but unversioned symlink libcudnn.so is missing!)`;
  }
  if (lib.incompatibleVersionFound) {
    return `  [FAIL] ${label.padEnd(20)} ${lib.name} MISSING (incompatible ${lib.incompatibleVersionFound} detected)`;
  }
  return `  [FAIL] ${label.padEnd(20)} ${lib.name} NOT FOUND`;
}

async function runSupportedModelInferenceCheck(ep: 'cuda' | 'cpu'): Promise<void> {
  const candidates = [
    {
      label: 'PaddleOCR v5 Det (ppocr_v5_det.onnx)',
      relPath: 'data/models/paddleocr/det/ppocr_v5_det.onnx',
      inputShape: [1, 3, 64, 64],
    },
    {
      label: 'Manga OCR Encoder INT8 (encoder_model_int8.onnx)',
      relPath: 'data/models/manga-ocr/encoder_model_int8.onnx',
      inputShape: [1, 3, 224, 224],
    },
  ];

  const found = candidates.find((c) => fs.existsSync(path.resolve(process.cwd(), c.relPath)));
  if (!found) {
    console.log('  [INFO] No local supported ONNX model found in data/models/ for extra model check.');
    return;
  }

  const fullPath = path.resolve(process.cwd(), found.relPath);
  const t0 = Date.now();
  const session = await ort.InferenceSession.create(fullPath, buildOrtSessionOptions(ep));
  try {
    const inputName = session.inputNames[0];
    const total = found.inputShape.reduce((a, b) => a * b, 1);
    const tensor = new ort.Tensor('float32', new Float32Array(total), found.inputShape);
    const outputs = await session.run({ [inputName]: tensor });
    const outName = session.outputNames[0];
    const outTensor = outputs[outName];
    console.log(
      `  [PASS] Supported model inference (${found.label}) on EP='${ep}' succeeded in ${
        Date.now() - t0
      } ms · Output '${outName}' shape=[${outTensor?.dims.join(', ')}]`
    );
    disposeOrtTensor(tensor);
    disposeOrtTensor(outTensor);
  } finally {
    await session.release();
  }
}

async function main(): Promise<void> {
  const strictCuda = process.argv.includes('--strict-cuda');
  console.log('=== TypeBubbleX ONNX Runtime GPU / CUDA / cuDNN Diagnostics ===\n');

  const diag = await gpuDiagnosticsService.inspectRuntime({
    forceRefresh: true,
    runCudaProbe: true,
  });

  console.log(`Node.js Version        : ${process.version}`);
  console.log(`Platform / Arch        : ${diag.platform}/${diag.arch}`);
  console.log(`onnxruntime-node       : v${diag.onnxRuntimeVersion}`);
  console.log(`Required CUDA Version  : ${diag.expectedCudaVersion}`);
  console.log(`Required cuDNN Version : ${diag.expectedCudnnVersion}`);
  console.log(
    `NVIDIA GPU (nvidia-smi): ${
      diag.gpuDetected
        ? `${diag.gpuName ?? 'Detected'}${diag.driverVersion ? ` (Driver ${diag.driverVersion})` : ''}`
        : 'Not detected'
    }`
  );
  const vram = queryGpuVramSnapshot();
  if (vram) {
    console.log(
      `GPU VRAM (live)        : ${vram.usedMb} MB used / ${vram.totalMb} MB total (${vram.freeMb} MB free)`
    );
  }
  console.log(
    `CUDA EP Native Binary  : ${
      diag.cudaEpBinaryFound ? `Found (${diag.cudaEpBinaryPath})` : 'MISSING'
    }`
  );
  console.log(
    `Shared EP Native Binary: ${diag.sharedEpBinaryFound ? 'Found' : 'MISSING'}`
  );
  console.log(
    `Current Search Paths   : ${
      diag.currentLibrarySearchPaths.length > 0
        ? diag.currentLibrarySearchPaths.join(path.delimiter)
        : '(none set in LD_LIBRARY_PATH / PATH)'
    }`
  );

  console.log('\nLibrary Checks:');
  console.log(formatLibStatus('CUDA Runtime', diag.libraries.cudart));
  console.log(formatLibStatus('cuBLAS', diag.libraries.cublas));
  console.log(formatLibStatus('cuBLAS Lt', diag.libraries.cublasLt));
  console.log(formatLibStatus('cuDNN 9', diag.libraries.cudnn));
  if (diag.platform === 'linux') {
    console.log(formatLibStatus('cuDNN Unversioned', diag.libraries.cudnnUnversioned));
  }

  console.log('\nLive ONNX Runtime Conv.0 Probe:');
  if (diag.probe?.passed) {
    console.log(`  [PASS] CUDA EP Conv.0 probe succeeded in ${diag.probe.durationMs} ms!`);
  } else {
    console.log(
      `  [FAIL] CUDA EP Conv.0 probe failed: ${diag.probe?.error ?? 'Not executed'}`
    );
  }

  const cpuProbe = await gpuDiagnosticsService.runConvProbe('cpu');
  if (cpuProbe.passed) {
    console.log(`  [PASS] CPU  EP Conv.0 probe succeeded in ${cpuProbe.durationMs} ms.`);
  } else {
    console.log(`  [FAIL] CPU  EP Conv.0 probe failed: ${cpuProbe.error}`);
  }

  console.log('\nSupported Model End-to-End Inference Check:');
  if (diag.probe?.passed) {
    await runSupportedModelInferenceCheck('cuda');
  } else {
    console.log('  [INFO] CUDA unavailable on this host; verifying model graph execution on CPU EP:');
    await runSupportedModelInferenceCheck('cpu');
  }

  console.log(`\nOverall CUDA Status    : ${diag.status.toUpperCase()}`);
  console.log(`Summary                : ${diag.summary}`);

  if (diag.recommendations.length > 0) {
    console.log('\nRecommended Next Steps:');
    diag.recommendations.forEach((rec, i) => {
      console.log(`  ${i + 1}. ${rec}`);
    });
  }

  console.log('');
  if (strictCuda && !diag.probe?.passed) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('[TypeBubbleX] GPU diagnostics script failed:', err);
  process.exit(1);
});
