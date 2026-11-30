#!/usr/bin/env node
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveLocalCudaEnvironment } from './cudaEnvHelper.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, '..');

function resolveTsxBinary() {
  const localBin = path.join(
    projectRoot,
    'node_modules',
    '.bin',
    process.platform === 'win32' ? 'tsx.cmd' : 'tsx'
  );
  return fs.existsSync(localBin) ? localBin : 'tsx';
}

function main() {
  const args = process.argv.slice(2);
  const mode = args[0] ?? '--dev';
  const restArgs = args.slice(1);

  const resolved = resolveLocalCudaEnvironment();

  if (resolved.createdSymlinks.length > 0) {
    console.log(
      `[TypeBubbleX][CUDA Launcher] Created user-local cuDNN symlink bridge in ${resolved.bridgeDir}:`
    );
    for (const item of resolved.createdSymlinks) {
      console.log(`  ${path.basename(item.link)} -> ${item.target}`);
    }
  }
  if (resolved.addedDirs.length > 0) {
    const varName = process.platform === 'win32' ? 'PATH' : 'LD_LIBRARY_PATH';
    console.log(
      `[TypeBubbleX][CUDA Launcher] Prepended to ${varName}: ${resolved.addedDirs.join(path.delimiter)}`
    );
  }
  for (const warn of resolved.warnings) {
    console.warn(`[TypeBubbleX][CUDA Launcher] Warning: ${warn}`);
  }

  let command = '';
  let commandArgs = [];
  const childEnv = { ...resolved.env };

  if (mode === '--dev') {
    command = resolveTsxBinary();
    commandArgs = ['server.ts', ...restArgs];
  } else if (mode === '--start') {
    command = process.execPath;
    commandArgs = ['server.ts', ...restArgs];
    childEnv.NODE_ENV = childEnv.NODE_ENV || 'production';
  } else if (mode === '--check') {
    command = resolveTsxBinary();
    commandArgs = ['server/scripts/checkGpuRuntime.ts', ...restArgs];
  } else if (mode === '--') {
    if (restArgs.length === 0) {
      console.error('Usage: node scripts/run-with-cuda.mjs -- <command> [args...]');
      process.exit(1);
    }
    command = restArgs[0];
    commandArgs = restArgs.slice(1);
  } else {
    command = mode;
    commandArgs = restArgs;
  }

  const child = spawn(command, commandArgs, {
    cwd: projectRoot,
    env: childEnv,
    stdio: 'inherit',
  });

  const forwardSignal = (signal) => {
    if (!child.killed) {
      child.kill(signal);
    }
  };
  process.on('SIGINT', () => forwardSignal('SIGINT'));
  process.on('SIGTERM', () => forwardSignal('SIGTERM'));

  child.on('exit', (code, signal) => {
    if (signal) {
      process.kill(process.pid, signal);
      return;
    }
    process.exit(code ?? 0);
  });
}

main();
