import { z } from 'zod';

/**
 * The lead's teammates, offered to it as Claude Code subagents. The id is the subagent type the lead
 * asks for, and the map's persona of the same id draws that teammate.
 */
export const TEAM = [
  { id: 'sujin', name: 'Sujin', role: 'Product Manager', focus: 'requirements, scope, acceptance criteria and trade-offs' },
  { id: 'alex', name: 'Alex', role: 'Frontend Engineer', focus: 'UI code, components, styling and browser behaviour' },
  { id: 'jordan', name: 'Jordan', role: 'Backend Engineer', focus: 'APIs, server code, data models and persistence' },
  { id: 'hana', name: 'Hana', role: 'Full-Stack Developer', focus: 'features that cross the frontend and the backend' },
  { id: 'taeho', name: 'Taeho', role: 'Mobile Engineer', focus: 'iOS, Android and cross-platform app code' },
  { id: 'riley', name: 'Riley', role: 'QA Engineer', focus: 'tests, reproducing bugs and checking behaviour' },
  { id: 'yuna', name: 'Yuna', role: 'UI/UX Designer', focus: 'user flows, layout, accessibility and visual consistency' },
  { id: 'casey', name: 'Casey', role: 'Data Engineer', focus: 'data pipelines, SQL, schemas and data quality' },
  { id: 'seungwoo', name: 'Seungwoo', role: 'AI/ML Engineer', focus: 'models, prompts, evaluation and ML code' },
  { id: 'dana', name: 'Dana', role: 'Security Engineer', focus: 'vulnerabilities, secrets, auth and safe defaults' },
  { id: 'sam', name: 'Sam', role: 'DevOps / SRE', focus: 'builds, CI, deployment, infrastructure and reliability' },
  { id: 'minjun', name: 'Minjun', role: 'Platform Engineer', focus: 'architecture, shared libraries and developer tooling' },
  { id: 'nari', name: 'Nari', role: 'Technical Writer', focus: 'documentation, READMEs, comments and changelogs' },
] as const;

export const TeamMemberId = z.enum(TEAM.map((m) => m.id) as [string, ...string[]]);

/** How the lead splits the work: alone, across parallel subagents, or with chosen teammates. Absent: its own call. */
export const Strategy = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('single') }),
  z.strictObject({ kind: z.literal('subagents'), /** Most subagents at once. */ count: z.number().int().min(1).max(8) }),
  z.strictObject({
    kind: z.literal('team'),
    /** Most teammates to involve. */
    size: z.number().int().min(1).max(TEAM.length).optional(),
    /** Teammates to choose from; all when absent. */
    members: z.array(TeamMemberId).min(1).optional(),
  }),
]);
export type Strategy = z.infer<typeof Strategy>;
