import { chmodSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { build } from 'esbuild';

/** Each process gets one self-contained CommonJS bundle; a sandboxed preload cannot require local files. */
const common = {
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node24',
  sourcemap: true,
  outdir: 'dist',
  outExtension: { '.js': '.cjs' },
  logLevel: 'warning',
};

await build({ ...common, entryPoints: ['src/main.ts', 'src/agentHost.ts', 'src/ptyHost.ts'], external: ['electron', 'node-pty', '@anthropic-ai/claude-agent-sdk'] });
await build({ ...common, entryPoints: ['src/preload.ts'], external: ['electron'] });

// node-pty's npm tarball ships the macOS spawn-helper without the exec bit; every terminal open fails without it.
const ptyDir = dirname(createRequire(import.meta.url).resolve('node-pty/package.json'));
const spawnHelper = join(ptyDir, 'prebuilds', `${process.platform}-${process.arch}`, 'spawn-helper');
if (existsSync(spawnHelper)) chmodSync(spawnHelper, 0o755);
