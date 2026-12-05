import type { Question } from '@theater/protocol';
import type { AgentRunParams, AgentRuntime, RuntimeEvent } from '../ports.js';

/** One step of a recorded run: an event to emit, or a tool the agent asks to use. */
export type ReplayStep =
  | RuntimeEvent
  | { kind: 'request_tool'; agentId: string; toolUseId: string; tool: string; input: Record<string, unknown> }
  /** Wait until the run is aborted; models an agent that never finishes on its own. */
  | { kind: 'ask'; agentId: string; questions: Question[] }
  /** Pauses the script, so recorded events are spread out in time. */
  | { kind: 'wait'; ms: number }
  | { kind: 'hang' };

/**
 * Fake AgentRuntime that replays a recorded script. Tool requests go through the real gate,
 * so policy and prompts behave as they would with the SDK. Costs no API calls.
 */
export class ReplayRuntime implements AgentRuntime {
  constructor(private readonly script: readonly ReplayStep[]) {}

  async *run({ gate, ask, signal }: AgentRunParams): AsyncIterable<RuntimeEvent> {
    for (const step of this.script) {
      await new Promise((r) => setImmediate(r));
      if (signal.aborted) return;

      if (step.kind === 'hang') {
        await new Promise<void>((r) => signal.addEventListener('abort', () => r(), { once: true }));
        return;
      }
      if (step.kind === 'wait') {
        await new Promise((r) => setTimeout(r, step.ms));
        continue;
      }
      if (step.kind === 'ask') {
        const answers = ask ? await ask({ agentId: step.agentId, questions: step.questions }) : null;
        yield { kind: 'agent_message', agentId: step.agentId, text: answers ? `You chose: ${Object.values(answers).join('; ')}` : 'No answer; going on.' };
        continue;
      }
      if (step.kind === 'request_tool') {
        const decision = await gate({ agentId: step.agentId, tool: step.tool, input: step.input });
        if (decision === 'allow') {
          yield { kind: 'tool_used', agentId: step.agentId, toolUseId: step.toolUseId, tool: step.tool, summary: step.tool };
          yield { kind: 'tool_result', agentId: step.agentId, toolUseId: step.toolUseId, isError: false, preview: 'ok' };
        } else {
          yield { kind: 'tool_result', agentId: step.agentId, toolUseId: step.toolUseId, isError: true, preview: 'Denied by permission policy.' };
        }
        continue;
      }
      yield step;
      if (step.kind === 'finished') return;
    }
  }
}
