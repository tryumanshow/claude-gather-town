import { useCallback, useEffect, useMemo, useState } from 'react';
import type { AuthStatus, Model, ModelAuth, RunMode } from '@theater/protocol';
import { PhaserGame } from './PhaserGame.tsx';
import { RunSummary } from './components/RunSummary.tsx';
import { TeamPanel } from './components/TeamPanel.tsx';
import { CommandInput } from './components/CommandInput.tsx';
import { PermissionDialog } from './components/PermissionDialog.tsx';
import { RunBar } from './components/RunBar.tsx';
import { RunLog } from './components/RunLog.tsx';
import { SetupScreen } from './components/SetupScreen.tsx';
import { TerminalPanel } from './components/TerminalPanel.tsx';
import { color } from './ui/theme.ts';
import { useWorld } from './ui/useWorld.ts';
import { publishScene } from './world/sceneFeed.ts';
import { sceneModel } from './world/sceneModel.ts';
import { WorldStore } from './world/store.ts';
import { focusRun } from './world/worldState.ts';

const api = window.gather;
const store = new WorldStore(api);

export default function App() {
  const world = useWorld(store);
  const [auth, setAuth] = useState<AuthStatus | null>(null);
  const [workspace, setWorkspace] = useState<string | null>(null);
  const [showTerminal, setShowTerminal] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void api.auth.status().then(setAuth);
    let stop: (() => void) | undefined;
    void store.start().then((unsubscribe) => { stop = unsubscribe; });
    return () => stop?.();
  }, []);

  const scene = useMemo(() => sceneModel(world), [world]);
  useEffect(() => {
    publishScene(scene);
  }, [scene]);

  const run = focusRun(world);
  const agents = useMemo(
    () => (run ? Object.values(world.agents).filter((a) => a.runId === run.runId).sort((a, b) => a.order - b.order) : []),
    [world, run],
  );
  const prompt = Object.values(world.permissions)[0] ?? null;

  const send = useCallback(async (command: Record<string, unknown> & { kind: string }) => {
    const result = await store.command(command);
    setError(result.ok ? null : result.error);
  }, []);

  const pickWorkspace = useCallback(async () => {
    const picked = await api.pickWorkspace();
    if (picked) setWorkspace(picked);
  }, []);

  const saveAuth = useCallback(async (next: ModelAuth) => setAuth(await api.auth.set(next)), []);

  if (!auth) return null;
  if (!auth.configured) return <SetupScreen onSave={saveAuth} />;

  const busy = run?.status === 'running';
  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', background: color.bg, color: color.text }}>
      <RunBar
        workspace={workspace}
        run={run}
        onPickWorkspace={() => void pickWorkspace()}
        onCancel={(runId) => void send({ kind: 'cancel_run', runId })}
        onResolve={(runId, action) => void send({ kind: 'merge_run', runId, action })}
      />
      {error && <div role="alert" style={{ padding: '6px 12px', background: '#3a1020', color: color.error, fontSize: 12 }}>{error}</div>}
      <div style={{ flex: 1, display: 'flex', minHeight: 0 }}>
        <div style={{ flex: 3, minWidth: 0, position: 'relative' }}>
          <PhaserGame />
        </div>
        <div style={{ flex: 2, minWidth: 360, display: 'flex', flexDirection: 'column', borderLeft: `1px solid ${color.border}` }}>
          <TeamPanel agents={agents} />
          <RunLog world={world} runId={run?.runId ?? null} />
          {run && <RunSummary run={run} />}
          {workspace && (
            <div style={{ borderTop: `1px solid ${color.border}` }}>
              <button onClick={() => setShowTerminal((v) => !v)} style={{ width: '100%', padding: 6, background: 'transparent', color: color.muted, border: 'none', cursor: 'pointer', fontSize: 12 }}>
                {showTerminal ? '▾ Terminal' : '▸ Terminal'}
              </button>
              {showTerminal && <div style={{ height: 260 }}><TerminalPanel api={api} cwd={workspace} /></div>}
            </div>
          )}
        </div>
      </div>
      <CommandInput
        disabled={!workspace || busy}
        disabledReason={!workspace ? 'Pick a workspace first' : 'A run is in progress'}
        onSubmit={(text: string, mode: RunMode, model: Model) => workspace && void send({ kind: 'start_run', prompt: text, mode, workspacePath: workspace, model })}
      />
      <PermissionDialog
        request={prompt}
        onAnswer={(requestId, approved) => void send({ kind: 'answer_permission', requestId, decision: approved ? 'allow' : 'deny' })}
      />
    </div>
  );
}
