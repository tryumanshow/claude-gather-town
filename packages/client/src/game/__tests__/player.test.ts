import { describe, expect, it } from 'vitest';
import { MAP_HEIGHT, MAP_WIDTH } from '../mapConfig.ts';
import { PLAYER_SPEED, stepPlayer } from '../player.ts';

const at = { x: 10, y: 10 };
const keys = (...codes: string[]): ReadonlySet<string> => new Set(codes);

describe('stepPlayer', () => {
  it('stays put with no movement key', () => {
    expect(stepPlayer(at, keys(), 1)).toEqual({ position: at, facing: null });
  });

  it('moves up the screen on the up arrow or W: both tile coordinates shrink', () => {
    for (const code of ['ArrowUp', 'KeyW']) {
      const { position, facing } = stepPlayer(at, keys(code), 0.5);
      expect(facing).toBe('up');
      expect(position.x).toBeCloseTo(at.x - (PLAYER_SPEED * 0.5) / Math.SQRT2);
      expect(position.y).toBeCloseTo(at.y - (PLAYER_SPEED * 0.5) / Math.SQRT2);
    }
  });

  it('moves right on the screen along the tile x axis minus y', () => {
    const { position, facing } = stepPlayer(at, keys('ArrowRight'), 0.5);
    expect(facing).toBe('right');
    expect(position.x).toBeGreaterThan(at.x);
    expect(position.y).toBeLessThan(at.y);
  });

  it('keeps the same speed on a diagonal', () => {
    const { position } = stepPlayer(at, keys('ArrowUp', 'ArrowRight'), 0.5);
    expect(Math.hypot(position.x - at.x, position.y - at.y)).toBeCloseTo(PLAYER_SPEED * 0.5);
  });

  it('never leaves the office', () => {
    expect(stepPlayer({ x: 1, y: 1 }, keys('ArrowUp'), 10).position).toEqual({ x: 0.6, y: 0.6 });
    expect(stepPlayer({ x: MAP_WIDTH - 1, y: MAP_HEIGHT - 1 }, keys('ArrowDown'), 10).position).toEqual({ x: MAP_WIDTH - 0.6, y: MAP_HEIGHT - 0.6 });
  });
});
