import type { CommandResult, EventEnvelope, GatherApi } from '@theater/protocol';
import { describe, expect, it } from 'vitest';
import { WorldStore } from '../store.ts';

const BUDGET = { maxTurns: 1, maxUsd: 1, timeoutMs: 1 };
const log: EventEnvelope[] = [
  { schemaVersion: 1, runId: 'r1', seq: 1, at: '2026-01-01T00:00:00.000Z', event: { kind: 'run_started', prompt: 'p', mode: 'read', workspacePath: '/w', cwd: '/w', budget: BUDGET } },
  { schemaVersion: 1, runId: 'r1', seq: 2, at: '2026-01-01T00:00:01.000Z', event: { kind: 'agent_message', agentId: 'lead', text: 'hi' } },
  { schemaVersion: 1, runId: 'r1', seq: 3, at: '2026-01-01T00:00:02.000Z', event: { kind: 'run_completed', summary: 'done' } },
];

/** A fake core holding `log`; `live` pushes events to the subscriber like the main process would. */
function fakeApi(history: EventEnvelope[]): { api: GatherApi; live: (e: EventEnvelope) => void; commands: unknown[] } {
  let listener: (e: EventEnvelope) => void = () => {};
  const commands: unknown[] = [];
  const api = {
    command: async (envelope: { command: { kind: string; runId?: string; afterSeq?: number } }): Promise<CommandResult> => {
      commands.push(envelope.command);
      const c = envelope.command;
      if (c.kind === 'list_runs') return { ok: true, runIds: [...new Set(history.map((e) => e.runId))] };
      if (c.kind === 'sync_events') return { ok: true, runId: c.runId, events: log.filter((e) => e.runId === c.runId && e.seq > c.afterSeq!) };
      return { ok: false, error: 'unexpected' };
    },
    onEvent: (l: (e: EventEnvelope) => void) => {
      listener = l;
      return () => {};
    },
  } as unknown as GatherApi;
  return { api, live: (e) => listener(e), commands };
}

describe('WorldStore', () => {
  it('rebuilds past runs at start-up', async () => {
    const { api } = fakeApi(log);
    const store = new WorldStore(api);
    await store.start();
    expect(store.current.runs.r1?.status).toBe('completed');
  });

  it('resyncs a run when a live event skips a seq', async () => {
    const { api, live, commands } = fakeApi([]);
    const store = new WorldStore(api);
    await store.start();

    live(log[0]!);
    live(log[2]!); // seq 2 was missed
    await new Promise((r) => setTimeout(r, 0));

    expect(commands).toContainEqual({ kind: 'sync_events', runId: 'r1', afterSeq: 1 });
    expect(store.current.lastSeq.r1).toBe(3);
    expect(store.current.log.map((l) => l.seq)).toEqual([1, 2, 3]);
  });

  it('notifies subscribers only when the state changes', async () => {
    const { api, live } = fakeApi([]);
    const store = new WorldStore(api);
    await store.start();
    let calls = 0;
    store.subscribe(() => calls++);
    live(log[0]!);
    live(log[0]!);
    expect(calls).toBe(1);
  });
});
