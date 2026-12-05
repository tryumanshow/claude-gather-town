import type { EventEnvelope } from '@theater/protocol';
import { describe, expect, it } from 'vitest';
import { MAX_GAP_MS, REPLAY_SPEEDS, nextDelay, runChoices } from '../replay.ts';
import { project } from '../../world/worldState.ts';

const at = (iso: string, seq: number): EventEnvelope => ({ schemaVersion: 1, runId: 'r', seq, at: iso, event: { kind: 'agent_message', agentId: 'lead', text: 'x' } });

describe('nextDelay', () => {
  const events = [at('2026-01-01T00:00:00.000Z', 1), at('2026-01-01T00:00:01.000Z', 2), at('2026-01-01T00:05:00.000Z', 3)];
  it('waits the real gap divided by the speed', () => {
    expect(nextDelay(events, 1, 1)).toBe(1000);
    expect(nextDelay(events, 1, 2)).toBe(500);
    expect(nextDelay(events, 1, 0.5)).toBe(2000);
  });
  it('shortens long waits (a permission left open, a slow command) so replays keep moving', () => {
    expect(nextDelay(events, 2, 1)).toBe(MAX_GAP_MS);
  });
  it('starts at once and has nothing after the last event', () => {
    expect(nextDelay(events, 0, 1)).toBe(0);
    expect(nextDelay(events, 3, 1)).toBeNull();
  });
  it('offers the original speeds', () => {
    expect(REPLAY_SPEEDS).toEqual([0.5, 1, 2, 3]);
  });
});

describe('runChoices', () => {
  it('lists past runs newest first, with their prompt and status', () => {
    const world = project([
      { schemaVersion: 1, runId: 'a', seq: 1, at: '2026-01-01T09:00:00.000Z', event: { kind: 'run_started', prompt: 'first', mode: 'read', workspacePath: '/r', cwd: '/r', budget: { maxTurns: 1, maxUsd: 1, timeoutMs: 1 } } },
      { schemaVersion: 1, runId: 'a', seq: 2, at: '2026-01-01T09:01:00.000Z', event: { kind: 'run_completed', summary: 'ok' } },
      { schemaVersion: 1, runId: 'b', seq: 1, at: '2026-01-01T10:00:00.000Z', event: { kind: 'run_started', prompt: 'second', mode: 'write', workspacePath: '/r', cwd: '/w', budget: { maxTurns: 1, maxUsd: 1, timeoutMs: 1 } } },
    ]);
    expect(runChoices(world)).toEqual([
      { runId: 'b', label: 'second', status: 'running', startedAt: '2026-01-01T10:00:00.000Z' },
      { runId: 'a', label: 'first', status: 'completed', startedAt: '2026-01-01T09:00:00.000Z' },
    ]);
  });
});
