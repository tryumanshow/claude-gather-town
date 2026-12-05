import type { Command, CommandEnvelope, CommandResult } from '@theater/protocol';
import { parseCommandEnvelope } from '@theater/protocol';
import type { RunService } from './runService.js';

/** How many recent commandIds are remembered for de-duplication. */
const DEDUP_WINDOW = 512;

/**
 * Entry point for everything the renderer asks of the core. Validates the envelope at runtime
 * and applies each commandId at most once: a retried command gets the first result back.
 */
export class CommandHandler {
  private readonly seen = new Map<string, Promise<CommandResult>>();

  constructor(private readonly runs: RunService) {}

  handle(raw: unknown): Promise<CommandResult> {
    const parsed = parseCommandEnvelope(raw);
    if (!parsed.ok) {
      const detail = parsed.reason === 'invalid' ? parsed.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') : parsed.reason;
      return Promise.resolve({ ok: false, error: `Invalid command: ${detail}` });
    }
    return this.handleEnvelope(parsed.value);
  }

  private handleEnvelope({ commandId, command }: CommandEnvelope): Promise<CommandResult> {
    const previous = this.seen.get(commandId);
    if (previous) return previous;

    const result = this.dispatch(command).catch((err: unknown): CommandResult => ({
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    }));
    this.seen.set(commandId, result);
    if (this.seen.size > DEDUP_WINDOW) {
      const oldest = this.seen.keys().next().value;
      if (oldest !== undefined) this.seen.delete(oldest);
    }
    return result;
  }

  private async dispatch(command: Command): Promise<CommandResult> {
    switch (command.kind) {
      case 'start_run': {
        const { runId } = await this.runs.start(command);
        return { ok: true, runId };
      }
      case 'send_message':
        return this.runs.message(command.runId, command.text)
          ? { ok: true, runId: command.runId }
          : { ok: false, error: `Run ${command.runId} is not running.` };
      case 'cancel_run':
        return this.runs.cancel(command.runId)
          ? { ok: true, runId: command.runId }
          : { ok: false, error: `Run ${command.runId} is not active.` };
      case 'answer_question':
        return this.runs.answerQuestion(command.requestId, command.answers)
          ? { ok: true }
          : { ok: false, error: `No open question ${command.requestId}.` };
      case 'answer_permission':
        return this.runs.answerPermission(command.requestId, command.decision)
          ? { ok: true }
          : { ok: false, error: `No open permission request ${command.requestId}.` };
      case 'sync_events':
        return { ok: true, runId: command.runId, events: this.runs.events(command.runId, command.afterSeq) };
      case 'list_runs':
        return { ok: true, runIds: this.runs.runIds() };
      case 'merge_run':
        await this.runs.resolveWorkspace(command.runId, command.action);
        return { ok: true, runId: command.runId };
    }
  }
}
