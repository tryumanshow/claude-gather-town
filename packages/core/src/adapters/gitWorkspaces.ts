import { execFile } from 'node:child_process';
import { mkdirSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import type { RunMode } from '@theater/protocol';
import type { FinishWorkspaceParams, FinishWorkspaceResult, PreparedWorkspace, Workspaces } from '../ports.js';
import { isPathWithin } from './fsPath.js';

const run = promisify(execFile);

/** Commits made by the app carry this identity so they never depend on the user's git config. */
const AUTHOR = ['-c', 'user.name=Claude Gather Town', '-c', 'user.email=gather-town@localhost'];

/** Paths in `git status --porcelain=v1 -z` output; a rename or copy lists its new path, then its old one. */
function porcelainPaths(output: string): string[] {
  const fields = output.split('\0');
  const paths: string[] = [];
  for (let i = 0; i < fields.length; i++) {
    const field = fields[i]!;
    if (field.length < 4) continue;
    paths.push(field.slice(3));
    if (field[0] === 'R' || field[0] === 'C') paths.push(fields[++i] ?? '');
  }
  return paths;
}

/** stdout as git wrote it; porcelain formats need their leading spaces. */
async function gitRaw(cwd: string, args: string[]): Promise<string> {
  const { stdout } = await run('git', args, { cwd, maxBuffer: 16 * 1024 * 1024 });
  return stdout;
}

async function git(cwd: string, args: string[]): Promise<string> {
  return (await gitRaw(cwd, args)).trim();
}

async function gitOk(cwd: string, args: string[]): Promise<boolean> {
  try {
    await git(cwd, args);
    return true;
  } catch {
    return false;
  }
}

function firstLines(err: unknown): string {
  return err instanceof Error ? err.message.split('\n').slice(0, 3).join(' ') : String(err);
}

export const runBranch = (runId: string): string => `gather/${runId}`;

/**
 * Isolates write runs in a git worktree on their own branch, created from the workspace HEAD.
 * Uncommitted changes in the user's tree are not visible to the run. Read runs use the workspace as is.
 */
export class GitWorkspaces implements Workspaces {
  /** @param worktreesRoot app-owned directory (under userData) that holds one worktree per write run */
  constructor(private readonly worktreesRoot: string) {}

  isInside(base: string, path: string): boolean {
    return isPathWithin(base, path);
  }

  async prepare(runId: string, workspacePath: string, mode: RunMode): Promise<PreparedWorkspace> {
    // Real paths, as Claude Code reports file paths: summaries and file lists then match (macOS /var is /private/var).
    if (mode === 'read') return { cwd: realpathSync(workspacePath) };

    if (!(await gitOk(workspacePath, ['rev-parse', '--is-inside-work-tree']))) {
      throw new Error(`Write runs need a git repository: ${workspacePath} is not one. Run \`git init\` first, or start a read-only run.`);
    }
    if (!(await gitOk(workspacePath, ['rev-parse', '--verify', 'HEAD']))) {
      throw new Error('Write runs need at least one commit to branch from.');
    }
    mkdirSync(this.worktreesRoot, { recursive: true });
    const cwd = join(this.worktreesRoot, runId);
    await git(workspacePath, ['worktree', 'add', '-b', runBranch(runId), cwd, 'HEAD']);
    return { cwd: realpathSync(cwd) };
  }

  async finish({ runId, workspacePath, cwd, action }: FinishWorkspaceParams): Promise<FinishWorkspaceResult> {
    if (action === 'discard') {
      await this.remove(workspacePath, cwd, runId);
      return { outcome: 'discarded', detail: 'The run worktree and branch were removed.' };
    }

    await git(cwd, ['add', '-A']);
    const hasChanges = !(await gitOk(cwd, ['diff', '--cached', '--quiet']));
    if (hasChanges) {
      try {
        // The worktree shares the repository's hooks; a pre-commit hook may reject the agent's changes.
        await git(cwd, [...AUTHOR, 'commit', '-q', '-m', `Claude Gather Town run ${runId}`]);
      } catch (err) {
        return { outcome: 'conflict', detail: `Committing the run was rejected (often a pre-commit hook); the worktree is kept at ${cwd}. ${firstLines(err)}` };
      }
    }

    const branch = runBranch(runId);
    const ahead = Number(await git(workspacePath, ['rev-list', '--count', `HEAD..${branch}`]));
    if (ahead === 0) {
      await this.remove(workspacePath, cwd, runId);
      return { outcome: 'nothing_to_merge', detail: 'The run made no changes.' };
    }

    try {
      await git(workspacePath, [...AUTHOR, 'merge', '--no-ff', '--no-edit', branch]);
    } catch (err) {
      await gitOk(workspacePath, ['merge', '--abort']);
      return { outcome: 'conflict', detail: `Merge stopped and was rolled back; the worktree is kept at ${cwd}. ${firstLines(err)}` };
    }
    await this.remove(workspacePath, cwd, runId);
    return { outcome: 'merged', detail: `Merged ${ahead} commit(s) from ${branch}.` };
  }

  async changes({ runId, workspacePath, cwd }: Omit<FinishWorkspaceParams, 'action'>): Promise<string[]> {
    // Commits the agent made on the run branch, then whatever is still uncommitted (new files too).
    const committed = (await gitRaw(workspacePath, ['diff', '--name-only', '-z', `HEAD...${runBranch(runId)}`])).split('\0');
    const pending = porcelainPaths(await gitRaw(cwd, ['status', '--porcelain=v1', '-z', '--untracked-files=all']));
    return [...new Set([...committed, ...pending].filter(Boolean))].sort();
  }

  private async remove(workspacePath: string, cwd: string, runId: string): Promise<void> {
    await gitOk(workspacePath, ['worktree', 'remove', '--force', cwd]);
    await gitOk(workspacePath, ['worktree', 'prune']);
    await gitOk(workspacePath, ['branch', '-D', runBranch(runId)]);
  }
}
