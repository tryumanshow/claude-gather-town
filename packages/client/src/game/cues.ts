import type { Scene, SceneState } from '../world/sceneModel.ts';

/** One thing the scene should animate. The scene only plays these; it decides nothing itself. */
export type Cue =
  | { kind: 'spawn'; key: string; burst: boolean }
  | { kind: 'despawn'; key: string }
  | { kind: 'walk'; key: string }
  | { kind: 'state'; key: string; state: SceneState }
  | { kind: 'celebrate'; key: string }
  | { kind: 'tool'; key: string; tool: string }
  | { kind: 'say'; key: string; text: string }
  | { kind: 'mail'; from: string; to: string }
  | { kind: 'youSay'; text: string };

/** The cues that take the screen from `before` to `next`, in the order to play them. */
export function diffScene(before: Scene, next: Scene): Cue[] {
  const cues: Cue[] = [];
  const old = new Map(before.agents.map((a) => [a.key, a]));
  const now = new Set(next.agents.map((a) => a.key));

  for (const agent of next.agents) {
    const prev = old.get(agent.key);
    if (!prev) {
      cues.push({ kind: 'spawn', key: agent.key, burst: !agent.resident });
      continue;
    }
    if (prev.x !== agent.x || prev.y !== agent.y) cues.push({ kind: 'walk', key: agent.key });
    if (prev.state !== agent.state) {
      cues.push({ kind: 'state', key: agent.key, state: agent.state });
      if (agent.state === 'completed') cues.push({ kind: 'celebrate', key: agent.key });
    }
    if (agent.toolCue && agent.toolCue.seq !== prev.toolCue?.seq) cues.push({ kind: 'tool', key: agent.key, tool: agent.toolCue.tool });
    if (agent.chatCue && agent.chatCue.seq !== prev.chatCue?.seq) cues.push({ kind: 'say', key: agent.key, text: agent.chatCue.text });
  }
  for (const key of old.keys()) {
    if (!now.has(key)) cues.push({ kind: 'despawn', key });
  }

  const sent = new Set(before.mail.map((m) => m.key));
  const onScreen = (key: string): boolean => old.has(key) || now.has(key);
  for (const mail of next.mail) {
    if (!sent.has(mail.key) && onScreen(mail.from) && onScreen(mail.to)) cues.push({ kind: 'mail', from: mail.from, to: mail.to });
  }
  if (next.youSay && next.youSay.key !== before.youSay?.key) cues.push({ kind: 'youSay', text: next.youSay.text });
  return cues;
}
