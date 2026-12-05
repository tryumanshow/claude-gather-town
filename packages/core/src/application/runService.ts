import type { Budget, DomainEvent, EventEnvelope, Model, PermissionDecision, RunFailureReason, RunMode, Strategy } from '@theater/protocol';
import { TERMINAL_EVENT_KINDS } from '@theater/protocol';
import type { PolicyRule } from '../domain/permissionPolicy.js';
import { evaluatePolicy } from '../domain/permissionPolicy.js';
import { Inbox } from './inbox.js';
import { summarizeTool } from '../domain/toolSummary.js';
import type { AgentRunParams, AgentRuntime, Clock, EventStore, IdGenerator, ToolGate, Workspaces } from '../ports.js';
import { RuntimeLimitError } from '../ports.js';

export interface RunServiceDeps {
  runtime: AgentRuntime;
  store: EventStore;
  workspaces: Workspaces;
  clock: Clock;
  ids: IdGenerator;
  policy: readonly PolicyRule[];
  budget: Budget;
  /** How long a permission prompt waits for the user before it is denied. */
  permissionTimeoutMs: number;
}

export interface StartRunInput {
  prompt: string;
  mode: RunMode;
  workspacePath: string;
  model?: Model;
  /** An earlier run whose conversation this one continues, if it saved a session. */
  continueRunId?: string;
  strategy?: Strategy;
}

interface Failure {
  reason: RunFailureReason;
  message: string;
}

interface ActiveRun {
  controller: AbortController;
  /** First failure wins; later ones are ignored. */
  fail: (failure: Failure) => void;
  /** Messages the user sends while the run is going. */
  inbox: Inbox;
}

/** Closes an open question: the user's answers, or null when it timed out or the run ended. */
type SettleQuestion = (answers: Record<string, string> | null, answeredBy: 'user' | 'timeout' | 'run_ended') => void;

interface PendingPrompt {
  runId: string;
  resolve: (decision: PermissionDecision, decidedBy: 'user' | 'timeout' | 'run_ended') => void;
}

/**
 * Owns the lifecycle of agent runs: records every fact as an event, enforces budget,
 * timeout and cancellation, and decides every tool use through the permission policy.
 */
export class RunService {
  private readonly active = new Map<string, ActiveRun>();
  /** Open questions from leads, by request id. */
  private readonly questions = new Map<string, { runId: string; settle: SettleQuestion }>();
  private readonly prompts = new Map<string, PendingPrompt>();
  private readonly listeners = new Set<(envelope: EventEnvelope) => void>();

  constructor(private readonly deps: RunServiceDeps) {}

  onEvent(listener: (envelope: EventEnvelope) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  runIds(): string[] {
    return this.deps.store.runIds();
  }

  events(runId: string, afterSeq: number): EventEnvelope[] {
    return this.deps.store.read(runId, afterSeq);
  }

  isActive(runId: string): boolean {
    return this.active.has(runId);
  }

  /** Records what a write run changed, from git, so files written by shell commands count too. Best effort. */
  private async recordChanges(runId: string, workspacePath: string, cwd: string): Promise<void> {
    try {
      const paths = await this.deps.workspaces.changes({ runId, workspacePath, cwd });
      if (paths.length > 0) this.record(runId, { kind: 'files_changed', paths });
    } catch {
      // The run's result does not depend on this list.
    }
  }

  /** The last Claude Code session a run opened, if any. */
  private sessionOf(runId: string): string | undefined {
    let session: string | undefined;
    for (const { event } of this.deps.store.read(runId, 0)) {
      if (event.kind === 'session_opened') session = event.sessionId;
    }
    return session;
  }

  /** Records `run_started` and begins the run. `done` settles once a terminal event is recorded. */
  async start(input: StartRunInput): Promise<{ runId: string; done: Promise<void> }> {
    const runId = this.deps.ids.next();
    const { cwd } = await this.deps.workspaces.prepare(runId, input.workspacePath, input.mode);
    const resume = input.continueRunId ? this.sessionOf(input.continueRunId) : undefined;
    this.record(runId, {
      kind: 'run_started',
      prompt: input.prompt,
      mode: input.mode,
      workspacePath: input.workspacePath,
      cwd,
      budget: this.deps.budget,
      ...(input.model ? { model: input.model } : {}),
      ...(resume ? { continuesRunId: input.continueRunId } : {}),
      ...(input.strategy ? { strategy: input.strategy } : {}),
    });

    const controller = new AbortController();
    let failure: Failure | null = null;
    const fail = (f: Failure): void => {
      if (failure) return;
      failure = f;
      controller.abort();
      // A runtime blocked on a prompt would otherwise never observe the abort.
      this.closePendingPrompts(runId);
    };
    const inbox = new Inbox();
    this.active.set(runId, { controller, fail, inbox });

    const done = this.execute(runId, input, cwd, resume, inbox, controller.signal, fail, () => failure);
    return { runId, done };
  }

  /** Passes a message to a running run's lead and records it. False when the run is not active. */
  message(runId: string, text: string): boolean {
    const run = this.active.get(runId);
    if (!run) return false;
    this.record(runId, { kind: 'user_message', text });
    run.inbox.push(text);
    return true;
  }

  /** Returns false when the run is not active (unknown or already finished). */
  cancel(runId: string): boolean {
    const run = this.active.get(runId);
    if (!run) return false;
    run.fail({ reason: 'cancelled', message: 'Cancelled by the user.' });
    return true;
  }

  /** Returns false when no prompt with this id is waiting. */
  /** Answers an open question from a lead. False when it is no longer open. */
  answerQuestion(requestId: string, answers: Record<string, string>): boolean {
    const question = this.questions.get(requestId);
    if (!question) return false;
    question.settle(answers, 'user');
    return true;
  }

  answerPermission(requestId: string, decision: PermissionDecision): boolean {
    const prompt = this.prompts.get(requestId);
    if (!prompt) return false;
    prompt.resolve(decision, 'user');
    return true;
  }

  /**
   * Merges a finished write run into its workspace, or discards it. The outcome is recorded;
   * a conflict leaves the worktree so the user can resolve it or discard later.
   */
  async resolveWorkspace(runId: string, action: 'merge' | 'discard'): Promise<DomainEvent & { kind: 'workspace_resolved' }> {
    if (this.active.has(runId)) throw new Error(`Run ${runId} is still running.`);
    const events = this.deps.store.read(runId, 0).map((e) => e.event);
    const started = events.find((e) => e.kind === 'run_started');
    if (!started) throw new Error(`Unknown run ${runId}.`);
    if (started.mode !== 'write') throw new Error('Read-only runs have no changes to merge.');
    const lastResolution = events.filter((e) => e.kind === 'workspace_resolved').at(-1);
    if (lastResolution && lastResolution.outcome !== 'conflict') {
      throw new Error(`Run ${runId} was already ${lastResolution.outcome}.`);
    }

    const result = await this.deps.workspaces.finish({ runId, workspacePath: started.workspacePath, cwd: started.cwd, action });
    const event = { kind: 'workspace_resolved' as const, action, outcome: result.outcome, detail: result.detail };
    this.record(runId, event);
    return event;
  }

  /**
   * Closes out runs that were in flight when the app last exited, so no run stays "running" forever.
   * Their worktrees stay, so the user can still merge or discard what was done. Returns the closed run ids.
   */
  recoverInterrupted(): string[] {
    const closed: string[] = [];
    for (const runId of this.deps.store.runIds()) {
      if (this.active.has(runId)) continue;
      const events = this.deps.store.read(runId, 0);
      if (events.some((e) => TERMINAL_EVENT_KINDS.has(e.event.kind))) continue;
      this.record(runId, { kind: 'run_failed', reason: 'error', message: 'The app exited while this run was in progress.' });
      closed.push(runId);
    }
    return closed;
  }

  private record(runId: string, event: DomainEvent): EventEnvelope {
    const envelope = this.deps.store.append(runId, event, this.deps.clock.now());
    for (const listener of this.listeners) listener(envelope);
    return envelope;
  }

  private async execute(
    runId: string,
    input: StartRunInput,
    cwd: string,
    resume: string | undefined,
    inbox: Inbox,
    signal: AbortSignal,
    fail: (f: Failure) => void,
    currentFailure: () => Failure | null,
  ): Promise<void> {
    const { budget, runtime } = this.deps;
    const timer = setTimeout(
      () => fail({ reason: 'timeout', message: `Run exceeded ${budget.timeoutMs} ms.` }),
      budget.timeoutMs,
    );
    let summary: string | null = null;

    try {
      const gate = this.makeGate(runId, input.mode, cwd, signal);
      const params = { prompt: input.prompt, cwd, maxTurns: budget.maxTurns, maxUsd: budget.maxUsd, model: input.model, resume, messages: inbox, strategy: input.strategy, gate, ask: this.makeAsk(runId, signal), signal };
      for await (const event of runtime.run(params)) {
        if (currentFailure()) break;
        if (event.kind === 'finished') {
          summary = event.summary;
          break;
        }
        this.record(runId, event);
        if (event.kind === 'usage_updated') {
          if (event.costUsd > budget.maxUsd) {
            fail({ reason: 'budget', message: `Cost $${event.costUsd.toFixed(4)} exceeded the $${budget.maxUsd} limit.` });
          } else if (event.turns > budget.maxTurns) {
            fail({ reason: 'budget', message: `Run used ${event.turns} turns; the limit is ${budget.maxTurns}.` });
          }
        }
      }
      if (summary === null) fail({ reason: 'error', message: 'The agent stopped without a result.' });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      fail({ reason: err instanceof RuntimeLimitError ? 'budget' : 'error', message });
    } finally {
      clearTimeout(timer);
      inbox.close();
      this.active.delete(runId);
      this.closePendingPrompts(runId);
    }

    if (input.mode === 'write') await this.recordChanges(runId, input.workspacePath, cwd);
    const failure = currentFailure();
    if (failure) {
      this.record(runId, { kind: 'run_failed', reason: failure.reason, message: failure.message });
    } else {
      this.record(runId, { kind: 'run_completed', summary: summary ?? '' });
    }
  }

  /** Records the lead's question and waits for the user's answer; null on timeout or when the run ends. */
  private makeAsk(runId: string, signal: AbortSignal): NonNullable<AgentRunParams['ask']> {
    return ({ agentId, questions }) => {
      if (signal.aborted) return Promise.resolve(null);
      const requestId = this.deps.ids.next();
      const answered = new Promise<Record<string, string> | null>((resolve) => {
        const timer = setTimeout(() => settle(null, 'timeout'), this.deps.permissionTimeoutMs);
        const settle: SettleQuestion = (answers, answeredBy) => {
          if (!this.questions.delete(requestId)) return;
          clearTimeout(timer);
          this.record(runId, { kind: 'question_answered', requestId, answers: answers ?? {}, answeredBy });
          resolve(answers);
        };
        this.questions.set(requestId, { runId, settle });
      });
      // Open before announcing it, so an answer given as soon as it is seen is taken.
      this.record(runId, { kind: 'question_asked', requestId, agentId, questions });
      return answered;
    };
  }

  private makeGate(runId: string, mode: RunMode, cwd: string, signal: AbortSignal): ToolGate {
    return async ({ agentId, tool, input }) => {
      const requestId = this.deps.ids.next();
      const decision = evaluatePolicy(this.deps.policy, { tool, input }, {
        mode,
        isInside: (path) => this.deps.workspaces.isInside(cwd, path),
      });

      if (decision.verdict !== 'ask') {
        this.record(runId, {
          kind: 'permission_decided',
          requestId,
          decision: decision.verdict,
          decidedBy: 'policy',
          ruleId: decision.ruleId,
        });
        return decision.verdict;
      }

      if (signal.aborted) return 'deny';
      // Open before announcing it, so an answer given as soon as it is seen is taken.
      const decided = this.waitForUser(runId, requestId);
      this.record(runId, { kind: 'permission_requested', requestId, agentId, tool, summary: summarizeTool(tool, input, [cwd]) });
      return decided;
    };
  }

  private waitForUser(runId: string, requestId: string): Promise<PermissionDecision> {
    return new Promise((resolve) => {
      const timer = setTimeout(() => settle('deny', 'timeout'), this.deps.permissionTimeoutMs);
      const settle = (decision: PermissionDecision, decidedBy: 'user' | 'timeout' | 'run_ended'): void => {
        if (!this.prompts.delete(requestId)) return;
        clearTimeout(timer);
        this.record(runId, { kind: 'permission_decided', requestId, decision, decidedBy });
        resolve(decision);
      };
      this.prompts.set(requestId, { runId, resolve: settle });
    });
  }

  /** Denies every prompt still open for the run, so the runtime is never left waiting on an ended run. */
  private closePendingPrompts(runId: string): void {
    for (const prompt of [...this.prompts.values()]) {
      if (prompt.runId === runId) prompt.resolve('deny', 'run_ended');
    }
    for (const question of [...this.questions.values()]) {
      if (question.runId === runId) question.settle(null, 'run_ended');
    }
  }
}
