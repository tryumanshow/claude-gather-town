import type { Budget, DomainEvent, EventEnvelope, Model, Question, RunFailureReason, RunMode } from '@theater/protocol';
import { strategyLabel } from '../ui/strategies.ts';

/**
 * The renderer's whole view of the world, derived only from recorded events.
 * `reduce` is pure: the same events always give the same state, whatever order of arrival
 * duplicates or replays add (events at or below a run's last seq are ignored).
 */

/** `replying`: the lead answering a message the user sent during the run. */
export type Activity = 'thinking' | 'talking' | 'replying' | 'researching' | 'coding' | 'running' | 'delegating' | 'waiting' | 'idle';
export type AgentStatus = 'active' | 'done' | 'failed' | 'stopped';

export interface AgentView {
  /** `${runId}/${agentId}`; agent ids repeat across runs ('lead'), keys do not. */
  key: string;
  runId: string;
  agentId: string;
  parentKey: string | null;
  /** subagent_type the lead asked for; null for the lead. */
  personaId: string | null;
  label: string;
  status: AgentStatus;
  activity: Activity;
  /** Order of appearance within the run, used for stable placement. */
  order: number;
  lastTool: { seq: number; tool: string; summary: string; filePath?: string } | null;
  lastMessage: { seq: number; text: string } | null;
  /** Seq of the latest event about this agent: the camera follows the agent that acted last. */
  lastActiveSeq: number;
  /** Seq of the event that brought the agent in (run_started for the lead, subagent_spawned otherwise). */
  spawnedSeq: number;
  /** Seq of the event that ended the agent's work, once it ended. */
  endedSeq: number | null;
}

export type RunStatus = 'running' | 'completed' | 'failed';

export interface RunView {
  runId: string;
  prompt: string;
  mode: RunMode;
  workspacePath: string;
  budget: Budget;
  model: Model | null;
  /** The earlier run whose conversation this one continues. */
  continuesRunId: string | null;
  /** Whether Claude Code saved this run's conversation, so a later run can continue it. */
  sessionSaved: boolean;
  /** The agents' task list, in the order tasks were created. */
  board: readonly BoardTask[];
  /** The user's latest message during the run. */
  lastUserMessage: { seq: number; text: string } | null;
  /** Set by a user message until the lead's next message, its reply. */
  awaitingReply: boolean;
  /** Directory the agent runs in. */
  cwd: string;
  /** Files the run's agents touched, keyed by path relative to `cwd` when inside it. */
  files: Readonly<Record<string, FileTouch>>;
  startedAt: string;
  status: RunStatus;
  summary: string | null;
  failure: { reason: RunFailureReason; message: string } | null;
  usage: { turns: number; costUsd: number };
  resolution: { action: 'merge' | 'discard'; outcome: string; detail: string } | null;
}

/** How a run touched a file; a write outranks a read. */
export interface FileTouch {
  access: 'read' | 'write';
  /** The agent that touched it last at this access level. */
  agentKey: string;
  seq: number;
}

const WRITE_TOOLS: ReadonlySet<string> = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);

/** `path` relative to `dir` when inside it (either separator); otherwise unchanged. */
function relativeTo(path: string, dir: string): string {
  const sep = path[dir.length];
  return path.startsWith(dir) && (sep === '/' || sep === '\\') ? path.slice(dir.length + 1) : path;
}

export interface BoardTask {
  taskId: string;
  subject: string;
  status: 'pending' | 'in_progress' | 'completed';
  /** The agent that last changed it. */
  agentKey: string;
}

export interface QuestionView {
  requestId: string;
  runId: string;
  agentKey: string;
  questions: Question[];
}

export interface PermissionView {
  requestId: string;
  runId: string;
  agentKey: string;
  tool: string;
  summary: string;
}

export interface LogEntry {
  runId: string;
  seq: number;
  at: string;
  agentKey: string | null;
  kind: DomainEvent['kind'];
  text: string;
}

export interface WorldState {
  runs: Readonly<Record<string, RunView>>;
  /** Run ids in the order their run_started was seen. */
  runOrder: readonly string[];
  agents: Readonly<Record<string, AgentView>>;
  permissions: Readonly<Record<string, PermissionView>>;
  /** Open questions from leads, by request id. */
  questions: Readonly<Record<string, QuestionView>>;
  log: readonly LogEntry[];
  lastSeq: Readonly<Record<string, number>>;
}

export const LOG_LIMIT = 500;
export const LEAD = 'lead';

export const EMPTY_WORLD: WorldState = { runs: {}, runOrder: [], agents: {}, permissions: {}, questions: {}, log: [], lastSeq: {} };

const RESEARCH_TOOLS = new Set(['Read', 'Grep', 'Glob', 'LS', 'WebFetch', 'WebSearch', 'NotebookRead']);
const CODING_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);

export function activityForTool(tool: string): Activity {
  if (RESEARCH_TOOLS.has(tool)) return 'researching';
  if (CODING_TOOLS.has(tool)) return 'coding';
  if (tool === 'Bash') return 'running';
  return 'thinking';
}

export const agentKey = (runId: string, agentId: string): string => `${runId}/${agentId}`;

/** The parenthesised notes after "Write run" in the log: the split and whether it continues a conversation. */
function runNotes(event: DomainEvent & { kind: 'run_started' }): string {
  const notes = [strategyLabel(event.strategy), event.continuesRunId ? 'continues the conversation' : null].filter(Boolean);
  return notes.length > 0 ? ` (${notes.join(', ')})` : '';
}

const BOARD_VERB = { pending: 'Task added', in_progress: 'Task started', completed: 'Task done', deleted: 'Task dropped' } as const;

function boardText(event: DomainEvent & { kind: 'board_task' }, board: readonly BoardTask[]): string {
  const verb = event.status ? BOARD_VERB[event.status] : 'Task renamed';
  const subject = event.subject ?? board.find((t) => t.taskId === event.taskId)?.subject ?? `#${event.taskId}`;
  return `${verb}: ${subject}`;
}

/** "Changed 3 files: a, b, c", listing at most eight. */
function changedText(paths: readonly string[]): string {
  const noun = paths.length === 1 ? 'file' : 'files';
  const listed = paths.slice(0, 8).join(', ');
  return `Changed ${paths.length} ${noun}: ${listed}${paths.length > 8 ? ', …' : ''}`;
}

function answerText(event: DomainEvent & { kind: 'question_answered' }): string {
  const answers = Object.values(event.answers);
  if (event.answeredBy !== 'user') return `Question closed unanswered (${event.answeredBy})`;
  if (answers.length === 0) return 'You skipped the question';
  return `You answered: ${answers.join('; ')}`;
}

/** One log line. `before` is the state the event applies to, for names an update leaves out. */
function logText(event: DomainEvent, before: WorldState, runId: string): string {
  switch (event.kind) {
    case 'run_started': return `${event.mode === 'write' ? 'Write' : 'Read-only'} run${runNotes(event)}: ${event.prompt}`;
    case 'agent_message': return event.text;
    case 'tool_used': return event.summary;
    case 'tool_result': return event.isError ? `✗ ${event.preview}` : event.preview;
    case 'subagent_spawned': return `Spawned ${event.personaId ?? 'subagent'}: ${event.description}`;
    case 'subagent_completed': return `Subagent ${event.status}`;
    case 'permission_requested': return `Asks to use ${event.summary}`;
    case 'permission_decided': return `${event.decision === 'allow' ? 'Allowed' : 'Denied'} by ${event.decidedBy}${event.ruleId ? ` (${event.ruleId})` : ''}`;
    case 'usage_updated': return `${event.turns} turns, $${event.costUsd.toFixed(4)}`;
    case 'session_opened': return 'Conversation saved; the next prompt can continue it.';
    case 'user_message': return event.text;
    case 'board_task': return boardText(event, before.runs[runId]?.board ?? []);
    case 'files_changed': return changedText(event.paths);
    case 'question_asked': return `Asks: ${event.questions.map((q) => q.question).join(' / ')}`;
    case 'question_answered': return answerText(event);
    case 'workspace_resolved': return `${event.action} → ${event.outcome}. ${event.detail}`.trim();
    case 'run_completed': return event.summary;
    case 'run_failed': return `${event.reason}: ${event.message}`;
  }
}

function eventAgentId(event: DomainEvent): string | null {
  return 'agentId' in event ? event.agentId : null;
}

function setAgent(state: WorldState, key: string, patch: Partial<AgentView>): WorldState {
  const current = state.agents[key];
  if (!current) return state;
  return { ...state, agents: { ...state.agents, [key]: { ...current, ...patch } } };
}

function addAgent(state: WorldState, agent: Omit<AgentView, 'order' | 'lastTool' | 'lastMessage' | 'lastActiveSeq' | 'endedSeq'>): WorldState {
  if (state.agents[agent.key]) return state;
  const order = Object.values(state.agents).filter((a) => a.runId === agent.runId).length;
  return { ...state, agents: { ...state.agents, [agent.key]: { ...agent, order, lastTool: null, lastMessage: null, lastActiveSeq: 0, endedSeq: null } } };
}

function setRun(state: WorldState, runId: string, patch: Partial<RunView>): WorldState {
  const current = state.runs[runId];
  if (!current) return state;
  return { ...state, runs: { ...state.runs, [runId]: { ...current, ...patch } } };
}

/** Adds a tool's file to its run's list; a read never downgrades a file already written. */
function recordFile(state: WorldState, runId: string, agentKey: string, seq: number, tool: string, filePath: string | undefined): WorldState {
  const run = state.runs[runId];
  if (!run || !filePath) return state;
  const path = relativeTo(filePath, run.cwd);
  const access = WRITE_TOOLS.has(tool) ? 'write' : 'read';
  if (access === 'read' && run.files[path]?.access === 'write') return state;
  return { ...state, runs: { ...state.runs, [runId]: { ...run, files: { ...run.files, [path]: { access, agentKey, seq } } } } };
}

/** The board after a task-list change: a new task joins the end, a deleted one leaves. */
function moveTask(board: readonly BoardTask[], event: DomainEvent & { kind: 'board_task' }, agentKey: string): BoardTask[] {
  if (event.status === 'deleted') return board.filter((t) => t.taskId !== event.taskId);
  const existing = board.find((t) => t.taskId === event.taskId);
  const task: BoardTask = {
    taskId: event.taskId,
    subject: event.subject ?? existing?.subject ?? `Task #${event.taskId}`,
    status: event.status ?? existing?.status ?? 'pending',
    agentKey,
  };
  return existing ? board.map((t) => (t.taskId === event.taskId ? task : t)) : [...board, task];
}

/** Ends a run: every agent still working stops, and its open prompts close. */
function endRun(state: WorldState, runId: string, status: AgentStatus, seq: number): WorldState {
  const agents = { ...state.agents };
  for (const agent of Object.values(agents)) {
    if (agent.runId === runId && agent.status === 'active') agents[agent.key] = { ...agent, status, activity: 'idle', endedSeq: seq };
  }
  const permissions = Object.fromEntries(Object.entries(state.permissions).filter(([, p]) => p.runId !== runId));
  const questions = Object.fromEntries(Object.entries(state.questions).filter(([, q]) => q.runId !== runId));
  return { ...state, agents, permissions, questions };
}

function apply(state: WorldState, { runId, seq, at, event }: EventEnvelope): WorldState {
  const id = eventAgentId(event);
  const key = id ? agentKey(runId, id) : null;

  switch (event.kind) {
    case 'run_started': {
      const next: WorldState = {
        ...state,
        runOrder: state.runOrder.includes(runId) ? state.runOrder : [...state.runOrder, runId],
        runs: {
          ...state.runs,
          [runId]: {
            runId, prompt: event.prompt, mode: event.mode, workspacePath: event.workspacePath, budget: event.budget, model: event.model ?? null, continuesRunId: event.continuesRunId ?? null, sessionSaved: false, board: [], lastUserMessage: null, awaitingReply: false, cwd: event.cwd, files: {},
            startedAt: at, status: 'running', summary: null, failure: null, usage: { turns: 0, costUsd: 0 }, resolution: null,
          },
        },
      };
      return addAgent(next, { key: agentKey(runId, LEAD), runId, agentId: LEAD, parentKey: null, personaId: null, label: 'Lead', status: 'active', activity: 'thinking', spawnedSeq: seq });
    }
    case 'user_message':
      return setRun(state, runId, { lastUserMessage: { seq, text: event.text }, awaitingReply: true });
    case 'agent_message': {
      const replying = state.agents[key!]?.parentKey === null && state.runs[runId]?.awaitingReply === true;
      const next = replying ? setRun(state, runId, { awaitingReply: false }) : state;
      return setAgent(next, key!, { lastMessage: { seq, text: event.text }, activity: replying ? 'replying' : 'talking' });
    }
    case 'tool_used': {
      const touched = recordFile(state, runId, key!, seq, event.tool, event.filePath);
      return setAgent(touched, key!, {
        activity: activityForTool(event.tool),
        lastTool: { seq, tool: event.tool, summary: event.summary, ...(event.filePath ? { filePath: event.filePath } : {}) },
      });
    }
    case 'tool_result':
      return state;
    case 'subagent_spawned': {
      const parentKey = agentKey(runId, event.parentAgentId);
      const spawned = addAgent(state, {
        key: key!, runId, agentId: event.agentId, parentKey, personaId: event.personaId ?? null,
        label: event.personaId ?? 'Subagent', status: 'active', activity: 'thinking', spawnedSeq: seq,
      });
      return setAgent(spawned, parentKey, { activity: 'delegating' });
    }
    case 'subagent_completed':
      return setAgent(state, key!, { status: event.status === 'completed' ? 'done' : event.status, activity: 'idle', endedSeq: seq });
    case 'files_changed': {
      const current = state.runs[runId];
      if (!current) return state;
      const files = { ...current.files };
      for (const path of event.paths) files[path] = { access: 'write', agentKey: agentKey(runId, LEAD), seq };
      return setRun(state, runId, { files });
    }
    case 'board_task':
      return setRun(state, runId, { board: moveTask(state.runs[runId]?.board ?? [], event, key!) });
    case 'question_asked':
      return setAgent(
        { ...state, questions: { ...state.questions, [event.requestId]: { requestId: event.requestId, runId, agentKey: key!, questions: event.questions } } },
        key!,
        { activity: 'waiting' },
      );
    case 'question_answered': {
      const open = state.questions[event.requestId];
      if (!open) return state;
      const { [event.requestId]: _closed, ...rest } = state.questions;
      return setAgent({ ...state, questions: rest }, open.agentKey, { activity: 'thinking' });
    }
    case 'permission_requested':
      return setAgent(
        { ...state, permissions: { ...state.permissions, [event.requestId]: { requestId: event.requestId, runId, agentKey: key!, tool: event.tool, summary: event.summary } } },
        key!,
        { activity: 'waiting' },
      );
    case 'permission_decided': {
      const prompt = state.permissions[event.requestId];
      if (!prompt) return state;
      const { [event.requestId]: _closed, ...permissions } = state.permissions;
      return setAgent({ ...state, permissions }, prompt.agentKey, { activity: 'thinking' });
    }
    case 'usage_updated':
      return setRun(state, runId, { usage: { turns: event.turns, costUsd: event.costUsd } });
    case 'session_opened':
      return setRun(state, runId, { sessionSaved: true });
    case 'workspace_resolved':
      return setRun(state, runId, { resolution: { action: event.action, outcome: event.outcome, detail: event.detail } });
    case 'run_completed':
      return endRun(setRun(state, runId, { status: 'completed', summary: event.summary }), runId, 'done', seq);
    case 'run_failed':
      return endRun(setRun(state, runId, { status: 'failed', failure: { reason: event.reason, message: event.message } }), runId, event.reason === 'cancelled' ? 'stopped' : 'failed', seq);
  }
}

export function reduce(state: WorldState, envelope: EventEnvelope): WorldState {
  const { runId, seq, at, event } = envelope;
  if (seq <= (state.lastSeq[runId] ?? 0)) return state;

  const id = eventAgentId(event);
  const key = id ? agentKey(runId, id) : null;
  let next = apply(state, envelope);
  if (key) next = setAgent(next, key, { lastActiveSeq: seq });
  const entry: LogEntry = { runId, seq, at, agentKey: key, kind: event.kind, text: logText(event, state, runId) };
  const log = next.log.length >= LOG_LIMIT ? [...next.log.slice(next.log.length - LOG_LIMIT + 1), entry] : [...next.log, entry];
  return { ...next, log, lastSeq: { ...next.lastSeq, [runId]: seq } };
}

export function project(envelopes: Iterable<EventEnvelope>): WorldState {
  let state = EMPTY_WORLD;
  for (const envelope of envelopes) state = reduce(state, envelope);
  return state;
}

/** The run the screen is about: the newest running one, else the newest. */
export function focusRun(state: WorldState): RunView | null {
  for (let i = state.runOrder.length - 1; i >= 0; i--) {
    const run = state.runs[state.runOrder[i]!];
    if (run?.status === 'running') return run;
  }
  const last = state.runOrder.at(-1);
  return last ? (state.runs[last] ?? null) : null;
}
