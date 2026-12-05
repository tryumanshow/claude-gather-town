import { z } from 'zod';
import { Strategy } from './team.js';

/**
 * Domain events: facts about what an agent run actually did.
 * They carry no presentation data (durations, bubbles, positions); the renderer derives all of that.
 */

export const EVENT_SCHEMA_VERSION = 1;

/** `lead` for the run's top-level session; the spawning tool_use id for a subagent. */
const AgentId = z.string().min(1);
const RunId = z.string().min(1);

export const Budget = z.strictObject({
  maxTurns: z.number().int().positive(),
  maxUsd: z.number().positive(),
  timeoutMs: z.number().int().positive(),
});
export type Budget = z.infer<typeof Budget>;

export const RunMode = z.enum(['read', 'write']);
export type RunMode = z.infer<typeof RunMode>;

/** Models a run may pick. Each is checked against the Claude Code the app ships (sdk.smoke.test.ts). */
export const Model = z.enum(['claude-fable-5-2', 'claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5']);
export type Model = z.infer<typeof Model>;

/** A question the lead asks the user (Claude Code's AskUserQuestion), with options to pick from. */
export const Question = z.object({
  question: z.string(),
  header: z.string(),
  options: z.array(z.object({ label: z.string(), description: z.string() })),
  multiSelect: z.boolean(),
});
export type Question = z.infer<typeof Question>;

export const RunFailureReason = z.enum(['error', 'budget', 'timeout', 'cancelled']);
export type RunFailureReason = z.infer<typeof RunFailureReason>;

export const PermissionDecision = z.enum(['allow', 'deny']);
export type PermissionDecision = z.infer<typeof PermissionDecision>;

export const DomainEvent = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('run_started'),
    prompt: z.string(),
    mode: RunMode,
    workspacePath: z.string(),
    /** Directory the agent runs in; a dedicated worktree for write runs. */
    cwd: z.string(),
    budget: Budget,
    /** Absent when the run used Claude Code's default model. */
    model: Model.optional(),
    /** The run whose conversation this one continues (its Claude Code session was resumed). */
    continuesRunId: z.string().optional(),
    /** How the lead was asked to split the work; absent: its own call. */
    strategy: Strategy.optional(),
  }),
  z.strictObject({
    kind: z.literal('user_message'),
    /** What the user told the lead while the run was going. */
    text: z.string().min(1),
  }),
  z.strictObject({
    kind: z.literal('files_changed'),
    /** Every file a write run changed, by any tool (shell commands included), relative to its worktree. */
    paths: z.array(z.string()),
  }),
  z.strictObject({
    kind: z.literal('board_task'),
    agentId: AgentId,
    /** The id Claude Code gave the task in its task list. */
    taskId: z.string(),
    /** Set when the task is created or renamed. */
    subject: z.string().optional(),
    /** Set when the task is created or moved. */
    status: z.enum(['pending', 'in_progress', 'completed', 'deleted']).optional(),
  }),
  z.strictObject({
    kind: z.literal('session_opened'),
    /** Claude Code session id; a later run resumes it to continue the conversation. */
    sessionId: z.string().min(1),
  }),
  z.strictObject({
    kind: z.literal('agent_message'),
    agentId: AgentId,
    text: z.string(),
  }),
  z.strictObject({
    kind: z.literal('tool_used'),
    agentId: AgentId,
    toolUseId: z.string(),
    tool: z.string(),
    /** One-line human summary, e.g. `Edit: src/app.ts`. */
    summary: z.string(),
    /** Set for tools that read or change a file. */
    filePath: z.string().optional(),
  }),
  z.strictObject({
    kind: z.literal('tool_result'),
    agentId: AgentId,
    toolUseId: z.string(),
    isError: z.boolean(),
    /** Truncated output for display; never the full payload. */
    preview: z.string(),
  }),
  z.strictObject({
    kind: z.literal('subagent_spawned'),
    agentId: AgentId,
    parentAgentId: AgentId,
    /** Persona the orchestrator delegated to, when it named one. */
    personaId: z.string().optional(),
    description: z.string(),
  }),
  z.strictObject({
    kind: z.literal('subagent_completed'),
    agentId: AgentId,
    status: z.enum(['completed', 'failed', 'stopped']),
  }),
  z.strictObject({
    kind: z.literal('question_asked'),
    requestId: z.string(),
    agentId: AgentId,
    questions: z.array(Question).min(1),
  }),
  z.strictObject({
    kind: z.literal('question_answered'),
    requestId: z.string(),
    /** Question text to the chosen answer (several options joined by ", "); empty when unanswered. */
    answers: z.record(z.string(), z.string()),
    answeredBy: z.enum(['user', 'timeout', 'run_ended']),
  }),
  z.strictObject({
    kind: z.literal('permission_requested'),
    requestId: z.string(),
    agentId: AgentId,
    tool: z.string(),
    summary: z.string(),
  }),
  z.strictObject({
    kind: z.literal('permission_decided'),
    requestId: z.string(),
    decision: PermissionDecision,
    /** `run_ended`: the run finished or was cancelled while the prompt was open. */
    decidedBy: z.enum(['policy', 'user', 'timeout', 'run_ended']),
    /** Policy rule that decided, when `decidedBy` is `policy`. */
    ruleId: z.string().optional(),
  }),
  z.strictObject({
    kind: z.literal('usage_updated'),
    /** Cumulative for the run. */
    turns: z.number().int().nonnegative(),
    costUsd: z.number().nonnegative(),
  }),
  z.strictObject({
    kind: z.literal('workspace_resolved'),
    action: z.enum(['merge', 'discard']),
    /** `conflict` leaves the worktree in place so the user can resolve or discard it. */
    outcome: z.enum(['merged', 'discarded', 'conflict', 'nothing_to_merge']),
    detail: z.string(),
  }),
  z.strictObject({
    kind: z.literal('run_completed'),
    summary: z.string(),
  }),
  z.strictObject({
    kind: z.literal('run_failed'),
    reason: RunFailureReason,
    message: z.string(),
  }),
]);
export type DomainEvent = z.infer<typeof DomainEvent>;
export type DomainEventKind = DomainEvent['kind'];

/** A stored event: one line of a run's append-only log. */
export const EventEnvelope = z.strictObject({
  schemaVersion: z.literal(EVENT_SCHEMA_VERSION),
  runId: RunId,
  /** 1-based, strictly increasing within a run, no gaps. */
  seq: z.number().int().positive(),
  /** ISO-8601 time the core recorded the event. */
  at: z.iso.datetime(),
  event: DomainEvent,
});
export type EventEnvelope = z.infer<typeof EventEnvelope>;

export const TERMINAL_EVENT_KINDS: ReadonlySet<DomainEventKind> = new Set(['run_completed', 'run_failed']);
