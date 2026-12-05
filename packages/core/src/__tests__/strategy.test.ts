import { TEAM } from '@theater/protocol';
import { describe, expect, it } from 'vitest';
import { strategyOptions } from '../domain/strategy.js';

describe('strategyOptions', () => {
  it('offers every teammate as a subagent and leaves the split to the lead by default', () => {
    const options = strategyOptions(undefined);
    expect(options.delegate).toBe(true);
    expect(Object.keys(options.agents)).toEqual(TEAM.map((m) => m.id));
    expect(options.agents.jordan).toMatchObject({ description: expect.stringContaining('Backend Engineer') });
    expect(options.instruction).toBeUndefined();
  });

  it('works alone in a single run: no delegation tools and no teammates', () => {
    expect(strategyOptions({ kind: 'single' })).toEqual({ delegate: false, agents: {}, instruction: expect.stringMatching(/yourself/i) });
  });

  it('asks for up to N parallel subagents', () => {
    const options = strategyOptions({ kind: 'subagents', count: 3 });
    expect(options.delegate).toBe(true);
    expect(options.instruction).toMatch(/up to 3 subagents/);
  });

  it('limits a team run to the chosen teammates and size', () => {
    const options = strategyOptions({ kind: 'team', size: 2, members: ['alex', 'riley', 'dana'] });
    expect(Object.keys(options.agents)).toEqual(['alex', 'riley', 'dana']);
    expect(options.instruction).toMatch(/up to 2 of your teammates/);
    expect(options.instruction).toMatch(/Alex \(Frontend Engineer\)/);
  });
});
