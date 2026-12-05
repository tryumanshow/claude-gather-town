import { z } from 'zod';
import { CommandEnvelope } from './commands.js';
import { EVENT_SCHEMA_VERSION, EventEnvelope } from './events.js';

export * from './commands.js';
export * from './events.js';
export * from './renderer.js';
export * from './team.js';

export type ParseResult<T> =
  | { ok: true; value: T }
  /** The peer speaks a newer schema: the app must restart to pick up the update. */
  | { ok: false; reason: 'unknown_version'; version: unknown }
  | { ok: false; reason: 'invalid'; issues: z.core.$ZodIssue[] };

export function parseEventEnvelope(raw: unknown): ParseResult<EventEnvelope> {
  const version = (raw as { schemaVersion?: unknown } | null)?.schemaVersion;
  if (version !== EVENT_SCHEMA_VERSION) return { ok: false, reason: 'unknown_version', version };
  const parsed = EventEnvelope.safeParse(raw);
  return parsed.success ? { ok: true, value: parsed.data } : { ok: false, reason: 'invalid', issues: parsed.error.issues };
}

export function parseCommandEnvelope(raw: unknown): ParseResult<CommandEnvelope> {
  const parsed = CommandEnvelope.safeParse(raw);
  return parsed.success ? { ok: true, value: parsed.data } : { ok: false, reason: 'invalid', issues: parsed.error.issues };
}
