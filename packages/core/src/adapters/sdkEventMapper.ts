import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { summarizeTool, toolPath } from '../domain/toolSummary.js';
import type { RuntimeEvent } from '../ports.js';
import { RuntimeLimitError } from '../ports.js';

export const LEAD_AGENT_ID = 'lead';

const PREVIEW_LIMIT = 500;
/** Tools that delegate to a subagent rather than act directly. */
const DELEGATION_TOOLS: ReadonlySet<string> = new Set(['Agent', 'Task']);

interface ContentBlock {
  type: string;
  text?: string;
  id?: string;
  name?: string;
  input?: Record<string, unknown>;
  tool_use_id?: string;
  is_error?: boolean;
  content?: unknown;
}

function clip(text: string): string {
  return text.length > PREVIEW_LIMIT ? `${text.slice(0, PREVIEW_LIMIT)}…` : text;
}

function resultText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) return content.map((c: { text?: string }) => c.text ?? '').join('\n');
  return '';
}

const BOARD_STATUSES = ['pending', 'in_progress', 'completed', 'deleted'] as const;

/**
 * Translates Claude Agent SDK messages into runtime events. SDK types stop here:
 * nothing outside this adapter sees an SDKMessage.
 *
 * A subagent is identified by the tool_use id of the Agent call that spawned it; messages
 * from inside it carry that id as `parent_tool_use_id`.
 */
export class SdkEventMapper {
  /** `roots`: the run's workspace, under each name it goes by; summaries show paths relative to it. */
  constructor(private readonly roots: readonly string[] = []) {}

  /** SDK task_id → spawning tool_use id, so hook calls from a subagent resolve to the right agent. */
  private readonly taskToAgent = new Map<string, string>();
  /** Delegation calls seen, and the subagents already reported finished, so each ends exactly once. */
  private readonly spawned = new Set<string>();
  private readonly finished = new Set<string>();
  /** Task-list calls awaiting their result, by tool_use id. */
  private readonly boardCalls = new Map<string, { tool: 'TaskCreate' | 'TaskUpdate'; agentId: string; input: Record<string, unknown> }>();
  /** Subagents whose task started; they end with the task's notification. */
  private readonly tasks = new Set<string>();

  agentForTask(taskId: string | undefined): string {
    return (taskId && this.taskToAgent.get(taskId)) || LEAD_AGENT_ID;
  }

  map(message: SDKMessage): RuntimeEvent[] {
    switch (message.type) {
      case 'assistant':
        return this.mapBlocks(message.parent_tool_use_id, message.message.content as ContentBlock[], 'assistant');
      case 'user':
        return Array.isArray(message.message.content)
          ? this.mapBlocks(message.parent_tool_use_id, message.message.content as ContentBlock[], 'user')
          : [];
      case 'system':
        return this.mapSystem(message);
      case 'result':
        return this.mapResult(message);
      default:
        return [];
    }
  }

  private mapBlocks(parentToolUseId: string | null, blocks: ContentBlock[], role: 'assistant' | 'user'): RuntimeEvent[] {
    const agentId = parentToolUseId ?? LEAD_AGENT_ID;
    const events: RuntimeEvent[] = [];
    for (const block of blocks) {
      if (role === 'assistant' && block.type === 'text' && block.text?.trim()) {
        events.push({ kind: 'agent_message', agentId, text: block.text.trim() });
      } else if (role === 'assistant' && block.type === 'tool_use' && block.id && block.name) {
        const input = block.input ?? {};
        if (DELEGATION_TOOLS.has(block.name)) {
          const personaId = typeof input.subagent_type === 'string' ? input.subagent_type : undefined;
          const description = typeof input.description === 'string' ? input.description : 'subtask';
          this.spawned.add(block.id);
          events.push({ kind: 'subagent_spawned', agentId: block.id, parentAgentId: agentId, personaId, description });
        } else {
          if (block.name === 'TaskCreate' || block.name === 'TaskUpdate') this.boardCalls.set(block.id, { tool: block.name, agentId, input });
          const filePath = toolPath(input);
          events.push({
            kind: 'tool_used',
            agentId,
            toolUseId: block.id,
            tool: block.name,
            summary: summarizeTool(block.name, input, this.roots),
            ...(filePath ? { filePath } : {}),
          });
        }
      } else if (role === 'user' && block.type === 'tool_result' && block.tool_use_id) {
        if (block.is_error !== true) events.push(...this.boardEvent(block.tool_use_id, resultText(block.content)));
        // A subagent call's successful result is Claude Code's hand-back text, not news: the completion says it.
        const handBack = this.spawned.has(block.tool_use_id) && block.is_error !== true;
        if (!handBack) events.push({
          kind: 'tool_result',
          agentId,
          toolUseId: block.tool_use_id,
          isError: block.is_error === true,
          preview: clip(resultText(block.content).trim()),
        });
        // The delegation call returned. An error means it never started (invalid input, denied). Once
        // its task started, only the task's own notification ends it: a background subagent's call
        // returns at once while it keeps working.
        if (this.spawned.has(block.tool_use_id)) {
          if (block.is_error === true) events.push(...this.finish(block.tool_use_id, 'failed'));
          else if (!this.tasks.has(block.tool_use_id)) events.push(...this.finish(block.tool_use_id, 'completed'));
        }
      }
    }
    return events;
  }

  private mapSystem(message: SDKMessage & { type: 'system' }): RuntimeEvent[] {
    const m = message as { subtype?: string; task_id?: string; tool_use_id?: string; status?: string; session_id?: string };
    if (m.subtype === 'init' && m.session_id) return [{ kind: 'session_opened', sessionId: m.session_id }];
    if (m.subtype === 'task_started' && m.task_id && m.tool_use_id) {
      this.taskToAgent.set(m.task_id, m.tool_use_id);
      this.tasks.add(m.tool_use_id);
    }
    if (m.subtype === 'task_notification' && m.tool_use_id) {
      const status = m.status === 'completed' || m.status === 'failed' || m.status === 'stopped' ? m.status : 'failed';
      return this.finish(m.tool_use_id, status);
    }
    return [];
  }

  /** A task-list call that succeeded, as a board change. TaskCreate's id comes from its result ("Task #3 created"). */
  private boardEvent(toolUseId: string, result: string): RuntimeEvent[] {
    const call = this.boardCalls.get(toolUseId);
    if (!call) return [];
    this.boardCalls.delete(toolUseId);
    const subject = typeof call.input.subject === 'string' ? call.input.subject : undefined;
    if (call.tool === 'TaskCreate') {
      const taskId = /#(\S+)/.exec(result)?.[1];
      return taskId ? [{ kind: 'board_task', agentId: call.agentId, taskId, ...(subject ? { subject } : {}), status: 'pending' }] : [];
    }
    const taskId = call.input.taskId;
    const status = BOARD_STATUSES.find((s) => s === call.input.status);
    if (typeof taskId !== 'string') return [];
    return [{ kind: 'board_task', agentId: call.agentId, taskId, ...(subject ? { subject } : {}), ...(status ? { status } : {}) }];
  }

  private finish(agentId: string, status: 'completed' | 'failed' | 'stopped'): RuntimeEvent[] {
    if (this.finished.has(agentId)) return [];
    this.finished.add(agentId);
    return [{ kind: 'subagent_completed', agentId, status }];
  }

  private mapResult(message: SDKMessage & { type: 'result' }): RuntimeEvent[] {
    const usage: RuntimeEvent = { kind: 'usage_updated', turns: message.num_turns, costUsd: message.total_cost_usd };
    if (message.subtype === 'success') {
      // An API error (unknown model, bad request) comes back as subtype 'success' with is_error set.
      if (message.is_error) throw new Error(message.result.trim() || 'The agent stopped with an API error.');
      // More turns follow when messages sent during the run are queued, or when a subagent is still
      // at work in the background (its notification starts the next turn): this is not the end yet.
      const moreTurns = (message.queued_turn_count ?? 0) > 0 || [...this.spawned].some((id) => !this.finished.has(id));
      if (moreTurns) return [usage];
      return [usage, { kind: 'finished', summary: message.result.trim() }];
    }
    if (message.subtype === 'error_max_turns' || message.subtype === 'error_max_budget_usd') {
      throw new RuntimeLimitError(`The agent hit its ${message.subtype === 'error_max_turns' ? 'turn' : 'cost'} limit.`);
    }
    throw new Error(`The agent stopped with ${message.subtype}: ${message.errors.join('; ') || 'no details'}`);
  }
}
