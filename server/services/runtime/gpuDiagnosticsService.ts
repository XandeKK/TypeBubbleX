import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import type {
  CleaningExecutionProvider,
  GpuDiagnosticsStatus,
  GpuLibraryCheck,
  GpuRuntimeDiagnostics,
  GpuRuntimeProbeResult,
} from '../../../shared/types/phase7a.ts';
import { AppError } from '../../middleware/errorHandler.ts';
import {
  buildOrtSessionOptions,
  disposeOrtTensor,
  isCudaOutOfMemoryError,
  queryGpuVramSnapshot,
} from './gpuSessionCoordinator.ts';

type OrtModule = typeof import('onnxruntime-node');

const require = createRequire(import.meta.url);

export const GPU_EP_ERROR_CODE = 'GPU_EXECUTION_PROVIDER_UNAVAILABLE';

export interface CudaEpElfInspection {
  detectedCudaMajor: '13' | '12' | '11' | null;
  cudartNeeded: boolean;
  cublasNeeded: boolean;
  cublasLtNeeded: boolean;
  resolvedPaths: string[];
  missingSharedLibs: string[];
}

export interface GpuInspectionOptions {
  /** Force bypassing cached diagnostics snapshot. */
  forceRefresh?: boolean;
  /** Execute a live minimal Conv.0 ONNX graph probe against CUDA EP. */
  runCudaProbe?: boolean;
  /** Override platform for deterministic unit tests. */
  platformOverride?: NodeJS.Platform;
  /** Override arch for deterministic unit tests. */
  archOverride?: string;
  /** Override runtime LD_LIBRARY_PATH / PATH list for tests. */
  runtimeSearchPathsOverride?: string[];
  /** Override candidate system library directories to scan (for unit tests). */
  candidateDirsOverride?: string[];
  /** Override ldconfig -p entries (for unit tests). */
  ldconfigPathsOverride?: string[];
  /** Override CUDA EP binary detection (for unit tests). */
  cudaEpBinaryOverride?: {
    cudaEpBinaryFound: boolean;
    cudaEpBinaryPath: string | null;
    sharedEpBinaryFound: boolean;
  };
  /** Override ELF inspection of libonnxruntime_providers_cuda.so (for unit tests). */
  elfInspectionOverride?: CudaEpElfInspection | null;
  /** Override nvidia-smi detection (for unit tests). */
  gpuHardwareOverride?: {
    gpuDetected: boolean;
    gpuName: string | null;
    driverVersion: string | null;
  };
  /** Override Linux distro detection (for unit tests). */
  linuxDistroOverride?: LinuxDistroFamily;
}

export type LinuxDistroFamily = 'arch' | 'debian' | 'fedora' | 'other';

// =============================================================================
// MINIMAL PURE-JS ONNX PROTOBUF BUILDER (Single Conv.0 node, IR v8, Opset 17)
// Used to trigger ONNX Runtime's lazy cuDNN dlopen("libcudnn.so") during
// preflight verification instead of crashing mid-inference on a user's page.
// =============================================================================

function encodeVarint(value: number | bigint): number[] {
  let v = BigInt(value);
  if (v < 0n) {
    v = (1n << 64n) + v;
  }
  const out: number[] = [];
  while (v >= 0x80n) {
    out.push(Number((v & 0x7fn) | 0x80n));
    v >>= 7n;
  }
  out.push(Number(v));
  return out;
}

function pbTag(fieldNumber: number, wireType: number): number[] {
  return encodeVarint((fieldNumber << 3) | wireType);
}

function pbVarint(fieldNumber: number, value: number | bigint): Uint8Array {
  return Uint8Array.from([...pbTag(fieldNumber, 0), ...encodeVarint(value)]);
}

function pbBytes(fieldNumber: number, bytes: Uint8Array): Uint8Array {
  return Uint8Array.from([...pbTag(fieldNumber, 2), ...encodeVarint(bytes.length), ...bytes]);
}

function pbString(fieldNumber: number, str: string): Uint8Array {
  return pbBytes(fieldNumber, Buffer.from(str, 'utf8'));
}

function concatBytes(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, p) => sum + p.length, 0);
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    merged.set(part, offset);
    offset += part.length;
  }
  return merged;
}

function buildTensorShapeProto(dims: number[]): Uint8Array {
  return concatBytes(dims.map((d) => pbBytes(1, pbVarint(1, d))));
}

function buildValueInfoProto(name: string, elemType: number, dims: number[]): Uint8Array {
  const tensorType = concatBytes([
    pbVarint(1, elemType), // FLOAT = 1
    pbBytes(2, buildTensorShapeProto(dims)),
  ]);
  const typeProto = pbBytes(1, tensorType);
  return concatBytes([pbString(1, name), pbBytes(2, typeProto)]);
}

function buildFloatTensorProto(name: string, dims: number[], values: number[]): Uint8Array {
  const floatBytes = new Uint8Array(values.length * 4);
  const view = new DataView(floatBytes.buffer);
  for (let i = 0; i < values.length; i++) {
    view.setFloat32(i * 4, values[i], true);
  }
  return concatBytes([
    ...dims.map((d) => pbVarint(1, d)), // dims
    pbVarint(2, 1), // data_type = FLOAT (1)
    pbString(8, name), // name
    pbBytes(9, floatBytes), // raw_data
  ]);
}

/**
 * Builds a valid minimal ONNX model containing a single `Conv` node (`Name: 'Conv.0'`)
 * computing y = 2.0 * x on a [1, 1, 3, 3] float32 tensor.
 * Running this graph on CUDA EP exercises cuDNN (`libcudnn.so`) immediately.
 */
export function buildMinimalConvOnnxModel(): Uint8Array {
  const convNode = concatBytes([
    pbString(1, 'x'),
    pbString(1, 'w'),
    pbString(2, 'y'),
    pbString(3, 'Conv.0'),
    pbString(4, 'Conv'),
  ]);

  const weightInitializer = buildFloatTensorProto('w', [1, 1, 1, 1], [2.0]);
  const inputInfo = buildValueInfoProto('x', 1, [1, 1, 3, 3]);
  const outputInfo = buildValueInfoProto('y', 1, [1, 1, 3, 3]);

  const graph = concatBytes([
    pbBytes(1, convNode),
    pbString(2, 'typebubblex_gpu_conv_probe'),
    pbBytes(5, weightInitializer),
    pbBytes(11, inputInfo),
    pbBytes(12, outputInfo),
  ]);

  const opsetImport = concatBytes([
    pbString(1, ''), // ai.onnx default domain
    pbVarint(2, 17), // opset 17
  ]);

  return concatBytes([
    pbVarint(1, 8), // ir_version = 8
    pbString(2, 'TypeBubbleX-GpuProbe'),
    pbBytes(7, graph),
    pbBytes(8, opsetImport),
  ]);
}

// =============================================================================
// ONNX RUNTIME VERSION, ELF DEPENDENCIES & DISTRO DETECTION
// =============================================================================

interface OrtMetadataInfo {
  version: string;
  packageRoot: string | null;
  expectedCudaMajor: '13' | '12' | '11';
  expectedCudaVersion: string;
  expectedCudnnVersion: string;
}

function readOrtPackageMetadata(): OrtMetadataInfo {
  let version = 'unknown';
  let packageRoot: string | null = null;
  let expectedCudaMajor: '13' | '12' | '11' = '12';
  let expectedCudaVersion = '12.x';
  let expectedCudnnVersion = '9.x';

  try {
    const pkgPath = require.resolve('onnxruntime-node/package.json');
    packageRoot = path.dirname(pkgPath);
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as { version?: string };
    if (pkg.version) {
      version = pkg.version;
    }

    const installMetaPath = path.join(packageRoot, 'script', 'install-metadata.js');
    if (fs.existsSync(installMetaPath)) {
      const content = fs.readFileSync(installMetaPath, 'utf8');
      if (content.includes('cuda13')) {
        expectedCudaMajor = '13';
        expectedCudaVersion = '13.x';
        expectedCudnnVersion = '9.x';
      } else if (content.includes('cuda12')) {
        expectedCudaMajor = '12';
        expectedCudaVersion = '12.x';
        expectedCudnnVersion = '9.x';
      } else if (content.includes('cuda11')) {
        expectedCudaMajor = '11';
        expectedCudaVersion = '11.8';
        expectedCudnnVersion = '8.x';
      }
    }
  } catch {
    // Keep defaults
  }

  return {
    version,
    packageRoot,
    expectedCudaMajor,
    expectedCudaVersion,
    expectedCudnnVersion,
  };
}

function detectLinuxDistroFamily(): LinuxDistroFamily {
  try {
    if (!fs.existsSync('/etc/os-release')) return 'other';
    const content = fs.readFileSync('/etc/os-release', 'utf8').toLowerCase();
    if (
      /\bid=(arch|cachyos|endeavouros|manjaro|garuda)\b/.test(content) ||
      /id_like=.*arch/.test(content)
    ) {
      return 'arch';
    }
    if (
      /\bid=(ubuntu|debian|pop|linuxmint|elementary|zorin)\b/.test(content) ||
      /id_like=.*(debian|ubuntu)/.test(content)
    ) {
      return 'debian';
    }
    if (
      /\bid=(fedora|rhel|centos|rocky|almalinux|nobara|bazzite)\b/.test(content) ||
      /id_like=.*(fedora|rhel)/.test(content)
    ) {
      return 'fedora';
    }
  } catch {
    // Ignore
  }
  return 'other';
}

/**
 * Inspects the actual ELF dynamic dependencies of `libonnxruntime_providers_cuda.so`
 * via `ldd` (falling back to `readelf -d`) so we know with 100% certainty:
 * - Whether it links against CUDA 13 (`*.so.13`) or CUDA 12 (`*.so.12`)
 * - Whether `libcudart` / `libcublas` are dynamically linked or statically linked / lazy-loaded
 * - Which libraries already resolve in the host's loader
 */
export function inspectCudaEpElfDependencies(
  cudaEpBinaryPath: string | null,
  platform: NodeJS.Platform
): CudaEpElfInspection | null {
  if (platform !== 'linux' || !cudaEpBinaryPath || !fs.existsSync(cudaEpBinaryPath)) {
    return null;
  }

  let detectedCudaMajor: '13' | '12' | '11' | null = null;
  let cudartNeeded = false;
  let cublasNeeded = false;
  let cublasLtNeeded = false;
  const resolvedPaths: string[] = [];
  const missingSharedLibs: string[] = [];

  const analyzeLibName = (libName: string) => {
    const m = libName.match(/lib(?:cudart|cublas|cublasLt|cufft|curand)\.so\.(\d+)/);
    if (m) {
      const maj = m[1];
      if (maj === '13' || maj === '12' || maj === '11') {
        detectedCudaMajor = maj;
      }
    }
    if (libName.startsWith('libcudart.so')) cudartNeeded = true;
    if (libName.startsWith('libcublas.so')) cublasNeeded = true;
    if (libName.startsWith('libcublasLt.so')) cublasLtNeeded = true;
  };

  try {
    const out = execFileSync('ldd', [cudaEpBinaryPath], {
      encoding: 'utf8',
      timeout: 3000,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    for (const rawLine of out.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line) continue;
      const arrowIdx = line.indexOf('=>');
      if (arrowIdx === -1) continue;
      const libName = line.slice(0, arrowIdx).trim();
      const right = line.slice(arrowIdx + 2).trim();
      analyzeLibName(libName);
      if (right.startsWith('not found')) {
        missingSharedLibs.push(libName);
      } else {
        const resolved = right.split(/\s+/)[0];
        if (resolved && resolved.startsWith('/')) {
          resolvedPaths.push(resolved);
        }
      }
    }
    return {
      detectedCudaMajor,
      cudartNeeded,
      cublasNeeded,
      cublasLtNeeded,
      resolvedPaths,
      missingSharedLibs,
    };
  } catch {
    // Fallback to readelf -d if ldd is unavailable
    try {
      const out = execFileSync('readelf', ['-d', cudaEpBinaryPath], {
        encoding: 'utf8',
        timeout: 3000,
        stdio: ['ignore', 'pipe', 'ignore'],
      });
      for (const rawLine of out.split(/\r?\n/)) {
        const m = rawLine.match(/\(NEEDED\)\s+Shared library:\s+\[([^\]]+)\]/);
        if (m) analyzeLibName(m[1]);
      }
      return {
        detectedCudaMajor,
        cudartNeeded,
        cublasNeeded,
        cublasLtNeeded,
        resolvedPaths,
        missingSharedLibs,
      };
    } catch {
      return null;
    }
  }
}

function detectCudaEpBinaries(
  packageRoot: string | null,
  platform: NodeJS.Platform,
  arch: string
): {
  cudaEpBinaryFound: boolean;
  cudaEpBinaryPath: string | null;
  sharedEpBinaryFound: boolean;
} {
  if (!packageRoot) {
    return { cudaEpBinaryFound: false, cudaEpBinaryPath: null, sharedEpBinaryFound: false };
  }

  const binRoot = path.join(packageRoot, 'bin');
  if (!fs.existsSync(binRoot)) {
    return { cudaEpBinaryFound: false, cudaEpBinaryPath: null, sharedEpBinaryFound: false };
  }

  const cudaFileName =
    platform === 'win32' ? 'onnxruntime_providers_cuda.dll' : 'libonnxruntime_providers_cuda.so';
  const sharedFileName =
    platform === 'win32'
      ? 'onnxruntime_providers_shared.dll'
      : 'libonnxruntime_providers_shared.so';

  let napiDirs: string[] = [];
  try {
    napiDirs = fs
      .readdirSync(binRoot)
      .filter((name) => name.startsWith('napi-v'))
      .sort()
      .reverse();
  } catch {
    napiDirs = ['napi-v6', 'napi-v3'];
  }

  for (const napiDir of napiDirs) {
    const targetDir = path.join(binRoot, napiDir, platform, arch);
    const cudaPath = path.join(targetDir, cudaFileName);
    const sharedPath = path.join(targetDir, sharedFileName);
    const cudaFound = fs.existsSync(cudaPath);
    const sharedFound = fs.existsSync(sharedPath);
    if (cudaFound || sharedFound) {
      return {
        cudaEpBinaryFound: cudaFound,
        cudaEpBinaryPath: cudaFound ? cudaPath : null,
        sharedEpBinaryFound: sharedFound,
      };
    }
  }

  return { cudaEpBinaryFound: false, cudaEpBinaryPath: null, sharedEpBinaryFound: false };
}

function detectNvidiaGpuHardware(): {
  gpuDetected: boolean;
  gpuName: string | null;
  driverVersion: string | null;
} {
  try {
    const output = execFileSync(
      'nvidia-smi',
      ['--query-gpu=name,driver_version', '--format=csv,noheader'],
      {
        encoding: 'utf8',
        timeout: 2500,
        stdio: ['ignore', 'pipe', 'ignore'],
      }
    ).trim();

    if (!output) {
      return { gpuDetected: false, gpuName: null, driverVersion: null };
    }

    const firstLine = output.split(/\r?\n/)[0] ?? '';
    const parts = firstLine.split(',').map((s) => s.trim());
    return {
      gpuDetected: true,
      gpuName: parts[0] || 'NVIDIA GPU',
      driverVersion: parts[1] || null,
    };
  } catch {
    return { gpuDetected: false, gpuName: null, driverVersion: null };
  }
}

function readLdconfigCachePaths(): string[] {
  const candidates = ['ldconfig', '/sbin/ldconfig', '/usr/sbin/ldconfig'];
  for (const bin of candidates) {
    try {
      const output = execFileSync(bin, ['-p'], {
        encoding: 'utf8',
        timeout: 2500,
        stdio: ['ignore', 'pipe', 'ignore'],
      });
      const paths: string[] = [];
      for (const line of output.split(/\r?\n/)) {
        const arrowIdx = line.indexOf('=>');
        if (arrowIdx !== -1) {
          const libPath = line.slice(arrowIdx + 2).trim();
          if (libPath) paths.push(libPath);
        }
      }
      return paths;
    } catch {
      // Try next ldconfig path
    }
  }
  return [];
}

function collectPythonNvidiaLibDirs(rootDir: string): string[] {
  const dirs: string[] = [];
  if (!rootDir || !fs.existsSync(rootDir)) return dirs;
  try {
    const entries = fs.readdirSync(rootDir, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      for (const sub of ['lib', 'bin']) {
        const subDir = path.join(rootDir, entry.name, sub);
        if (fs.existsSync(subDir)) {
          dirs.push(subDir);
        }
      }
    }
  } catch {
    // Ignore unreadable dirs
  }
  return dirs;
}

function getSystemCandidateLibraryDirs(platform: NodeJS.Platform): string[] {
  const dirs = new Set<string>();
  const addIfExists = (dir: string | undefined) => {
    if (!dir) return;
    const trimmed = dir.trim();
    if (!trimmed) return;
    try {
      if (fs.existsSync(trimmed) && fs.statSync(trimmed).isDirectory()) {
        dirs.add(path.resolve(trimmed));
      }
    } catch {
      // Ignore inaccessible dirs
    }
  };

  const customEnv = process.env.TYPEBUBBLEX_CUDA_LIB_DIR;
  if (customEnv) {
    for (const part of customEnv.split(path.delimiter)) {
      addIfExists(part);
    }
  }

  if (platform === 'linux') {
    const ldPath = process.env.LD_LIBRARY_PATH ?? '';
    for (const part of ldPath.split(':')) {
      addIfExists(part);
    }

    // Standard Linux, Arch/CachyOS (/opt/cuda), and CUDA Toolkit 12.x / 13.x locations
    addIfExists('/opt/cuda/lib64');
    addIfExists('/opt/cuda/targets/x86_64-linux/lib');
    addIfExists('/opt/cuda/lib');
    addIfExists('/usr/local/cuda/lib64');
    addIfExists('/usr/local/cuda/targets/x86_64-linux/lib');
    addIfExists('/usr/lib/x86_64-linux-gnu');
    addIfExists('/usr/lib/aarch64-linux-gnu');
    addIfExists('/usr/lib64');
    addIfExists('/usr/lib');
    addIfExists('/lib/x86_64-linux-gnu');

    // Versioned /usr/local/cuda-13* and /usr/local/cuda-12* installations
    try {
      if (fs.existsSync('/usr/local')) {
        for (const entry of fs.readdirSync('/usr/local')) {
          if (entry.startsWith('cuda-13') || entry.startsWith('cuda-12')) {
            addIfExists(path.join('/usr/local', entry, 'lib64'));
            addIfExists(path.join('/usr/local', entry, 'targets', 'x86_64-linux', 'lib'));
          }
        }
      }
    } catch {
      // Ignore
    }

    // Conda & Python venv nvidia-cudnn-cu12 / nvidia-cudnn-cu13 installs
    const condaPrefix = process.env.CONDA_PREFIX;
    if (condaPrefix) {
      addIfExists(path.join(condaPrefix, 'lib'));
    }

    const pythonRoots: string[] = [];
    const venv = process.env.VIRTUAL_ENV;
    if (venv) pythonRoots.push(path.join(venv, 'lib'));
    if (condaPrefix) pythonRoots.push(path.join(condaPrefix, 'lib'));
    const homeDir = os.homedir();
    if (homeDir) {
      pythonRoots.push(path.join(homeDir, '.local', 'lib'));
      addIfExists(path.join(homeDir, '.cache', 'typebubblex', 'cuda-lib-bridge'));
      addIfExists(path.join(homeDir, 'miniconda3', 'lib'));
      addIfExists(path.join(homeDir, 'anaconda3', 'lib'));
    }

    for (const pyLibRoot of pythonRoots) {
      if (!fs.existsSync(pyLibRoot)) continue;
      try {
        for (const pyDir of fs.readdirSync(pyLibRoot)) {
          if (pyDir.startsWith('python3')) {
            const nvidiaDir = path.join(pyLibRoot, pyDir, 'site-packages', 'nvidia');
            for (const d of collectPythonNvidiaLibDirs(nvidiaDir)) {
              addIfExists(d);
            }
          }
        }
      } catch {
        // Ignore
      }
    }
  } else if (platform === 'win32') {
    const pathEnv = process.env.PATH ?? '';
    for (const part of pathEnv.split(';')) {
      addIfExists(part);
    }
    const cudaPath = process.env.CUDA_PATH;
    if (cudaPath) addIfExists(path.join(cudaPath, 'bin'));
    const cudaBase = 'C:\\Program Files\\NVIDIA GPU Computing Toolkit\\CUDA';
    try {
      if (fs.existsSync(cudaBase)) {
        for (const entry of fs.readdirSync(cudaBase)) {
          if (entry.startsWith('v13.') || entry.startsWith('v12.')) {
            addIfExists(path.join(cudaBase, entry, 'bin'));
          }
        }
      }
    } catch {
      // Ignore
    }
    const cudnnBase = 'C:\\Program Files\\NVIDIA\\CUDNN';
    try {
      if (fs.existsSync(cudnnBase)) {
        for (const entry of fs.readdirSync(cudnnBase)) {
          if (entry.startsWith('v9.')) {
            addIfExists(path.join(cudnnBase, entry, 'bin'));
            const binSub = path.join(cudnnBase, entry, 'bin');
            if (fs.existsSync(binSub)) {
              for (const sub of fs.readdirSync(binSub)) {
                if (sub.startsWith('13.') || sub.startsWith('12.')) {
                  addIfExists(path.join(binSub, sub));
                }
              }
            }
          }
        }
      }
    } catch {
      // Ignore
    }
  }

  return Array.from(dirs);
}

function findLibraryInDirs(
  fileNames: string[],
  candidateDirs: string[],
  runtimeSearchDirsSet: Set<string>,
  ldconfigPaths: string[],
  elfResolvedPaths: string[]
): { foundPaths: string[]; inRuntimeSearchPath: boolean } {
  const foundSet = new Set<string>();
  let inRuntimeSearchPath = false;

  for (const dir of candidateDirs) {
    const resolvedDir = path.resolve(dir);
    for (const fileName of fileNames) {
      const fullPath = path.join(resolvedDir, fileName);
      try {
        if (fs.existsSync(fullPath)) {
          foundSet.add(fullPath);
          if (runtimeSearchDirsSet.has(resolvedDir)) {
            inRuntimeSearchPath = true;
          }
        }
      } catch {
        // Ignore broken symlink / permission issues
      }
    }
  }

  for (const cachedPath of ldconfigPaths) {
    const base = path.basename(cachedPath);
    if (fileNames.includes(base)) {
      foundSet.add(cachedPath);
      inRuntimeSearchPath = true;
    }
  }

  for (const elfPath of elfResolvedPaths) {
    const base = path.basename(elfPath);
    if (fileNames.includes(base)) {
      foundSet.add(elfPath);
      inRuntimeSearchPath = true;
    }
  }

  return {
    foundPaths: Array.from(foundSet),
    inRuntimeSearchPath,
  };
}

function makeEmptyLibraryCheck(name: string, requiredVersion: string): GpuLibraryCheck {
  return {
    name,
    requiredVersion,
    found: false,
    foundPaths: [],
    inRuntimeSearchPath: false,
  };
}

function buildDistroCudnnInstallAdvice(
  distro: LinuxDistroFamily,
  cudaMajor: '13' | '12' | '11'
): string {
  if (distro === 'arch') {
    return 'Install cuDNN 9 on Arch/CachyOS/Manjaro: `sudo pacman -S cudnn` (this provides libcudnn.so.9 and libcudnn.so under /usr/lib), then run `npm run gpu:check`.';
  }
  if (distro === 'fedora') {
    return `Install cuDNN 9 for CUDA ${cudaMajor} on Fedora/RHEL: \`sudo dnf install libcudnn9-cuda-${cudaMajor} libcudnn9-devel-cuda-${cudaMajor}\` (or from NVIDIA CUDA repo), then run \`npm run gpu:check\`.`;
  }
  if (distro === 'debian') {
    return `Install cuDNN 9 for CUDA ${cudaMajor} on Ubuntu/Debian: \`sudo apt-get install libcudnn9-cuda-${cudaMajor} libcudnn9-dev-cuda-${cudaMajor} && sudo ldconfig\`, then run \`npm run gpu:check\`.`;
  }
  return `Install NVIDIA cuDNN 9.x for CUDA ${cudaMajor} (providing both libcudnn.so.9 and libcudnn.so) via your package manager or NVIDIA cuDNN 9 tar archive, then launch with \`npm run dev:cuda\`.`;
}

function isCudnnFailureMessage(msg: string | null | undefined): boolean {
  if (!msg) return false;
  return (
    /RequireCudnnHandle/i.test(msg) ||
    /libcudnn\.so/i.test(msg) ||
    /cudnn64_/i.test(msg) ||
    /cuDNN is unavailable/i.test(msg)
  );
}

// =============================================================================
// GPU DIAGNOSTICS SERVICE
// =============================================================================

export class GpuDiagnosticsService {
  private ortPromise: Promise<OrtModule> | null = null;
  private cachedSnapshot: GpuRuntimeDiagnostics | null = null;
  private cachedProbeResult: GpuRuntimeProbeResult | null = null;
  private cachedHardware: {
    gpuDetected: boolean;
    gpuName: string | null;
    driverVersion: string | null;
  } | null = null;
  private cachedElfInspection: CudaEpElfInspection | null | undefined = undefined;

  private async getOrt(): Promise<OrtModule> {
    if (!this.ortPromise) {
      this.ortPromise = import('onnxruntime-node');
    }
    return this.ortPromise;
  }

  public clearCache(): void {
    this.cachedSnapshot = null;
    this.cachedProbeResult = null;
    this.cachedHardware = null;
    this.cachedElfInspection = undefined;
  }

  /**
   * Synchronous, fast inspection of ONNX Runtime CUDA/cuDNN configuration,
   * installed shared libraries, symlinks, and search paths.
   */
  public getDiagnosticsSnapshot(options?: GpuInspectionOptions): GpuRuntimeDiagnostics {
    const hasOverrides = Boolean(
      options?.platformOverride ||
        options?.archOverride ||
        options?.runtimeSearchPathsOverride ||
        options?.candidateDirsOverride ||
        options?.ldconfigPathsOverride ||
        options?.cudaEpBinaryOverride ||
        options?.elfInspectionOverride !== undefined ||
        options?.gpuHardwareOverride ||
        options?.linuxDistroOverride
    );

    if (!options?.forceRefresh && !hasOverrides && this.cachedSnapshot) {
      return {
        ...this.cachedSnapshot,
        probe: this.cachedProbeResult,
      };
    }

    const platform = options?.platformOverride ?? process.platform;
    const arch = options?.archOverride ?? process.arch;
    const ortMeta = readOrtPackageMetadata();
    const checkedAt = new Date().toISOString();

    const epBinaries =
      options?.cudaEpBinaryOverride ??
      detectCudaEpBinaries(ortMeta.packageRoot, platform, arch);

    const elfInfo =
      options?.elfInspectionOverride !== undefined
        ? options.elfInspectionOverride
        : hasOverrides
          ? null
          : this.cachedElfInspection !== undefined
            ? this.cachedElfInspection
            : (this.cachedElfInspection = inspectCudaEpElfDependencies(
                epBinaries.cudaEpBinaryPath,
                platform
              ));

    const effectiveCudaMajor: '13' | '12' | '11' =
      elfInfo?.detectedCudaMajor ?? ortMeta.expectedCudaMajor;
    const expectedCudaVersion = `${effectiveCudaMajor}.x`;
    const expectedCudnnVersion = effectiveCudaMajor === '11' ? '8.x' : ortMeta.expectedCudnnVersion;

    const hardware =
      options?.gpuHardwareOverride ??
      (this.cachedHardware ?? (this.cachedHardware = detectNvidiaGpuHardware()));

    const distro: LinuxDistroFamily =
      options?.linuxDistroOverride ??
      (platform === 'linux' ? detectLinuxDistroFamily() : 'other');

    const runtimeSearchPaths =
      options?.runtimeSearchPathsOverride ??
      (platform === 'linux'
        ? (process.env.LD_LIBRARY_PATH ?? '')
            .split(':')
            .map((p) => p.trim())
            .filter(Boolean)
            .map((p) => path.resolve(p))
        : platform === 'win32'
          ? (process.env.PATH ?? '')
              .split(';')
              .map((p) => p.trim())
              .filter(Boolean)
              .map((p) => path.resolve(p))
          : []);

    const runtimeSearchDirsSet = new Set(runtimeSearchPaths);
    const ldconfigPaths =
      options?.ldconfigPathsOverride ??
      (platform === 'linux' ? readLdconfigCachePaths() : []);

    const candidateDirs =
      options?.candidateDirsOverride ?? getSystemCandidateLibraryDirs(platform);

    if (platform !== 'linux' && platform !== 'win32') {
      const unsupported: GpuRuntimeDiagnostics = {
        onnxRuntimeVersion: ortMeta.version,
        expectedCudaVersion,
        expectedCudnnVersion,
        platform,
        arch,
        cudaAvailable: false,
        status: 'unsupported_platform',
        summary: `CUDA Execution Provider is only supported on Linux and Windows (detected ${platform}/${arch}).`,
        gpuDetected: false,
        gpuName: null,
        driverVersion: null,
        cudaEpBinaryFound: false,
        cudaEpBinaryPath: null,
        sharedEpBinaryFound: false,
        libraries: {
          cudart: makeEmptyLibraryCheck('cudart', expectedCudaVersion),
          cublas: makeEmptyLibraryCheck('cublas', expectedCudaVersion),
          cublasLt: makeEmptyLibraryCheck('cublasLt', expectedCudaVersion),
          cudnn: makeEmptyLibraryCheck('cudnn', expectedCudnnVersion),
          cudnnUnversioned: makeEmptyLibraryCheck('libcudnn.so', expectedCudnnVersion),
        },
        currentLibrarySearchPaths: runtimeSearchPaths,
        discoveredLibraryDirs: [],
        missingFromSearchPathDirs: [],
        recommendedLdLibraryPath: null,
        recommendations: [
          platform === 'darwin'
            ? 'Use CPU or CoreML execution provider on macOS.'
            : 'Use CPU execution provider on this platform.',
        ],
        probe: null,
        checkedAt,
      };
      if (!hasOverrides) this.cachedSnapshot = unsupported;
      return unsupported;
    }

    const isLinux = platform === 'linux';
    const elfResolvedPaths = elfInfo?.resolvedPaths ?? [];
    const cudartFile = isLinux
      ? `libcudart.so.${effectiveCudaMajor}`
      : `cudart64_${effectiveCudaMajor}.dll`;
    const cublasFile = isLinux
      ? `libcublas.so.${effectiveCudaMajor}`
      : `cublas64_${effectiveCudaMajor}.dll`;
    const cublasLtFile = isLinux
      ? `libcublasLt.so.${effectiveCudaMajor}`
      : `cublasLt64_${effectiveCudaMajor}.dll`;

    const cudartMatch = findLibraryInDirs(
      [cudartFile],
      candidateDirs,
      runtimeSearchDirsSet,
      ldconfigPaths,
      elfResolvedPaths
    );
    const cublasMatch = findLibraryInDirs(
      [cublasFile],
      candidateDirs,
      runtimeSearchDirsSet,
      ldconfigPaths,
      elfResolvedPaths
    );
    const cublasLtMatch = findLibraryInDirs(
      [cublasLtFile],
      candidateDirs,
      runtimeSearchDirsSet,
      ldconfigPaths,
      elfResolvedPaths
    );
    const cudnn9Match = findLibraryInDirs(
      isLinux ? ['libcudnn.so.9'] : ['cudnn64_9.dll'],
      candidateDirs,
      runtimeSearchDirsSet,
      ldconfigPaths,
      elfResolvedPaths
    );
    const cudnn8Match = findLibraryInDirs(
      isLinux ? ['libcudnn.so.8'] : ['cudnn64_8.dll'],
      candidateDirs,
      runtimeSearchDirsSet,
      ldconfigPaths,
      elfResolvedPaths
    );
    const cudnnUnversionedMatch = isLinux
      ? findLibraryInDirs(
          ['libcudnn.so'],
          candidateDirs,
          runtimeSearchDirsSet,
          ldconfigPaths,
          elfResolvedPaths
        )
      : cudnn9Match;

    // If ELF inspection succeeded and shows `libonnxruntime_providers_cuda.so` does NOT
    // dynamically link `libcudart.so.*` (statically linked into the CUDA EP binary),
    // treat cudart as statically bundled instead of falsely reporting it missing.
    const cudartStaticallyBundled =
      isLinux &&
      Boolean(elfInfo) &&
      !elfInfo!.cudartNeeded &&
      cudartMatch.foundPaths.length === 0;
    const cublasStaticallyBundled =
      isLinux &&
      Boolean(elfInfo) &&
      !elfInfo!.cublasNeeded &&
      cublasMatch.foundPaths.length === 0;
    const cublasLtStaticallyBundled =
      isLinux &&
      Boolean(elfInfo) &&
      !elfInfo!.cublasLtNeeded &&
      cublasLtMatch.foundPaths.length === 0;

    const cudart: GpuLibraryCheck = {
      name: cudartFile,
      requiredVersion: expectedCudaVersion,
      found: cudartMatch.foundPaths.length > 0 || cudartStaticallyBundled,
      foundPaths: cudartStaticallyBundled
        ? ['(statically linked in CUDA EP binary)']
        : cudartMatch.foundPaths,
      inRuntimeSearchPath: cudartMatch.inRuntimeSearchPath || cudartStaticallyBundled,
    };

    const cublas: GpuLibraryCheck = {
      name: cublasFile,
      requiredVersion: expectedCudaVersion,
      found: cublasMatch.foundPaths.length > 0 || cublasStaticallyBundled,
      foundPaths: cublasStaticallyBundled
        ? ['(bundled/lazy-loaded by CUDA EP binary)']
        : cublasMatch.foundPaths,
      inRuntimeSearchPath: cublasMatch.inRuntimeSearchPath || cublasStaticallyBundled,
    };

    const cublasLt: GpuLibraryCheck = {
      name: cublasLtFile,
      requiredVersion: expectedCudaVersion,
      found: cublasLtMatch.foundPaths.length > 0 || cublasLtStaticallyBundled,
      foundPaths: cublasLtStaticallyBundled
        ? ['(bundled/lazy-loaded by CUDA EP binary)']
        : cublasLtMatch.foundPaths,
      inRuntimeSearchPath: cublasLtMatch.inRuntimeSearchPath || cublasLtStaticallyBundled,
    };

    const incompatibleCudnn =
      cudnn9Match.foundPaths.length === 0 && cudnn8Match.foundPaths.length > 0
        ? isLinux
          ? 'libcudnn.so.8 (cuDNN 8.x)'
          : 'cudnn64_8.dll (cuDNN 8.x)'
        : null;

    const cudnn: GpuLibraryCheck = {
      name: isLinux ? 'libcudnn.so.9' : 'cudnn64_9.dll',
      requiredVersion: expectedCudnnVersion,
      found: cudnn9Match.foundPaths.length > 0,
      foundPaths: cudnn9Match.foundPaths,
      inRuntimeSearchPath: cudnn9Match.inRuntimeSearchPath,
      incompatibleVersionFound: incompatibleCudnn,
    };

    const cudnnUnversioned: GpuLibraryCheck = {
      name: isLinux ? 'libcudnn.so' : 'cudnn64_9.dll',
      requiredVersion: expectedCudnnVersion,
      found: cudnnUnversionedMatch.foundPaths.length > 0,
      foundPaths: cudnnUnversionedMatch.foundPaths,
      inRuntimeSearchPath: cudnnUnversionedMatch.inRuntimeSearchPath,
      symlinkMissing:
        isLinux && cudnn9Match.foundPaths.length > 0 && cudnnUnversionedMatch.foundPaths.length === 0,
    };

    const discoveredDirsSet = new Set<string>();
    const missingFromSearchSet = new Set<string>();
    for (const lib of [cudart, cublas, cublasLt, cudnn, cudnnUnversioned]) {
      for (const fp of lib.foundPaths) {
        if (!fp.startsWith('/') && !/^[A-Za-z]:\\/.test(fp)) continue;
        const dir = path.resolve(path.dirname(fp));
        discoveredDirsSet.add(dir);
        if (!lib.inRuntimeSearchPath && !runtimeSearchDirsSet.has(dir)) {
          missingFromSearchSet.add(dir);
        }
      }
    }

    const discoveredLibraryDirs = Array.from(discoveredDirsSet);
    const missingFromSearchPathDirs = Array.from(missingFromSearchSet);
    const recommendedLdLibraryPath =
      isLinux && missingFromSearchPathDirs.length > 0
        ? [...missingFromSearchPathDirs, ...runtimeSearchPaths].join(':')
        : null;

    // Classify status & build concrete, actionable recommendations
    let status: GpuDiagnosticsStatus = 'ready';
    let summary = '';
    const recommendations: string[] = [];

    if (!epBinaries.cudaEpBinaryFound || !epBinaries.sharedEpBinaryFound) {
      status = 'missing_ep_binaries';
      summary = `ONNX Runtime CUDA Execution Provider binary (${
        isLinux ? 'libonnxruntime_providers_cuda.so' : 'onnxruntime_providers_cuda.dll'
      }) is not installed inside node_modules/onnxruntime-node.`;
      recommendations.push(
        `Ensure onnxruntime-node v${ortMeta.version} downloads CUDA binaries (verify npm_config_onnxruntime_disable_cuda is unset) and reinstall: npm rebuild onnxruntime-node`
      );
      if (!hardware.gpuDetected) {
        recommendations.push(
          'No NVIDIA GPU was detected via nvidia-smi on this host; switch Execution Provider to CPU in Settings if running without an NVIDIA GPU.'
        );
      }
    } else if (!cudart.found || !cublas.found || !cublasLt.found) {
      status = 'missing_cuda';
      const missingCudaLibs = [cudart, cublas, cublasLt]
        .filter((l) => !l.found)
        .map((l) => l.name)
        .join(', ');
      summary = `CUDA ${expectedCudaVersion} runtime libraries are missing (${missingCudaLibs}). onnxruntime-node v${ortMeta.version} requires CUDA ${expectedCudaVersion} and cuDNN ${expectedCudnnVersion}.`;
      if (isLinux) {
        if (distro === 'arch') {
          recommendations.push(
            'Install CUDA and cuDNN 9 on Arch/CachyOS/Manjaro: `sudo pacman -S cuda cudnn`, then run `npm run gpu:check`.'
          );
        } else if (distro === 'fedora') {
          recommendations.push(
            `Install CUDA ${effectiveCudaMajor} runtime and cuDNN 9 on Fedora/RHEL (e.g. \`cuda-cudart-${effectiveCudaMajor}-*\`, \`libcublas-${effectiveCudaMajor}-*\`, \`libcudnn9-cuda-${effectiveCudaMajor}\`, \`libcudnn9-devel-cuda-${effectiveCudaMajor}\`).`
          );
        } else {
          recommendations.push(
            `Install CUDA Toolkit ${expectedCudaVersion} (libcudart / libcublas) and cuDNN ${expectedCudnnVersion} (libcudnn9-cuda-${effectiveCudaMajor} + libcudnn9-dev-cuda-${effectiveCudaMajor}).`
          );
        }
      } else {
        recommendations.push(
          `Install CUDA Toolkit ${expectedCudaVersion} and cuDNN ${expectedCudnnVersion} and ensure their bin directories are on Windows PATH.`
        );
      }
    } else if (incompatibleCudnn) {
      status = 'cudnn_version_mismatch';
      summary = `Incompatible cuDNN version detected (${incompatibleCudnn}). onnxruntime-node v${ortMeta.version} (CUDA ${expectedCudaVersion} EP) requires cuDNN ${expectedCudnnVersion} (${cudnn.name}${
        isLinux ? ' + libcudnn.so' : ''
      }).`;
      if (isLinux) {
        recommendations.push(buildDistroCudnnInstallAdvice(distro, effectiveCudaMajor));
      } else {
        recommendations.push(
          `Install cuDNN 9.x for CUDA ${effectiveCudaMajor} so cudnn64_9.dll is available on PATH.`
        );
      }
    } else if (!cudnn.found) {
      status = 'missing_cudnn';
      summary = `cuDNN ${expectedCudnnVersion} (${cudnn.name}${
        isLinux ? ' + libcudnn.so' : ''
      }) was not found. CUDA EP initialized, but Conv nodes require cuDNN ${expectedCudnnVersion} to execute.`;
      if (isLinux) {
        recommendations.push(buildDistroCudnnInstallAdvice(distro, effectiveCudaMajor));
        recommendations.push(
          'If cuDNN 9 is installed in a custom directory or Python/Conda venv, set `TYPEBUBBLEX_CUDA_LIB_DIR=/path/to/cudnn/lib` and launch via `npm run dev:cuda`.'
        );
      } else {
        recommendations.push(
          `Install NVIDIA cuDNN 9.x for CUDA ${effectiveCudaMajor} and add its bin\\${effectiveCudaMajor}.x folder to PATH, then run \`npm run gpu:check\`.`
        );
      }
    } else if (isLinux && cudnnUnversioned.symlinkMissing) {
      status = 'missing_cudnn_symlink';
      const versionedPath = cudnn.foundPaths[0];
      const versionedDir = path.dirname(versionedPath);
      summary = `cuDNN 9 (${versionedPath}) is installed, but the unversioned symlink 'libcudnn.so' is missing. ONNX Runtime v${ortMeta.version} calls dlopen("libcudnn.so") at Conv node execution time.`;
      recommendations.push(
        `Recommended (no sudo): start TypeBubbleX via \`npm run dev:cuda\`, which automatically creates a user-local symlink bridge for libcudnn.so -> ${versionedPath} and sets LD_LIBRARY_PATH.`
      );
      recommendations.push(
        `System-wide fix: create the symlink manually (\`sudo ln -sf "${versionedPath}" "${path.join(
          versionedDir,
          'libcudnn.so'
        )}" && sudo ldconfig\`) or install the cuDNN dev package.`
      );
    } else if (
      !cudart.inRuntimeSearchPath ||
      !cublas.inRuntimeSearchPath ||
      !cublasLt.inRuntimeSearchPath ||
      !cudnn.inRuntimeSearchPath ||
      !cudnnUnversioned.inRuntimeSearchPath
    ) {
      status = 'library_path_unconfigured';
      summary = isLinux
        ? `CUDA ${expectedCudaVersion} and cuDNN 9 libraries exist on disk (${discoveredLibraryDirs.join(', ')}), but are not in the running process's LD_LIBRARY_PATH / ldconfig cache.`
        : `CUDA ${expectedCudaVersion} and cuDNN 9 DLLs exist on disk (${discoveredLibraryDirs.join(', ')}), but are not in the running process's PATH.`;
      if (isLinux && recommendedLdLibraryPath) {
        recommendations.push(
          `Start TypeBubbleX with \`npm run dev:cuda\`, or export LD_LIBRARY_PATH before launching Node: \`export LD_LIBRARY_PATH="${recommendedLdLibraryPath}"\`.`
        );
      } else {
        recommendations.push(
          `Add ${missingFromSearchPathDirs.join('; ')} to PATH before launching Node, or use \`npm run dev:cuda\`.`
        );
      }
    } else if (this.cachedProbeResult && !this.cachedProbeResult.passed && !hasOverrides) {
      status = 'probe_failed';
      summary = `CUDA/cuDNN libraries were detected, but the live CUDA Conv.0 verification probe failed: ${
        this.cachedProbeResult.error ?? 'Unknown error'
      }`;
      recommendations.push(
        'Run `npm run gpu:check` to inspect full NVIDIA driver, CUDA, and cuDNN 9 runtime status.'
      );
    } else {
      status = 'ready';
      summary = hardware.gpuDetected
        ? `CUDA ${expectedCudaVersion} / cuDNN ${expectedCudnnVersion} libraries detected for ${
            hardware.gpuName ?? 'NVIDIA GPU'
          }${hardware.driverVersion ? ` (Driver ${hardware.driverVersion})` : ''}.`
        : `CUDA ${expectedCudaVersion} / cuDNN ${expectedCudnnVersion} libraries and ONNX Runtime CUDA EP binaries are present in runtime library search paths.`;
    }

    const cudaAvailable =
      status === 'ready' &&
      (!this.cachedProbeResult || this.cachedProbeResult.passed || hasOverrides);

    const snapshot: GpuRuntimeDiagnostics = {
      onnxRuntimeVersion: ortMeta.version,
      expectedCudaVersion,
      expectedCudnnVersion,
      platform,
      arch,
      cudaAvailable,
      status,
      summary,
      gpuDetected: hardware.gpuDetected,
      gpuName: hardware.gpuName,
      driverVersion: hardware.driverVersion,
      cudaEpBinaryFound: epBinaries.cudaEpBinaryFound,
      cudaEpBinaryPath: epBinaries.cudaEpBinaryPath,
      sharedEpBinaryFound: epBinaries.sharedEpBinaryFound,
      libraries: {
        cudart,
        cublas,
        cublasLt,
        cudnn,
        cudnnUnversioned,
      },
      currentLibrarySearchPaths: runtimeSearchPaths,
      discoveredLibraryDirs,
      missingFromSearchPathDirs,
      recommendedLdLibraryPath,
      recommendations,
      probe: hasOverrides ? null : this.cachedProbeResult,
      checkedAt,
    };

    if (!hasOverrides) {
      this.cachedSnapshot = snapshot;
    }
    return snapshot;
  }

  /**
   * Executes a real minimal Conv.0 ONNX graph using the STRICT requested
   * execution provider (never silently falling back to CPU).
   */
  public async runConvProbe(
    executionProvider: CleaningExecutionProvider
  ): Promise<GpuRuntimeProbeResult> {
    const t0 = Date.now();
    const checkedAt = new Date().toISOString();
    let session: import('onnxruntime-node').InferenceSession | null = null;

    try {
      const ort = await this.getOrt();
      const modelBytes = buildMinimalConvOnnxModel();
      session = await ort.InferenceSession.create(
        modelBytes,
        buildOrtSessionOptions(executionProvider)
      );

      const inputValues = new Float32Array([1, 2, 3, 4, 5, 6, 7, 8, 9]);
      const inputTensor = new ort.Tensor('float32', inputValues, [1, 1, 3, 3]);
      const outputs = await session.run({ x: inputTensor });
      const outTensor = outputs.y;
      if (!outTensor) {
        disposeOrtTensor(inputTensor);
        throw new Error('ONNX Conv.0 probe returned no output tensor.');
      }

      const outData = outTensor.data as Float32Array;
      for (let i = 0; i < inputValues.length; i++) {
        const expected = inputValues[i] * 2;
        if (Math.abs(outData[i] - expected) > 1e-3) {
          disposeOrtTensor(inputTensor);
          disposeOrtTensor(outTensor);
          throw new Error(
            `ONNX Conv.0 probe output mismatch at index ${i}: expected ${expected}, got ${outData[i]}`
          );
        }
      }
      disposeOrtTensor(inputTensor);
      disposeOrtTensor(outTensor);

      const result: GpuRuntimeProbeResult = {
        attempted: true,
        passed: true,
        executionProvider,
        durationMs: Date.now() - t0,
        error: null,
        checkedAt,
      };
      if (executionProvider === 'cuda') {
        this.cachedProbeResult = result;
      }
      return result;
    } catch (err) {
      const rawMessage = err instanceof Error ? err.message : String(err);
      const result: GpuRuntimeProbeResult = {
        attempted: true,
        passed: false,
        executionProvider,
        durationMs: Date.now() - t0,
        error: rawMessage,
        checkedAt,
      };
      if (executionProvider === 'cuda') {
        this.cachedProbeResult = result;
      }
      return result;
    } finally {
      if (session) {
        try {
          await session.release();
        } catch {
          // Ignore release cleanup error
        }
      }
    }
  }

  /**
   * Runs full diagnostics plus optional live Conv.0 CUDA probe.
   * When the live CUDA probe reaches `RequireCudnnHandle` (`dlopen failed for libcudnn.so`),
   * CUDA EP itself already loaded — so classify the failure accurately as cuDNN, never missing_cuda.
   */
  public async inspectRuntime(options?: GpuInspectionOptions): Promise<GpuRuntimeDiagnostics> {
    const snapshot = this.getDiagnosticsSnapshot({ ...options, forceRefresh: true });

    if (options?.runCudaProbe) {
      const probe = await this.runConvProbe('cuda');

      let resolvedStatus: GpuDiagnosticsStatus = snapshot.status;
      let resolvedSummary = snapshot.summary;
      let resolvedRecommendations = snapshot.recommendations;

      if (probe.passed) {
        resolvedStatus = 'ready';
        resolvedSummary = `CUDA GPU verified via live Conv.0 inference probe (${probe.durationMs} ms)${
          snapshot.gpuName ? ` on ${snapshot.gpuName}` : ''
        }.`;
      } else if (isCudnnFailureMessage(probe.error) && snapshot.status === 'missing_cuda') {
        // CUDA EP itself loaded and created the session; only cuDNN (libcudnn.so) failed at Conv.0!
        const distro =
          options.linuxDistroOverride ??
          (snapshot.platform === 'linux' ? detectLinuxDistroFamily() : 'other');
        const cudaMajor = snapshot.expectedCudaVersion.startsWith('13')
          ? '13'
          : snapshot.expectedCudaVersion.startsWith('11')
            ? '11'
            : '12';

        if (snapshot.libraries.cudnn.incompatibleVersionFound) {
          resolvedStatus = 'cudnn_version_mismatch';
          resolvedSummary = `CUDA Execution Provider initialized, but incompatible cuDNN (${snapshot.libraries.cudnn.incompatibleVersionFound}) was detected. Conv nodes require cuDNN 9.x (libcudnn.so.9 + libcudnn.so).`;
        } else if (snapshot.libraries.cudnnUnversioned.symlinkMissing) {
          resolvedStatus = 'missing_cudnn_symlink';
          const versionedPath = snapshot.libraries.cudnn.foundPaths[0];
          resolvedSummary = `CUDA Execution Provider initialized, and cuDNN 9 (${versionedPath}) exists, but the unversioned symlink 'libcudnn.so' is missing.`;
        } else {
          resolvedStatus = 'missing_cudnn';
          resolvedSummary = `CUDA Execution Provider initialized on your GPU, but cuDNN 9 (libcudnn.so / libcudnn.so.9) is not installed or not in LD_LIBRARY_PATH.`;
        }
        resolvedRecommendations =
          snapshot.platform === 'linux'
            ? [
                buildDistroCudnnInstallAdvice(distro, cudaMajor),
                'If cuDNN 9 is already installed in a custom directory or Python/Conda venv, set `TYPEBUBBLEX_CUDA_LIB_DIR=/path/to/cudnn/lib` and launch with `npm run dev:cuda`.',
              ]
            : [
                `Install NVIDIA cuDNN 9.x for CUDA ${cudaMajor} and ensure cudnn64_9.dll is on Windows PATH.`,
              ];
      } else if (!probe.passed && snapshot.status === 'ready') {
        resolvedStatus = 'probe_failed';
        resolvedSummary = `Live CUDA Conv.0 inference probe failed: ${probe.error ?? 'Unknown error'}`;
      }

      const updated: GpuRuntimeDiagnostics = {
        ...snapshot,
        probe,
        cudaAvailable: probe.passed,
        status: resolvedStatus,
        summary: resolvedSummary,
        recommendations: resolvedRecommendations,
      };
      this.cachedSnapshot = updated;
      return updated;
    }

    return snapshot;
  }

  /**
   * Formats any ONNX Runtime GPU/CUDA/cuDNN initialization or Conv execution error
   * with rich, actionable diagnostics (root cause, required versions, fix commands).
   */
  public formatGpuExecutionError(
    rawError: unknown,
    requestedEp: CleaningExecutionProvider,
    diagnosticsOverride?: GpuRuntimeDiagnostics
  ): string {
    const rawMsg = rawError instanceof Error ? rawError.message : String(rawError);
    if (rawError instanceof AppError && rawError.code === GPU_EP_ERROR_CODE) {
      return rawError.message;
    }

    const diag = diagnosticsOverride ?? this.getDiagnosticsSnapshot();
    const isCudnnDlopen = isCudnnFailureMessage(rawMsg);
    const isCudaOom = isCudaOutOfMemoryError(rawError);

    const lines: string[] = [];
    if (requestedEp === 'cuda' && isCudaOom) {
      const vram = queryGpuVramSnapshot();
      const vramDetail = vram
        ? ` Live GPU VRAM: ${vram.usedMb} MB used / ${vram.totalMb} MB total (${vram.freeMb} MB free).`
        : '';
      lines.push(
        `CUDA GPU out of memory (VRAM / cuBLAS resource allocation failed).${vramDetail}`
      );
      lines.push(
        'Another GPU process or previously loaded model exhausted available VRAM on GPU 0 (note: CUDA/cuDNN itself is installed).'
      );
      lines.push(
        'How to fix: close VRAM-heavy apps (browser hardware-accelerated tabs, games, local LLMs, or stale Node processes), check `nvidia-smi`, or switch this provider to CPU in Settings.'
      );
      lines.push(
        'TypeBubbleX will NOT silently switch to CPU.'
      );
    } else if (requestedEp === 'cuda') {
      lines.push(
        `CUDA GPU execution failed (onnxruntime-node v${diag.onnxRuntimeVersion} requires CUDA ${diag.expectedCudaVersion} + cuDNN ${diag.expectedCudnnVersion}).`
      );
      if (isCudnnDlopen && diag.status === 'missing_cuda') {
        const distro = diag.platform === 'linux' ? detectLinuxDistroFamily() : 'other';
        const cudaMajor = diag.expectedCudaVersion.startsWith('13') ? '13' : '12';
        lines.push(
          'Diagnosis [missing_cudnn]: CUDA Execution Provider initialized, but cuDNN 9 (libcudnn.so / libcudnn.so.9) could not be loaded by dlopen().'
        );
        lines.push(`How to fix: ${buildDistroCudnnInstallAdvice(distro, cudaMajor)}`);
      } else {
        if (diag.status !== 'ready') {
          lines.push(`Diagnosis [${diag.status}]: ${diag.summary}`);
        } else if (isCudnnDlopen) {
          lines.push(
            'Diagnosis: ONNX Runtime could not dlopen cuDNN (libcudnn.so / libcudnn.so.9) during Conv execution.'
          );
        }
        if (diag.recommendations.length > 0) {
          lines.push(`How to fix: ${diag.recommendations[0]}`);
        }
      }
      lines.push(
        'TypeBubbleX will NOT silently switch to CPU. Run `npm run gpu:check` to verify GPU setup, launch with `npm run dev:cuda`, or explicitly change Execution Provider to CPU in Settings.'
      );
    } else {
      lines.push(
        `Hardware execution provider '${requestedEp}' failed to initialize or execute on ${diag.platform}/${diag.arch}.`
      );
      lines.push(
        `TypeBubbleX will NOT silently switch to CPU. Verify your '${requestedEp}' runtime or explicitly change Execution Provider to CPU in Settings.`
      );
    }

    lines.push(`ONNX Runtime detail: ${rawMsg}`);
    return lines.join(' ');
  }

  /**
   * Ensures CUDA EP + cuDNN (`Conv.0`) actually works in the current process
   * BEFORE creating/running real model sessions. Cached after first success.
   * Throws an actionable AppError (never silently switches to CPU).
   */
  public async ensureCudaReadyForInference(): Promise<void> {
    if (this.cachedProbeResult?.passed) {
      return;
    }

    const diag = this.getDiagnosticsSnapshot({ forceRefresh: true });
    if (!diag.cudaEpBinaryFound || !diag.sharedEpBinaryFound) {
      throw new AppError(
        500,
        GPU_EP_ERROR_CODE,
        this.formatGpuExecutionError(
          new Error(
            `CUDA Execution Provider binary (${
              diag.platform === 'win32'
                ? 'onnxruntime_providers_cuda.dll'
                : 'libonnxruntime_providers_cuda.so'
            }) is missing from onnxruntime-node.`
          ),
          'cuda',
          diag
        )
      );
    }

    const probe = await this.runConvProbe('cuda');
    if (!probe.passed) {
      throw new AppError(
        500,
        GPU_EP_ERROR_CODE,
        this.formatGpuExecutionError(
          new Error(probe.error ?? 'CUDA Conv.0 verification probe failed.'),
          'cuda',
          diag
        )
      );
    }
  }

  public isGpuRuntimeError(err: unknown): boolean {
    if (err instanceof AppError && err.code === GPU_EP_ERROR_CODE) {
      return true;
    }
    if (isCudaOutOfMemoryError(err)) {
      return true;
    }
    const msg = err instanceof Error ? err.message : String(err);
    return (
      /libcudnn/i.test(msg) ||
      /cudnn/i.test(msg) ||
      /cuda execution provider/i.test(msg) ||
      /libonnxruntime_providers_cuda/i.test(msg) ||
      /onnxruntime_providers_cuda/i.test(msg) ||
      /libcudart/i.test(msg) ||
      /libcublas/i.test(msg) ||
      /CUBLAS failure/i.test(msg) ||
      /Execution provider.*is not supported/i.test(msg)
    );
  }
}

export const gpuDiagnosticsService = new GpuDiagnosticsService();
