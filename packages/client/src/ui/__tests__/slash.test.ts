import { describe, expect, it } from 'vitest';
import { parseSlash } from '../slash.ts';

describe('parseSlash', () => {
  it('passes a plain prompt through with no strategy', () => {
    expect(parseSlash('fix the login bug')).toEqual({ prompt: 'fix the login bug' });
  });

  it('reads /single and /subagent with its parallel count (3 by default)', () => {
    expect(parseSlash('/single tidy the README')).toEqual({ prompt: 'tidy the README', strategy: { kind: 'single' } });
    expect(parseSlash('/subagent --parallel 4 audit every package')).toEqual({ prompt: 'audit every package', strategy: { kind: 'subagents', count: 4 } });
    expect(parseSlash('/subagent audit')).toEqual({ prompt: 'audit', strategy: { kind: 'subagents', count: 3 } });
  });

  it('reads /team with size and roles, matching teammates by id, name or role word', () => {
    expect(parseSlash('/team --size 2 --roles frontend,Jordan,qa build signup')).toEqual({
      prompt: 'build signup', strategy: { kind: 'team', size: 2, members: ['alex', 'jordan', 'riley'] },
    });
    expect(parseSlash('/team build signup')).toEqual({ prompt: 'build signup', strategy: { kind: 'team' } });
  });

  it('explains what is wrong instead of guessing', () => {
    expect(parseSlash('/team --roles astronaut go')).toEqual({ error: 'No teammate matches "astronaut".' });
    expect(parseSlash('/subagent --parallel 99 go')).toEqual({ error: '--parallel takes 1 to 8.' });
    expect(parseSlash('/single')).toEqual({ error: 'Add what to do after /single.' });
    expect(parseSlash('/dance now')).toEqual({ error: 'Unknown command /dance. Try /single, /subagent or /team.' });
  });
});
