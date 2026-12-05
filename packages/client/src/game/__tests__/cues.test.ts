import { describe, expect, it } from 'vitest';
import type { Scene, SceneAgent } from '../../world/sceneModel.ts';
import { diffScene } from '../cues.ts';

const agent = (key: string, patch: Partial<SceneAgent> = {}): SceneAgent => ({
  key, label: key, color: '#fff', spriteType: 'single', x: 0, y: 0, zone: null, state: 'thinking',
  toolCue: null, chatCue: null, focused: false, resident: false, ...patch,
});
const scene = (agents: SceneAgent[], extra: Partial<Scene> = {}): Scene => ({ agents, mail: [], youSay: null, live: true, ...extra });

describe('diffScene', () => {
  it('spawns new agents with a celebration only for real agents, not idle teammates', () => {
    expect(diffScene(scene([]), scene([agent('a'), agent('resident/x', { resident: true })]))).toEqual([
      { kind: 'spawn', key: 'a', burst: true },
      { kind: 'spawn', key: 'resident/x', burst: false },
    ]);
  });

  it('walks, rings on a state change, and celebrates completion', () => {
    const before = scene([agent('a')]);
    expect(diffScene(before, scene([agent('a', { x: 10 })]))).toEqual([{ kind: 'walk', key: 'a' }]);
    expect(diffScene(before, scene([agent('a', { state: 'acting' })]))).toEqual([{ kind: 'state', key: 'a', state: 'acting' }]);
    expect(diffScene(before, scene([agent('a', { state: 'completed' })]))).toEqual([
      { kind: 'state', key: 'a', state: 'completed' },
      { kind: 'celebrate', key: 'a' },
    ]);
  });

  it('shows each new tool call and message once', () => {
    const before = scene([agent('a', { toolCue: { seq: 1, tool: 'Read' } })]);
    expect(diffScene(before, before)).toEqual([]);
    expect(diffScene(before, scene([agent('a', { toolCue: { seq: 2, tool: 'Bash' }, chatCue: { seq: 3, text: 'hi' } })]))).toEqual([
      { kind: 'tool', key: 'a', tool: 'Bash' },
      { kind: 'say', key: 'a', text: 'hi' },
    ]);
  });

  it('despawns agents that left, flies new mail between agents on screen, and says your new prompt', () => {
    const before = scene([agent('lead'), agent('sub')], { mail: [{ key: 'm1', from: 'lead', to: 'sub' }] });
    const next = scene([agent('lead')], {
      mail: [{ key: 'm1', from: 'lead', to: 'sub' }, { key: 'm2', from: 'lead', to: 'gone' }, { key: 'm3', from: 'sub', to: 'lead' }],
      youSay: { key: 'r2', text: 'next task' },
    });
    expect(diffScene(before, next)).toEqual([
      { kind: 'despawn', key: 'sub' },
      { kind: 'mail', from: 'sub', to: 'lead' },
      { kind: 'youSay', text: 'next task' },
    ]);
  });
});
