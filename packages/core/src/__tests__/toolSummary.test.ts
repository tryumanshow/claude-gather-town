import { describe, expect, it } from 'vitest';
import { summarizeTool } from '../domain/toolSummary.js';

describe('summarizeTool', () => {
  it('shows a path inside the workspace relative to it', () => {
    expect(summarizeTool('Read', { file_path: '/work/repo/src/app.ts' }, ['/work/repo'])).toBe('Read: src/app.ts');
  });

  it('matches any of the workspace roots, such as its resolved symlink', () => {
    const roots = ['/var/tmp/repo', '/private/var/tmp/repo'];
    expect(summarizeTool('Grep', { pattern: 'auth', path: '/private/var/tmp/repo/src' }, roots)).toBe('Grep: src');
    expect(summarizeTool('Glob', { path: '/var/tmp/repo' }, roots)).toBe('Glob: .');
  });

  it('understands Windows separators', () => {
    expect(summarizeTool('Edit', { file_path: 'C:\\work\\repo\\src\\a.ts' }, ['C:\\work\\repo'])).toBe('Edit: src\\a.ts');
  });

  it('keeps paths outside the workspace, and lookalike siblings, absolute', () => {
    expect(summarizeTool('Read', { file_path: '/etc/hosts' }, ['/work/repo'])).toBe('Read: /etc/hosts');
    expect(summarizeTool('Read', { file_path: '/work/repo-old/a.ts' }, ['/work/repo'])).toBe('Read: /work/repo-old/a.ts');
  });

  it('leaves commands, patterns and paths without roots as they are', () => {
    expect(summarizeTool('Bash', { command: 'cat /work/repo/a.ts' }, ['/work/repo'])).toBe('Bash: cat /work/repo/a.ts');
    expect(summarizeTool('Read', { file_path: '/work/repo/a.ts' })).toBe('Read: /work/repo/a.ts');
  });
});
