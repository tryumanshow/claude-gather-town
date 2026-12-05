import { randomUUID } from 'node:crypto';
import { realpathSync } from 'node:fs';
import type { HookCallback, Options, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';
import type { ModelAuth, Question } from '@theater/protocol';
import { query } from '@anthropic-ai/claude-agent-sdk';
import type { AgentRunParams, AgentRuntime, RuntimeEvent } from '../ports.js';
import { SdkEventMapper } from './sdkEventMapper.js';
import { strategyOptions } from '../domain/strategy.js';

/** A program that runs the Claude Code CLI, with variables added to its environment. */
export interface ClaudeSdkRuntimeConfig {
  auth: ModelAuth;
  /** App-private Claude Code config dir, so the user's own ~/.claude login and settings never leak in. */
  configDir: string;
  model?: string;
  /** Variables passed through from the host environment (PATH is always kept). */
  inheritEnv?: readonly string[];
  /** Claude Code executable to run; defaults to the SDK's platform binary. Packaged apps point it outside app.asar. */
  cliPath?: string;
}

/**
 * The only Claude Code tools a run gets: the ones the app can show and gate. An allowlist, because
 * each Claude Code release adds session tools (cron, monitors, cross-session messages, worktree
 * switches) that make no sense inside a run. Native builds also leave out Grep and Glob unless
 * asked, which would push read runs to search through Bash. Names a build lacks are ignored.
 */
/** Tools that start or manage subagents; a single run works without them. */
const DELEGATION_TOOLS: ReadonlySet<string> = new Set(['Task', 'Agent', 'TaskOutput', 'TaskStop']);

export const RUN_TOOLS: readonly string[] = [
  'AskUserQuestion', 'Read', 'Glob', 'Grep', 'Edit', 'Write', 'NotebookEdit', 'Bash', 'WebFetch', 'WebSearch',
  'Task', 'Agent', 'TaskOutput', 'TaskStop', 'TodoWrite', 'TaskCreate', 'TaskUpdate', 'TaskList', 'TaskGet', 'ToolSearch',
];

/** Process environment for the Claude Code child: only what it needs, never the user's OAuth token. */
export function buildRuntimeEnv(config: ClaudeSdkRuntimeConfig, host: NodeJS.ProcessEnv): Record<string, string> {
  const env: Record<string, string> = { CLAUDE_CONFIG_DIR: config.configDir };
  for (const key of ['PATH', 'HOME', 'TMPDIR', 'LANG', ...(config.inheritEnv ?? [])]) {
    const value = host[key];
    if (value !== undefined) env[key] = value;
  }
  switch (config.auth.kind) {
    case 'api_key':
      env.ANTHROPIC_API_KEY = config.auth.apiKey;
      break;
    case 'bedrock':
      env.CLAUDE_CODE_USE_BEDROCK = '1';
      env.AWS_REGION = config.auth.region;
      for (const key of ['AWS_PROFILE', 'AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY', 'AWS_SESSION_TOKEN']) {
        const value = host[key];
        if (value !== undefined) env[key] = value;
      }
      break;
    case 'vertex':
      env.CLAUDE_CODE_USE_VERTEX = '1';
      env.ANTHROPIC_VERTEX_PROJECT_ID = config.auth.projectId;
      env.CLOUD_ML_REGION = config.auth.region;
      break;
  }
  return env;
}

/** AgentRuntime backed by the Claude Agent SDK. Every tool use, in the lead or a subagent, passes the gate. */
/**
 * The prompt, then each message the user sends during the run, as Claude Code user turns. Each gets
 * an id, kept in `unanswered` until a reply names it (`user_message_uuid`).
 */
async function* userTurns(prompt: string, messages: AsyncIterable<string> | undefined, unanswered: Set<string>): AsyncIterable<SDKUserMessage> {
  const turn = (text: string): SDKUserMessage => {
    const uuid = randomUUID();
    unanswered.add(uuid);
    return { type: 'user', message: { role: 'user', content: text }, parent_tool_use_id: null, session_id: '', uuid };
  };
  yield turn(prompt);
  if (!messages) return;
  for await (const text of messages) yield turn(text);
}

export class ClaudeSdkRuntime implements AgentRuntime {
  constructor(private readonly config: ClaudeSdkRuntimeConfig) {}

  async *run({ prompt, cwd, maxTurns, maxUsd, model, resume, messages, strategy, gate, ask, signal }: AgentRunParams): AsyncIterable<RuntimeEvent> {
    // Claude Code reports paths under the resolved cwd (on macOS /var is /private/var).
    const mapper = new SdkEventMapper([cwd, realpathSync(cwd)]);
    const controller = new AbortController();
    const onAbort = (): void => controller.abort();
    signal.addEventListener('abort', onAbort, { once: true });

    // PreToolUse fires for every tool, including read-only ones that canUseTool never sees.
    const preToolUse: HookCallback = async (input) => {
      if (input.hook_event_name !== 'PreToolUse') return {};
      // The lead's question goes to the user; their answer fills the tool's input.
      if (input.tool_name === 'AskUserQuestion') {
        const toolInput = (input.tool_input ?? {}) as { questions?: Question[] };
        const answers = ask && toolInput.questions ? await ask({ agentId: mapper.agentForTask(input.agent_id), questions: toolInput.questions }) : null;
        return {
          hookSpecificOutput: answers && Object.keys(answers).length > 0
            ? { hookEventName: 'PreToolUse', permissionDecision: 'allow', updatedInput: { ...toolInput, answers } }
            : { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: 'The user did not answer. Carry on with your best judgement.' },
        };
      }
      const decision = await gate({
        agentId: mapper.agentForTask(input.agent_id),
        tool: input.tool_name,
        input: (input.tool_input ?? {}) as Record<string, unknown>,
      });
      return {
        hookSpecificOutput: {
          hookEventName: 'PreToolUse',
          permissionDecision: decision,
          permissionDecisionReason: decision === 'deny' ? 'Denied by Claude Gather Town permission policy.' : 'Allowed by policy.',
        },
      };
    };

    const split = strategyOptions(strategy);
    const options: Options = {
      cwd,
      model: model ?? this.config.model,
      maxTurns,
      maxBudgetUsd: maxUsd,
      abortController: controller,
      env: buildRuntimeEnv(this.config, process.env),
      // Ignore user/project/local Claude settings: runs must not depend on the machine's personal config.
      settingSources: [],
      // Saved in the app's private config dir, so a later run can resume the conversation.
      persistSession: true,
      ...(resume ? { resume } : {}),
      systemPrompt: { type: 'preset', preset: 'claude_code', ...(split.instruction ? { append: split.instruction } : {}) },
      tools: split.delegate ? [...RUN_TOOLS] : RUN_TOOLS.filter((tool) => !DELEGATION_TOOLS.has(tool)),
      agents: split.agents,
      permissionMode: 'default',
      hooks: { PreToolUse: [{ hooks: [preToolUse] }] },
      ...(this.config.cliPath ? { pathToClaudeCodeExecutable: this.config.cliPath } : {}),
      // Reached only if Claude Code still asks after the hook; decide through the same gate.
      canUseTool: async (toolName, input, { agentID }) => {
        const decision = await gate({ agentId: mapper.agentForTask(agentID), tool: toolName, input });
        return decision === 'allow' ? { behavior: 'allow', updatedInput: input } : { behavior: 'deny', message: 'Denied by policy.' };
      },
    };

    try {
      // A result ends the run only once every message the user sent has had its reply: a message
      // sent during a turn may be folded into it or start another turn of its own.
      const unanswered = new Set<string>();
      for await (const message of query({ prompt: userTurns(prompt, messages, unanswered), options })) {
        if (signal.aborted) return;
        const answers = (message as { user_message_uuid?: string }).user_message_uuid;
        if (message.type === 'assistant' && message.parent_tool_use_id === null && answers) unanswered.delete(answers);
        for (const event of mapper.map(message)) {
          if (event.kind === 'finished' && unanswered.size > 0) continue;
          yield event;
          if (event.kind === 'finished') return;
        }
      }
    } finally {
      signal.removeEventListener('abort', onAbort);
    }
  }
}
