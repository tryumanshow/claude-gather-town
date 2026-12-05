import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { AuthStatus, EventEnvelope, Model, ModelAuth, RunMode, Strategy } from '@theater/protocol';
import { PhaserGame } from './PhaserGame.tsx';
import { RunSummary } from './components/RunSummary.tsx';
import { TaskBoard } from './components/TaskBoard.tsx';
import { TeamPanel } from './components/TeamPanel.tsx';
import { CommandInput } from './components/CommandInput.tsx';
import { HelpOverlay } from './components/HelpOverlay.tsx';
import { IDEView } from './components/IDEView.tsx';
import { WorkspaceMenu } from './components/WorkspaceMenu.tsx';
import { ReplayBar } from './components/ReplayBar.tsx';
import { QuestionDialog } from './components/QuestionDialog.tsx';
import { PermissionDialog } from './components/PermissionDialog.tsx';
import { RunBar } from './components/RunBar.tsx';
import { RunLog } from './components/RunLog.tsx';
import { SetupScreen } from './components/SetupScreen.tsx';
import { TerminalPanel } from './components/TerminalPanel.tsx';
import { nextDelay, runChoices } from './ui/replay.ts';
import { DEFAULT_SPLIT, clampSplit, continuation, folderName, isTyping, latestTouchedFile, promptHistory, viewerRoot, windowTitle } from './ui/controls.ts';
import { button, color } from './ui/theme.ts';
import { useWorld } from './ui/useWorld.ts';
import { publishScene } from './world/sceneFeed.ts';
import { sceneExtras, sceneModel } from './world/sceneModel.ts';
import { WorldStore } from './world/store.ts';
import { focusRun, project } from './world/worldState.ts';

const api = window.gather;
const store = new WorldStore(api);

const SPLIT_KEY = 'gather.split';
const SCREEN_KEY = 'gather.screen';
const PANEL_KEY = 'gather.panelOpen';
const TERMINAL_KEY = 'gather.terminalHeight';

function savedNumber(key: string, fallback: number): number {
  const value = Number(localStorage.getItem(key));
  return localStorage.getItem(key) !== null && Number.isFinite(value) ? value : fallback;
}

/** Calls `onMove` with the pointer's position until the button is released. */
function dragPointer(onMove: (e: PointerEvent) => void): void {
  const up = (): void => {
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', up);
    document.body.style.cursor = '';
  };
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', up);
}

export default function App() {
  const world = useWorld(store);
  const [auth, setAuth] = useState<AuthStatus | null>(null);
  const [workspace, setWorkspace] = useState<string | null>(null);
  const [showTerminal, setShowTerminal] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editingAuth, setEditingAuth] = useState(false);
  /** False until past runs have loaded; the map skips their effects. */
  const [live, setLive] = useState(false);
  /** A past run being looked at or replayed; null shows what is happening now. */
  const [view, setView] = useState<{ runId: string; events: EventEnvelope[]; index: number; playing: boolean; speed: number } | null>(null);
  /** Set by New session: the next prompt starts a new conversation instead of continuing. */
  const [freshSession, setFreshSession] = useState(false);
  const [showHelp, setShowHelp] = useState(false);
  const [screen, setScreen] = useState<'office' | 'ide'>(() => (localStorage.getItem(SCREEN_KEY) === 'ide' ? 'ide' : 'office'));
  const [split, setSplit] = useState(() => clampSplit(savedNumber(SPLIT_KEY, DEFAULT_SPLIT)));
  const [panelOpen, setPanelOpen] = useState(() => localStorage.getItem(PANEL_KEY) !== 'false');
  const [terminalHeight, setTerminalHeight] = useState(() => savedNumber(TERMINAL_KEY, 260));
  const [terminalSession, setTerminalSession] = useState(0);
  const body = useRef<HTMLDivElement>(null);

  useEffect(() => {
    void api.auth.status().then(setAuth);
    let stop: (() => void) | undefined;
    void store.start().then((unsubscribe) => {
      stop = unsubscribe;
      setLive(true);
    });
    return () => stop?.();
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (isTyping() || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === 'h' || e.key === 'H' || e.key === '?') setShowHelp((open) => !open);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);


  const history = useMemo(() => promptHistory(world), [world]);

  const dragSplit = useCallback((): void => {
    document.body.style.cursor = 'col-resize';
    dragPointer((e) => {
      const box = body.current?.getBoundingClientRect();
      if (!box) return;
      const next = clampSplit((e.clientX - box.left) / box.width);
      setSplit(next);
      localStorage.setItem(SPLIT_KEY, String(next));
    });
  }, []);

  const dragTerminal = useCallback((startY: number, startHeight: number): void => {
    document.body.style.cursor = 'row-resize';
    dragPointer((e) => {
      const next = Math.min(600, Math.max(120, startHeight + (startY - e.clientY)));
      setTerminalHeight(next);
      localStorage.setItem(TERMINAL_KEY, String(next));
    });
  }, []);

  const togglePanel = (): void => {
    setPanelOpen((open) => {
      localStorage.setItem(PANEL_KEY, String(!open));
      return !open;
    });
  };

  // While a past run is open, the map and panels show it, rebuilt from its events up to the replay position.
  const shown = useMemo(() => (view ? project(view.events.slice(0, view.index)) : world), [view, world]);
  const scene = useMemo(() => ({ agents: sceneModel(shown), ...sceneExtras(shown), live }), [shown, live]);
  useEffect(() => {
    document.title = windowTitle(shown);
  }, [shown]);

  // Replay: show the next event after its (shortened) real gap, divided by the speed.
  useEffect(() => {
    if (!view?.playing) return;
    const delay = nextDelay(view.events, view.index, view.speed);
    if (delay === null) {
      setView({ ...view, playing: false });
      return;
    }
    const timer = setTimeout(() => setView((now) => (now ? { ...now, index: now.index + 1 } : now)), delay);
    return () => clearTimeout(timer);
  }, [view]);

  const openRun = useCallback(async (runId: string) => {
    const events = await store.events(runId);
    setView({ runId, events, index: events.length, playing: false, speed: 1 });
  }, []);
  useEffect(() => {
    publishScene(scene);
  }, [scene]);

  const run = focusRun(shown);
  const agents = useMemo(
    () => (run ? Object.values(shown.agents).filter((a) => a.runId === run.runId).sort((a, b) => a.order - b.order) : []),
    [shown, run],
  );
  const liveRun = focusRun(world);
  const ideRoot = viewerRoot(shown, workspace);
  const prompt = Object.values(world.permissions)[0] ?? null;
  const question = Object.values(world.questions)[0] ?? null;

  const send = useCallback(async (command: Record<string, unknown> & { kind: string }) => {
    const result = await store.command(command);
    setError(result.ok ? null : result.error);
  }, []);

  const pickWorkspace = useCallback(async () => {
    const picked = await api.pickWorkspace();
    if (picked) setWorkspace(picked);
  }, []);

  const saveAuth = useCallback(async (next: ModelAuth) => {
    setAuth(await api.auth.set(next));
    setEditingAuth(false);
  }, []);

  if (!auth) return null;
  if (!auth.configured) return <SetupScreen onSave={saveAuth} problem={auth.problem} />;
  if (editingAuth) return <SetupScreen onSave={saveAuth} onCancel={() => setEditingAuth(false)} />;

  const busy = liveRun?.status === 'running';
  const continueRunId = !workspace || freshSession ? null : continuation(world, workspace);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', background: color.bg, color: color.text }}>
      <RunBar
        run={run}
        workspaceControl={
          <WorkspaceMenu
            workspace={workspace}
            recent={() => api.recentWorkspaces()}
            onPick={() => void pickWorkspace()}
            onNew={() => void api.newWorkspace().then((picked) => picked && setWorkspace(picked))}
            onOpenRecent={(path) => void api.openRecentWorkspace(path).then((picked) => picked && setWorkspace(picked))}
          />
        }
        screen={screen}
        onScreen={(next) => {
          setScreen(next);
          localStorage.setItem(SCREEN_KEY, next);
        }}
        onCancel={(runId) => void send({ kind: 'cancel_run', runId })}
        onResolve={(runId, action) => void send({ kind: 'merge_run', runId, action })}
        onSettings={() => setEditingAuth(true)}
        onHelp={() => setShowHelp(true)}
        runs={runChoices(world)}
        onView={(runId) => void openRun(runId)}
        viewingPast={view !== null}
      />
      {view && (
        <ReplayBar
          view={{ runId: view.runId, prompt: world.runs[view.runId]?.prompt ?? '', shown: view.index, total: view.events.length, playing: view.playing, speed: view.speed }}
          onPlay={() => setView({ ...view, index: view.index >= view.events.length ? 0 : view.index, playing: true })}
          onPause={() => setView({ ...view, playing: false })}
          onSpeed={(speed) => setView({ ...view, speed })}
          onLive={() => setView(null)}
        />
      )}
      {error && <div role="alert" style={{ padding: '6px 12px', background: '#3a1020', color: color.error, fontSize: 12 }}>{error}</div>}
      <div ref={body} style={{ flex: 1, display: 'flex', minHeight: 0 }}>
        <div style={{ width: panelOpen ? `${split * 100}%` : '100%', minWidth: 0, position: 'relative' }}>
          <div style={{ position: 'absolute', inset: 0, visibility: screen === 'office' ? 'visible' : 'hidden' }}>
            <PhaserGame />
          </div>
          {screen === 'ide' && ideRoot && <div style={{ position: 'absolute', inset: 0 }}><IDEView api={api} root={ideRoot} title={ideRoot === workspace || !workspace ? undefined : `${folderName(workspace)} · run worktree`} touched={latestTouchedFile(shown)} /></div>}
          {screen === 'ide' && !ideRoot && <p style={{ padding: 16, color: color.muted }}>Pick a workspace to browse its files.</p>}
          <button
            onClick={togglePanel}
            aria-label={panelOpen ? 'Hide panel' : 'Show panel'}
            title={panelOpen ? 'Hide panel' : 'Show panel'}
            style={{ position: 'absolute', bottom: 8, right: 8, zIndex: 5, ...button(color.muted), background: color.panel }}
          >
            {panelOpen ? '›' : '‹'}
          </button>
        </div>
        {panelOpen && (
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize panel"
            onPointerDown={(e) => { e.preventDefault(); dragSplit(); }}
            style={{ width: 6, cursor: 'col-resize', background: color.border, flexShrink: 0 }}
          />
        )}
        <div data-testid="side-panel" style={{ flex: 1, minWidth: 0, display: panelOpen ? 'flex' : 'none', flexDirection: 'column' }}>
          <TeamPanel agents={agents} />
          <TaskBoard tasks={run?.board ?? []} />
          <RunLog world={shown} runId={run?.runId ?? null} />
          {run && <RunSummary run={run} />}
          {workspace && (
            <div style={{ borderTop: `1px solid ${color.border}` }}>
              {showTerminal && (
                <div
                  role="separator"
                  aria-orientation="horizontal"
                  aria-label="Resize terminal"
                  onPointerDown={(e) => { e.preventDefault(); dragTerminal(e.clientY, terminalHeight); }}
                  style={{ height: 5, cursor: 'row-resize', background: color.border }}
                />
              )}
              <div style={{ display: 'flex' }}>
                <button onClick={() => setShowTerminal((v) => !v)} style={{ flex: 1, padding: 6, background: 'transparent', color: color.muted, border: 'none', cursor: 'pointer', fontSize: 12 }}>
                  {showTerminal ? '▾ Terminal' : '▸ Terminal'}
                </button>
                {showTerminal && (
                  <button onClick={() => setTerminalSession((n) => n + 1)} title="Close this shell and open a new one" style={{ ...button(color.muted), margin: 4 }}>
                    New terminal
                  </button>
                )}
              </div>
              {showTerminal && <div style={{ height: terminalHeight }}><TerminalPanel key={terminalSession} api={api} cwd={workspace} /></div>}
            </div>
          )}
        </div>
      </div>
      <CommandInput
        history={history}
        continuing={continueRunId ? (world.runs[continueRunId]?.prompt ?? null) : null}
        onNewSession={() => setFreshSession(true)}
        disabled={!workspace}
        disabledReason="Pick a workspace first"
        running={busy}
        onSubmit={(text: string, mode: RunMode, model: Model, strategy: Strategy | undefined) => {
          if (!workspace) return;
          if (busy && liveRun) {
            void send({ kind: 'send_message', runId: liveRun.runId, text });
            return;
          }
          setView(null);
          setFreshSession(false);
          void send({ kind: 'start_run', prompt: text, mode, workspacePath: workspace, model, ...(continueRunId ? { continueRunId } : {}), ...(strategy ? { strategy } : {}) });
        }}
      />
      {showHelp && <HelpOverlay onClose={() => setShowHelp(false)} />}
      <QuestionDialog request={question} onAnswer={(requestId, answers) => void send({ kind: 'answer_question', requestId, answers })} />
      <PermissionDialog
        request={prompt}
        onAnswer={(requestId, approved) => void send({ kind: 'answer_permission', requestId, decision: approved ? 'allow' : 'deny' })}
      />
    </div>
  );
}
