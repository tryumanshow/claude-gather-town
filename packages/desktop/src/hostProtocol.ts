import { DomainEvent, PermissionDecision } from '@theater/protocol';
import { z } from 'zod';

/** Messages between the main process and an agent host utility process. Validated on both ends. */

const RUNTIME_EVENT_KINDS = new Set(['agent_message', 'tool_used', 'tool_result', 'subagent_spawned', 'subagent_completed', 'usage_updated']);

const RuntimeEventSchema = z.union([
  DomainEvent.refine((e) => RUNTIME_EVENT_KINDS.has(e.kind), { message: 'not a runtime event kind' }),
  z.strictObject({ kind: z.literal('finished'), summary: z.string() }),
]);

export const ModelAuthSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('api_key'), apiKey: z.string().min(1) }),
  z.strictObject({ kind: z.literal('bedrock'), region: z.string().min(1) }),
  z.strictObject({ kind: z.literal('vertex'), projectId: z.string().min(1), region: z.string().min(1) }),
]);

export const RuntimeSpecSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('sdk'),
    auth: ModelAuthSchema,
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
    }),
  }),
  z.strictObject({ type: z.literal('gate_reply'), id: z.number().int(), decision: PermissionDecision }),
  z.strictObject({ type: z.literal('abort') }),
]);
export type MainToHost = z.infer<typeof MainToHost>;

export const HostToMain = z.discriminatedUnion('type', [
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
