import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MAX_VIEW_BYTES, ensureGitRepository, listFolder, readTextFile } from '../workspaceFiles.js';

const dir = (): string => mkdtempSync(join(tmpdir(), 'files-'));

describe('workspace files', () => {
  it('lists folders first, then files by name, without .git', () => {
    const root = dir();
    mkdirSync(join(root, '.git'));
    mkdirSync(join(root, 'src'));
    writeFileSync(join(root, 'b.txt'), 'b');
    writeFileSync(join(root, 'a.txt'), 'a');
    expect(listFolder(root).map((e) => [e.name, e.isDirectory])).toEqual([['src', true], ['a.txt', false], ['b.txt', false]]);
  });

  it('reads text, and refuses binary and oversized files with a reason', () => {
    const root = dir();
    writeFileSync(join(root, 'ok.ts'), 'export const x = 1;\n');
    writeFileSync(join(root, 'image.png'), Buffer.from([0x89, 0x50, 0x00, 0x01]));
    writeFileSync(join(root, 'big.log'), 'x'.repeat(MAX_VIEW_BYTES + 1));
    expect(readTextFile(join(root, 'ok.ts'))).toEqual({ text: 'export const x = 1;\n' });
    expect(readTextFile(join(root, 'image.png'))).toEqual({ error: 'Binary file; not shown.' });
    expect(readTextFile(join(root, 'big.log'))).toEqual({ error: expect.stringMatching(/Too large/) });
  });

  it('makes a new project folder a git repository with a first commit, and leaves a repository alone', () => {
    const root = dir();
    ensureGitRepository(root);
    expect(execFileSync('git', ['rev-list', '--count', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim()).toBe('1');
    ensureGitRepository(root);
    expect(execFileSync('git', ['rev-list', '--count', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim()).toBe('1');
  });
});
