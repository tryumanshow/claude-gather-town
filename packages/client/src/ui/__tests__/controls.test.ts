import type { DomainEvent, EventEnvelope } from '@theater/protocol';
import { describe, expect, it } from 'vitest';
import { project } from '../../world/worldState.ts';
import { clampSplit, continuation, followsBottom, historyStep, latestTouchedFile, promptHistory, viewerRoot, windowTitle } from '../controls.ts';

const BUDGET = { maxTurns: 10, maxUsd: 1, timeoutMs: 1000 };
const started = (prompt: string): DomainEvent => ({ kind: 'run_started', prompt, mode: 'read', workspacePath: '/r', cwd: '/r', budget: BUDGET });
const envelope = (runId: string, seq: number, event: DomainEvent, second: number): EventEnvelope =>
  ({ schemaVersion: 1, runId, seq, at: `2026-01-01T00:00:${String(second).padStart(2, '0')}.000Z`, event });

describe('promptHistory', () => {
  it('lists past prompts oldest first, without repeating the same prompt twice in a row', () => {
    const world = project([
      envelope('a', 1, started('fix the test'), 1),
      envelope('b', 1, started('fix the test'), 2),
      envelope('c', 1, started('add a login page'), 3),
    ]);
    expect(promptHistory(world)).toEqual(['fix the test', 'add a login page']);
  });
});

describe('historyStep', () => {
  const history = ['one', 'two', 'three'];
  it('walks back from the draft to the newest prompt, then older ones, and stops at the oldest', () => {
    expect(historyStep(history, null, 'older')).toBe(2);
    expect(historyStep(history, 2, 'older')).toBe(1);
    expect(historyStep(history, 0, 'older')).toBe(0);
  });
  it('walks forward and returns to the draft past the newest', () => {
    expect(historyStep(history, 1, 'newer')).toBe(2);
    expect(historyStep(history, 2, 'newer')).toBeNull();
    expect(historyStep(history, null, 'newer')).toBeNull();
  });
  it('does nothing with no history', () => {
    expect(historyStep([], null, 'older')).toBeNull();
  });
});

describe('followsBottom', () => {
  it('follows new lines only while the log is scrolled to (near) the bottom', () => {
    expect(followsBottom({ scrollTop: 600, clientHeight: 400, scrollHeight: 1000 })).toBe(true);
    expect(followsBottom({ scrollTop: 580, clientHeight: 400, scrollHeight: 1000 })).toBe(true);
    expect(followsBottom({ scrollTop: 200, clientHeight: 400, scrollHeight: 1000 })).toBe(false);
  });
});

describe('windowTitle', () => {
  it('shows working agents and the run status, or just the app name', () => {
    expect(windowTitle(project([]))).toBe('Claude Gather Town');
    const world = project([
      envelope('r', 1, started('x'), 1),
      envelope('r', 2, { kind: 'subagent_spawned', agentId: 's1', parentAgentId: 'lead', description: 'd' }, 2),
    ]);
    expect(windowTitle(world)).toBe('(2) running · Claude Gather Town');
    const done = project([...[envelope('r', 1, started('x'), 1)], envelope('r', 2, { kind: 'run_completed', summary: 'ok' }, 2)]);
    expect(windowTitle(done)).toBe('completed · Claude Gather Town');
  });
});

describe('continuation', () => {
  it("continues the newest run in this workspace that saved a session; none for another folder or a new session", () => {
    const session: DomainEvent = { kind: 'session_opened', sessionId: 's' };
    const world = project([
      envelope('a', 1, started('one'), 1), envelope('a', 2, session, 2),
      envelope('b', 1, started('two'), 3),
    ]);
    expect(continuation(world, '/r')).toBe('a');
    expect(continuation(world, '/elsewhere')).toBeNull();
    const later = project([envelope('a', 1, started('one'), 1), envelope('a', 2, session, 2), envelope('c', 1, started('three'), 4), envelope('c', 2, session, 5)]);
    expect(continuation(later, '/r')).toBe('c');
  });
});

describe('latestTouchedFile', () => {
  it("is the file of the focused run's newest file tool call, from any agent", () => {
    const world = project([
      envelope('r', 1, started('x'), 1),
      envelope('r', 2, { kind: 'tool_used', agentId: 'lead', toolUseId: 't1', tool: 'Read', summary: 'Read: a', filePath: '/r/a.ts' }, 2),
      envelope('r', 3, { kind: 'subagent_spawned', agentId: 's', parentAgentId: 'lead', description: 'd' }, 3),
      envelope('r', 4, { kind: 'tool_used', agentId: 's', toolUseId: 't2', tool: 'Edit', summary: 'Edit: b', filePath: '/r/b.ts' }, 4),
      envelope('r', 5, { kind: 'tool_used', agentId: 'lead', toolUseId: 't3', tool: 'Bash', summary: 'Bash: ls' }, 5),
    ]);
    expect(latestTouchedFile(world)).toEqual({ path: '/r/b.ts', seq: 4 });
    expect(latestTouchedFile(project([]))).toBeNull();
  });
});

describe('viewerRoot', () => {
  it("shows a write run's own worktree, and the workspace otherwise", () => {
    const write = project([envelope('w', 1, { kind: 'run_started', prompt: 'x', mode: 'write', workspacePath: '/r', cwd: '/wt/w', budget: BUDGET }, 1)]);
    expect(viewerRoot(write, '/r')).toBe('/wt/w');
    expect(viewerRoot(write, '/other')).toBe('/other');
    expect(viewerRoot(project([envelope('a', 1, started('x'), 1)]), '/r')).toBe('/r');
    expect(viewerRoot(project([]), null)).toBeNull();
  });
});

describe('clampSplit', () => {
  it('keeps the map between 25% and 85% of the width', () => {
    expect(clampSplit(0.1)).toBe(0.25);
    expect(clampSplit(0.6)).toBe(0.6);
    expect(clampSplit(0.95)).toBe(0.85);
    expect(clampSplit(Number.NaN)).toBe(0.6);
  });
});
