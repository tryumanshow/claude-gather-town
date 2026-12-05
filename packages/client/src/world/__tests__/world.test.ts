import type { DomainEvent, EventEnvelope } from '@theater/protocol';
import { TEAM } from '@theater/protocol';
import { describe, expect, it } from 'vitest';
import { LEAD_PERSONA_ID, PERSONAS } from '../personas.ts';
import { sceneExtras, sceneModel, zoneSlot } from '../sceneModel.ts';
import { EMPTY_WORLD, LOG_LIMIT, focusRun, project, reduce } from '../worldState.ts';

const BUDGET = { maxTurns: 10, maxUsd: 1, timeoutMs: 1000 };

/** Builds envelopes for one run, numbering seq from 1 with a fixed clock. */
function run(runId: string, events: DomainEvent[]): EventEnvelope[] {
  return events.map((event, i) => ({ schemaVersion: 1, runId, seq: i + 1, at: `2026-01-01T00:00:${String(i).padStart(2, '0')}.000Z`, event }));
}

const started = (mode: 'read' | 'write' = 'write'): DomainEvent => ({ kind: 'run_started', prompt: 'Add a login page', mode, workspacePath: '/repo', cwd: '/wt/r1', budget: BUDGET });

/** A lead that delegates to one subagent, which reads, asks permission for Bash, then finishes. */
const story: DomainEvent[] = [
  started(),
  { kind: 'agent_message', agentId: 'lead', text: 'Planning the change.' },
  { kind: 'subagent_spawned', agentId: 'tu-1', parentAgentId: 'lead', personaId: 'jordan', description: 'Build the form' },
  { kind: 'tool_used', agentId: 'tu-1', toolUseId: 't1', tool: 'Read', summary: 'Read: src/app.tsx', filePath: 'src/app.tsx' },
  { kind: 'permission_requested', requestId: 'p1', agentId: 'tu-1', tool: 'Bash', summary: 'Bash: npm test' },
];

describe('reduce', () => {
  it('builds agents, prompts and log from events only', () => {
    const state = project(run('r1', story));
    expect(Object.keys(state.agents)).toEqual(['r1/lead', 'r1/tu-1']);
    expect(state.agents['r1/lead']).toMatchObject({ activity: 'delegating', lastMessage: { seq: 2, text: 'Planning the change.' } });
    expect(state.agents['r1/tu-1']).toMatchObject({ parentKey: 'r1/lead', personaId: 'jordan', activity: 'waiting', lastTool: { seq: 4, tool: 'Read' } });
    expect(state.permissions).toEqual({ p1: { requestId: 'p1', runId: 'r1', agentKey: 'r1/tu-1', tool: 'Bash', summary: 'Bash: npm test' } });
    expect(state.log.map((l) => l.kind)).toEqual(story.map((e) => e.kind));
  });

  it('lists the files a run touched, relative to its directory, a write outranking a read', () => {
    const state = project(run('r1', [
      started(),
      { kind: 'tool_used', agentId: 'lead', toolUseId: 't1', tool: 'Read', summary: 'Read: src/a.ts', filePath: '/wt/r1/src/a.ts' },
      { kind: 'tool_used', agentId: 'lead', toolUseId: 't2', tool: 'Edit', summary: 'Edit: src/a.ts', filePath: '/wt/r1/src/a.ts' },
      { kind: 'tool_used', agentId: 'lead', toolUseId: 't3', tool: 'Read', summary: 'Read: src/a.ts', filePath: '/wt/r1/src/a.ts' },
      { kind: 'tool_used', agentId: 'lead', toolUseId: 't4', tool: 'Read', summary: 'Read: /etc/hosts', filePath: '/etc/hosts' },
      { kind: 'tool_used', agentId: 'lead', toolUseId: 't5', tool: 'Bash', summary: 'Bash: ls' },
    ]));
    expect(state.runs.r1?.files).toEqual({
      'src/a.ts': { access: 'write', agentKey: 'r1/lead', seq: 3 },
      '/etc/hosts': { access: 'read', agentKey: 'r1/lead', seq: 5 },
    });
  });

  it("marks every file git says a write run changed, including ones written by shell commands", () => {
    const state = project(run('r1', [
      started(),
      { kind: 'tool_used', agentId: 'lead', toolUseId: 't1', tool: 'Read', summary: 'Read: a', filePath: '/wt/r1/src/a.ts' },
      { kind: 'files_changed', paths: ['made-by-shell.txt', 'src/a.ts'] },
    ]));
    expect(state.runs.r1?.files).toMatchObject({
      'src/a.ts': { access: 'write' },
      'made-by-shell.txt': { access: 'write', agentKey: 'r1/lead', seq: 3 },
    });
    expect(state.log.at(-1)?.text).toBe('Changed 2 files: made-by-shell.txt, src/a.ts');
  });

  it('ignores duplicates and replays, so a resync cannot double-apply', () => {
    const envelopes = run('r1', story);
    const once = project(envelopes);
    expect(project([...envelopes, ...envelopes, envelopes[1]!])).toEqual(once);
  });

  it('closes prompts and stops agents when the run ends', () => {
    const state = project(run('r1', [...story, { kind: 'run_failed', reason: 'cancelled', message: 'Cancelled by user.' }]));
    expect(state.permissions).toEqual({});
    expect(state.runs.r1).toMatchObject({ status: 'failed', failure: { reason: 'cancelled' } });
    expect(Object.values(state.agents).map((a) => [a.status, a.activity])).toEqual([['stopped', 'idle'], ['stopped', 'idle']]);
  });

  it('focuses the camera on the agent that acted last, and on nobody once the run ends', () => {
    const focused = (events: DomainEvent[]): string[] => sceneModel(project(run('r1', events))).filter((a) => a.focused).map((a) => a.key);
    expect(focused(story.slice(0, 2))).toEqual(['r1/lead']);
    expect(focused(story)).toEqual(['r1/tu-1']);
    expect(focused([...story, { kind: 'subagent_completed', agentId: 'tu-1', status: 'completed' }, { kind: 'agent_message', agentId: 'lead', text: 'Merging.' }])).toEqual(['r1/lead']);
    expect(focused([...story, { kind: 'run_completed', summary: 'Done.' }])).toEqual([]);
  });

  it('keeps a subagent that finished as done while the lead goes on', () => {
    const state = project(run('r1', [...story, { kind: 'subagent_completed', agentId: 'tu-1', status: 'completed' }]));
    expect(state.agents['r1/tu-1']).toMatchObject({ status: 'done', activity: 'idle' });
    expect(state.agents['r1/lead']?.status).toBe('active');
    expect(sceneModel(state)[1]).toMatchObject({ zone: null, state: 'completed' });
  });

  it('records usage, merge outcome and keeps the log bounded', () => {
    let state = project(run('r1', [
      started(),
      { kind: 'usage_updated', turns: 4, costUsd: 0.31 },
      { kind: 'run_completed', summary: 'Done.' },
      { kind: 'workspace_resolved', action: 'merge', outcome: 'merged', detail: 'Merged 1 commit(s).' },
    ]));
    expect(state.runs.r1).toMatchObject({ status: 'completed', summary: 'Done.', usage: { turns: 4, costUsd: 0.31 }, resolution: { outcome: 'merged' } });

    for (let seq = 5; seq < 5 + LOG_LIMIT; seq++) {
      state = reduce(state, { schemaVersion: 1, runId: 'r1', seq, at: '2026-01-01T00:00:00.000Z', event: { kind: 'usage_updated', turns: seq, costUsd: 0 } });
    }
    expect(state.log).toHaveLength(LOG_LIMIT);
    expect(state.log.at(-1)?.seq).toBe(4 + LOG_LIMIT);
  });

  it('focuses the newest running run, else the newest run', () => {
    const state = project([
      ...run('a', [started(), { kind: 'run_completed', summary: 'x' }]),
      ...run('b', [started()]),
      ...run('c', [started(), { kind: 'run_completed', summary: 'y' }]),
    ]);
    expect(focusRun(state)?.runId).toBe('b');
    expect(focusRun(EMPTY_WORLD)).toBeNull();
  });
});

describe('sceneModel', () => {
  it('places agents by what they are doing, deterministically', () => {
    const scene = sceneModel(project(run('r1', story)));
    expect(scene).toMatchSnapshot();
    expect(sceneModel(project(run('r1', story)))).toEqual(scene);
  });

  it('gives the lead the lead persona and a subagent the persona it asked for', () => {
    const [lead, sub] = sceneModel(project(run('r1', story)));
    expect(lead?.label.startsWith(PERSONAS.find((p) => p.id === LEAD_PERSONA_ID)!.name)).toBe(true);
    expect(sub?.label).toBe(PERSONAS.find((p) => p.id === 'jordan')!.name);
    expect(sub).toMatchObject({ zone: 'message-center', state: 'waiting', chatCue: null, toolCue: { seq: 4, tool: 'Read' } });
  });

  it('never gives two agents the same persona, even when they ask for the same one', () => {
    const events: DomainEvent[] = [started()];
    for (let i = 0; i < PERSONAS.length + 2; i++) {
      events.push({ kind: 'subagent_spawned', agentId: `s${i}`, parentAgentId: 'lead', personaId: 'general-purpose', description: 'x' });
    }
    const scene = sceneModel(project(run('r1', events)));
    const labels = scene.filter((a) => !a.resident).slice(0, PERSONAS.length).map((a) => a.label.split('\n')[0]);
    expect(new Set(labels).size).toBe(PERSONAS.length);
    expect(scene.some((a) => a.resident)).toBe(false);
  });

  it('when the run ends, the lead goes back to its desk and its subagents leave', () => {
    const scene = sceneModel(project(run('r1', [...story, { kind: 'run_completed', summary: 'ok' }])));
    expect(scene.filter((a) => !a.resident).map((a) => [a.key, a.zone, a.state])).toEqual([['r1/lead', null, 'completed']]);
  });

  it('shows the whole team idle at their desks before any run', () => {
    const scene = sceneModel(EMPTY_WORLD);
    expect(scene).toHaveLength(PERSONAS.length);
    for (const persona of PERSONAS) {
      expect(scene).toContainEqual(expect.objectContaining({
        key: `resident/${persona.id}`, resident: true, state: 'idle', zone: null,
        x: persona.seat.x * 32 + 16, y: persona.seat.y * 32 + 16, focused: false, toolCue: null, chatCue: null,
      }));
    }
  });

  it('shows a persona once: as the agent using it, not also idle at its desk', () => {
    const scene = sceneModel(project(run('r1', story)));
    expect(scene).toHaveLength(PERSONAS.length);
    expect(scene.filter((a) => !a.resident).map((a) => a.key)).toEqual(['r1/lead', 'r1/tu-1']);
    expect(scene.map((a) => a.key)).not.toContain(`resident/${LEAD_PERSONA_ID}`);
    expect(scene.map((a) => a.key)).not.toContain('resident/jordan');
  });

  it('spreads agents sharing a zone over distinct spots', () => {
    expect(zoneSlot('research-lab', 0)).not.toEqual(zoneSlot('research-lab', 1));
  });
});

describe('sceneModel: the original choreography, from real events', () => {
  const spawn: DomainEvent = { kind: 'subagent_spawned', agentId: 'tu-1', parentAgentId: 'lead', personaId: 'jordan', description: 'Build the form' };
  const working = (scene: ReturnType<typeof sceneModel>): string[] => scene.filter((a) => !a.resident).map((a) => a.key);

  it('brings a new subagent to the planning room for its brief until it starts working', () => {
    const briefed = sceneModel(project(run('r1', [started(), spawn])));
    expect(briefed.find((a) => a.key === 'r1/tu-1')).toMatchObject({ zone: 'planning' });
    const busy = sceneModel(project(run('r1', [started(), spawn, { kind: 'tool_used', agentId: 'tu-1', toolUseId: 't1', tool: 'Edit', summary: 'Edit: a', filePath: 'a' }])));
    expect(busy.find((a) => a.key === 'r1/tu-1')).toMatchObject({ zone: 'code-workshop' });
  });

  it('lets a finished subagent report back, then leave once the lead moves on or the run ends', () => {
    const done: DomainEvent[] = [started(), spawn, { kind: 'subagent_completed', agentId: 'tu-1', status: 'completed' }];
    expect(working(sceneModel(project(run('r1', done))))).toEqual(['r1/lead', 'r1/tu-1']);
    const movedOn = [...done, { kind: 'agent_message', agentId: 'lead', text: 'Next.' } as DomainEvent];
    expect(working(sceneModel(project(run('r1', movedOn))))).toEqual(['r1/lead']);
    // Its teammate is back at the desk, idle.
    expect(sceneModel(project(run('r1', movedOn))).map((a) => a.key)).toContain('resident/jordan');
    const ended = [...done, { kind: 'run_completed', summary: 'ok' } as DomainEvent];
    expect(working(sceneModel(project(run('r1', ended))))).toEqual(['r1/lead']);
  });

  it('sends mail when the lead hands out work and when the subagent reports back', () => {
    const events: DomainEvent[] = [started(), spawn, { kind: 'subagent_completed', agentId: 'tu-1', status: 'completed' }];
    expect(sceneExtras(project(run('r1', events))).mail).toEqual([
      { key: 'r1/2', from: 'r1/lead', to: 'r1/tu-1' },
      { key: 'r1/3', from: 'r1/tu-1', to: 'r1/lead' },
    ]);
    const failed: DomainEvent[] = [started(), spawn, { kind: 'subagent_completed', agentId: 'tu-1', status: 'failed' }];
    expect(sceneExtras(project(run('r1', failed))).mail).toHaveLength(1);
  });

  it("puts the run's prompt in your speech bubble", () => {
    expect(sceneExtras(EMPTY_WORLD).youSay).toBeNull();
    expect(sceneExtras(project(run('r1', [started()]))).youSay).toEqual({ key: 'r1', text: 'Add a login page' });
  });
});

describe('talking to the lead during a run', () => {
  it('logs your message, says it over your character, and walks the lead to your desk with its reply', () => {
    const events: DomainEvent[] = [started(), { kind: 'user_message', text: 'also the docs' }];
    const asked = project(run('r1', events));
    expect(asked.log.at(-1)).toMatchObject({ kind: 'user_message', text: 'also the docs', agentKey: null });
    expect(sceneExtras(asked).youSay).toEqual({ key: 'r1/2', text: 'also the docs' });

    const replied = project(run('r1', [...events, { kind: 'agent_message', agentId: 'lead', text: 'Sure, docs too.' }]));
    expect(sceneModel(replied).find((a) => a.key === 'r1/lead')).toMatchObject({ zone: 'message-center', state: 'communicating' });

    const backToWork = project(run('r1', [...events, { kind: 'agent_message', agentId: 'lead', text: 'Sure.' }, { kind: 'tool_used', agentId: 'lead', toolUseId: 't', tool: 'Read', summary: 'Read: a', filePath: 'a' }]));
    expect(sceneModel(backToWork).find((a) => a.key === 'r1/lead')).toMatchObject({ zone: 'research-lab' });
  });
});

describe('questions from the lead', () => {
  it('opens a question, sends the lead to your desk to wait, and closes it when answered or when the run ends', () => {
    const question = { question: 'Which colour?', header: 'Colour', options: [{ label: 'Red', description: '' }, { label: 'Blue', description: '' }], multiSelect: false };
    const asked: DomainEvent[] = [started(), { kind: 'question_asked', requestId: 'q1', agentId: 'lead', questions: [question] }];
    const open = project(run('r1', asked));
    expect(open.questions).toEqual({ q1: { requestId: 'q1', runId: 'r1', agentKey: 'r1/lead', questions: [question] } });
    expect(sceneModel(open).find((a) => a.key === 'r1/lead')).toMatchObject({ zone: 'message-center', state: 'waiting' });
    expect(open.log.at(-1)?.text).toBe('Asks: Which colour?');

    const answered = project(run('r1', [...asked, { kind: 'question_answered', requestId: 'q1', answers: { 'Which colour?': 'Blue' }, answeredBy: 'user' }]));
    expect(answered.questions).toEqual({});
    expect(answered.log.at(-1)?.text).toBe('You answered: Blue');
    expect(project(run('r1', [...asked, { kind: 'run_failed', reason: 'cancelled', message: 'x' }])).questions).toEqual({});
  });
});

describe('task board', () => {
  it("keeps the run's task list: created in order, moved by updates, gone when deleted", () => {
    const events: DomainEvent[] = [
      started(),
      { kind: 'board_task', agentId: 'lead', taskId: '1', subject: 'Design the form', status: 'pending' },
      { kind: 'board_task', agentId: 'lead', taskId: '2', subject: 'Wire the API', status: 'pending' },
      { kind: 'board_task', agentId: 'lead', taskId: '3', subject: 'Scrap me', status: 'pending' },
      { kind: 'board_task', agentId: 'lead', taskId: '1', status: 'completed' },
      { kind: 'board_task', agentId: 'lead', taskId: '2', status: 'in_progress' },
      { kind: 'board_task', agentId: 'lead', taskId: '3', status: 'deleted' },
    ];
    const state = project(run('r1', events));
    expect(state.runs.r1?.board).toEqual([
      { taskId: '1', subject: 'Design the form', status: 'completed', agentKey: 'r1/lead' },
      { taskId: '2', subject: 'Wire the API', status: 'in_progress', agentKey: 'r1/lead' },
    ]);
    expect(state.log.find((l) => l.seq === 5)?.text).toBe('Task done: Design the form');
  });
});

describe('team roster', () => {
  it('has a persona on the map for every teammate the lead can call', () => {
    for (const member of TEAM) expect(PERSONAS.map((p) => p.id)).toContain(member.id);
  });
});

describe('zoneSlot', () => {
  it("uses the room's own standing spots in order, and never leaves the room", () => {
    // code-workshop's first spot is tile (2, 11), in front of a hot desk (32 px tiles).
    expect(zoneSlot('code-workshop', 0)).toEqual({ x: 2 * 32 + 16, y: 11 * 32 + 16 });
    for (let i = 0; i < 40; i++) {
      const { x, y } = zoneSlot('code-workshop', i);
      expect(x).toBeGreaterThan(32);
      expect(x).toBeLessThan(9 * 32);
      expect(y).toBeGreaterThan(8 * 32);
      expect(y).toBeLessThan(19 * 32);
    }
  });
});
