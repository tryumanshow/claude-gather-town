import { describe, expect, it } from 'vitest';
import { coverRect, fitWithin } from '../background.ts';

describe('coverRect', () => {
  it('scales an image to cover the whole area, centred, keeping its shape', () => {
    expect(coverRect(1000, 500, 400, 400)).toEqual({ x: 200, y: 200, width: 800, height: 400 });
    expect(coverRect(400, 800, 800, 400)).toEqual({ x: 400, y: 200, width: 800, height: 1600 });
  });
});

describe('fitWithin', () => {
  it('shrinks a large picture to fit the longest side, and leaves a small one as is', () => {
    expect(fitWithin(4096, 2048, 2048)).toEqual({ width: 2048, height: 1024 });
    expect(fitWithin(800, 600, 2048)).toEqual({ width: 800, height: 600 });
  });
});
