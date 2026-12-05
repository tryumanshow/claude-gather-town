import type { WorldState } from '../world/worldState.ts';
import { focusRun } from '../world/worldState.ts';

/** Pure rules behind the app's controls, kept out of components so they can be tested. */

/** Past prompts, oldest first; a prompt repeated back to back is listed once. */
export function promptHistory(state: WorldState): string[] {
  const prompts: string[] = [];
  for (const runId of state.runOrder) {
    const prompt = state.runs[runId]?.prompt;
    if (prompt && prompts.at(-1) !== prompt) prompts.push(prompt);
  }
  return prompts;
}

/**
 * The history entry to show after ↑ (older) or ↓ (newer). `null` is the user's own draft: ↑ from
 * the draft goes to the newest prompt, ↓ past the newest returns to the draft.
 */
export function historyStep(history: readonly string[], index: number | null, direction: 'older' | 'newer'): number | null {
  if (history.length === 0) return null;
  if (direction === 'older') return index === null ? history.length - 1 : Math.max(0, index - 1);
  if (index === null || index >= history.length - 1) return null;
  return index + 1;
}

/** Whether a scrolled log is at (or within a few lines of) its end, so new lines should scroll it. */
export function followsBottom({ scrollTop, clientHeight, scrollHeight }: { scrollTop: number; clientHeight: number; scrollHeight: number }): boolean {
  return scrollHeight - (scrollTop + clientHeight) <= 40;
}

/** Whether keyboard focus is in a text field, where single-key shortcuts and walking must not fire. */
export function isTyping(): boolean {
  return document.activeElement instanceof HTMLInputElement || document.activeElement instanceof HTMLTextAreaElement;
}

const APP_NAME = 'Claude Gather Town';

/** Window title: the focused run's status, with the number of working agents while it runs. */
export function windowTitle(state: WorldState): string {
  const run = focusRun(state);
  if (!run) return APP_NAME;
  if (run.status !== 'running') return `${run.status} · ${APP_NAME}`;
  const working = Object.values(state.agents).filter((a) => a.runId === run.runId && a.status === 'active').length;
  return `(${working}) running · ${APP_NAME}`;
}

/** The run a new prompt in `workspace` continues: the newest one there that saved its conversation. */
export function continuation(state: WorldState, workspace: string): string | null {
  for (let i = state.runOrder.length - 1; i >= 0; i--) {
    const run = state.runs[state.runOrder[i]!];
    if (run?.workspacePath === workspace && run.sessionSaved) return run.runId;
  }
  return null;
}

/** The newest file a tool of the focused run touched, with the seq of that call. */
export function latestTouchedFile(state: WorldState): { path: string; seq: number } | null {
  const run = focusRun(state);
  if (!run) return null;
  let latest: { path: string; seq: number } | null = null;
  for (const agent of Object.values(state.agents)) {
    const tool = agent.lastTool;
    if (agent.runId === run.runId && tool?.filePath && (!latest || tool.seq > latest.seq)) latest = { path: tool.filePath, seq: tool.seq };
  }
  return latest;
}

/** The folder the file viewer shows: the focused write run's worktree when it is of this workspace, else the workspace. */
export function viewerRoot(state: WorldState, workspace: string | null): string | null {
  const run = focusRun(state);
  if (run && run.mode === 'write' && run.workspacePath === workspace) return run.cwd;
  return workspace;
}

/** The last part of a folder or file path, either separator. */
export function folderName(path: string): string {
  return path.split(/[\\/]/).pop() || path;
}

export const DEFAULT_SPLIT = 0.6;

/** The map's share of the window width, kept between 25% and 85%. */
export function clampSplit(ratio: number): number {
  if (!Number.isFinite(ratio)) return DEFAULT_SPLIT;
  return Math.min(0.85, Math.max(0.25, ratio));
}
