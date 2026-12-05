import { MAP_HEIGHT, MAP_WIDTH } from './mapConfig.ts';

/** The user's own character: walks with the arrow keys or WASD, in tile space. */

/** Tiles per second. */
export const PLAYER_SPEED = 4;
/** How close to a wall the player may walk, in tiles. */
const MARGIN = 0.6;

export type Facing = 'up' | 'down' | 'left' | 'right';

interface Point { x: number; y: number }

/** Screen direction of each key, as a step in tile space (the map is drawn isometric). */
const STEPS: ReadonlyArray<{ codes: readonly string[]; facing: Facing; dx: number; dy: number }> = [
  { codes: ['ArrowUp', 'KeyW'], facing: 'up', dx: -1, dy: -1 },
  { codes: ['ArrowDown', 'KeyS'], facing: 'down', dx: 1, dy: 1 },
  { codes: ['ArrowLeft', 'KeyA'], facing: 'left', dx: -1, dy: 1 },
  { codes: ['ArrowRight', 'KeyD'], facing: 'right', dx: 1, dy: -1 },
];

/** Where the player is after `seconds` with `keys` held, and which way it faces (null when standing). */
export function stepPlayer(at: Point, keys: ReadonlySet<string>, seconds: number): { position: Point; facing: Facing | null } {
  let dx = 0;
  let dy = 0;
  let facing: Facing | null = null;
  for (const step of STEPS) {
    if (!step.codes.some((code) => keys.has(code))) continue;
    dx += step.dx;
    dy += step.dy;
    facing ??= step.facing;
  }
  const length = Math.hypot(dx, dy);
  if (length === 0) return { position: at, facing: null };
  const distance = PLAYER_SPEED * seconds;
  return {
    position: {
      x: Math.min(MAP_WIDTH - MARGIN, Math.max(MARGIN, at.x + (dx / length) * distance)),
      y: Math.min(MAP_HEIGHT - MARGIN, Math.max(MARGIN, at.y + (dy / length) * distance)),
    },
    facing,
  };
}
