/** The office map: tile grid and the named zones agents walk between. */
export const TILE_SIZE = 32;
export const MAP_WIDTH = 28; // tiles
export const MAP_HEIGHT = 20; // tiles

/**
 * Rooms an agent walks to for what it is doing (see sceneModel's ZONE_FOR_ACTIVITY), plus `desks`,
 * where every teammate sits. The user's own desk is the Message Center at the front, so an agent
 * waiting for permission walks over to the user.
 */
export type ZoneName = 'desks' | 'planning' | 'code-workshop' | 'research-lab' | 'tool-forge' | 'message-center';

export interface ZoneDefinition {
  name: ZoneName;
  label: string;
  /** Top-left corner and size, in tiles. */
  x: number;
  y: number;
  width: number;
  height: number;
  color: string;
  /** Where agents stand, in tiles, clear of the room's furniture; taken in order. */
  spots?: ReadonlyArray<readonly [number, number]>;
}

/** Isometric back walls run along x = 0 and y = 0, so tall furniture sits in the low-x, low-y rooms. */
export const ZONES: ZoneDefinition[] = [
  { name: 'research-lab',   label: 'Research Lab',   x: 1,  y: 1,  width: 9,  height: 6,  color: '#1ABC9C', spots: [[3, 3], [7, 3], [2, 5], [7, 5], [4, 6], [6, 6]] },
  { name: 'tool-forge',     label: 'Tool Forge',     x: 11, y: 1,  width: 9,  height: 5,  color: '#E74C3C', spots: [[13, 3], [16, 3], [12, 4], [18, 4], [14, 5], [17, 5]] },
  { name: 'planning',       label: 'Planning Room',  x: 21, y: 1,  width: 7,  height: 8,  color: '#9B59B6', spots: [[22, 4], [26, 4], [22, 6], [26, 6], [24, 8], [22, 8]] },
  { name: 'code-workshop',  label: 'Code Workshop',  x: 1,  y: 8,  width: 8,  height: 11, color: '#4A90D9', spots: [[2, 11], [5, 11], [2, 14], [5, 14], [2, 17], [5, 17]] },
  { name: 'desks',          label: 'Team Desks',     x: 10, y: 7,  width: 10, height: 10, color: '#7F8C8D' },
  { name: 'message-center', label: 'Your Desk',      x: 21, y: 11, width: 7,  height: 8,  color: '#E91E63', spots: [[22, 15], [22, 17], [24, 17], [21, 13], [23, 18], [25, 18]] },
];
