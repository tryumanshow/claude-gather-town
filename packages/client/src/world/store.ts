import type { CommandResult, EventEnvelope, GatherApi } from '@theater/protocol';
import type { WorldState } from './worldState.ts';
import { EMPTY_WORLD, reduce } from './worldState.ts';

/** How many past runs are loaded at start-up. */
export const HISTORY_RUNS = 20;

type Command = Record<string, unknown> & { kind: string };

/**
 * Holds the renderer's WorldState and keeps it equal to the core's event log:
 * live events are applied as they come, and a gap in a run's seq triggers a resync from the core.
 */
export class WorldStore {
  private state: WorldState = EMPTY_WORLD;
  private readonly listeners = new Set<(state: WorldState) => void>();
  private readonly syncing = new Set<string>();

  constructor(private readonly api: GatherApi) {}

  get current(): WorldState {
    return this.state;
  }

  subscribe(listener: (state: WorldState) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  command(command: Command): Promise<CommandResult> {
    return this.api.command({ commandId: crypto.randomUUID(), command });
  }

  /** Every recorded event of one run, from the core's log (for viewing and replaying past runs). */
  async events(runId: string): Promise<EventEnvelope[]> {
    const result = await this.command({ kind: 'sync_events', runId, afterSeq: 0 });
    return result.ok ? (result.events ?? []) : [];
  }

  /** Subscribes first, then loads history, so nothing that happens in between is lost. */
  async start(): Promise<() => void> {
    const unsubscribe = this.api.onEvent((envelope) => this.receive(envelope));
    const listed = await this.command({ kind: 'list_runs' });
    if (listed.ok) await Promise.all((listed.runIds ?? []).slice(-HISTORY_RUNS).map((runId) => this.sync(runId)));
    return unsubscribe;
  }

  private receive(envelope: EventEnvelope): void {
    const last = this.state.lastSeq[envelope.runId] ?? 0;
    if (envelope.seq > last + 1) {
      void this.sync(envelope.runId);
      return;
    }
    this.apply([envelope]);
  }

  private async sync(runId: string): Promise<void> {
    if (this.syncing.has(runId)) return;
    this.syncing.add(runId);
    try {
      const result = await this.command({ kind: 'sync_events', runId, afterSeq: this.state.lastSeq[runId] ?? 0 });
      if (result.ok && result.events) this.apply(result.events);
    } finally {
      this.syncing.delete(runId);
    }
  }

  private apply(envelopes: readonly EventEnvelope[]): void {
    const before = this.state;
    for (const envelope of envelopes) this.state = reduce(this.state, envelope);
    if (this.state !== before) for (const listener of this.listeners) listener(this.state);
  }
}
