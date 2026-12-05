import type { Strategy } from '@theater/protocol';
import { TEAM } from '@theater/protocol';

/** A teammate as Claude Code sees it: when to call on them, and who they are. */
export interface TeammateDefinition {
  description: string;
  prompt: string;
}

/** What a run's strategy means for Claude Code: may the lead delegate, to whom, and what it is told. */
export interface StrategyOptions {
  delegate: boolean;
  agents: Record<string, TeammateDefinition>;
  /** Appended to the lead's system prompt. */
  instruction?: string;
}

function teammates(ids: readonly string[]): Record<string, TeammateDefinition> {
  const agents: Record<string, TeammateDefinition> = {};
  for (const member of TEAM) {
    if (!ids.includes(member.id)) continue;
    agents[member.id] = {
      description: `${member.name}, ${member.role}: ${member.focus}.`,
      prompt: `You are ${member.name}, the team's ${member.role}. You are strong at ${member.focus}. Do the part of the task the lead gives you, stay within it, and report back briefly what you did and found.`,
    };
  }
  return agents;
}

const EVERYONE = TEAM.map((m) => m.id);

export function strategyOptions(strategy: Strategy | undefined): StrategyOptions {
  switch (strategy?.kind) {
    case undefined:
      return { delegate: true, agents: teammates(EVERYONE) };
    case 'single':
      return { delegate: false, agents: {}, instruction: 'Do this task yourself, without starting subagents.' };
    case 'subagents':
      return {
        delegate: true,
        agents: teammates(EVERYONE),
        instruction: `Split this task into independent parts and hand them to up to ${strategy.count} subagents with the Agent tool, starting independent ones in parallel. Then combine their results.`,
      };
    case 'team': {
      const ids = strategy.members ?? EVERYONE;
      const names = TEAM.filter((m) => ids.includes(m.id)).map((m) => `${m.name} (${m.role})`).join(', ');
      const size = strategy.size ?? ids.length;
      return {
        delegate: true,
        agents: teammates(ids),
        instruction: `Lead this as a team: hand parts of the task to up to ${size} of your teammates, ${names}, with the Agent tool (use their name as the subagent type), then review and combine their work.`,
      };
    }
  }
}
