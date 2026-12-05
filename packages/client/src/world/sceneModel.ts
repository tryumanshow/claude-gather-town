import type { ZoneName } from '../game/mapConfig.ts';
import { TILE_SIZE, ZONES } from '../game/mapConfig.ts';
import type { Persona } from './personas.ts';
import { LEAD_PERSONA_ID, PERSONAS } from './personas.ts';
import type { Activity, AgentView, WorldState } from './worldState.ts';
import { focusRun } from './worldState.ts';

/**
 * What the game scene should show, derived from WorldState with no clock or randomness.
 * The scene compares this with what it shows and animates the difference; it decides nothing.
 */

export type SceneState = 'thinking' | 'acting' | 'communicating' | 'waiting' | 'completed' | 'failed' | 'idle';

export interface SceneAgent {
  key: string;
  label: string;
  color: string;
  spriteType: string;
  x: number;
  y: number;
  /** null when the agent sits at its own desk. */
  zone: ZoneName | null;
  state: SceneState;
  /** Changes (by seq) whenever the agent uses a tool; the scene shows a short cue. */
  toolCue: { seq: number; tool: string } | null;
  chatCue: { seq: number; text: string } | null;
  /** The agent that acted last in a running run; the scene marks it. At most one is set. */
  focused: boolean;
  /**
   * A teammate idle at its desk: a persona no agent of the focused run is using. Decoration, not an
   * agent; the scene draws it dimmed. It disappears when an agent takes the persona.
   */
  resident: boolean;
}


const ZONE_FOR_ACTIVITY: Partial<Record<Activity, ZoneName>> = {
  researching: 'research-lab',
  coding: 'code-workshop',
  running: 'tool-forge',
  waiting: 'message-center',
  replying: 'message-center',
  delegating: 'planning',
};

function sceneState(agent: AgentView): SceneState {
  if (agent.status === 'done') return 'completed';
  if (agent.status === 'failed') return 'failed';
  if (agent.status === 'stopped') return 'idle';
  switch (agent.activity) {
    case 'talking':
    case 'replying': return 'communicating';
    case 'waiting': return 'waiting';
    case 'researching':
    case 'coding':
    case 'running':
    case 'delegating': return 'acting';
    case 'idle': return 'idle';
    case 'thinking': return 'thinking';
  }
}

const centre = (tile: number): number => tile * TILE_SIZE + TILE_SIZE / 2;

/**
 * The i-th standing spot inside a zone: the room's own spots (clear of its furniture) in order when it
 * has them; otherwise spots two tiles apart, nearest to the zone's centre first.
 */
export function zoneSlot(zoneName: ZoneName, index: number): { x: number; y: number } {
  const zone = ZONES.find((z) => z.name === zoneName)!;
  if (zone.spots && zone.spots.length > 0) {
    const [tx, ty] = zone.spots[index % zone.spots.length]!;
    return { x: centre(tx), y: centre(ty) };
  }
  const cx = zone.x + zone.width / 2;
  const cy = zone.y + zone.height / 2;
  const spots: Array<{ tx: number; ty: number }> = [];
  for (let ty = zone.y + 1; ty < zone.y + zone.height - 1; ty += 2) {
    for (let tx = zone.x + 1; tx < zone.x + zone.width - 1; tx += 2) spots.push({ tx, ty });
  }
  if (spots.length === 0) spots.push({ tx: Math.floor(cx), ty: Math.floor(cy) });
  const distance = (p: { tx: number; ty: number }): number => (p.tx + 0.5 - cx) ** 2 + (p.ty + 0.5 - cy) ** 2;
  spots.sort((a, b) => distance(a) - distance(b) || a.ty - b.ty || a.tx - b.tx);
  const spot = spots[index % spots.length]!;
  return { x: centre(spot.tx), y: centre(spot.ty) };
}

/**
 * Gives each agent a persona: the lead gets LEAD_PERSONA_ID, a subagent gets the persona named by
 * its subagent_type when that one is free, otherwise the first free persona. Agents are taken in
 * order of appearance, so the assignment never changes as a run goes on.
 */
export function assignPersonas(agents: readonly AgentView[]): Map<string, Persona> {
  const byOrder = [...agents].sort((a, b) => a.order - b.order);
  const taken = new Set<string>();
  const result = new Map<string, Persona>();
  for (const agent of byOrder) {
    const wanted = agent.parentKey === null ? LEAD_PERSONA_ID : agent.personaId;
    const persona = PERSONAS.find((p) => p.id === wanted && !taken.has(p.id))
      ?? PERSONAS.find((p) => !taken.has(p.id))
      ?? PERSONAS[agent.order % PERSONAS.length]!;
    taken.add(persona.id);
    result.set(agent.key, persona);
  }
  return result;
}

/** Persona name, plus the role the agent was spawned as when the persona does not already say it. */
function agentLabel(agent: AgentView, persona: Persona): string {
  if (agent.parentKey === null) return `${persona.name}\nLead`;
  return agent.personaId === persona.id ? persona.name : `${persona.name}\n${agent.label}`;
}

/** The working agent with the latest event; the earliest to appear wins a tie, so the lead before its subagents. */
function latestActive(agents: readonly AgentView[]): string | null {
  let best: AgentView | null = null;
  for (const agent of agents) {
    if (agent.status === 'active' && (!best || agent.lastActiveSeq > best.lastActiveSeq)) best = agent;
  }
  return best?.key ?? null;
}

/** Personas no agent is using, idle at their desks. */
function residents(taken: ReadonlySet<string>): SceneAgent[] {
  return PERSONAS.filter((p) => !taken.has(p.id)).map((persona) => ({
    key: `resident/${persona.id}`,
    label: persona.name,
    color: persona.color,
    spriteType: persona.spriteType,
    x: centre(persona.seat.x),
    y: centre(persona.seat.y),
    zone: null,
    state: 'idle',
    toolCue: null,
    chatCue: null,
    focused: false,
    resident: true,
  }));
}

/** The focused run's agents, then the teammates no agent is using, idle at their desks. */
/**
 * Whether an agent is still on the map. A subagent that finished stays to report back, then leaves
 * once its lead acts again or the run ends, as the original app's temporary agents did.
 */
function onMap(agent: AgentView, lead: AgentView | undefined, runRunning: boolean): boolean {
  if (agent.parentKey === null || agent.endedSeq === null) return true;
  if (!runRunning) return false;
  return !lead || lead.lastActiveSeq <= agent.endedSeq;
}

/** The zone an agent works in right now, or null at its desk. A new subagent gets its brief in planning. */
function workZone(agent: AgentView): ZoneName | null {
  if (agent.status !== 'active') return null;
  if (agent.parentKey !== null && agent.lastTool === null) return 'planning';
  return ZONE_FOR_ACTIVITY[agent.activity] ?? null;
}

export function sceneModel(state: WorldState): SceneAgent[] {
  const run = focusRun(state);
  if (!run) return residents(new Set());
  const all = Object.values(state.agents).filter((a) => a.runId === run.runId).sort((a, b) => a.order - b.order);
  const lead = all.find((a) => a.parentKey === null);
  const agents = all.filter((a) => onMap(a, lead, run.status === 'running'));
  const personas = assignPersonas(agents);
  const focusKey = run.status === 'running' ? latestActive(agents) : null;
  const zoneCounts = new Map<ZoneName, number>();

  const working: SceneAgent[] = agents.map((agent) => {
    const persona = personas.get(agent.key)!;
    const zone = workZone(agent);
    let position = { x: centre(persona.seat.x), y: centre(persona.seat.y) };
    if (zone) {
      const index = zoneCounts.get(zone) ?? 0;
      zoneCounts.set(zone, index + 1);
      position = zoneSlot(zone, index);
    }
    return {
      key: agent.key,
      label: agentLabel(agent, persona),
      color: persona.color,
      spriteType: persona.spriteType,
      x: position.x,
      y: position.y,
      zone,
      state: sceneState(agent),
      toolCue: agent.lastTool && { seq: agent.lastTool.seq, tool: agent.lastTool.tool },
      chatCue: agent.lastMessage,
      focused: agent.key === focusKey,
      resident: false,
    };
  });
  const taken = new Set([...personas.values()].map((p) => p.id));
  return [...working, ...residents(taken)];
}

/** Mail flying between two agents: work handed out, and a finished subagent's report coming back. */
export interface SceneMail {
  key: string;
  from: string;
  to: string;
}

/** What the scene shows besides agents: mail between them, and the prompt in your speech bubble. */
export function sceneExtras(state: WorldState): { mail: SceneMail[]; youSay: { key: string; text: string } | null } {
  const run = focusRun(state);
  if (!run) return { mail: [], youSay: null };
  const mail: SceneMail[] = [];
  const agents = Object.values(state.agents).filter((a) => a.runId === run.runId && a.parentKey !== null);
  for (const agent of agents) {
    mail.push({ key: `${run.runId}/${agent.spawnedSeq}`, from: agent.parentKey!, to: agent.key });
    if (agent.status === 'done' && agent.endedSeq !== null) {
      mail.push({ key: `${run.runId}/${agent.endedSeq}`, from: agent.key, to: agent.parentKey! });
    }
  }
  mail.sort((a, b) => a.key.localeCompare(b.key, undefined, { numeric: true }));
  const youSay = run.lastUserMessage
    ? { key: `${run.runId}/${run.lastUserMessage.seq}`, text: run.lastUserMessage.text }
    : { key: run.runId, text: run.prompt };
  return { mail, youSay };
}

/** Everything the game scene draws. `live` is false while past runs load, so they appear without their effects. */
export interface Scene {
  agents: readonly SceneAgent[];
  mail: readonly SceneMail[];
  youSay: { key: string; text: string } | null;
  live: boolean;
}

export const EMPTY_SCENE: Scene = { agents: [], mail: [], youSay: null, live: false };
