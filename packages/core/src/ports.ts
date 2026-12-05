import type { DomainEvent, EventEnvelope, PermissionDecision, Question, RunMode, Strategy } from '@theater/protocol';

/** What an agent runtime reports while it works. Run lifecycle events belong to the core, not the runtime. */
export type RuntimeEvent =
  | Extract<DomainEvent, { kind: 'agent_message' | 'tool_used' | 'tool_result' | 'subagent_spawned' | 'subagent_completed' | 'usage_updated' | 'session_opened' | 'board_task' }>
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
  maxUsd: number;
  /** Model for this run; the runtime's own default when absent. */
  model?: string;
  /** Session to resume, continuing an earlier run's conversation. */
  resume?: string;
  /** Messages the user sends while the run is going, in order; ends with the run. */
  messages?: AsyncIterable<string>;
  /** How the lead splits the work; its own call when absent. */
  strategy?: Strategy;
  /** Asks the user the lead's questions; the answers by question text, or null when unanswered. */
  ask?: (request: { agentId: string; questions: Question[] }) => Promise<Record<string, string> | null>;
  gate: ToolGate;
  signal: AbortSignal;
}

/** Thrown by a runtime that stopped because it hit its own turn or cost limit. */
export class RuntimeLimitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RuntimeLimitError';
  }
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
  /** Every run that has at least one event. */
  runIds(): string[];
}

export interface PreparedWorkspace {
  /** Directory the agent runs in. */
  cwd: string;
}

export interface FinishWorkspaceParams {
  runId: string;
  workspacePath: string;
  cwd: string;
  action: 'merge' | 'discard';
}

export interface FinishWorkspaceResult {
  outcome: 'merged' | 'discarded' | 'conflict' | 'nothing_to_merge';
  detail: string;
}

export interface Workspaces {
  /** Write runs get an isolated worktree; read runs may use the workspace as is. */
  prepare(runId: string, workspacePath: string, mode: RunMode): Promise<PreparedWorkspace>;
  /** Merge a write run's changes into the workspace, or throw them away. Removes the worktree unless it conflicts. */
  finish(params: FinishWorkspaceParams): Promise<FinishWorkspaceResult>;
  /** Files a write run changed (committed or not), relative to its worktree, sorted. */
  changes(params: Omit<FinishWorkspaceParams, 'action'>): Promise<string[]>;
  /** True when `path` resolves inside `base`, following symlinks. */
  isInside(base: string, path: string): boolean;
}

export interface Clock {
  now(): Date;
}

export interface IdGenerator {
  next(): string;
}
