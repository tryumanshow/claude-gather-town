import type { FileTouch, RunView } from '../world/worldState.ts';
import { color } from '../ui/theme.ts';

function meterTone(share: number): string {
  if (share > 0.85) return color.error;
  if (share > 0.6) return color.warn;
  return color.ok;
}

function Meter({ label, used, limit, text }: { label: string; used: number; limit: number; text: string }) {
  const share = limit > 0 ? Math.min(1, used / limit) : 0;
  return (
    <div style={{ flex: 1, minWidth: 0 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, color: color.muted }}>
        <span>{label}</span>
        <span>{text}</span>
      </div>
      <div style={{ height: 4, background: color.border, borderRadius: 2, marginTop: 3 }}>
        <div style={{ height: '100%', background: meterTone(share), borderRadius: 2, transform: `scaleX(${share})`, transformOrigin: 'left', transition: 'transform 0.4s' }} />
      </div>
    </div>
  );
}

/** Written files first, then by path. */
function byAccessThenPath([pathA, a]: [string, FileTouch], [pathB, b]: [string, FileTouch]): number {
  if (a.access !== b.access) return a.access === 'write' ? -1 : 1;
  return pathA.localeCompare(pathB);
}

/** The focused run's budget use and the files its agents touched. */
export function RunSummary({ run }: { run: RunView }) {
  const files = Object.entries(run.files).sort(byAccessThenPath);
  const written = files.filter(([, f]) => f.access === 'write').length;
  return (
    <div data-testid="run-summary" style={{ borderTop: `1px solid ${color.border}`, padding: '8px 12px', display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div style={{ display: 'flex', gap: 16 }}>
        <Meter label="Turns" used={run.usage.turns} limit={run.budget.maxTurns} text={`${run.usage.turns} / ${run.budget.maxTurns}`} />
        <Meter label="Cost" used={run.usage.costUsd} limit={run.budget.maxUsd} text={`$${run.usage.costUsd.toFixed(2)} / $${run.budget.maxUsd.toFixed(2)}`} />
      </div>
      <div style={{ fontSize: 11, color: color.muted }}>Files · {written} changed, {files.length - written} read</div>
      {files.length > 0 && (
        <ul style={{ listStyle: 'none', margin: 0, padding: 0, maxHeight: 120, overflow: 'auto', fontSize: 11, fontFamily: 'Menlo, monospace' }}>
          {files.map(([path, f]) => (
            <li key={path} title={path} style={{ display: 'flex', gap: 6, padding: '1px 0', whiteSpace: 'nowrap' }}>
              <span style={{ color: f.access === 'write' ? color.warn : color.muted, width: 10 }}>{f.access === 'write' ? 'M' : 'R'}</span>
              <span style={{ color: f.access === 'write' ? color.text : color.muted, overflow: 'hidden', textOverflow: 'ellipsis' }}>{path}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
