import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { GitWorkspaces, runBranch } from '../adapters/gitWorkspaces.js';

const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd, encoding: 'utf8' }).trim();

function makeRepo(): { repo: string; workspaces: GitWorkspaces } {
  const root = mkdtempSync(join(tmpdir(), 'gw-'));
  const repo = join(root, 'repo');
  execFileSync('git', ['init', '-q', '-b', 'main', repo]);
  writeFileSync(join(repo, 'a.txt'), 'one\n');
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', 'init');
  return { repo, workspaces: new GitWorkspaces(join(root, 'worktrees')) };
}

describe('GitWorkspaces', { timeout: 20_000 }, () => {
  it('gives a write run its own worktree on its own branch, leaving the user tree untouched', async () => {
    const { repo, workspaces } = makeRepo();
    const { cwd } = await workspaces.prepare('r1', repo, 'write');

    expect(cwd).not.toBe(repo);
    expect(git(cwd, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe(runBranch('r1'));
    writeFileSync(join(cwd, 'a.txt'), 'changed by agent\n');
    expect(readFileSync(join(repo, 'a.txt'), 'utf8')).toBe('one\n');
  });

  it('gives the run its folder as a real path, as Claude Code reports file paths (macOS /var is /private/var)', async () => {
    const { repo, workspaces } = makeRepo();
    const write = await workspaces.prepare('r-real', repo, 'write');
    expect(write.cwd).toBe(realpathSync(write.cwd));
    const read = await workspaces.prepare('r-read', repo, 'read');
    expect(read.cwd).toBe(realpathSync(repo));
  });

  it("lists what a run changed: new, edited and deleted files, committed by the agent or not", async () => {
    const { repo, workspaces } = makeRepo();
    const { cwd } = await workspaces.prepare('r-changes', repo, 'write');
    writeFileSync(join(cwd, 'made-by-shell.txt'), 'hi');
    writeFileSync(join(cwd, 'a.txt'), 'changed');
    mkdirSync(join(cwd, 'src'));
    writeFileSync(join(cwd, 'src', 'committed.ts'), 'x');
    git(cwd, 'add', 'src/committed.ts');
    git(cwd, '-c', 'user.name=a', '-c', 'user.email=a@a', 'commit', '-q', '-m', 'agent commit');
    git(cwd, 'mv', 'src/committed.ts', 'src/renamed.ts');
    expect(await workspaces.changes({ runId: 'r-changes', workspacePath: repo, cwd })).toEqual(['a.txt', 'made-by-shell.txt', 'src/committed.ts', 'src/renamed.ts']);
  });

  it('merges the run into the workspace and removes the worktree and branch', async () => {
    const { repo, workspaces } = makeRepo();
    const { cwd } = await workspaces.prepare('r1', repo, 'write');
    writeFileSync(join(cwd, 'b.txt'), 'new file\n');

    const result = await workspaces.finish({ runId: 'r1', workspacePath: repo, cwd, action: 'merge' });

    expect(result.outcome).toBe('merged');
    expect(readFileSync(join(repo, 'b.txt'), 'utf8')).toBe('new file\n');
    expect(existsSync(cwd)).toBe(false);
    expect(git(repo, 'branch', '--list', runBranch('r1'))).toBe('');
  });

  it('discards a run without touching the workspace', async () => {
    const { repo, workspaces } = makeRepo();
    const { cwd } = await workspaces.prepare('r1', repo, 'write');
    writeFileSync(join(cwd, 'a.txt'), 'thrown away\n');

    expect((await workspaces.finish({ runId: 'r1', workspacePath: repo, cwd, action: 'discard' })).outcome).toBe('discarded');
    expect(readFileSync(join(repo, 'a.txt'), 'utf8')).toBe('one\n');
    expect(existsSync(cwd)).toBe(false);
  });

  it('reports nothing_to_merge when the run changed nothing', async () => {
    const { repo, workspaces } = makeRepo();
    const { cwd } = await workspaces.prepare('r1', repo, 'write');
    expect((await workspaces.finish({ runId: 'r1', workspacePath: repo, cwd, action: 'merge' })).outcome).toBe('nothing_to_merge');
    expect(existsSync(cwd)).toBe(false);
  });

  it('rolls back a conflicting merge and keeps the worktree for the user', async () => {
    const { repo, workspaces } = makeRepo();
    const { cwd } = await workspaces.prepare('r1', repo, 'write');
    writeFileSync(join(cwd, 'a.txt'), 'agent version\n');
    writeFileSync(join(repo, 'a.txt'), 'user version\n');
    git(repo, 'commit', '-q', '-am', 'user edit');

    const result = await workspaces.finish({ runId: 'r1', workspacePath: repo, cwd, action: 'merge' });

    expect(result.outcome).toBe('conflict');
    expect(readFileSync(join(repo, 'a.txt'), 'utf8')).toBe('user version\n');
    expect(git(repo, 'status', '--porcelain')).toBe('');
    expect(existsSync(cwd)).toBe(true);
  });

  it('keeps the worktree when a repository pre-commit hook rejects the run', async () => {
    const { repo, workspaces } = makeRepo();
    writeFileSync(join(repo, '.git', 'hooks', 'pre-commit'), '#!/bin/sh\necho "lint failed" >&2\nexit 1\n', { mode: 0o755 });
    const { cwd } = await workspaces.prepare('r1', repo, 'write');
    writeFileSync(join(cwd, 'b.txt'), 'x\n');

    const result = await workspaces.finish({ runId: 'r1', workspacePath: repo, cwd, action: 'merge' });

    expect(result.outcome).toBe('conflict');
    expect(result.detail).toMatch(/pre-commit/);
    expect(existsSync(cwd)).toBe(true);
    expect(existsSync(join(repo, 'b.txt'))).toBe(false);
  });

  it('refuses a write run outside a git repository, but allows a read run there', async () => {
    const { workspaces } = makeRepo();
    const plain = mkdtempSync(join(tmpdir(), 'plain-'));
    await expect(workspaces.prepare('r1', plain, 'write')).rejects.toThrow(/git repository/);
    expect(await workspaces.prepare('r2', plain, 'read')).toEqual({ cwd: realpathSync(plain) });
  });
});
