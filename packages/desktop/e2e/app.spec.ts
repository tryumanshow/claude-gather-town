import { execFileSync, spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ElectronApplication, Page } from '@playwright/test';
import { _electron as electron, expect, test } from '@playwright/test';

/** Launches the built app against a throwaway profile and a recorded agent script. */
async function launch(userData: string, script: unknown[]): Promise<{ app: ElectronApplication; page: Page }> {
  const app = await electron.launch({
    // Playwright passes --no-sandbox unless told otherwise; test the renderer as it ships.
    chromiumSandbox: true,
    args: [fileURLToPath(new URL('../dist/main.cjs', import.meta.url))],
    env: { ...process.env, GATHER_USER_DATA: userData, GATHER_REPLAY_SCRIPT: JSON.stringify(script) } as Record<string, string>,
  });
  const page = await app.firstWindow();
  await page.waitForLoadState('domcontentloaded');
  return { app, page };
}

function makeRepo(): string {
  const repo = mkdtempSync(join(tmpdir(), 'e2e-repo-'));
  execFileSync('git', ['init', '-q', '-b', 'main', repo]);
  writeFileSync(join(repo, 'README.md'), 'hi\n');
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'init'], { cwd: repo });
  return repo;
}

/** Sends one command through window.gather and waits for the run to reach a terminal event. */
async function runToEnd(page: Page, command: Record<string, unknown>, cancelAfterStart = false): Promise<{ runId: string; kinds: string[] }> {
  return page.evaluate(async ({ command, cancelAfterStart }) => {
    const kinds: string[] = [];
    let runId = '';
    const finished = new Promise<void>((resolve) => {
      window.gather.onEvent((envelope) => {
        if (envelope.runId !== runId && runId) return;
        kinds.push(envelope.event.kind);
        if (envelope.event.kind === 'run_started' && cancelAfterStart) {
          void window.gather.command({ commandId: crypto.randomUUID(), command: { kind: 'cancel_run', runId: envelope.runId } });
        }
        if (envelope.event.kind === 'run_completed' || envelope.event.kind === 'run_failed') resolve();
      });
    });
    const result = await window.gather.command({ commandId: crypto.randomUUID(), command });
    if (!result.ok || !('runId' in result) || !result.runId) throw new Error(JSON.stringify(result));
    runId = result.runId;
    await finished;
    return { runId, kinds };
  }, { command, cancelAfterStart });
}

/** Every pid in the app's process tree (main, renderer, GPU, utility hosts). */
function processTree(root: number): number[] {
  const all = [root];
  for (let i = 0; i < all.length; i++) {
    try {
      all.push(...execFileSync('pgrep', ['-P', String(all[i])], { encoding: 'utf8' }).split('\n').filter(Boolean).map(Number));
    } catch {
      /* no children */
    }
  }
  return all;
}

test('the renderer gets only window.gather, with no Node access', async () => {
  const { app, page } = await launch(mkdtempSync(join(tmpdir(), 'e2e-ud-')), [{ kind: 'finished', summary: 'ok' }]);
  const surface = await page.evaluate(() => ({
    gather: typeof window.gather?.command,
    require: typeof (window as unknown as { require?: unknown }).require,
    process: typeof (window as unknown as { process?: unknown }).process,
  }));
  expect(surface).toEqual({ gather: 'function', require: 'undefined', process: 'undefined' });
  await app.close();
});

test('a read run completes through the agent host and survives a restart', async () => {
  const userData = mkdtempSync(join(tmpdir(), 'e2e-ud-'));
  const repo = makeRepo();
  const script = [
    { kind: 'agent_message', agentId: 'lead', text: 'Looking at the README.' },
    { kind: 'request_tool', agentId: 'lead', toolUseId: 't1', tool: 'Read', input: { file_path: 'README.md' } },
    { kind: 'finished', summary: 'Read it.' },
  ];
  let { app, page } = await launch(userData, script);
  const { runId, kinds } = await runToEnd(page, { kind: 'start_run', prompt: 'read', mode: 'read', workspacePath: repo });
  expect(kinds).toEqual(['run_started', 'agent_message', 'permission_decided', 'tool_used', 'tool_result', 'run_completed']);
  await app.close();

  ({ app, page } = await launch(userData, script));
  const synced = await page.evaluate((runId) => window.gather.command({ commandId: crypto.randomUUID(), command: { kind: 'sync_events', runId, afterSeq: 0 } }), runId);
  expect(synced.ok && 'events' in synced && synced.events?.map((e) => e.event.kind)).toEqual(kinds);
  await app.close();
});

test('a write run works in its own worktree and resolves through merge_run', async () => {
  const repo = makeRepo();
  const { app, page } = await launch(mkdtempSync(join(tmpdir(), 'e2e-ud-')), [{ kind: 'finished', summary: 'nothing changed' }]);
  const { runId, kinds } = await runToEnd(page, { kind: 'start_run', prompt: 'write', mode: 'write', workspacePath: repo });
  expect(kinds.at(-1)).toBe('run_completed');

  const merged = await page.evaluate((runId) => window.gather.command({ commandId: crypto.randomUUID(), command: { kind: 'merge_run', runId, action: 'merge' } }), runId);
  expect(merged.ok).toBe(true);
  await app.close();
});

test('cancel stops a hanging agent host', async () => {
  const { app, page } = await launch(mkdtempSync(join(tmpdir(), 'e2e-ud-')), [{ kind: 'hang' }]);
  const { kinds } = await runToEnd(page, { kind: 'start_run', prompt: 'hang', mode: 'read', workspacePath: makeRepo() }, true);
  expect(kinds).toEqual(['run_started', 'run_failed']);
  await app.close();
});

function listeners(pids: number[]): string {
  try {
    return execFileSync('lsof', ['-nP', '-a', '-iTCP', '-sTCP:LISTEN', '-p', pids.join(',')], { encoding: 'utf8' });
  } catch {
    return ''; // lsof exits 1 when nothing matches
  }
}

const MAIN_JS = fileURLToPath(new URL('../dist/main.cjs', import.meta.url));

test('the app opens no network port (launched without Playwright, which adds debug ports)', async () => {
  const electronBin = createRequire(import.meta.url)('electron') as unknown as string;
  const env = { ...process.env, GATHER_USER_DATA: mkdtempSync(join(tmpdir(), 'e2e-ud-')), GATHER_REPLAY_SCRIPT: '[]' };
  const child = spawn(electronBin, [MAIN_JS], { env, stdio: 'ignore' });
  try {
    await new Promise((r) => setTimeout(r, 6_000));
    const pids = processTree(child.pid!);
    expect(pids.length).toBeGreaterThan(3); // main, renderer, GPU/network, PTY host
    expect(listeners(pids)).toBe('');
  } finally {
    child.kill();
  }
});

test('the agent host opens no port while a run is going', async () => {
  const { app, page } = await launch(mkdtempSync(join(tmpdir(), 'e2e-ud-')), [{ kind: 'hang' }]);
  const mainPid = app.process().pid!;
  const before = new Set(processTree(mainPid));
  await page.evaluate((repo) => window.gather.command({ commandId: crypto.randomUUID(), command: { kind: 'start_run', prompt: 'x', mode: 'read', workspacePath: repo } }), makeRepo());
  await page.waitForTimeout(1_500);

  const agentHost = processTree(mainPid).filter((pid) => !before.has(pid));
  expect(agentHost.length).toBeGreaterThan(0);
  // Only the main process may listen here, on the two debug ports Playwright itself injected.
  expect(listeners(processTree(mainPid).filter((pid) => pid !== mainPid))).toBe('');
  await app.close();
});

test('the terminal refuses a folder the user did not pick, and navigation away is blocked', async () => {
  const { app, page } = await launch(mkdtempSync(join(tmpdir(), 'e2e-ud-')), []);
  const error = await page.evaluate(() => window.gather.terminal.open('/', 80, 24).then(() => 'opened', (e: Error) => e.message));
  expect(error).toMatch(/workspace you picked/);

  const before = page.url();
  await page.evaluate(() => { window.location.href = 'https://example.com/'; });
  await page.waitForTimeout(500);
  expect(page.url()).toBe(before);
  await app.close();
});

test('a terminal opened in a picked workspace runs a shell in the PTY host', async () => {
  const repo = makeRepo();
  const { app, page } = await launch(mkdtempSync(join(tmpdir(), 'e2e-ud-')), []);
  await app.evaluate(({ dialog }, picked) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [picked] })) as typeof dialog.showOpenDialog;
  }, repo);

  const output = await page.evaluate(async () => {
    const cwd = await window.gather.pickWorkspace();
    if (!cwd) throw new Error('no workspace');
    let text = '';
    const id = await window.gather.terminal.open(cwd, 80, 24);
    return new Promise<string>((resolve) => {
      window.gather.terminal.onData((termId, data) => {
        if (termId !== id) return;
        text += data;
        if (text.includes('pty-marker-42')) resolve(text);
      });
      window.gather.terminal.write(id, 'echo pty-marker-$((40+2))\n');
    });
  });
  expect(output).toContain('pty-marker-42');
  await app.close();
});
