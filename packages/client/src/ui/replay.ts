import type { EventEnvelope } from '@theater/protocol';
import type { RunStatus, WorldState } from '../world/worldState.ts';

/** Replay speeds the picker offers (the original app's speed buttons). */
export const REPLAY_SPEEDS = [0.5, 1, 2, 3] as const;

/** The longest pause a replay keeps between two events, before speed; long waits are shortened to this. */
export const MAX_GAP_MS = 2000;

/**
 * Milliseconds to wait before showing event `index` (0-based) of a run, at `speed`; null past the
 * last one. The first event shows at once.
 */
export function nextDelay(events: readonly EventEnvelope[], index: number, speed: number): number | null {
  if (index >= events.length) return null;
  if (index === 0) return 0;
  const gap = Date.parse(events[index]!.at) - Date.parse(events[index - 1]!.at);
  return Math.round(Math.min(Math.max(gap, 0), MAX_GAP_MS) / speed);
}

/** A past run in the picker. */
export interface RunChoice {
  runId: string;
  label: string;
  status: RunStatus;
  startedAt: string;
}

/** Past runs to pick from, newest first. */
export function runChoices(state: WorldState): RunChoice[] {
  return [...state.runOrder].reverse().flatMap((runId) => {
    const run = state.runs[runId];
    return run ? [{ runId, label: run.prompt, status: run.status, startedAt: run.startedAt }] : [];
  });
}
