import { describe, expect, it } from 'vitest';
import type { AgentRuntime, RuntimeEvent } from '../ports.js';
import { RuntimeLimitError } from '../ports.js';
import { WORKSPACE, kinds, makeService } from './helpers.js';

const start = { prompt: 'x', mode: 'write' as const, workspacePath: WORKSPACE };

describe('RunService — after the run', () => {
  it('records the merge outcome and refuses a second resolution', async () => {
    const { service, store } = makeService([{ kind: 'finished', summary: 'ok' }]);
    const { runId, done } = await service.start(start);
    await done;

    await service.resolveWorkspace(runId, 'merge');
    expect(store.read(runId, 0).at(-1)?.event).toEqual({ kind: 'workspace_resolved', action: 'merge', outcome: 'merged', detail: '' });
    await expect(service.resolveWorkspace(runId, 'discard')).rejects.toThrow(/already merged/);
  });

  it('refuses to merge a read-only run or a run that is still going', async () => {
    const { service } = makeService([{ kind: 'hang' }]);
    const running = await service.start(start);
    await expect(service.resolveWorkspace(running.runId, 'merge')).rejects.toThrow(/still running/);
    service.cancel(running.runId);
    await running.done;

    const { service: other } = makeService([{ kind: 'finished', summary: 'ok' }]);
    const readRun = await other.start({ ...start, mode: 'read' });
    await readRun.done;
    await expect(other.resolveWorkspace(readRun.runId, 'merge')).rejects.toThrow(/Read-only/);
  });

  it('closes out runs left open by a previous app session, once', async () => {
    const { service, store } = makeService([]);
    store.append('crashed', { kind: 'run_started', prompt: 'p', mode: 'write', workspacePath: WORKSPACE, cwd: '/wt/crashed', budget: { maxTurns: 1, maxUsd: 1, timeoutMs: 1 } }, new Date());
    store.append('finished', { kind: 'run_completed', summary: 'ok' }, new Date());

    expect(service.recoverInterrupted()).toEqual(['crashed']);
    expect(store.read('crashed', 0).at(-1)?.event).toMatchObject({ kind: 'run_failed', reason: 'error' });
    expect(service.recoverInterrupted()).toEqual([]);
  });

  it('records a runtime that hit its own limit as a budget failure', async () => {
    const limited: AgentRuntime = {
      // eslint-disable-next-line require-yield
      async *run(): AsyncIterable<RuntimeEvent> {
        throw new RuntimeLimitError('The agent hit its cost limit.');
      },
    };
    const { service, store } = makeService(limited);
    const { runId, done } = await service.start(start);
    await done;
    expect(kinds(store.read(runId, 0))).toEqual(['run_started', 'run_failed']);
    expect(store.read(runId, 0).at(-1)?.event).toMatchObject({ reason: 'budget' });
  });
});
