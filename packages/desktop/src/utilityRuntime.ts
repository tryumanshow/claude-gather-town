import { utilityProcess } from 'electron';
import type { AgentRunParams, AgentRuntime, RuntimeEvent } from '@theater/core';
import { RuntimeLimitError } from '@theater/core';
import type { MainToHost, RuntimeSpec } from './hostProtocol.js';
import { HostToMain } from './hostProtocol.js';

/** After asking the host to stop, how long it gets before it is killed. */
const KILL_GRACE_MS = 3_000;

type Item = { event: RuntimeEvent } | { end: true } | { error: Error };

/**
 * AgentRuntime that runs each agent run in its own utility process (`agentHost`).
 * `resolveSpec` is called per run, so a credential change applies to the next run.
 */
export class UtilityProcessRuntime implements AgentRuntime {
  constructor(
    private readonly hostScript: string,
    private readonly resolveSpec: () => RuntimeSpec,
  ) {}

  async *run({ prompt, cwd, maxTurns, maxUsd, model, resume, messages, strategy, gate, ask, signal }: AgentRunParams): AsyncIterable<RuntimeEvent> {
    const spec = this.resolveSpec();
    const child = utilityProcess.fork(this.hostScript, [], { serviceName: 'Gather Agent Host', stdio: 'inherit' });
    const post = (m: MainToHost): void => child.postMessage(m);

    const queue: Item[] = [];
    let wake: (() => void) | null = null;
    const push = (item: Item): void => {
      queue.push(item);
      wake?.();
      wake = null;
    };

    child.on('message', (raw: unknown) => {
      const parsed = HostToMain.safeParse(raw);
      if (!parsed.success) return push({ error: new Error(`Agent host sent an invalid message: ${parsed.error.message}`) });
      const message = parsed.data;
      switch (message.type) {
        case 'event':
          return push({ event: message.event as RuntimeEvent });
        case 'gate':
          void gate(message.request).then((decision) => post({ type: 'gate_reply', id: message.id, decision }));
          return;
        case 'ask':
          void (ask ? ask(message.request) : Promise.resolve(null)).then((answers) => post({ type: 'ask_reply', id: message.id, answers }));
          return;
        case 'failed':
          return push({ error: message.limit ? new RuntimeLimitError(message.message) : new Error(message.message) });
        case 'done':
          return push({ end: true });
      }
    });
    child.on('exit', (code) => push(code === 0 ? { end: true } : { error: new Error(`Agent host exited with code ${code}.`) }));

    const onAbort = (): void => {
      post({ type: 'abort' });
      setTimeout(() => child.kill(), KILL_GRACE_MS).unref();
      push({ end: true });
    };
    signal.addEventListener('abort', onAbort, { once: true });

    // Relay what the user says during the run to the host, in order, once it is listening.
    if (messages) {
      child.once('spawn', () => {
        void (async () => {
          for await (const text of messages) post({ type: 'message', text });
        })();
      });
    }
    child.once('spawn', () => post({ type: 'start', runtime: spec, params: { prompt, cwd, maxTurns, maxUsd, ...(model ? { model } : {}), ...(resume ? { resume } : {}), ...(strategy ? { strategy } : {}) } }));

    try {
      while (true) {
        if (queue.length === 0) await new Promise<void>((r) => (wake = r));
        const item = queue.shift()!;
        if ('error' in item) throw item.error;
        if ('end' in item) return;
        yield item.event;
        if (item.event.kind === 'finished') return;
      }
    } finally {
      signal.removeEventListener('abort', onAbort);
      // An aborted host gets KILL_GRACE_MS to stop on its own (see onAbort).
      if (!signal.aborted) child.kill();
    }
  }
}
