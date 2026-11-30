import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

function readLdconfigCachePaths() {
  for (const bin of ['ldconfig', '/sbin/ldconfig', '/usr/sbin/ldconfig']) {
    try {
      const output = execFileSync(bin, ['-p'], {
        encoding: 'utf8',
        timeout: 2500,
        stdio: ['ignore', 'pipe', 'ignore'],
      });
      const paths = [];
      for (const line of output.split(/\r?\n/)) {
        const idx = line.indexOf('=>');
        if (idx !== -1) {
          const p = line.slice(idx + 2).trim();
          if (p) paths.push(p);
        }
      }
      return paths;
    } catch {
      // Try next binary
    }
  }
  return [];
}

function collectPythonNvidiaLibDirs(nvidiaRoot) {
  const dirs = [];
  if (!nvidiaRoot || !fs.existsSync(nvidiaRoot)) return dirs;
  try {
    for (const entry of fs.readdirSync(nvidiaRoot, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      for (const sub of ['lib', 'bin']) {
        const candidate = path.join(nvidiaRoot, entry.name, sub);
        if (fs.existsSync(candidate)) {
          dirs.push(path.resolve(candidate));
        }
      }
    }
  } catch {
    // Ignore unreadable dirs
  }
  return dirs;
}

function getCandidateDirs(platform, baseEnv) {
  const dirs = new Set();
  const addIfDir = (dir) => {
    if (!dir) return;
    const trimmed = dir.trim();
    if (!trimmed) return;
    try {
      if (fs.existsSync(trimmed) && fs.statSync(trimmed).isDirectory()) {
        dirs.add(path.resolve(trimmed));
      }
    } catch {
      // Ignore
    }
  };

  if (baseEnv.TYPEBUBBLEX_CUDA_LIB_DIR) {
    for (const part of baseEnv.TYPEBUBBLEX_CUDA_LIB_DIR.split(path.delimiter)) {
      addIfDir(part);
    }
  }

  if (platform === 'linux') {
    for (const part of (baseEnv.LD_LIBRARY_PATH ?? '').split(':')) {
      addIfDir(part);
    }
    // Standard Linux, Arch/CachyOS (/opt/cuda), and CUDA Toolkit 12.x / 13.x locations
    addIfDir('/opt/cuda/lib64');
    addIfDir('/opt/cuda/targets/x86_64-linux/lib');
    addIfDir('/opt/cuda/lib');
    addIfDir('/usr/local/cuda/lib64');
    addIfDir('/usr/local/cuda/targets/x86_64-linux/lib');
    addIfDir('/usr/lib/x86_64-linux-gnu');
    addIfDir('/usr/lib/aarch64-linux-gnu');
    addIfDir('/usr/lib64');
    addIfDir('/usr/lib');
    addIfDir('/lib/x86_64-linux-gnu');

    try {
      if (fs.existsSync('/usr/local')) {
        for (const entry of fs.readdirSync('/usr/local')) {
          if (entry.startsWith('cuda-13') || entry.startsWith('cuda-12')) {
            addIfDir(path.join('/usr/local', entry, 'lib64'));
            addIfDir(path.join('/usr/local', entry, 'targets', 'x86_64-linux', 'lib'));
          }
        }
      }
    } catch {
      // Ignore
    }

    if (baseEnv.CONDA_PREFIX) {
      addIfDir(path.join(baseEnv.CONDA_PREFIX, 'lib'));
    }

    const pyRoots = [];
    if (baseEnv.VIRTUAL_ENV) pyRoots.push(path.join(baseEnv.VIRTUAL_ENV, 'lib'));
    if (baseEnv.CONDA_PREFIX) pyRoots.push(path.join(baseEnv.CONDA_PREFIX, 'lib'));
    const homeDir = os.homedir();
    if (homeDir) {
      pyRoots.push(path.join(homeDir, '.local', 'lib'));
      addIfDir(path.join(homeDir, 'miniconda3', 'lib'));
      addIfDir(path.join(homeDir, 'anaconda3', 'lib'));
    }

    for (const pyRoot of pyRoots) {
      if (!fs.existsSync(pyRoot)) continue;
      try {
        for (const pyVer of fs.readdirSync(pyRoot)) {
          if (pyVer.startsWith('python3')) {
            const nvidiaDir = path.join(pyRoot, pyVer, 'site-packages', 'nvidia');
            for (const d of collectPythonNvidiaLibDirs(nvidiaDir)) {
              addIfDir(d);
            }
          }
        }
      } catch {
        // Ignore
      }
    }
  } else if (platform === 'win32') {
    for (const part of (baseEnv.PATH ?? '').split(';')) {
      addIfDir(part);
    }
    if (baseEnv.CUDA_PATH) addIfDir(path.join(baseEnv.CUDA_PATH, 'bin'));
    const cudaBase = 'C:\\Program Files\\NVIDIA GPU Computing Toolkit\\CUDA';
    try {
      if (fs.existsSync(cudaBase)) {
        for (const entry of fs.readdirSync(cudaBase)) {
          if (entry.startsWith('v13.') || entry.startsWith('v12.')) {
            addIfDir(path.join(cudaBase, entry, 'bin'));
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
            addIfDir(path.join(cudnnBase, entry, 'bin'));
            const binSub = path.join(cudnnBase, entry, 'bin');
            if (fs.existsSync(binSub)) {
              for (const sub of fs.readdirSync(binSub)) {
                if (sub.startsWith('13.') || sub.startsWith('12.')) {
                  addIfDir(path.join(binSub, sub));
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

function findFirstMatch(fileName, candidateDirs, ldconfigPaths) {
  for (const dir of candidateDirs) {
    const full = path.join(dir, fileName);
    try {
      if (fs.existsSync(full)) return full;
    } catch {
      // Ignore broken symlink
    }
  }
  for (const cached of ldconfigPaths) {
    if (path.basename(cached) === fileName && fs.existsSync(cached)) {
      return cached;
    }
  }
  return null;
}

/**
 * Discovers installed CUDA 12/13 & cuDNN 9 library directories on the local host
 * and prepares LD_LIBRARY_PATH (Linux) or PATH (Windows) BEFORE launching Node.
 *
 * On Linux, if `libcudnn.so.9` is installed without the unversioned `libcudnn.so`
 * symlink that onnxruntime-node's `dlopen("libcudnn.so")` requests, creates a
 * lightweight user-writable symlink bridge directory (no sudo, no bundled NVIDIA libs).
 */
export function resolveLocalCudaEnvironment(options = {}) {
  const platform = options.platform ?? process.platform;
  const baseEnv = { ...(options.baseEnv ?? process.env) };
  const candidateDirs = options.candidateDirs ?? getCandidateDirs(platform, baseEnv);
  const ldconfigPaths =
    options.ldconfigPaths ?? (platform === 'linux' ? readLdconfigCachePaths() : []);
  const bridgeDir =
    options.bridgeDir ??
    path.join(os.homedir() || os.tmpdir(), '.cache', 'typebubblex', 'cuda-lib-bridge');

  const discoveredDirs = new Set();
  const createdSymlinks = [];
  const warnings = [];
  let cudnn9Path = null;
  let cudnnUnversionedPath = null;
  let usedBridgeDir = null;

  if (platform === 'linux') {
    const targetLibs = [
      'libcudart.so.13',
      'libcublas.so.13',
      'libcublasLt.so.13',
      'libcudart.so.12',
      'libcublas.so.12',
      'libcublasLt.so.12',
      'libcudnn.so.9',
      'libcudnn.so',
    ];

    for (const libName of targetLibs) {
      const match = findFirstMatch(libName, candidateDirs, ldconfigPaths);
      if (match) {
        discoveredDirs.add(path.resolve(path.dirname(match)));
        if (libName === 'libcudnn.so.9') cudnn9Path = match;
        if (libName === 'libcudnn.so') cudnnUnversionedPath = match;
      }
    }

    // Bridge missing unversioned `libcudnn.so` -> existing system `libcudnn.so.9`
    if (cudnn9Path && !cudnnUnversionedPath) {
      try {
        fs.mkdirSync(bridgeDir, { recursive: true });
        const linkPath = path.join(bridgeDir, 'libcudnn.so');
        try {
          if (fs.lstatSync(linkPath)) fs.unlinkSync(linkPath);
        } catch {
          // Link does not exist yet
        }
        fs.symlinkSync(cudnn9Path, linkPath);
        createdSymlinks.push({ link: linkPath, target: cudnn9Path });
        cudnnUnversionedPath = linkPath;
        usedBridgeDir = path.resolve(bridgeDir);

        // Also bridge any sibling libcudnn_*.so.9 sub-libraries if unversioned symlinks are missing
        const cudnnDir = path.dirname(cudnn9Path);
        try {
          for (const file of fs.readdirSync(cudnnDir)) {
            if (file.startsWith('libcudnn_') && file.endsWith('.so.9')) {
              const unversionedName = file.slice(0, -2); // strip ".9"
              if (!fs.existsSync(path.join(cudnnDir, unversionedName))) {
                const subLink = path.join(bridgeDir, unversionedName);
                const subTarget = path.join(cudnnDir, file);
                try {
                  if (fs.lstatSync(subLink)) fs.unlinkSync(subLink);
                } catch {
                  // Does not exist
                }
                fs.symlinkSync(subTarget, subLink);
                createdSymlinks.push({ link: subLink, target: subTarget });
              }
            }
          }
        } catch {
          // Non-fatal
        }
      } catch (err) {
        warnings.push(
          `Could not create user-local libcudnn.so symlink bridge in ${bridgeDir}: ${
            err instanceof Error ? err.message : String(err)
          }`
        );
      }
    }

    const existingLd = (baseEnv.LD_LIBRARY_PATH ?? '')
      .split(':')
      .map((s) => s.trim())
      .filter(Boolean)
      .map((s) => path.resolve(s));

    const ordered = [];
    const seen = new Set();
    const pushUnique = (d) => {
      if (!d || seen.has(d)) return;
      seen.add(d);
      ordered.push(d);
    };

    if (usedBridgeDir) pushUnique(usedBridgeDir);
    for (const d of discoveredDirs) pushUnique(d);
    for (const d of existingLd) pushUnique(d);

    if (ordered.length > 0) {
      baseEnv.LD_LIBRARY_PATH = ordered.join(':');
    }
    if (usedBridgeDir) {
      baseEnv.TYPEBUBBLEX_CUDA_BRIDGE_DIR = usedBridgeDir;
    }

    const addedDirs = ordered.filter((d) => !existingLd.includes(d));
    return {
      platform,
      env: baseEnv,
      addedDirs,
      bridgeDir: usedBridgeDir,
      createdSymlinks,
      cudnn9Path,
      cudnnUnversionedPath,
      warnings,
    };
  }

  if (platform === 'win32') {
    const targetDlls = [
      'cudart64_13.dll',
      'cublas64_13.dll',
      'cublasLt64_13.dll',
      'cudart64_12.dll',
      'cublas64_12.dll',
      'cublasLt64_12.dll',
      'cudnn64_9.dll',
    ];
    for (const dll of targetDlls) {
      const match = findFirstMatch(dll, candidateDirs, []);
      if (match) {
        discoveredDirs.add(path.resolve(path.dirname(match)));
        if (dll === 'cudnn64_9.dll') {
          cudnn9Path = match;
          cudnnUnversionedPath = match;
        }
      }
    }

    const existingPath = (baseEnv.PATH ?? '')
      .split(';')
      .map((s) => s.trim())
      .filter(Boolean);
    const existingLower = new Set(existingPath.map((s) => s.toLowerCase()));
    const addedDirs = [];
    for (const d of discoveredDirs) {
      if (!existingLower.has(d.toLowerCase())) {
        addedDirs.push(d);
      }
    }
    if (addedDirs.length > 0) {
      baseEnv.PATH = [...addedDirs, ...existingPath].join(';');
    }
    return {
      platform,
      env: baseEnv,
      addedDirs,
      bridgeDir: null,
      createdSymlinks: [],
      cudnn9Path,
      cudnnUnversionedPath,
      warnings,
    };
  }

  return {
    platform,
    env: baseEnv,
    addedDirs: [],
    bridgeDir: null,
    createdSymlinks: [],
    cudnn9Path: null,
    cudnnUnversionedPath: null,
    warnings,
  };
}
