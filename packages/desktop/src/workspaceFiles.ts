import { execFileSync } from 'node:child_process';
import { existsSync, openSync, readFileSync, readSync, readdirSync, closeSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { FileEntry } from '@theater/protocol';

/** Largest file the viewer opens. */
export const MAX_VIEW_BYTES = 1024 * 1024;

/** A folder's entries for the file tree: folders first, then by name; `.git` hidden. */
export function listFolder(dir: string): FileEntry[] {
  return readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.name !== '.git')
    .map((e) => ({ name: e.name, path: join(dir, e.name), isDirectory: e.isDirectory() }))
    .sort((a, b) => Number(b.isDirectory) - Number(a.isDirectory) || a.name.localeCompare(b.name));
}

/** A text file's contents, or why it is not shown (too big, binary, a folder). */
export function readTextFile(path: string): { text: string } | { error: string } {
  const stat = statSync(path);
  if (stat.isDirectory()) return { error: 'This is a folder.' };
  if (stat.size > MAX_VIEW_BYTES) return { error: `Too large to show (${Math.round(stat.size / 1024)} KB; the viewer shows up to 1 MB).` };
  const head = Buffer.alloc(Math.min(8192, stat.size));
  const fd = openSync(path, 'r');
  try {
    readSync(fd, head, 0, head.length, 0);
  } finally {
    closeSync(fd);
  }
  if (head.includes(0)) return { error: 'Binary file; not shown.' };
  return { text: readFileSync(path, 'utf8') };
}

/** Makes `folder` a git repository with one empty commit, so write runs can branch from it. Leaves an existing repository alone. */
export function ensureGitRepository(folder: string): void {
  if (existsSync(join(folder, '.git'))) return;
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: folder });
  execFileSync('git', ['-c', 'user.name=Claude Gather Town', '-c', 'user.email=gather@localhost', 'commit', '-q', '--allow-empty', '-m', 'Start'], { cwd: folder });
}
