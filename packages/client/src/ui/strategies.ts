import type { RunMode, Strategy } from '@theater/protocol';

/** The work picker's choices: who does the work, from the lead alone to the whole team. */
export const STRATEGY_CHOICES: ReadonlyArray<{ id: string; label: string; strategy?: Strategy }> = [
  { id: 'auto', label: 'Lead decides' },
  { id: 'single', label: 'Single', strategy: { kind: 'single' } },
  { id: 'sub2', label: 'Subagents ×2', strategy: { kind: 'subagents', count: 2 } },
  { id: 'sub3', label: 'Subagents ×3', strategy: { kind: 'subagents', count: 3 } },
  { id: 'sub5', label: 'Subagents ×5', strategy: { kind: 'subagents', count: 5 } },
  { id: 'team', label: 'Team', strategy: { kind: 'team' } },
];

/** One-click starts for common work: they pick the mode and the split, and begin the prompt. */
export const QUICK_ACTIONS: ReadonlyArray<{ label: string; mode: RunMode; choice: string; strategy?: Strategy; prefix: string }> = [
  { label: '👥 Team Feature', mode: 'write', choice: 'team', strategy: { kind: 'team' }, prefix: 'Build this feature as a team: ' },
  { label: '🐞 Debug', mode: 'write', choice: 'sub2', strategy: { kind: 'subagents', count: 2 }, prefix: 'Find and fix the cause of this bug: ' },
  { label: '🧭 Explore', mode: 'read', choice: 'sub3', strategy: { kind: 'subagents', count: 3 }, prefix: 'Explore the codebase and explain: ' },
  { label: '🔎 Code Review', mode: 'read', choice: 'team', strategy: { kind: 'team', members: ['riley', 'dana', 'minjun'] }, prefix: 'Review the current changes for bugs, security and design: ' },
  { label: '🧹 Refactor', mode: 'write', choice: 'single', strategy: { kind: 'single' }, prefix: 'Refactor this, keeping behaviour the same: ' },
];

/** How a run's strategy reads in the log and the run bar. */
export function strategyLabel(strategy: Strategy | undefined): string | null {
  switch (strategy?.kind) {
    case undefined: return null;
    case 'single': return 'single';
    case 'subagents': return `subagents ×${strategy.count}`;
    case 'team': return strategy.members ? `team of ${strategy.members.join(', ')}` : 'team';
  }
}
