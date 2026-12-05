/**
 * Agent host: a utility process that runs exactly one agent run, then exits.
 * A crash or hang here never takes the app down; the main process kills it on cancel.
 */
import { dirname, join, sep } from 'node:path';
import type { AgentRuntime, ReplayStep } from '@theater/core';
import { ClaudeSdkRuntime, Inbox, ReplayRuntime, RuntimeLimitError } from '@theater/core';
import type { PermissionDecision, Question } from '@theater/protocol';
import type { HostToMain } from './hostProtocol.js';
import { MainToHost } from './hostProtocol.js';

/**
 * The Claude Code binary from the SDK's package for this platform, outside app.asar in a packaged
 * build: a binary cannot be executed from inside the archive (see asarUnpack).
 */
function claudeCliPath(): string {
  const pkg = `@anthropic-ai/claude-agent-sdk-${process.platform}-${process.arch}`;
  const binary = join(dirname(require.resolve(`${pkg}/package.json`)), process.platform === 'win32' ? 'claude.exe' : 'claude');
  return binary.replace(`app.asar${sep}`, `app.asar.unpacked${sep}`);
}

const port = process.parentPort;
const controller = new AbortController();
const gateReplies = new Map<number, (d: PermissionDecision) => void>();
const askReplies = new Map<number, (answers: Record<string, string> | null) => void>();
let nextGateId = 0;
let started = false;
/** Messages from the user during the run, handed to the runtime in order. */
const inbox = new Inbox();

function send(message: HostToMain): void {
  port.postMessage(message);
}

async function runOnce(message: MainToHost & { type: 'start' }): Promise<void> {
  const { runtime: spec, params } = message;
  const runtime: AgentRuntime = spec.kind === 'sdk'
    ? new ClaudeSdkRuntime({
        auth: spec.auth,
        configDir: spec.configDir,
        model: spec.model,
        cliPath: claudeCliPath(),
      })
    : new ReplayRuntime(spec.script as unknown as ReplayStep[]);

  const gate = (request: { agentId: string; tool: string; input: Record<string, unknown> }): Promise<PermissionDecision> =>
    new Promise((resolve) => {
      const id = nextGateId++;
      gateReplies.set(id, resolve);
      send({ type: 'gate', id, request });
    });

  const ask = (request: { agentId: string; questions: Question[] }): Promise<Record<string, string> | null> =>
    new Promise((resolve) => {
      const id = nextGateId++;
      askReplies.set(id, resolve);
      send({ type: 'ask', id, request });
    });

  try {
    for await (const event of runtime.run({ ...params, messages: inbox, gate, ask, signal: controller.signal })) {
      send({ type: 'event', event });
    }
    send({ type: 'done' });
  } catch (err) {
    send({ type: 'failed', message: err instanceof Error ? err.message : String(err), limit: err instanceof RuntimeLimitError });
  }
}

port.on('message', ({ data }) => {
  const parsed = MainToHost.safeParse(data);
  if (!parsed.success) {
    send({ type: 'failed', message: `Agent host received an invalid message: ${parsed.error.message}`, limit: false });
    return;
  }
  const message = parsed.data;
  switch (message.type) {
    case 'start':
      if (started) return;
      started = true;
      void runOnce(message).finally(() => process.exit(0));
      return;
    case 'gate_reply':
      gateReplies.get(message.id)?.(message.decision);
      gateReplies.delete(message.id);
      return;
    case 'message':
      inbox.push(message.text);
      return;
    case 'ask_reply':
      askReplies.get(message.id)?.(message.answers);
      askReplies.delete(message.id);
      return;
    case 'abort':
      inbox.close();
      controller.abort();
      for (const resolve of gateReplies.values()) resolve('deny');
      gateReplies.clear();
      for (const resolve of askReplies.values()) resolve(null);
      askReplies.clear();
      return;
  }
});
