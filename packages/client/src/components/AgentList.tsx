import type { AgentView } from '../world/worldState.ts';
import { color } from '../ui/theme.ts';

const ACTIVITY_ICON: Record<AgentView['activity'], string> = {
  thinking: '🤔', talking: '💬', researching: '🔍', coding: '💻', running: '⚙️', delegating: '📋', waiting: '✋', idle: '💤',
};
const STATUS_ICON = { active: '', done: '✅', failed: '❌', stopped: '⏹' } as const;

/** One row per real agent of the focused run: the lead and the subagents it spawned. */
export function AgentList({ agents }: { agents: readonly AgentView[] }) {
  if (agents.length === 0) return null;
  return (
    <ul data-testid="agent-list" style={{ listStyle: 'none', padding: '8px 12px', borderBottom: `1px solid ${color.border}`, fontSize: 12, display: 'flex', flexWrap: 'wrap', gap: 10 }}>
      {agents.map((a) => (
        <li key={a.key} title={a.lastTool?.summary}>
          {STATUS_ICON[a.status] || ACTIVITY_ICON[a.activity]} {a.label}
        </li>
      ))}
    </ul>
  );
}
