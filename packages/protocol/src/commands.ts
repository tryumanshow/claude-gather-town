import { z } from 'zod';
import { Model, PermissionDecision, RunMode } from './events.js';
import { Strategy } from './team.js';

/** Requests from the renderer to the core. Each carries a commandId so a retry is applied once. */
export const Command = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('start_run'),
    prompt: z.string().min(1),
    mode: RunMode,
    workspacePath: z.string().min(1),
    model: Model.optional(),
    /** Continue this earlier run's conversation; absent starts a new one. */
    continueRunId: z.string().min(1).optional(),
    strategy: Strategy.optional(),
  }),
  z.strictObject({
    kind: z.literal('send_message'),
    runId: z.string().min(1),
    /** Passed to the lead between its steps. */
    text: z.string().min(1),
  }),
  z.strictObject({
    kind: z.literal('answer_question'),
    requestId: z.string().min(1),
    /** Question text to the answer. */
    answers: z.record(z.string(), z.string()),
  }),
  z.strictObject({
    kind: z.literal('cancel_run'),
    runId: z.string().min(1),
  }),
  z.strictObject({
    kind: z.literal('answer_permission'),
    requestId: z.string().min(1),
    decision: PermissionDecision,
  }),
  z.strictObject({
    kind: z.literal('merge_run'),
    runId: z.string().min(1),
    action: z.enum(['merge', 'discard']),
  }),
  z.strictObject({
    kind: z.literal('sync_events'),
    runId: z.string().min(1),
    /** Last seq the renderer holds; the core replies with every later event. 0 = from the start. */
    afterSeq: z.number().int().nonnegative(),
  }),
  /** Ids of every recorded run, oldest first; the renderer rebuilds its view from them after a restart. */
  z.strictObject({ kind: z.literal('list_runs') }),
]);
export type Command = z.infer<typeof Command>;

export const CommandEnvelope = z.strictObject({
  commandId: z.uuid(),
  command: Command,
});
export type CommandEnvelope = z.infer<typeof CommandEnvelope>;
