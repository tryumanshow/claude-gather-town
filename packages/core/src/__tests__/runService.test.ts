import { describe, expect, it } from 'vitest';
import type { AgentRuntime, RuntimeEvent } from '../ports.js';
import type { Workspaces } from '../ports.js';
import { WORKSPACE, fakeWorkspaces, kinds, makeService, nextEvent } from './helpers.js';

const QUESTION = { question: 'Which colour?', header: 'Colour', options: [{ label: 'Red', description: 'warm' }, { label: 'Blue', description: 'cool' }], multiSelect: false };
const start = { prompt: 'fix the failing test', mode: 'write' as const, workspacePath: WORKSPACE };

describe('RunService — golden path', () => {
  it('records the run from start to completion with contiguous seq', async () => {
    const { service, store } = makeService([
      { kind: 'agent_message', agentId: 'lead', text: 'Looking at the test.' },
      { kind: 'request_tool', agentId: 'lead', toolUseId: 't1', tool: 'Read', input: { file_path: `${WORKSPACE}/a.test.ts` } },
      { kind: 'usage_updated', turns: 2, costUsd: 0.01 },
      { kind: 'finished', summary: 'Fixed.' },
    ]);

    const { runId, done } = await service.start(start);
    await done;
    const events = store.read(runId, 0);

    expect(kinds(events)).toEqual([
      'run_started', 'agent_message', 'permission_decided', 'tool_used', 'tool_result', 'usage_updated', 'run_completed',
    ]);
    expect(events.map((e) => e.seq)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(events.at(-1)?.event).toEqual({ kind: 'run_completed', summary: 'Fixed.' });
    expect(service.isActive(runId)).toBe(false);
  });

  it('records the chosen model and hands it to the runtime', async () => {
    let seenModel: string | undefined;
    const runtime: AgentRuntime = {
      async *run(params): AsyncIterable<RuntimeEvent> {
        seenModel = params.model;
        yield { kind: 'finished', summary: 'ok' };
      },
    };
    const { service, store } = makeService(runtime);
    const { runId, done } = await service.start({ ...start, model: 'claude-fable-5-2' });
    await done;
    expect(store.read(runId, 0)[0]?.event).toMatchObject({ kind: 'run_started', model: 'claude-fable-5-2' });
    expect(seenModel).toBe('claude-fable-5-2');
  });

  it('continues an earlier run by resuming its Claude Code session, and records which run it continues', async () => {
    const seen: Array<string | undefined> = [];
    const runtime: AgentRuntime = {
      async *run(params): AsyncIterable<RuntimeEvent> {
        seen.push(params.resume);
        yield { kind: 'session_opened', sessionId: `session-${seen.length}` };
        yield { kind: 'finished', summary: 'ok' };
      },
    };
    const { service, store } = makeService(runtime);
    const first = await service.start(start);
    await first.done;
    const second = await service.start({ ...start, continueRunId: first.runId });
    await second.done;
    expect(seen).toEqual([undefined, 'session-1']);
    expect(store.read(second.runId, 0)[0]?.event).toMatchObject({ kind: 'run_started', continuesRunId: first.runId });
    expect(kinds(store.read(first.runId, 0))).toContain('session_opened');
  });

  it('starts fresh when the run to continue has no saved session', async () => {
    const { service, store } = makeService([{ kind: 'finished', summary: 'ok' }]);
    const first = await service.start(start);
    await first.done;
    const second = await service.start({ ...start, continueRunId: first.runId });
    await second.done;
    expect(store.read(second.runId, 0)[0]?.event).not.toHaveProperty('continuesRunId');
  });

  it('passes a message sent during a run to the runtime, and records it', async () => {
    const received: string[] = [];
    let release!: () => void;
    const gotMessage = new Promise<void>((resolve) => { release = resolve; });
    const runtime: AgentRuntime = {
      async *run(params): AsyncIterable<RuntimeEvent> {
        for await (const text of params.messages!) {
          received.push(text);
          release();
          break;
        }
        yield { kind: 'finished', summary: 'ok' };
      },
    };
    const { service, store } = makeService(runtime);
    const { runId, done } = await service.start(start);
    expect(service.message(runId, 'also update the docs')).toBe(true);
    await gotMessage;
    await done;
    expect(received).toEqual(['also update the docs']);
    expect(store.read(runId, 0).map((e) => e.event)).toContainEqual({ kind: 'user_message', text: 'also update the docs' });
    expect(service.message(runId, 'too late')).toBe(false);
  });

  it("asks the user the lead's question, and hands the answer back", async () => {
    let answer: Record<string, string> | null | undefined;
    const runtime: AgentRuntime = {
      async *run(params): AsyncIterable<RuntimeEvent> {
        answer = await params.ask!({ agentId: 'lead', questions: [QUESTION] });
        yield { kind: 'finished', summary: 'ok' };
      },
    };
    const { service, store } = makeService(runtime);
    const asked = nextEvent(service, 'question_asked');
    const { runId, done } = await service.start(start);
    const { event } = await asked;
    expect(event).toMatchObject({ kind: 'question_asked', agentId: 'lead', questions: [QUESTION] });
    expect(service.answerQuestion((event as { requestId: string }).requestId, { 'Which colour?': 'Blue' })).toBe(true);
    await done;
    expect(answer).toEqual({ 'Which colour?': 'Blue' });
    expect(store.read(runId, 0).map((e) => e.event)).toContainEqual(expect.objectContaining({ kind: 'question_answered', answers: { 'Which colour?': 'Blue' }, answeredBy: 'user' }));
  });

  it('takes a permission answer given as soon as the request is announced', async () => {
    const { service, store } = makeService([
      { kind: 'request_tool', agentId: 'lead', toolUseId: 't1', tool: 'Bash', input: { command: 'npm test' } },
      { kind: 'finished', summary: 'done' },
    ]);
    service.onEvent(({ event }) => {
      if (event.kind === 'permission_requested') service.answerPermission(event.requestId, 'allow');
    });
    const { runId, done } = await service.start(start);
    await done;
    expect(store.read(runId, 0).map((e) => e.event)).toContainEqual(expect.objectContaining({ kind: 'permission_decided', decision: 'allow', decidedBy: 'user' }));
  });

  it('takes an answer given as soon as the question is announced', async () => {
    let answer: Record<string, string> | null | undefined;
    const runtime: AgentRuntime = {
      async *run(params): AsyncIterable<RuntimeEvent> {
        answer = await params.ask!({ agentId: 'lead', questions: [QUESTION] });
        yield { kind: 'finished', summary: 'ok' };
      },
    };
    const { service } = makeService(runtime);
    service.onEvent(({ event }) => {
      if (event.kind === 'question_asked') service.answerQuestion(event.requestId, { 'Which colour?': 'Red' });
    });
    await (await service.start(start)).done;
    expect(answer).toEqual({ 'Which colour?': 'Red' });
  });

  it('gives the lead no answer when the question times out', async () => {
    let answer: Record<string, string> | null | undefined;
    const runtime: AgentRuntime = {
      async *run(params): AsyncIterable<RuntimeEvent> {
        answer = await params.ask!({ agentId: 'lead', questions: [QUESTION] });
        yield { kind: 'finished', summary: 'ok' };
      },
    };
    const { service, store } = makeService(runtime, { permissionTimeoutMs: 20 });
    const { runId, done } = await service.start(start);
    await done;
    expect(answer).toBeNull();
    expect(store.read(runId, 0).map((e) => e.event)).toContainEqual(expect.objectContaining({ kind: 'question_answered', answeredBy: 'timeout' }));
  });

  it("records what a write run changed before it completes, whatever tools wrote it", async () => {
    const workspaces: Workspaces = { ...fakeWorkspaces, changes: async () => ['made-by-shell.txt'] };
    const { service, store } = makeService([{ kind: 'finished', summary: 'ok' }], { workspaces });
    const { runId, done } = await service.start(start);
    await done;
    expect(kinds(store.read(runId, 0)).slice(-2)).toEqual(['files_changed', 'run_completed']);
    expect(store.read(runId, 0).at(-2)?.event).toEqual({ kind: 'files_changed', paths: ['made-by-shell.txt'] });
    const read = makeService([{ kind: 'finished', summary: 'ok' }], { workspaces });
    const readRun = await read.service.start({ ...start, mode: 'read' });
    await readRun.done;
    expect(kinds(read.store.read(readRun.runId, 0))).not.toContain('files_changed');
  });

  it('pushes every recorded event to listeners in order', async () => {
    const { service, store, seen } = makeService([{ kind: 'finished', summary: 'ok' }]);
    const { runId, done } = await service.start(start);
    await done;
    expect(seen).toEqual(store.read(runId, 0));
  });
});

describe('RunService — permission policy', () => {
  it('records the rule that decided a policy verdict', async () => {
    const { service, store } = makeService([
      { kind: 'request_tool', agentId: 'lead', toolUseId: 't1', tool: 'Edit', input: { file_path: '/etc/hosts' } },
      { kind: 'finished', summary: 'done' },
    ]);
    const { runId, done } = await service.start(start);
    await done;
    const decided = store.read(runId, 0).find((e) => e.event.kind === 'permission_decided');
    expect(decided?.event).toMatchObject({ decision: 'deny', decidedBy: 'policy', ruleId: 'write-outside-workspace' });
  });

  it('asks the user for Bash and runs the tool when allowed', async () => {
    const { service, store } = makeService([
      { kind: 'request_tool', agentId: 'lead', toolUseId: 't1', tool: 'Bash', input: { command: 'npm test' } },
      { kind: 'finished', summary: 'done' },
    ]);
    const asked = nextEvent(service, 'permission_requested');
    const { runId, done } = await service.start(start);
    const request = await asked;
    if (request.event.kind !== 'permission_requested') throw new Error('unreachable');
    expect(request.event.summary).toBe('Bash: npm test');

    expect(service.answerPermission(request.event.requestId, 'allow')).toBe(true);
    await done;
    expect(kinds(store.read(runId, 0))).toEqual([
      'run_started', 'permission_requested', 'permission_decided', 'tool_used', 'tool_result', 'run_completed',
    ]);
  });

  it('denies a prompt nobody answers once the timeout passes', async () => {
    const { service, store } = makeService(
      [
        { kind: 'request_tool', agentId: 'lead', toolUseId: 't1', tool: 'Bash', input: { command: 'npm test' } },
        { kind: 'finished', summary: 'done' },
      ],
      { permissionTimeoutMs: 20 },
    );
    const { runId, done } = await service.start(start);
    await done;
    const events = store.read(runId, 0);
    expect(events.find((e) => e.event.kind === 'permission_decided')?.event).toMatchObject({ decision: 'deny', decidedBy: 'timeout' });
    expect(events.find((e) => e.event.kind === 'tool_result')?.event).toMatchObject({ isError: true });
  });

  it('refuses file edits in a read-only run even inside the workspace', async () => {
    const { service, store } = makeService([
      { kind: 'request_tool', agentId: 'lead', toolUseId: 't1', tool: 'Edit', input: { file_path: `${WORKSPACE}/a.ts` } },
      { kind: 'finished', summary: 'done' },
    ]);
    const { runId, done } = await service.start({ ...start, mode: 'read' });
    await done;
    expect(store.read(runId, 0).find((e) => e.event.kind === 'permission_decided')?.event).toMatchObject({
      decision: 'deny', ruleId: 'read-run-no-mutation',
    });
  });
});

describe('RunService — ending a run early', () => {
  it('cancels a run that would otherwise never finish', async () => {
    const { service, store } = makeService([{ kind: 'agent_message', agentId: 'lead', text: 'thinking' }, { kind: 'hang' }]);
    const { runId, done } = await service.start(start);
    await nextEvent(service, 'agent_message');
    expect(service.cancel(runId)).toBe(true);
    await done;
    expect(store.read(runId, 0).at(-1)?.event).toMatchObject({ kind: 'run_failed', reason: 'cancelled' });
    expect(service.cancel(runId)).toBe(false);
  });

  it('cancelling while a prompt is open closes the prompt instead of deadlocking', async () => {
    const { service, store } = makeService([
      { kind: 'request_tool', agentId: 'lead', toolUseId: 't1', tool: 'Bash', input: { command: 'make' } },
      { kind: 'finished', summary: 'done' },
    ]);
    const asked = nextEvent(service, 'permission_requested');
    const { runId, done } = await service.start(start);
    await asked;
    service.cancel(runId);
    await done;
    const events = store.read(runId, 0);
    expect(events.find((e) => e.event.kind === 'permission_decided')?.event).toMatchObject({ decision: 'deny', decidedBy: 'run_ended' });
    expect(events.at(-1)?.event).toMatchObject({ kind: 'run_failed', reason: 'cancelled' });
  });

  it('stops the run when cumulative cost passes the budget', async () => {
    const { service, store } = makeService(
      [
        { kind: 'usage_updated', turns: 1, costUsd: 0.5 },
        { kind: 'usage_updated', turns: 2, costUsd: 1.5 },
        { kind: 'agent_message', agentId: 'lead', text: 'should never be recorded' },
        { kind: 'finished', summary: 'done' },
      ],
      { budget: { maxUsd: 1 } },
    );
    const { runId, done } = await service.start(start);
    await done;
    const events = store.read(runId, 0);
    expect(kinds(events)).not.toContain('agent_message');
    expect(events.at(-1)?.event).toMatchObject({ kind: 'run_failed', reason: 'budget' });
  });

  it('fails a run that exceeds its wall-clock timeout', async () => {
    const { service, store } = makeService([{ kind: 'hang' }], { budget: { timeoutMs: 30 } });
    const { runId, done } = await service.start(start);
    await done;
    expect(store.read(runId, 0).at(-1)?.event).toMatchObject({ kind: 'run_failed', reason: 'timeout' });
  });

  it('records a runtime crash as an error', async () => {
    const crashing: AgentRuntime = {
      // eslint-disable-next-line require-yield
      async *run(): AsyncIterable<RuntimeEvent> {
        throw new Error('SDK process exited with code 1');
      },
    };
    const { service, store } = makeService(crashing);
    const { runId, done } = await service.start(start);
    await done;
    expect(store.read(runId, 0).at(-1)?.event).toEqual({ kind: 'run_failed', reason: 'error', message: 'SDK process exited with code 1' });
  });

  it('treats a runtime that stops without a result as an error', async () => {
    const { service, store } = makeService([{ kind: 'agent_message', agentId: 'lead', text: 'bye' }]);
    const { runId, done } = await service.start(start);
    await done;
    expect(store.read(runId, 0).at(-1)?.event).toMatchObject({ kind: 'run_failed', reason: 'error' });
  });
});
