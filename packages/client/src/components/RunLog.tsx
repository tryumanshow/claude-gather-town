import { useEffect, useRef } from 'react';
import type { LogEntry, WorldState } from '../world/worldState.ts';
import { color } from '../ui/theme.ts';

interface Props {
  world: WorldState;
  runId: string | null;
}

const KIND_COLOR: Partial<Record<LogEntry['kind'], string>> = {
  agent_message: color.text,
  tool_used: '#4a90d9',
  tool_result: color.muted,
  permission_requested: color.warn,
  permission_decided: color.warn,
  run_completed: color.ok,
  run_failed: color.error,
  subagent_spawned: '#9b59b6',
  subagent_completed: '#9b59b6',
};

/** The focused run's event log, as recorded. */
export function RunLog({ world, runId }: Props) {
  const entries = world.log.filter((e) => e.runId === runId && e.kind !== 'usage_updated');
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'end' });
  }, [entries.length]);

  return (
    <div data-testid="run-log" style={{ flex: 1, overflow: 'auto', padding: 12, fontSize: 12, fontFamily: 'Menlo, monospace' }}>
      {entries.length === 0 && <p style={{ color: color.muted }}>No run yet. Pick a workspace and ask for something.</p>}
      {entries.map((e) => {
        const agent = e.agentKey ? world.agents[e.agentKey] : undefined;
        return (
          <div key={`${e.runId}:${e.seq}`} style={{ marginBottom: 6, color: KIND_COLOR[e.kind] ?? color.muted, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
            <span style={{ color: color.muted }}>{e.at.slice(11, 19)} </span>
            {agent && <strong>{agent.label}: </strong>}
            {e.text}
          </div>
        );
      })}
      <div ref={end} />
    </div>
  );
}
