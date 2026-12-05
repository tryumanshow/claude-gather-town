import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { describe, expect, it } from 'vitest';
import { buildRuntimeEnv } from '../adapters/claudeSdkRuntime.js';
import { SdkEventMapper } from '../adapters/sdkEventMapper.js';
import { RuntimeLimitError } from '../ports.js';

const msg = (m: Record<string, unknown>): SDKMessage => m as unknown as SDKMessage;
const assistant = (content: unknown[], parent: string | null = null) =>
  msg({ type: 'assistant', parent_tool_use_id: parent, message: { content } });
const result = (fields: Record<string, unknown>) =>
  msg({ type: 'result', num_turns: 3, total_cost_usd: 0.12, errors: [], ...fields });

describe('SdkEventMapper', () => {
  it('maps lead text and tool calls, with the file path of file tools', () => {
    const events = new SdkEventMapper().map(assistant([
      { type: 'text', text: '  Reading the config.  ' },
      { type: 'tool_use', id: 'tu1', name: 'Read', input: { file_path: 'src/config.ts' } },
      { type: 'tool_use', id: 'tu2', name: 'Bash', input: { command: 'npm test' } },
    ]));
    expect(events).toEqual([
      { kind: 'agent_message', agentId: 'lead', text: 'Reading the config.' },
      { kind: 'tool_used', agentId: 'lead', toolUseId: 'tu1', tool: 'Read', summary: 'Read: src/config.ts', filePath: 'src/config.ts' },
      { kind: 'tool_used', agentId: 'lead', toolUseId: 'tu2', tool: 'Bash', summary: 'Bash: npm test' },
    ]);
  });

  it('turns an Agent call into a subagent and attributes its messages to it', () => {
    const mapper = new SdkEventMapper();
    expect(mapper.map(assistant([
      { type: 'tool_use', id: 'agent-1', name: 'Agent', input: { subagent_type: 'jordan', description: 'Write the API' } },
    ]))).toEqual([
      { kind: 'subagent_spawned', agentId: 'agent-1', parentAgentId: 'lead', personaId: 'jordan', description: 'Write the API' },
    ]);
    expect(mapper.map(assistant([{ type: 'text', text: 'on it' }], 'agent-1'))).toEqual([
      { kind: 'agent_message', agentId: 'agent-1', text: 'on it' },
    ]);
  });

  it('ends a subagent once: when its call returns, or fails before it starts', () => {
    const mapper = new SdkEventMapper();
    const toolResult = (id: string, isError: boolean) =>
      msg({ type: 'user', parent_tool_use_id: null, message: { content: [{ type: 'tool_result', tool_use_id: id, is_error: isError, content: 'r' }] } });
    mapper.map(assistant([
      { type: 'tool_use', id: 'bad', name: 'Agent', input: { prompt: 'x' } },
      { type: 'tool_use', id: 'good', name: 'Agent', input: { description: 'd', prompt: 'x' } },
    ]));
    expect(mapper.map(toolResult('bad', true))).toContainEqual({ kind: 'subagent_completed', agentId: 'bad', status: 'failed' });
    expect(mapper.map(msg({ type: 'system', subtype: 'task_notification', tool_use_id: 'good', status: 'completed' }))).toEqual([
      { kind: 'subagent_completed', agentId: 'good', status: 'completed' },
    ]);
    expect(mapper.map(toolResult('good', false)).filter((e) => e.kind === 'subagent_completed')).toEqual([]);
    expect(mapper.map(toolResult('read-1', true)).filter((e) => e.kind === 'subagent_completed')).toEqual([]);
  });

  it('keeps a background subagent working until its task ends, and the run open until then', () => {
    const mapper = new SdkEventMapper();
    const toolResult = (id: string) =>
      msg({ type: 'user', parent_tool_use_id: null, message: { content: [{ type: 'tool_result', tool_use_id: id, is_error: false, content: 'Running in the background.' }] } });
    mapper.map(assistant([{ type: 'tool_use', id: 'bg', name: 'Agent', input: { description: 'd', prompt: 'x', run_in_background: true } }]));
    mapper.map(msg({ type: 'system', subtype: 'task_started', task_id: 'task-1', tool_use_id: 'bg', description: 'd' }));
    // The call returns at once, but the subagent is still at work.
    expect(mapper.map(toolResult('bg')).filter((e) => e.kind === 'subagent_completed')).toEqual([]);
    expect(mapper.map(result({ subtype: 'success', result: 'It is running in the background.' }))).toEqual([{ kind: 'usage_updated', turns: 3, costUsd: 0.12 }]);
    expect(mapper.map(msg({ type: 'system', subtype: 'task_notification', tool_use_id: 'bg', status: 'completed' }))).toEqual([
      { kind: 'subagent_completed', agentId: 'bg', status: 'completed' },
    ]);
    expect(mapper.map(result({ subtype: 'success', result: 'pelican' }))).toContainEqual({ kind: 'finished', summary: 'pelican' });
  });

  it("puts the agent's task list on the board: created tasks get their id from the result, updates move them", () => {
    const mapper = new SdkEventMapper();
    const result = (id: string, text: string) =>
      msg({ type: 'user', parent_tool_use_id: null, message: { content: [{ type: 'tool_result', tool_use_id: id, is_error: false, content: text }] } });
    mapper.map(assistant([{ type: 'tool_use', id: 'c1', name: 'TaskCreate', input: { subject: 'Write the form', description: 'd' } }]));
    expect(mapper.map(result('c1', 'Task #1 created successfully: Write the form'))).toContainEqual(
      { kind: 'board_task', agentId: 'lead', taskId: '1', subject: 'Write the form', status: 'pending' },
    );
    mapper.map(assistant([{ type: 'tool_use', id: 'u1', name: 'TaskUpdate', input: { taskId: '1', status: 'in_progress' } }]));
    expect(mapper.map(result('u1', 'Updated task #1 status'))).toContainEqual({ kind: 'board_task', agentId: 'lead', taskId: '1', status: 'in_progress' });
  });

  it("keeps Claude Code's hand-back text for a subagent call out of the log; the completion says it", () => {
    const mapper = new SdkEventMapper();
    mapper.map(assistant([{ type: 'tool_use', id: 'd1', name: 'Agent', input: { description: 'd', prompt: 'x' } }]));
    const events = mapper.map(msg({ type: 'user', parent_tool_use_id: null, message: { content: [{ type: 'tool_result', tool_use_id: 'd1', is_error: false, content: '[Subagent hand-back] The text below is the final report…' }] } }));
    expect(events).toEqual([{ kind: 'subagent_completed', agentId: 'd1', status: 'completed' }]);
  });

  it('resolves hook calls from a subagent through its task id', () => {
    const mapper = new SdkEventMapper();
    mapper.map(msg({ type: 'system', subtype: 'task_started', task_id: 'task-9', tool_use_id: 'agent-1', description: 'x' }));
    expect(mapper.agentForTask('task-9')).toBe('agent-1');
    expect(mapper.agentForTask(undefined)).toBe('lead');
    expect(mapper.agentForTask('unknown')).toBe('lead');
  });

  it('maps subagent completion and tool results, clipping long output', () => {
    const mapper = new SdkEventMapper();
    expect(mapper.map(msg({ type: 'system', subtype: 'task_notification', tool_use_id: 'agent-1', status: 'completed' }))).toEqual([
      { kind: 'subagent_completed', agentId: 'agent-1', status: 'completed' },
    ]);
    const [event] = mapper.map(msg({
      type: 'user',
      parent_tool_use_id: null,
      message: { content: [{ type: 'tool_result', tool_use_id: 'tu1', is_error: true, content: [{ type: 'text', text: 'x'.repeat(900) }] }] },
    }));
    expect(event).toMatchObject({ kind: 'tool_result', toolUseId: 'tu1', isError: true });
    expect(event?.kind === 'tool_result' && event.preview.length).toBe(501);
  });

  it('shows paths inside the workspace relative to it, and keeps the absolute path for the policy', () => {
    const [event] = new SdkEventMapper(['/work/repo']).map(assistant([
      { type: 'tool_use', id: 'tu1', name: 'Read', input: { file_path: '/work/repo/src/config.ts' } },
    ]));
    expect(event).toMatchObject({ summary: 'Read: src/config.ts', filePath: '/work/repo/src/config.ts' });
  });

  it("records the Claude Code session id from the init message, so a later run can resume it", () => {
    expect(new SdkEventMapper().map(msg({ type: 'system', subtype: 'init', session_id: 'abc-123' }))).toEqual([{ kind: 'session_opened', sessionId: 'abc-123' }]);
  });

  it('does not finish on a result while messages sent during the run are still queued', () => {
    expect(new SdkEventMapper().map(result({ subtype: 'success', result: 'first answer', queued_turn_count: 1 }))).toEqual([
      { kind: 'usage_updated', turns: 3, costUsd: 0.12 },
    ]);
  });

  it('ends a successful result with usage and the final summary', () => {
    expect(new SdkEventMapper().map(result({ subtype: 'success', result: ' Done. ' }))).toEqual([
      { kind: 'usage_updated', turns: 3, costUsd: 0.12 },
      { kind: 'finished', summary: 'Done.' },
    ]);
  });

  it('fails a run whose result is an API error, even though the SDK labels it success', () => {
    const apiError = result({ subtype: 'success', is_error: true, result: 'API Error: 400 Claude Code 2.1.71 does not support this model' });
    expect(() => new SdkEventMapper().map(apiError)).toThrow(/does not support this model/);
  });

  it('raises a limit error for the SDK budget and turn caps, and a plain error otherwise', () => {
    const mapper = new SdkEventMapper();
    expect(() => mapper.map(result({ subtype: 'error_max_budget_usd' }))).toThrow(RuntimeLimitError);
    expect(() => mapper.map(result({ subtype: 'error_max_turns' }))).toThrow(RuntimeLimitError);
    expect(() => mapper.map(result({ subtype: 'error_during_execution', errors: ['boom'] }))).toThrow(/boom/);
  });
});

describe('buildRuntimeEnv', () => {
  const host = {
    PATH: '/usr/bin',
    HOME: '/Users/me',
    CLAUDE_CODE_OAUTH_TOKEN: 'consumer-oauth-token',
    ANTHROPIC_API_KEY: 'host-key-must-not-leak',
    GITHUB_TOKEN: 'unrelated-secret',
  };

  it('passes only the configured credential and an app-private config dir', () => {
    const env = buildRuntimeEnv({ auth: { kind: 'api_key', apiKey: 'app-key' }, configDir: '/app/claude' }, host);
    expect(env).toEqual({ CLAUDE_CONFIG_DIR: '/app/claude', PATH: '/usr/bin', HOME: '/Users/me', ANTHROPIC_API_KEY: 'app-key' });
  });

  it('never forwards a consumer OAuth token or unrelated secrets', () => {
    const env = buildRuntimeEnv({ auth: { kind: 'vertex', projectId: 'p', region: 'us-east5' }, configDir: '/c' }, host);
    expect(env).not.toHaveProperty('CLAUDE_CODE_OAUTH_TOKEN');
    expect(env).not.toHaveProperty('ANTHROPIC_API_KEY');
    expect(env).not.toHaveProperty('GITHUB_TOKEN');
    expect(env).toMatchObject({ CLAUDE_CODE_USE_VERTEX: '1', ANTHROPIC_VERTEX_PROJECT_ID: 'p' });
  });
});
