import type { DomainEvent, EventEnvelope, PermissionDecision, RunMode } from '@theater/protocol';

/** What an agent runtime reports while it works. Run lifecycle events belong to the core, not the runtime. */
export type RuntimeEvent =
  | Extract<DomainEvent, { kind: 'agent_message' | 'tool_used' | 'tool_result' | 'subagent_spawned' | 'subagent_completed' | 'usage_updated' }>
  | { kind: 'finished'; summary: string };

export interface ToolGateRequest {
  agentId: string;
  tool: string;
  input: Record<string, unknown>;
}

/** Called by the runtime before every tool use; the core answers from policy or the user. */
export type ToolGate = (req: ToolGateRequest) => Promise<PermissionDecision>;

export interface AgentRunParams {
  prompt: string;
  cwd: string;
  maxTurns: number;
  gate: ToolGate;
  signal: AbortSignal;
}

export interface AgentRuntime {
  /** Must stop yielding soon after `signal` aborts. Ends with exactly one `finished`, or throws. */
  run(params: AgentRunParams): AsyncIterable<RuntimeEvent>;
}

export interface EventStore {
  /** Assigns the next seq for the run and persists the event. Never rewrites an earlier event. */
  append(runId: string, event: DomainEvent, at: Date): EventEnvelope;
  /** Events of a run with seq > afterSeq, in order. */
  read(runId: string, afterSeq: number): EventEnvelope[];
}

export interface PreparedWorkspace {
  /** Directory the agent runs in. */
  cwd: string;
}

export interface Workspaces {
  /** Write runs get an isolated worktree; read runs may use the workspace as is. */
  prepare(runId: string, workspacePath: string, mode: RunMode): Promise<PreparedWorkspace>;
  /** True when `path` resolves inside `base`, following symlinks. */
  isInside(base: string, path: string): boolean;
}

export interface Clock {
  now(): Date;
}

export interface IdGenerator {
  next(): string;
}
