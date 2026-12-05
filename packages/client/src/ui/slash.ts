import type { Strategy } from '@theater/protocol';
import { TEAM } from '@theater/protocol';

/** A prompt as typed, read for a leading /single, /subagent or /team command. */
export type ParsedPrompt = { prompt: string; strategy?: Strategy } | { error: string };

const COMMANDS = ['single', 'subagent', 'team'] as const;
const DEFAULT_PARALLEL = 3;

/** The teammate a word names: by id, by name, or by a word of their role ("frontend", "qa"). */
function teammate(word: string): string | null {
  const w = word.toLowerCase();
  const byId = TEAM.find((m) => m.id === w || m.name.toLowerCase() === w);
  if (byId) return byId.id;
  const byRole = TEAM.find((m) => m.role.toLowerCase().split(/[\s/-]+/).includes(w));
  return byRole?.id ?? null;
}

/** Takes `--flag value` pairs off the front of `words`. */
function takeFlags(words: string[]): Map<string, string> {
  const flags = new Map<string, string>();
  while (words[0]?.startsWith('--') && words.length >= 2) {
    const flag = words.shift()!.slice(2);
    flags.set(flag, words.shift()!);
  }
  return flags;
}

export function parseSlash(text: string): ParsedPrompt {
  const trimmed = text.trim();
  if (!trimmed.startsWith('/')) return { prompt: trimmed };
  const words = trimmed.slice(1).split(/\s+/);
  const command = words.shift()!;
  if (!(COMMANDS as readonly string[]).includes(command)) {
    return { error: `Unknown command /${command}. Try /single, /subagent or /team.` };
  }
  const flags = takeFlags(words);
  const prompt = words.join(' ');
  if (!prompt) return { error: `Add what to do after /${command}.` };

  switch (command) {
    case 'single':
      return { prompt, strategy: { kind: 'single' } };
    case 'subagent': {
      const count = flags.has('parallel') ? Number(flags.get('parallel')) : DEFAULT_PARALLEL;
      if (!Number.isInteger(count) || count < 1 || count > 8) return { error: '--parallel takes 1 to 8.' };
      return { prompt, strategy: { kind: 'subagents', count } };
    }
    default: {
      const strategy: Strategy & { kind: 'team' } = { kind: 'team' };
      if (flags.has('size')) {
        const size = Number(flags.get('size'));
        if (!Number.isInteger(size) || size < 1 || size > TEAM.length) return { error: `--size takes 1 to ${TEAM.length}.` };
        strategy.size = size;
      }
      if (flags.has('roles')) {
        const members: string[] = [];
        for (const word of flags.get('roles')!.split(',').filter(Boolean)) {
          const id = teammate(word);
          if (!id) return { error: `No teammate matches "${word}".` };
          if (!members.includes(id)) members.push(id);
        }
        strategy.members = members;
      }
      return { prompt, strategy };
    }
  }
}
