import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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

describe.skipIf(!apiKey)('ClaudeSdkRuntime smoke', { timeout: 180_000 }, () => {
  it('runs a read-only task through the gate and records it', async () => {
    const root = mkdtempSync(join(tmpdir(), 'smoke-'));
    const repo = join(root, 'repo');
    execFileSync('git', ['init', '-q', '-b', 'main', repo]);
    writeFileSync(join(repo, 'secret-word.txt'), 'pelican\n');

    const store = new SqliteEventStore(':memory:');
    let id = 0;
    const service = new RunService({
      runtime: new ClaudeSdkRuntime({ auth: { kind: 'api_key', apiKey: apiKey! }, configDir: join(root, 'claude-config') }),
      store,
      workspaces: new GitWorkspaces(join(root, 'worktrees')),
      clock: { now: () => new Date() },
      ids: { next: () => `smoke-${++id}` },
      policy: DEFAULT_POLICY,
      budget: { maxTurns: 6, maxUsd: 0.25, timeoutMs: 150_000 },
      permissionTimeoutMs: 1_000,
    });

    const { runId, done } = await service.start({
      prompt: 'Read secret-word.txt with the Read tool and reply with only the word in it.',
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
  });
});
