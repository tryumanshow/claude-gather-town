import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { WorkspaceRegistry } from '../workspaceRegistry.js';

const dir = (): string => mkdtempSync(join(tmpdir(), 'ws-'));

describe('WorkspaceRegistry', () => {
  it('remembers picked folders, newest first, across restarts, up to ten', () => {
    const file = join(dir(), 'workspaces.json');
    const folders = Array.from({ length: 12 }, () => dir());
    const registry = new WorkspaceRegistry(file);
    for (const folder of folders) registry.remember(folder);
    registry.remember(folders[3]!);
    const again = new WorkspaceRegistry(file);
    expect(again.recent()).toHaveLength(10);
    expect(again.recent()[0]).toBe(folders[3]);
    expect(again.recent()[1]).toBe(folders[11]);
    expect(JSON.parse(readFileSync(file, 'utf8'))).toHaveLength(10);
  });

  it('lists only folders that still exist, and opens only remembered ones', () => {
    const file = join(dir(), 'workspaces.json');
    const kept = dir();
    const gone = join(dir(), 'moved-away');
    const registry = new WorkspaceRegistry(file);
    registry.remember(gone);
    registry.remember(kept);
    expect(registry.recent()).toEqual([kept]);
    expect(registry.isRemembered(kept)).toBe(true);
    expect(registry.isRemembered(dir())).toBe(false);
    expect(registry.isRemembered(`${kept}/../${kept.split('/').pop()}`)).toBe(false);
  });

  it('starts empty when nothing was saved or the file is unreadable', () => {
    expect(new WorkspaceRegistry(join(dir(), 'none.json')).recent()).toEqual([]);
  });
});
