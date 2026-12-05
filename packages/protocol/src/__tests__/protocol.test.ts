import { describe, expect, it } from 'vitest';
import { parseCommandEnvelope, parseEventEnvelope } from '../index.js';

const envelope = (event: unknown, overrides: Record<string, unknown> = {}) => ({
  schemaVersion: 1,
  runId: 'run-1',
  seq: 1,
  at: '2026-12-03T09:00:00.000Z',
  event,
  ...overrides,
});

describe('parseEventEnvelope', () => {
  it('accepts a well-formed event', () => {
    const r = parseEventEnvelope(envelope({ kind: 'tool_used', agentId: 'lead', toolUseId: 't1', tool: 'Edit', summary: 'Edit: a.ts', filePath: 'a.ts' }));
    expect(r.ok).toBe(true);
  });

  it('reports a newer schema version as unknown_version, not invalid', () => {
    const r = parseEventEnvelope(envelope({ kind: 'run_completed', summary: 'ok' }, { schemaVersion: 2 }));
    expect(r).toMatchObject({ ok: false, reason: 'unknown_version', version: 2 });
  });

  it('rejects an unknown event kind', () => {
    const r = parseEventEnvelope(envelope({ kind: 'agent_walked', agentId: 'lead' }));
    expect(r).toMatchObject({ ok: false, reason: 'invalid' });
  });

  it('rejects presentation fields smuggled into an event', () => {
    const r = parseEventEnvelope(envelope({ kind: 'agent_message', agentId: 'lead', text: 'hi', duration: 3500 }));
    expect(r).toMatchObject({ ok: false, reason: 'invalid' });
  });

  it('rejects seq 0 and a non-ISO timestamp', () => {
    expect(parseEventEnvelope(envelope({ kind: 'run_completed', summary: '' }, { seq: 0 })).ok).toBe(false);
    expect(parseEventEnvelope(envelope({ kind: 'run_completed', summary: '' }, { at: 'yesterday' })).ok).toBe(false);
  });

  it('survives a null payload', () => {
    expect(parseEventEnvelope(null)).toMatchObject({ ok: false, reason: 'unknown_version' });
  });
});

describe('parseCommandEnvelope', () => {
  const id = '6f1c2b8e-3a4d-4e5f-9a0b-1c2d3e4f5a6b';

  it('accepts a start_run command', () => {
    const r = parseCommandEnvelope({ commandId: id, command: { kind: 'start_run', prompt: 'fix the test', mode: 'write', workspacePath: '/repo' } });
    expect(r.ok).toBe(true);
  });

  it('accepts a start_run for a model the app offers, and rejects any other model', () => {
    const run = (model: string) => ({ commandId: id, command: { kind: 'start_run', prompt: 'x', mode: 'read', workspacePath: '/r', model } });
    expect(parseCommandEnvelope(run('claude-fable-5-2')).ok).toBe(true);
    expect(parseCommandEnvelope(run('claude-made-up-1')).ok).toBe(false);
  });

  it('accepts a start_run that continues an earlier run', () => {
    const r = parseCommandEnvelope({ commandId: id, command: { kind: 'start_run', prompt: 'and now tests', mode: 'read', workspacePath: '/r', continueRunId: 'run-1' } });
    expect(r.ok).toBe(true);
  });

  it('accepts a message to a running run, and rejects an empty one', () => {
    expect(parseCommandEnvelope({ commandId: id, command: { kind: 'send_message', runId: 'r', text: 'and the docs' } }).ok).toBe(true);
    expect(parseCommandEnvelope({ commandId: id, command: { kind: 'send_message', runId: 'r', text: '' } }).ok).toBe(false);
  });

  it('accepts a start_run with a strategy, and rejects unknown teammates or too many subagents', () => {
    const run = (strategy: unknown) => ({ commandId: id, command: { kind: 'start_run', prompt: 'x', mode: 'read', workspacePath: '/r', strategy } });
    expect(parseCommandEnvelope(run({ kind: 'single' })).ok).toBe(true);
    expect(parseCommandEnvelope(run({ kind: 'subagents', count: 3 })).ok).toBe(true);
    expect(parseCommandEnvelope(run({ kind: 'team', size: 2, members: ['alex', 'jordan'] })).ok).toBe(true);
    expect(parseCommandEnvelope(run({ kind: 'team', members: ['nobody'] })).ok).toBe(false);
    expect(parseCommandEnvelope(run({ kind: 'subagents', count: 50 })).ok).toBe(false);
  });

  it('accepts an answer to a question', () => {
    expect(parseCommandEnvelope({ commandId: id, command: { kind: 'answer_question', requestId: 'q1', answers: { 'Which colour?': 'Blue' } } }).ok).toBe(true);
  });

  it('rejects a command without a uuid commandId', () => {
    expect(parseCommandEnvelope({ commandId: 'abc', command: { kind: 'cancel_run', runId: 'r' } }).ok).toBe(false);
  });

  it('rejects an empty prompt and an unknown mode', () => {
    expect(parseCommandEnvelope({ commandId: id, command: { kind: 'start_run', prompt: '', mode: 'write', workspacePath: '/r' } }).ok).toBe(false);
    expect(parseCommandEnvelope({ commandId: id, command: { kind: 'start_run', prompt: 'x', mode: 'bypass', workspacePath: '/r' } }).ok).toBe(false);
  });
});
