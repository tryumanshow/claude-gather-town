import { resolve } from 'node:path';
import type { Budget, DomainEvent, EventEnvelope } from '@theater/protocol';
import { SqliteEventStore } from '../adapters/sqliteEventStore.js';
import type { ReplayStep } from '../adapters/replayRuntime.js';
import { ReplayRuntime } from '../adapters/replayRuntime.js';
import { RunService } from '../application/runService.js';
import { DEFAULT_POLICY } from '../domain/permissionPolicy.js';
import type { AgentRuntime, Workspaces } from '../ports.js';

export const WORKSPACE = '/work/repo';

export const DEFAULT_BUDGET: Budget = { maxTurns: 30, maxUsd: 2, timeoutMs: 5_000 };

/** Lexical stand-in for the fs-backed check: tests use paths that do not exist on disk. */
export const fakeWorkspaces: Workspaces = {
  prepare: async (_runId, workspacePath) => ({ cwd: workspacePath }),
  finish: async ({ action }) => ({ outcome: action === 'merge' ? 'merged' : 'discarded', detail: '' }),
  changes: async () => [],
  isInside: (base, path) => {
    const abs = resolve(base, path);
    return abs === base || abs.startsWith(`${base}/`);
  },
};

export function makeService(
  script: readonly ReplayStep[] | AgentRuntime,
  overrides: { budget?: Partial<Budget>; permissionTimeoutMs?: number; workspaces?: Workspaces } = {},
) {
  const store = new SqliteEventStore(':memory:');
  let id = 0;
  const service = new RunService({
    runtime: Array.isArray(script) ? new ReplayRuntime(script) : (script as AgentRuntime),
    store,
    workspaces: overrides.workspaces ?? fakeWorkspaces,
    clock: { now: () => new Date('2026-12-03T09:00:00.000Z') },
    ids: { next: () => `id-${++id}` },
    policy: DEFAULT_POLICY,
    budget: { ...DEFAULT_BUDGET, ...overrides.budget },
    permissionTimeoutMs: overrides.permissionTimeoutMs ?? 5_000,
  });
  const seen: EventEnvelope[] = [];
  service.onEvent((e) => seen.push(e));
  return { service, store, seen };
}

export const kinds = (events: EventEnvelope[]): DomainEvent['kind'][] => events.map((e) => e.event.kind);

/** Resolves once the listener sees an event of `kind`. */
export function nextEvent(service: RunService, kind: DomainEvent['kind']): Promise<EventEnvelope> {
  return new Promise((resolve) => {
    const off = service.onEvent((e) => {
      if (e.event.kind === kind) {
        off();
        resolve(e);
      }
    });
  });
}
