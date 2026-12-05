import { REPLAY_SPEEDS } from '../ui/replay.ts';
import { button, color } from '../ui/theme.ts';

export interface ReplayView {
  runId: string;
  prompt: string;
  /** Events shown so far, out of `total`. */
  shown: number;
  total: number;
  playing: boolean;
  speed: number;
}

interface Props {
  view: ReplayView;
  onPlay: () => void;
  onPause: () => void;
  onSpeed: (speed: number) => void;
  onLive: () => void;
}

/** Shown while looking at a past run: replay it at a chosen speed, or go back to what is happening now. */
export function ReplayBar({ view, onPlay, onPause, onSpeed, onLive }: Props) {
  return (
    <div data-testid="replay-bar" style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '6px 12px', background: '#1d1a33', borderBottom: `1px solid ${color.border}`, fontSize: 12 }}>
      <span style={{ color: color.warn, fontWeight: 600 }}>🕘 Past run</span>
      <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: color.muted }}>{view.prompt}</span>
      {view.playing
        ? <button onClick={onPause} style={button(color.muted)}>⏸ Pause</button>
        : <button onClick={onPlay} style={button(color.accent, true)}>▶ Replay</button>}
      <select aria-label="Replay speed" value={view.speed} onChange={(e) => onSpeed(Number(e.target.value))} style={{ background: '#0b0b18', color: color.text, border: `1px solid ${color.border}`, borderRadius: 6, padding: '3px 6px' }}>
        {REPLAY_SPEEDS.map((s) => <option key={s} value={s}>{s}×</option>)}
      </select>
      <span data-testid="replay-progress" style={{ color: color.muted, minWidth: 60, textAlign: 'right' }}>{view.shown} / {view.total}</span>
      <button onClick={onLive} style={button(color.ok)}>Back to live</button>
    </div>
  );
}
