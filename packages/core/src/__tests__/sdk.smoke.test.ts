import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Model } from '@theater/protocol';
import { describe, expect, it } from 'vitest';
import { ClaudeSdkRuntime } from '../adapters/claudeSdkRuntime.js';
import { GitWorkspaces } from '../adapters/gitWorkspaces.js';
import { SqliteEventStore } from '../adapters/sqliteEventStore.js';
import { RunService } from '../application/runService.js';
import { DEFAULT_POLICY } from '../domain/permissionPolicy.js';

/**
 * Real Claude API call. Runs only when ANTHROPIC_API_KEY is set; costs a few cents.
 * Checks what fixtures cannot: the hook gate sees read-only tools, and a run completes end to end.
 */
const apiKey = process.env.ANTHROPIC_API_KEY;

function smokeService(root: string, budget: { maxTurns: number; maxUsd: number; timeoutMs: number }): { service: RunService; store: SqliteEventStore } {
  const store = new SqliteEventStore(':memory:');
  let id = 0;
  const service = new RunService({
    runtime: new ClaudeSdkRuntime({ auth: { kind: 'api_key', apiKey: apiKey! }, configDir: join(root, 'claude-config'), model: process.env.CLAUDE_MODEL }),
    store,
    workspaces: new GitWorkspaces(join(root, 'worktrees')),
    clock: { now: () => new Date() },
    ids: { next: () => `smoke-${++id}` },
    policy: DEFAULT_POLICY,
    budget,
    permissionTimeoutMs: 1_000,
  });
  return { service, store };
}

describe.skipIf(!apiKey)('ClaudeSdkRuntime smoke', { timeout: 180_000 }, () => {
  it('runs a read-only task through the gate and records it', async () => {
    const root = mkdtempSync(join(tmpdir(), 'smoke-'));
    const repo = join(root, 'repo');
    execFileSync('git', ['init', '-q', '-b', 'main', repo]);
    writeFileSync(join(repo, 'notes.txt'), 'the secret word is pelican\n');

    const { service, store } = smokeService(root, { maxTurns: 6, maxUsd: 0.25, timeoutMs: 150_000 });

    const { runId, done } = await service.start({
      prompt: 'Find the file that mentions "secret" with the Grep tool, read it with the Read tool, and reply with only the secret word.',
      mode: 'read',
      workspacePath: repo,
    });
    await done;
    const events = store.read(runId, 0).map((e) => e.event);

    expect(events.at(-1)).toMatchObject({ kind: 'run_completed' });
    expect(events.find((e) => e.kind === 'run_completed' && /pelican/i.test(e.summary))).toBeDefined();
    // The PreToolUse hook gate must see Read even though Claude Code would auto-allow it.
    expect(events).toContainEqual(expect.objectContaining({ kind: 'permission_decided', decidedBy: 'policy', ruleId: 'read' }));
    expect(events).toContainEqual(expect.objectContaining({ kind: 'tool_used', tool: 'Read' }));
    // Native Claude Code builds drop Grep unless the run asks for it (RUN_TOOLS).
    expect(events).toContainEqual(expect.objectContaining({ kind: 'tool_used', tool: 'Grep' }));
  });

  it('attributes a subagent\'s tool calls, including those the hook gate sees, to that subagent', async () => {
    const root = mkdtempSync(join(tmpdir(), 'smoke-'));
    const repo = join(root, 'repo');
    execFileSync('git', ['init', '-q', '-b', 'main', repo]);
    const outside = join(root, 'outside-note.txt');
    writeFileSync(outside, 'heron\n');

    const { service, store } = smokeService(root, { maxTurns: 10, maxUsd: 0.5, timeoutMs: 170_000 });
    const { runId, done } = await service.start({
      prompt: `Do not use any tool yourself except the Agent tool. Start one subagent (subagent_type "general-purpose") and tell it to read ${outside} with the Read tool and report what happened. Then reply with what it reported.`,
      mode: 'read',
      workspacePath: repo,
    });
    await done;
    const events = store.read(runId, 0).map((e) => e.event);

    // Models sometimes retry the Agent call after an invalid first attempt; the last one is the subagent that ran.
    const spawnedIds = events.flatMap((e) => (e.kind === 'subagent_spawned' ? [e.agentId] : []));
    expect(spawnedIds.length).toBeGreaterThan(0);
    const subagentId = spawnedIds.at(-1)!;
    // No ghost characters: every spawn, failed attempts included, ends.
    const endedIds = events.flatMap((e) => (e.kind === 'subagent_completed' ? [e.agentId] : []));
    expect(endedIds.sort()).toEqual([...spawnedIds].sort());
    // Message stream: the subagent's own tool calls carry its id.
    expect(events).toContainEqual(expect.objectContaining({ kind: 'tool_used', agentId: subagentId, tool: 'Read' }));
    // Hook gate: reading outside the workspace asks, and the prompt names the subagent, not the lead.
    expect(events).toContainEqual(expect.objectContaining({ kind: 'permission_requested', agentId: subagentId, tool: 'Read' }));
  });

  // The picker offers these; each must work with the Claude Code the app ships.
  it.each(Model.options)('runs on %s', async (model) => {
    const root = mkdtempSync(join(tmpdir(), 'gather-model-'));
    const repo = join(root, 'repo');
    execFileSync('git', ['init', '-q', repo]);
    const { service, store } = smokeService(root, { maxTurns: 2, maxUsd: 0.25, timeoutMs: 90_000 });
    const { runId, done } = await service.start({ prompt: 'Reply with the single word: ok', mode: 'read', workspacePath: repo, model });
    await done;
    expect(store.read(runId, 0).at(-1)?.event).toMatchObject({ kind: 'run_completed' });
  });

  it('continues a conversation in a later run by resuming its session', async () => {
    const root = mkdtempSync(join(tmpdir(), 'gather-resume-'));
    const repo = join(root, 'repo');
    execFileSync('git', ['init', '-q', repo]);
    const { service, store } = smokeService(root, { maxTurns: 2, maxUsd: 0.25, timeoutMs: 90_000 });
    const model = 'claude-haiku-5-5';
    const first = await service.start({ prompt: 'Remember this code word for later: heron. Reply only OK.', mode: 'read', workspacePath: repo, model });
    await first.done;
    const second = await service.start({ prompt: 'What code word did I give you? Reply with the word only.', mode: 'read', workspacePath: repo, model, continueRunId: first.runId });
    await second.done;
    const events = store.read(second.runId, 0).map((e) => e.event);
    expect(events[0]).toMatchObject({ kind: 'run_started', continuesRunId: first.runId });
    expect(events.at(-1)).toMatchObject({ kind: 'run_completed', summary: expect.stringMatching(/heron/i) });
  });

  it('hands a message sent during the run to the lead', async () => {
    const root = mkdtempSync(join(tmpdir(), 'gather-message-'));
    const repo = join(root, 'repo');
    execFileSync('git', ['init', '-q', repo]);
    const { service, store } = smokeService(root, { maxTurns: 4, maxUsd: 0.25, timeoutMs: 90_000 });
    const { runId, done } = await service.start({ prompt: 'Reply with the word OK.', mode: 'read', workspacePath: repo, model: 'claude-haiku-5-5' });
    expect(service.message(runId, 'Also: end your final reply with the word zebra.')).toBe(true);
    await done;
    const events = store.read(runId, 0).map((e) => e.event);
    expect(events).toContainEqual({ kind: 'user_message', text: 'Also: end your final reply with the word zebra.' });
    expect(events.at(-1)).toMatchObject({ kind: 'run_completed', summary: expect.stringMatching(/zebra/i) });
  });

  it('a team run calls the chosen teammate by name, so the map can draw that persona', async () => {
    const root = mkdtempSync(join(tmpdir(), 'gather-team-'));
    const repo = join(root, 'repo');
    execFileSync('git', ['init', '-q', repo]);
    writeFileSync(join(repo, 'notes.txt'), 'the secret word is osprey\n');
    const { service, store } = smokeService(root, { maxTurns: 8, maxUsd: 0.5, timeoutMs: 150_000 });
    const { runId, done } = await service.start({
      prompt: 'Have your teammate read notes.txt and tell you the secret word, then reply with only that word.',
      mode: 'read', workspacePath: repo, model: 'claude-haiku-5-5', strategy: { kind: 'team', members: ['riley'] },
    });
    await done;
    const events = store.read(runId, 0).map((e) => e.event);
    expect(events).toContainEqual(expect.objectContaining({ kind: 'subagent_spawned', personaId: 'riley' }));
    expect(events.at(-1)).toMatchObject({ kind: 'run_completed', summary: expect.stringMatching(/osprey/i) });
  });

  it("puts the lead's question to the user and uses the answer", async () => {
    const root = mkdtempSync(join(tmpdir(), 'gather-ask-'));
    const repo = join(root, 'repo');
    execFileSync('git', ['init', '-q', repo]);
    const { service, store } = smokeService(root, { maxTurns: 4, maxUsd: 0.25, timeoutMs: 90_000 });
    service.onEvent(({ event }) => {
      if (event.kind === 'question_asked') service.answerQuestion(event.requestId, { [event.questions[0]!.question]: 'Blue' });
    });
    const { runId, done } = await service.start({
      prompt: 'Use the AskUserQuestion tool to ask me whether I prefer Red or Blue, then reply with only my answer.',
      mode: 'read', workspacePath: repo, model: 'claude-haiku-5-5',
    });
    await done;
    const events = store.read(runId, 0).map((e) => e.event);
    expect(events).toContainEqual(expect.objectContaining({ kind: 'question_answered', answeredBy: 'user' }));
    expect(events.at(-1)).toMatchObject({ kind: 'run_completed', summary: expect.stringMatching(/blue/i) });
  });

  it("records the agent's task list for the board", async () => {
    const root = mkdtempSync(join(tmpdir(), 'gather-board-'));
    const repo = join(root, 'repo');
    execFileSync('git', ['init', '-q', repo]);
    const { service, store } = smokeService(root, { maxTurns: 8, maxUsd: 0.25, timeoutMs: 90_000 });
    const { runId, done } = await service.start({
      prompt: 'Create a task list with two tasks for "add a login page" using your task tools, mark the first one completed, then reply DONE. Do not do the work.',
      mode: 'read', workspacePath: repo, model: 'claude-haiku-5-5',
    });
    await done;
    const board = store.read(runId, 0).map((e) => e.event).filter((e) => e.kind === 'board_task');
    expect(board.filter((e) => e.status === 'pending').length).toBeGreaterThanOrEqual(2);
    expect(board).toContainEqual(expect.objectContaining({ status: 'completed' }));
  });
});
