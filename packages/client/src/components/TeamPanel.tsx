import type { AgentView } from '../world/worldState.ts';
import { assignPersonas } from '../world/sceneModel.ts';
import { color } from '../ui/theme.ts';

const ACTIVITY_LABEL: Record<AgentView['activity'], string> = {
  thinking: '🤔 Thinking', talking: '💬 Talking', replying: '💬 Answering you', researching: '🔍 Reading', coding: '💻 Editing',
  running: '⚙️ Running', delegating: '📋 Delegating', waiting: '✋ Waiting for you', idle: '💤 Idle',
};
const STATUS_LABEL = { done: '✅ Done', failed: '❌ Failed', stopped: '⏹ Stopped' } as const;

/** The newer of an agent's latest tool call and latest message. */
function latestLine(agent: AgentView): string | undefined {
  const toolSeq = agent.lastTool?.seq ?? 0;
  const messageSeq = agent.lastMessage?.seq ?? 0;
  return toolSeq >= messageSeq ? agent.lastTool?.summary : agent.lastMessage?.text;
}

/** `Lead` for the lead; for a subagent the role it was spawned as, unless its name already says it. */
function roleLine(agent: AgentView, name: string): string | null {
  if (agent.parentKey === null) return 'Lead';
  if (agent.label.toLowerCase() === name.toLowerCase()) return null;
  return agent.label;
}

/**
 * One card per real agent of the focused run, in the persona colours the map uses: who it is,
 * what it is doing, and its latest tool call or message.
 */
export function TeamPanel({ agents }: { agents: readonly AgentView[] }) {
  if (agents.length === 0) return null;
  const personas = assignPersonas(agents);
  return (
    <ul
      data-testid="agent-list"
      style={{ listStyle: 'none', margin: 0, padding: 10, display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(210px, 1fr))', gap: 8, borderBottom: `1px solid ${color.border}` }}
    >
      {agents.map((a) => {
        const persona = personas.get(a.key);
        const tint = persona?.color ?? color.muted;
        const latest = latestLine(a);
        const name = persona?.name ?? a.label;
        const role = roleLine(a, name);
        return (
          <li key={a.key} style={{ background: color.panel, border: `1px solid ${color.border}`, borderRadius: 6, padding: '8px 10px', minWidth: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <span aria-hidden style={{ width: 8, height: 8, borderRadius: '50%', background: tint, flexShrink: 0 }} />
              <strong style={{ fontSize: 13 }}>{name}</strong>
              {role && (
                <span style={{ color: color.muted, fontSize: 11, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{role}</span>
              )}
            </div>
            <div style={{ fontSize: 11, marginTop: 3, color: a.status === 'failed' ? color.error : color.text }}>
              {a.status === 'active' ? ACTIVITY_LABEL[a.activity] : STATUS_LABEL[a.status]}
            </div>
            {latest && (
              <div title={latest} style={{ fontSize: 11, marginTop: 3, color: color.muted, fontFamily: 'Menlo, monospace', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {latest}
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
