import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { expect, test } from '@playwright/test';
import { MAIN_JS, MOCK_KEYCHAIN, launch, listeners, makeRepo, pick, processTree, runToEnd, stubFolderDialog, tempDir } from './helpers.ts';

test.describe('boundary', () => {
  test('the renderer gets only window.gather, with no Node access', async () => {
    const { app, page } = await launch([]);
    const surface = await page.evaluate(() => ({
      gather: typeof window.gather?.command,
      require: typeof (window as unknown as { require?: unknown }).require,
      process: typeof (window as unknown as { process?: unknown }).process,
    }));
    expect(surface).toEqual({ gather: 'function', require: 'undefined', process: 'undefined' });
    await app.close();
  });

  test('a run can only target a workspace the user picked', async () => {
    const { app, page } = await launch([{ kind: 'finished', summary: 'ok' }]);
    const refused = await page.evaluate(() => window.gather.command({ commandId: crypto.randomUUID(), command: { kind: 'start_run', prompt: 'x', mode: 'read', workspacePath: '/' } }));
    expect(refused).toEqual({ ok: false, error: 'Runs can only target a workspace you picked.' });
    await app.close();
  });

  test('the terminal refuses a folder the user did not pick, and navigation away is blocked', async () => {
    const { app, page } = await launch([]);
    const error = await page.evaluate(() => window.gather.terminal.open('/', 80, 24).then(() => 'opened', (e: Error) => e.message));
    expect(error).toMatch(/workspace you picked/);

    const before = page.url();
    await page.evaluate(() => { window.location.href = 'https://example.com/'; });
    await page.waitForTimeout(500);
    expect(page.url()).toBe(before);
    await app.close();
  });

  test('the app opens no network port (launched without Playwright, which adds debug ports)', async () => {
    const electronBin = createRequire(import.meta.url)('electron') as unknown as string;
    const env = { ...process.env, GATHER_USER_DATA: tempDir('e2e-ud-'), GATHER_REPLAY_SCRIPT: '[]' };
    const child = spawn(electronBin, [MOCK_KEYCHAIN, MAIN_JS], { env, stdio: 'ignore' });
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
    const { app, page } = await launch([{ kind: 'hang' }]);
    const repo = makeRepo();
    await pick(app, page, repo);
    const mainPid = app.process().pid!;
    const before = new Set(processTree(mainPid));
    await page.evaluate((workspacePath) => window.gather.command({ commandId: crypto.randomUUID(), command: { kind: 'start_run', prompt: 'x', mode: 'read', workspacePath } }), repo);
    await page.waitForTimeout(1_500);

    expect(processTree(mainPid).filter((pid) => !before.has(pid)).length).toBeGreaterThan(0);
    // Only the main process may listen here, on the two debug ports Playwright itself injected.
    expect(listeners(processTree(mainPid).filter((pid) => pid !== mainPid))).toBe('');
    await app.close();
  });
});

test.describe('runs', () => {
  test('a read run completes through the agent host and survives a restart', async () => {
    const repo = makeRepo();
    const script = [
      { kind: 'agent_message', agentId: 'lead', text: 'Looking at the README.' },
      { kind: 'request_tool', agentId: 'lead', toolUseId: 't1', tool: 'Read', input: { file_path: 'README.md' } },
      { kind: 'finished', summary: 'Read it.' },
    ];
    let { app, page, userData } = await launch(script);
    await pick(app, page, repo);
    const { runId, kinds } = await runToEnd(page, { kind: 'start_run', prompt: 'read', mode: 'read', workspacePath: repo });
    expect(kinds).toEqual(['run_started', 'agent_message', 'permission_decided', 'tool_used', 'tool_result', 'run_completed']);
    await app.close();

    ({ app, page } = await launch(script, userData));
    const synced = await page.evaluate((runId) => window.gather.command({ commandId: crypto.randomUUID(), command: { kind: 'sync_events', runId, afterSeq: 0 } }), runId);
    expect(synced.ok && synced.events?.map((e) => e.event.kind)).toEqual(kinds);
    await app.close();
  });

  test('cancel stops a hanging agent host', async () => {
    const { app, page } = await launch([{ kind: 'hang' }]);
    const repo = makeRepo();
    await pick(app, page, repo);
    const { kinds } = await runToEnd(page, { kind: 'start_run', prompt: 'hang', mode: 'read', workspacePath: repo }, true);
    expect(kinds).toEqual(['run_started', 'run_failed']);
    await app.close();
  });

  test('a terminal opened in a picked workspace runs a shell in the PTY host', async () => {
    const { app, page } = await launch([]);
    await pick(app, page, makeRepo());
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
});

test.describe('ui', () => {
  /** Saves an API key through the setup screen; the mock keychain keeps it off the real one. */
  async function setUp(page: Page): Promise<void> {
    await page.getByLabel('API key').fill('sk-ant-e2e-not-a-real-key');
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByRole('button', { name: /Pick a workspace/ })).toBeVisible();
  }

  test('first run asks for credentials, never shows them again, and stores them encrypted', async () => {
    const { app, page, userData } = await launch([]);
    await expect(page.getByRole('button', { name: 'Google Vertex' })).toBeVisible();
    await setUp(page);
    expect(await page.evaluate(() => window.gather.auth.status())).toEqual({ configured: true, kind: 'api_key' });
    expect(readFileSync(join(userData, 'credentials.bin')).toString('latin1')).not.toContain('sk-ant-e2e');
    await app.close();
  });

  test('a write run asks permission in the dialog, shows its agents, and merges from the run bar', async () => {
    const repo = makeRepo();
    const { app, page } = await launch([
      { kind: 'agent_message', agentId: 'lead', text: 'Delegating the change.' },
      { kind: 'subagent_spawned', agentId: 'tu-1', parentAgentId: 'lead', personaId: 'jordan', description: 'Edit the README' },
      { kind: 'request_tool', agentId: 'tu-1', toolUseId: 't1', tool: 'Bash', input: { command: 'npm test' } },
      { kind: 'subagent_completed', agentId: 'tu-1', status: 'completed' },
      { kind: 'usage_updated', turns: 3, costUsd: 0.12 },
      { kind: 'finished', summary: 'All done.' },
    ]);
    const pageErrors: string[] = [];
    page.on('pageerror', (e) => pageErrors.push(e.message));
    await setUp(page);
    await stubFolderDialog(app, repo);
    await page.getByRole('button', { name: /Pick a workspace/ }).click();

    await page.getByRole('radio', { name: 'Write' }).click();
    await page.getByLabel('Prompt').fill('Update the README');
    await page.getByRole('button', { name: 'Run' }).click();

    // Bash is "ask" in the default policy: the dialog appears, and the run waits for it.
    await expect(page.getByText('Bash: npm test', { exact: true })).toBeVisible();
    await page.keyboard.press('y');

    await expect(page.getByTestId('run-status')).toHaveText('completed');
    await expect(page.getByTestId('agent-list')).toContainText(/jordan/i);
    await expect(page.getByTestId('run-log')).toContainText('Allowed by user');
    await expect(page.getByTestId('run-log')).toContainText('All done.');

    await page.getByRole('button', { name: 'Merge changes' }).click();
    await expect(page.getByText('nothing_to_merge', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Merge changes' })).toHaveCount(0);
    expect(pageErrors).toEqual([]);
    await app.close();
  });

  test('the game renders without CSP violations or page errors', async () => {
    const { app, page } = await launch([]);
    const problems: string[] = [];
    page.on('console', (m) => { if (m.type() === 'error') problems.push(m.text()); });
    page.on('pageerror', (e) => problems.push(e.message));
    await setUp(page);
    await expect(page.locator('canvas')).toBeVisible();
    await page.waitForTimeout(1_000);
    expect(problems).toEqual([]);
    await app.close();
  });
});
