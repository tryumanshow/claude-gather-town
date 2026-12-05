import { execFileSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, rmSync } from 'node:fs';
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

// The renderer is the game client, built by Vite and served to the window from dist/renderer.
// Under `npm run`, npm's own script runs on this Node, which works on every OS; Windows has no plain `npm`
// executable (it is npm.cmd), so a direct `node build.mjs` there goes through the shell.
const npmCli = process.env.npm_execpath;
if (npmCli) execFileSync(process.execPath, [npmCli, 'run', 'build'], { cwd: '../client', stdio: 'inherit' });
else execFileSync('npm', ['run', 'build'], { cwd: '../client', stdio: 'inherit', shell: process.platform === 'win32' });
rmSync('dist/renderer', { recursive: true, force: true });
cpSync('../client/dist', 'dist/renderer', { recursive: true });
