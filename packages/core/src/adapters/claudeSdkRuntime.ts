import { spawn } from 'node:child_process';
import type { HookCallback, Options, SpawnedProcess, SpawnOptions } from '@anthropic-ai/claude-agent-sdk';
import type { ModelAuth } from '@theater/protocol';
import { query } from '@anthropic-ai/claude-agent-sdk';
import type { AgentRunParams, AgentRuntime, RuntimeEvent } from '../ports.js';
import { SdkEventMapper } from './sdkEventMapper.js';

/** A program that runs the Claude Code CLI, with variables added to its environment. */
export interface CliRuntime {
  command: string;
  env?: Record<string, string>;
}

export interface ClaudeSdkRuntimeConfig {
  auth: ModelAuth;
  /** App-private Claude Code config dir, so the user's own ~/.claude login and settings never leak in. */
  configDir: string;
  model?: string;
  /** Variables passed through from the host environment (PATH is always kept). */
  inheritEnv?: readonly string[];
  /**
   * Program that runs the Claude Code CLI instead of a `node` on PATH. An installed app passes its
   * own Electron binary with ELECTRON_RUN_AS_NODE=1, so users need no Node.js of their own.
   */
  cliRuntime?: CliRuntime;
  /** Claude Code CLI (cli.js) to run; defaults to the SDK's own. Packaged apps point it outside app.asar. */
  cliPath?: string;
}

/** Spawns the Claude Code CLI with `runtime.command` in place of the command the SDK chose. */
export function cliSpawner(runtime: CliRuntime): (options: SpawnOptions) => SpawnedProcess {
  return ({ args, cwd, env, signal }) =>
    spawn(runtime.command, args, { cwd, env: { ...env, ...runtime.env }, signal, stdio: ['pipe', 'pipe', 'inherit'] }) as unknown as SpawnedProcess;
}

/**
 * Claude Code tools a run never gets. The app has no UI to answer a question or approve a plan,
 * worktrees are the app's job (EnterWorktree would leave the run's own), and runs load no skills.
 */
export const HIDDEN_TOOLS: readonly string[] = ['AskUserQuestion', 'EnterPlanMode', 'ExitPlanMode', 'EnterWorktree', 'Skill'];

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
export class ClaudeSdkRuntime implements AgentRuntime {
  constructor(private readonly config: ClaudeSdkRuntimeConfig) {}

  async *run({ prompt, cwd, maxTurns, maxUsd, gate, signal }: AgentRunParams): AsyncIterable<RuntimeEvent> {
    const mapper = new SdkEventMapper();
    const controller = new AbortController();
    const onAbort = (): void => controller.abort();
    signal.addEventListener('abort', onAbort, { once: true });

    // PreToolUse fires for every tool, including read-only ones that canUseTool never sees.
    const preToolUse: HookCallback = async (input) => {
      if (input.hook_event_name !== 'PreToolUse') return {};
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

    const options: Options = {
      cwd,
      model: this.config.model,
      maxTurns,
      maxBudgetUsd: maxUsd,
      abortController: controller,
      env: buildRuntimeEnv(this.config, process.env),
      // Ignore user/project/local Claude settings: runs must not depend on the machine's personal config.
      settingSources: [],
      persistSession: false,
      systemPrompt: { type: 'preset', preset: 'claude_code' },
      tools: { type: 'preset', preset: 'claude_code' },
      disallowedTools: [...HIDDEN_TOOLS],
      permissionMode: 'default',
      hooks: { PreToolUse: [{ hooks: [preToolUse] }] },
      ...(this.config.cliRuntime ? { spawnClaudeCodeProcess: cliSpawner(this.config.cliRuntime) } : {}),
      ...(this.config.cliPath ? { pathToClaudeCodeExecutable: this.config.cliPath } : {}),
      // Reached only if Claude Code still asks after the hook; decide through the same gate.
      canUseTool: async (toolName, input, { agentID }) => {
        const decision = await gate({ agentId: mapper.agentForTask(agentID), tool: toolName, input });
        return decision === 'allow' ? { behavior: 'allow', updatedInput: input } : { behavior: 'deny', message: 'Denied by policy.' };
      },
    };

    try {
      for await (const message of query({ prompt, options })) {
        if (signal.aborted) return;
        yield* mapper.map(message);
      }
    } finally {
      signal.removeEventListener('abort', onAbort);
    }
  }
}
