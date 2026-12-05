import type { RunMode } from '@theater/protocol';
import { FILE_READ_TOOLS, FILE_WRITE_TOOLS, toolCommand, toolPath } from './toolSummary.js';

export type PolicyVerdict = 'allow' | 'ask' | 'deny';

/** A rule matches when every condition it sets holds. Rules are checked in order; the first match decides. */
export interface PolicyRule {
  id: string;
  /** Tool names this rule covers, or '*' for every tool. */
  tools: readonly string[] | '*';
  /** Only for runs in these modes. */
  modes?: readonly RunMode[];
  /** Only when the tool's path is inside / outside the run's working directory. A tool without a path never matches. */
  pathScope?: 'inside' | 'outside';
  /** Only when the Bash command matches this regular expression (source). */
  commandMatches?: string;
  verdict: PolicyVerdict;
}

export interface ToolRequest {
  tool: string;
  input: Record<string, unknown>;
}

export interface PolicyContext {
  mode: RunMode;
  /** True when the path resolves inside the run's working directory (symlinks included). */
  isInside: (path: string) => boolean;
}

export interface PolicyDecision {
  verdict: PolicyVerdict;
  ruleId: string;
}

const WRITES = [...FILE_WRITE_TOOLS];
const READS = [...FILE_READ_TOOLS];

/** Destructive or remote-code shell patterns refused outright. */
const DANGEROUS_BASH = [
  String.raw`\brm\s+-[a-zA-Z]*[rR][a-zA-Z]*\b`,
  String.raw`\bgit\s+push\b.*\s(-f|--force)\b`,
  String.raw`\bgit\s+(reset\s+--hard|clean\s+-[a-zA-Z]*f)`,
  String.raw`\b(curl|wget)\b[^|]*\|\s*(sudo\s+)?(ba|z)?sh\b`,
  String.raw`\bsudo\b`,
].join('|');

export const DEFAULT_POLICY: readonly PolicyRule[] = [
  { id: 'read-run-no-mutation', tools: [...WRITES, 'Bash'], modes: ['read'], verdict: 'deny' },
  { id: 'bash-dangerous', tools: ['Bash'], commandMatches: DANGEROUS_BASH, verdict: 'deny' },
  { id: 'write-outside-workspace', tools: WRITES, pathScope: 'outside', verdict: 'deny' },
  { id: 'write-inside-workspace', tools: WRITES, pathScope: 'inside', verdict: 'allow' },
  { id: 'read-outside-workspace', tools: READS, pathScope: 'outside', verdict: 'ask' },
  { id: 'read', tools: READS, verdict: 'allow' },
  { id: 'bash', tools: ['Bash'], verdict: 'ask' },
  { id: 'network', tools: ['WebFetch', 'WebSearch'], verdict: 'ask' },
  // Starting or managing a subagent changes nothing itself; each tool the subagent uses passes this policy.
  { id: 'delegate', tools: ['Agent', 'Task', 'TaskOutput', 'TaskStop'], verdict: 'allow' },
  // Bookkeeping inside the agent: its plan, and loading the schema of a tool it is about to call.
  { id: 'bookkeeping', tools: ['TodoWrite', 'TaskCreate', 'TaskUpdate', 'TaskList', 'TaskGet', 'ToolSearch'], verdict: 'allow' },
  { id: 'default', tools: '*', verdict: 'ask' },
];

function ruleMatches(rule: PolicyRule, req: ToolRequest, ctx: PolicyContext): boolean {
  if (rule.tools !== '*' && !rule.tools.includes(req.tool)) return false;
  if (rule.modes && !rule.modes.includes(ctx.mode)) return false;
  if (rule.pathScope) {
    const path = toolPath(req.input);
    if (path === undefined) return false;
    if (ctx.isInside(path) !== (rule.pathScope === 'inside')) return false;
  }
  if (rule.commandMatches) {
    const command = toolCommand(req.input);
    if (command === undefined || !new RegExp(rule.commandMatches).test(command)) return false;
  }
  return true;
}

/** First matching rule decides. A policy with no catch-all falls back to `ask`. */
export function evaluatePolicy(rules: readonly PolicyRule[], req: ToolRequest, ctx: PolicyContext): PolicyDecision {
  const rule = rules.find((r) => ruleMatches(r, req, ctx));
  return rule ? { verdict: rule.verdict, ruleId: rule.id } : { verdict: 'ask', ruleId: 'implicit-default' };
}
