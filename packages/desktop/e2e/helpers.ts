import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ElectronApplication, Page } from '@playwright/test';
import { _electron as electron, expect } from '@playwright/test';

export const MAIN_JS = fileURLToPath(new URL('../dist/main.cjs', import.meta.url));
/** Chromium's in-memory keychain: safeStorage works without touching the real login keychain. */
export const MOCK_KEYCHAIN = '--use-mock-keychain';

export const tempDir = (prefix: string): string => mkdtempSync(join(tmpdir(), prefix));

/** Launches the built app against a throwaway profile, with a recorded agent script or (null) the real Claude runtime. */
export async function launch(script: unknown[] | null, userData = tempDir('e2e-ud-')): Promise<{ app: ElectronApplication; page: Page; userData: string }> {
  const app = await electron.launch({
    // Playwright passes --no-sandbox unless told otherwise; test the renderer as it ships.
    chromiumSandbox: true,
    args: [MOCK_KEYCHAIN, MAIN_JS],
    env: {
      ...process.env,
      GATHER_USER_DATA: userData,
      ...(script ? { GATHER_REPLAY_SCRIPT: JSON.stringify(script) } : {}),
    } as Record<string, string>,
  });
  const page = await app.firstWindow();
  await page.waitForLoadState('domcontentloaded');
  return { app, page, userData };
}

export function makeRepo(): string {
  const repo = tempDir('e2e-repo-');
  execFileSync('git', ['init', '-q', '-b', 'main', repo]);
  writeFileSync(join(repo, 'README.md'), 'hi\n');
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', 'add', '-A'], { cwd: repo });
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'init'], { cwd: repo });
  return repo;
}

/** Saves an API key through the setup screen; the mock keychain keeps it off the real one. */
export async function setUp(page: Page): Promise<void> {
  await page.getByLabel('API key').fill('sk-ant-e2e-not-a-real-key');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('button', { name: /Pick a workspace/ })).toBeVisible();
}

/** Opens the workspace menu and picks Open folder… (the OS dialog, stubbed by `stubFolderDialog`). */
export async function openFolder(page: Page): Promise<void> {
  await page.getByRole('button', { name: /Pick a workspace|📁/ }).first().click();
  await page.getByRole('menuitem', { name: 'Open folder…' }).click();
}

/** Makes the OS folder dialog return `folder`, as if the user picked it. */
export async function stubFolderDialog(app: ElectronApplication, folder: string): Promise<void> {
  await app.evaluate(({ dialog }, picked) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [picked] })) as typeof dialog.showOpenDialog;
  }, folder);
}

export async function pick(app: ElectronApplication, page: Page, folder: string): Promise<void> {
  await stubFolderDialog(app, folder);
  await page.evaluate(() => window.gather.pickWorkspace());
}

/** Sends one command through window.gather and waits for the run to reach a terminal event. */
export async function runToEnd(page: Page, command: Record<string, unknown>, cancelAfterStart = false): Promise<{ runId: string; kinds: string[] }> {
  return page.evaluate(async ({ command, cancelAfterStart }) => {
    const kinds: string[] = [];
    let runId = '';
    const finished = new Promise<void>((resolve) => {
      window.gather.onEvent((envelope) => {
        if (runId && envelope.runId !== runId) return;
        kinds.push(envelope.event.kind);
        if (envelope.event.kind === 'run_started' && cancelAfterStart) {
          void window.gather.command({ commandId: crypto.randomUUID(), command: { kind: 'cancel_run', runId: envelope.runId } });
        }
        if (envelope.event.kind === 'run_completed' || envelope.event.kind === 'run_failed') resolve();
      });
    });
    const result = await window.gather.command({ commandId: crypto.randomUUID(), command });
    if (!result.ok || !result.runId) throw new Error(JSON.stringify(result));
    runId = result.runId;
    await finished;
    return { runId, kinds };
  }, { command, cancelAfterStart });
}

/** Every pid in the app's process tree (main, renderer, GPU, utility hosts). */
export function processTree(root: number): number[] {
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

export function listeners(pids: number[]): string {
  try {
    return execFileSync('lsof', ['-nP', '-a', '-iTCP', '-sTCP:LISTEN', '-p', pids.join(',')], { encoding: 'utf8' });
  } catch {
    return ''; // lsof exits 1 when nothing matches
  }
}
