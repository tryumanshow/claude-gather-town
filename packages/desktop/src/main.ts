/**
 * Electron main process. Owns the event store, run service and both utility hosts.
 * The app opens no network port: the renderer reaches the core only through the preload IPC surface.
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { IpcMainEvent, IpcMainInvokeEvent, UtilityProcess } from 'electron';
import { BrowserWindow, app, dialog, ipcMain, safeStorage, session, utilityProcess } from 'electron';
import type { ReplayStep } from '@theater/core';
import { ModelAuth } from '@theater/protocol';
import { CommandHandler, DEFAULT_POLICY, GitWorkspaces, RunService, SqliteEventStore } from '@theater/core';
import type { RuntimeSpec } from './hostProtocol.js';
import { CH } from './ipcContract.js';
import { SecretStore } from './secretStore.js';
import { UtilityProcessRuntime } from './utilityRuntime.js';
import { ensureGitRepository, listFolder, readTextFile } from './workspaceFiles.js';
import { WorkspaceRegistry } from './workspaceRegistry.js';

const DEFAULT_BUDGET = { maxTurns: 40, maxUsd: 5, timeoutMs: 30 * 60_000 };
const PERMISSION_TIMEOUT_MS = 5 * 60_000;
const RENDERER_DIR = join(__dirname, 'renderer');
const RENDERER_URL = pathToFileURL(join(RENDERER_DIR, 'index.html')).href;

/**
 * Test-only: run a recorded script instead of Claude. Ignored in a packaged build,
 * so a shipped app can never be pointed at a fake agent through its environment.
 */
function replayScript(): ReplayStep[] | null {
  const raw = process.env.GATHER_REPLAY_SCRIPT;
  if (app.isPackaged || !raw) return null;
  return JSON.parse(raw) as ReplayStep[];
}

/** userData can be redirected for tests so they never touch the real profile. */
if (process.env.GATHER_USER_DATA && !app.isPackaged) app.setPath('userData', process.env.GATHER_USER_DATA);

/** Only our own renderer page may call the IPC surface. */
function fromRenderer(event: IpcMainInvokeEvent | IpcMainEvent): boolean {
  return event.senderFrame?.url === RENDERER_URL;
}

function handle(channel: string, fn: (...args: unknown[]) => unknown): void {
  ipcMain.handle(channel, (event, ...args) => {
    if (!fromRenderer(event)) throw new Error('Rejected IPC from an unknown frame.');
    return fn(...args);
  });
}

function on(channel: string, fn: (...args: unknown[]) => void): void {
  ipcMain.on(channel, (event, ...args) => {
    if (fromRenderer(event)) fn(...args);
  });
}

function lockDown(): void {
  session.defaultSession.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
  session.defaultSession.setPermissionCheckHandler(() => false);
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    callback({
      responseHeaders: {
        ...details.responseHeaders,
        'Content-Security-Policy': ["default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'none'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'"],
      },
    });
  });
  app.on('web-contents-created', (_e, contents) => {
    contents.on('will-navigate', (event, url) => {
      if (url !== RENDERER_URL) event.preventDefault();
    });
    contents.on('will-attach-webview', (event) => event.preventDefault());
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  });
}

function startPtyHost(send: (channel: string, ...args: unknown[]) => void): UtilityProcess {
  const host = utilityProcess.fork(join(__dirname, 'ptyHost.cjs'), [], { serviceName: 'Gather PTY Host' });
  host.on('message', (m: { type: string; id: string; data?: string; exitCode?: number }) => {
    if (m.type === 'data') send(CH.termData, m.id, m.data);
    if (m.type === 'exit') send(CH.termExit, m.id, m.exitCode);
  });
  return host;
}

async function main(): Promise<void> {
  await app.whenReady();
  lockDown();

  const userData = app.getPath('userData');
  mkdirSync(userData, { recursive: true });
  const store = new SqliteEventStore(join(userData, 'events.db'));
  const secrets = new SecretStore(join(userData, 'credentials.bin'), safeStorage);
  const replay = replayScript();

  const resolveSpec = (): RuntimeSpec => {
    if (replay) return { kind: 'replay', script: replay as unknown as Record<string, unknown>[] };
    const auth = secrets.load();
    if (!auth) throw new Error('No model credentials are set. Add an API key, Bedrock or Vertex in Settings.');
    // GATHER_MODEL picks a model for a run (development and CI); otherwise Claude Code's default.
    return { kind: 'sdk', auth, configDir: join(userData, 'claude-config'), model: process.env.GATHER_MODEL || undefined };
  };

  const worktreesDir = join(userData, 'worktrees');
  const workspaces = new GitWorkspaces(worktreesDir);
  const runs = new RunService({
    runtime: new UtilityProcessRuntime(join(__dirname, 'agentHost.cjs'), resolveSpec),
    store,
    workspaces,
    clock: { now: () => new Date() },
    ids: { next: () => crypto.randomUUID() },
    policy: DEFAULT_POLICY,
    budget: DEFAULT_BUDGET,
    permissionTimeoutMs: PERMISSION_TIMEOUT_MS,
  });
  runs.recoverInterrupted();
  const commands = new CommandHandler(runs);

  const window = new BrowserWindow({
    width: 1440,
    height: 900,
    show: false,
    webPreferences: {
      preload: join(__dirname, 'preload.cjs'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      spellcheck: false,
    },
  });
  const send = (channel: string, ...args: unknown[]): void => {
    if (!window.isDestroyed()) window.webContents.send(channel, ...args);
  };
  runs.onEvent((envelope) => send(CH.event, envelope));

  // Folders the user picked in the OS dialog; the terminal may only open inside one of these.
  const pickedWorkspaces = new Set<string>();
  const registry = new WorkspaceRegistry(join(userData, 'workspaces.json'));
  const pty = startPtyHost(send);

  const isPicked = (path: unknown): boolean =>
    typeof path === 'string' && [...pickedWorkspaces].some((w) => workspaces.isInside(w, path));

  handle(CH.command, (envelope) => {
    // A run may only target a folder the user chose in the OS dialog, never a path the renderer made up.
    const command = (envelope as { command?: { kind?: unknown; workspacePath?: unknown } } | null)?.command;
    if (command?.kind === 'start_run' && !isPicked(command.workspacePath)) {
      return { ok: false, error: 'Runs can only target a workspace you picked.' };
    }
    return commands.handle(envelope);
  });
  handle(CH.authStatus, () => secrets.status());
  handle(CH.authSet, (auth) => {
    secrets.save(ModelAuth.parse(auth));
    return secrets.status();
  });
  const usePicked = (folder: string): string => {
    pickedWorkspaces.add(folder);
    registry.remember(folder);
    return folder;
  };
  handle(CH.pickWorkspace, async () => {
    const result = await dialog.showOpenDialog(window, { properties: ['openDirectory'] });
    const picked = result.canceled ? null : (result.filePaths[0] ?? null);
    return picked ? usePicked(picked) : null;
  });
  handle(CH.newWorkspace, async () => {
    const result = await dialog.showOpenDialog(window, {
      title: 'Choose or create a folder for a new project',
      buttonLabel: 'Start here',
      properties: ['openDirectory', 'createDirectory', 'promptToCreate'],
    });
    const picked = result.canceled ? null : (result.filePaths[0] ?? null);
    if (!picked) return null;
    mkdirSync(picked, { recursive: true });
    ensureGitRepository(picked);
    return usePicked(picked);
  });
  handle(CH.recentWorkspaces, () => registry.recent());
  // Only a folder the user picked in the OS dialog before; the renderer cannot add one.
  handle(CH.openRecentWorkspace, (path) => (typeof path === 'string' && registry.isRemembered(path) ? usePicked(path) : null));
  // The file viewer reads inside picked folders and the runs' own worktrees, nowhere else.
  const mayRead = (path: unknown): path is string =>
    typeof path === 'string' && (isPicked(path) || workspaces.isInside(worktreesDir, path));
  handle(CH.listFiles, (dir) => {
    if (!mayRead(dir)) throw new Error('Files can only be listed inside a workspace you picked.');
    return listFolder(dir);
  });
  handle(CH.readFile, (path) => {
    if (!mayRead(path)) throw new Error('Files can only be read inside a workspace you picked.');
    return readTextFile(path);
  });
  handle(CH.termOpen, (cwd, cols, rows) => {
    if (!isPicked(cwd)) {
      throw new Error('The terminal can only open inside a workspace you picked.');
    }
    const id = crypto.randomUUID();
    pty.postMessage({ type: 'open', id, cwd, cols, rows });
    return id;
  });
  on(CH.termInput, (id, data) => pty.postMessage({ type: 'input', id, data }));
  on(CH.termResize, (id, cols, rows) => pty.postMessage({ type: 'resize', id, cols, rows }));
  on(CH.termClose, (id) => pty.postMessage({ type: 'close', id }));

  window.once('ready-to-show', () => window.show());
  await window.loadURL(RENDERER_URL);

  app.on('window-all-closed', () => {
    pty.kill();
    store.close();
    app.quit();
  });
}

void main();
