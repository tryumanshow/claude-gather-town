import type { ReactNode } from 'react';
import type { RunView } from '../world/worldState.ts';
import { button, color } from '../ui/theme.ts';
import { MODEL_LABEL } from '../ui/models.ts';
import { MapMenu } from './MapMenu.tsx';
import type { RunChoice } from '../ui/replay.ts';

interface Props {
  run: RunView | null;
  /** The workspace menu. */
  workspaceControl: ReactNode;
  screen: 'office' | 'ide';
  onScreen: (screen: 'office' | 'ide') => void;
  onCancel: (runId: string) => void;
  onResolve: (runId: string, action: 'merge' | 'discard') => void;
  onSettings: () => void;
  onHelp: () => void;
  /** Past runs, newest first, to look at or replay. */
  runs: readonly RunChoice[];
  onView: (runId: string) => void;
  /** A past run is on screen: show its state, but offer no actions on it. */
  viewingPast: boolean;
}

const STATUS_COLOR = { running: color.warn, completed: color.ok, failed: color.error } as const;

/** Workspace, the focused run's status and budget, and the actions that apply to it right now. */
export function RunBar({ run, workspaceControl, screen, onScreen, onCancel, onResolve, onSettings, onHelp, runs, onView, viewingPast }: Props) {
  const needsResolution = run?.mode === 'write' && run.status !== 'running' && (!run.resolution || run.resolution.outcome === 'conflict');
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '8px 12px', borderBottom: `1px solid ${color.border}`, background: color.panel, fontSize: 12 }}>
      {workspaceControl}
      <span role="radiogroup" aria-label="Screen" style={{ display: 'flex', gap: 4 }}>
        <button role="radio" aria-checked={screen === 'office'} onClick={() => onScreen('office')} style={button(color.muted, screen === 'office')}>🏢 Office</button>
        <button role="radio" aria-checked={screen === 'ide'} onClick={() => onScreen('ide')} style={button(color.muted, screen === 'ide')}>🧑‍💻 IDE</button>
      </span>
      {run && (
        <>
          <span data-testid="run-status" style={{ color: STATUS_COLOR[run.status], fontWeight: 600 }}>
            {run.status}{run.failure ? ` (${run.failure.reason})` : ''}
          </span>
          <span style={{ color: color.muted }}>
            {run.model ? `${MODEL_LABEL[run.model]} · ` : ''}{run.usage.turns}/{run.budget.maxTurns} turns · ${run.usage.costUsd.toFixed(2)}/${run.budget.maxUsd.toFixed(2)}
          </span>
          <span style={{ flex: 1, color: color.muted, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{run.prompt}</span>
          {run.status === 'running' && !viewingPast && <button onClick={() => onCancel(run.runId)} style={button(color.error)}>Cancel</button>}
          {needsResolution && !viewingPast && (
            <>
              <button onClick={() => onResolve(run.runId, 'merge')} style={button(color.ok, true)}>Merge changes</button>
              <button onClick={() => onResolve(run.runId, 'discard')} style={button(color.error)}>Discard</button>
            </>
          )}
          {run.resolution && <span style={{ color: run.resolution.outcome === 'conflict' ? color.error : color.ok }}>{run.resolution.outcome}</span>}
        </>
      )}
      <span style={{ marginLeft: 'auto', display: 'flex', gap: 6 }}>
        {runs.length > 0 && (
          <select
            aria-label="Past runs"
            value=""
            onChange={(e) => { if (e.target.value) onView(e.target.value); }}
            style={{ background: '#0b0b18', color: color.text, border: `1px solid ${color.border}`, borderRadius: 6, padding: '3px 6px', maxWidth: 220 }}
          >
            <option value="">🕘 Past runs…</option>
            {runs.map((r) => <option key={r.runId} value={r.runId}>{r.startedAt.slice(5, 16).replace('T', ' ')} · {r.status} · {r.label.slice(0, 40)}</option>)}
          </select>
        )}
        <MapMenu />
        <button onClick={onHelp} aria-label="Help" title="Help (H)" style={button(color.muted)}>?</button>
        <button onClick={onSettings} aria-label="Settings" title="Change model credentials" style={button(color.muted)}>⚙️</button>
      </span>
    </div>
  );
}
