import { DomainEvent, ModelAuth, PermissionDecision, Question, Strategy } from '@theater/protocol';
import type { RuntimeEvent } from '@theater/core';
import { z } from 'zod';

/** Messages between the main process and an agent host utility process. Validated on both ends. */

/** Every kind a runtime may send besides `finished`; the type makes a kind added in core fail to compile here. */
const RUNTIME_EVENT_KIND: Record<Exclude<RuntimeEvent['kind'], 'finished'>, true> = {
  agent_message: true, tool_used: true, tool_result: true, subagent_spawned: true, subagent_completed: true,
  usage_updated: true, session_opened: true, board_task: true,
};
const RUNTIME_EVENT_KINDS: ReadonlySet<string> = new Set(Object.keys(RUNTIME_EVENT_KIND));

const RuntimeEventSchema = z.union([
  DomainEvent.refine((e) => RUNTIME_EVENT_KINDS.has(e.kind), { message: 'not a runtime event kind' }),
  z.strictObject({ kind: z.literal('finished'), summary: z.string() }),
]);

export const RuntimeSpecSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('sdk'),
    auth: ModelAuth,
    configDir: z.string().min(1),
    model: z.string().optional(),
  }),
  /** Recorded script for tests and demos; never selected in a packaged build. */
  z.strictObject({ kind: z.literal('replay'), script: z.array(z.record(z.string(), z.unknown())) }),
]);
export type RuntimeSpec = z.infer<typeof RuntimeSpecSchema>;

export const MainToHost = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('start'),
    runtime: RuntimeSpecSchema,
    params: z.strictObject({
      prompt: z.string(),
      cwd: z.string(),
      maxTurns: z.number().int().positive(),
      maxUsd: z.number().positive(),
      model: z.string().optional(),
      resume: z.string().optional(),
      strategy: Strategy.optional(),
    }),
  }),
  z.strictObject({ type: z.literal('gate_reply'), id: z.number().int(), decision: PermissionDecision }),
  z.strictObject({ type: z.literal('message'), text: z.string().min(1) }),
  z.strictObject({ type: z.literal('ask_reply'), id: z.number().int(), answers: z.record(z.string(), z.string()).nullable() }),
  z.strictObject({ type: z.literal('abort') }),
]);
export type MainToHost = z.infer<typeof MainToHost>;

export const HostToMain = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('ask'), id: z.number().int(), request: z.strictObject({ agentId: z.string(), questions: z.array(Question).min(1) }) }),
  z.strictObject({ type: z.literal('event'), event: RuntimeEventSchema }),
  z.strictObject({
    type: z.literal('gate'),
    id: z.number().int(),
    request: z.strictObject({ agentId: z.string(), tool: z.string(), input: z.record(z.string(), z.unknown()) }),
  }),
  z.strictObject({ type: z.literal('failed'), message: z.string(), limit: z.boolean() }),
  z.strictObject({ type: z.literal('done') }),
]);
export type HostToMain = z.infer<typeof HostToMain>;
