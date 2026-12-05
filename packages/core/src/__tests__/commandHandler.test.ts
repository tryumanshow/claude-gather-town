import { describe, expect, it } from 'vitest';
import { CommandHandler } from '../application/commandHandler.js';
import { WORKSPACE, kinds, makeService } from './helpers.js';

const startRun = (commandId: string) => ({
  commandId,
  command: { kind: 'start_run', prompt: 'do it', mode: 'write', workspacePath: WORKSPACE },
});

describe('CommandHandler', () => {
  it('applies a retried commandId once and returns the first result', async () => {
    const { service, store } = makeService([{ kind: 'finished', summary: 'ok' }]);
    const handler = new CommandHandler(service);
    const id = '11111111-1111-4111-8111-111111111111';

    const [first, retry] = await Promise.all([handler.handle(startRun(id)), handler.handle(startRun(id))]);
    expect(retry).toEqual(first);
    if (!first.ok || !first.runId) throw new Error('start failed');

    const other = await handler.handle(startRun('22222222-2222-4222-8222-222222222222'));
    expect(other.ok && other.runId).not.toBe(first.runId);
    expect(kinds(store.read(first.runId, 0))[0]).toBe('run_started');
  });

  it('rejects a malformed command with the failing field named', async () => {
    const { service } = makeService([]);
    const result = await new CommandHandler(service).handle({ commandId: 'nope', command: { kind: 'cancel_run', runId: 'r' } });
    expect(result).toMatchObject({ ok: false });
    expect(!result.ok && result.error).toContain('commandId');
  });

  it('returns the events after a seq for resync', async () => {
    const { service } = makeService([
      { kind: 'agent_message', agentId: 'lead', text: 'hi' },
      { kind: 'finished', summary: 'ok' },
    ]);
    const handler = new CommandHandler(service);
    const { runId, done } = await service.start({ prompt: 'x', mode: 'write', workspacePath: WORKSPACE });
    await done;
    const result = await handler.handle({
      commandId: '33333333-3333-4333-8333-333333333333',
      command: { kind: 'sync_events', runId, afterSeq: 1 },
    });
    expect(result.ok && result.events?.map((e) => e.seq)).toEqual([2, 3]);
  });

  it('reports cancelling a run that is not active', async () => {
    const { service } = makeService([]);
    const result = await new CommandHandler(service).handle({
      commandId: '44444444-4444-4444-8444-444444444444',
      command: { kind: 'cancel_run', runId: 'missing' },
    });
    expect(result).toEqual({ ok: false, error: 'Run missing is not active.' });
  });
});

describe('CommandHandler list_runs', () => {
  it('lists recorded runs oldest first', async () => {
    const { service } = makeService([{ kind: 'finished', summary: 'ok' }]);
    const handler = new CommandHandler(service);
    const first = await service.start({ prompt: 'a', mode: 'read', workspacePath: WORKSPACE });
    await first.done;
    const result = await handler.handle({ commandId: crypto.randomUUID(), command: { kind: 'list_runs' } });
    expect(result).toEqual({ ok: true, runIds: [first.runId] });
  });
});
