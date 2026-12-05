import { mkdirSync, mkdtempSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { isPathWithin } from '../adapters/fsPath.js';
import { SqliteEventStore } from '../adapters/sqliteEventStore.js';

const at = new Date('2026-12-03T09:00:00.000Z');

describe('SqliteEventStore', () => {
  it('numbers events per run from 1 without gaps', () => {
    const store = new SqliteEventStore(':memory:');
    store.append('a', { kind: 'run_completed', summary: '' }, at);
    store.append('b', { kind: 'run_completed', summary: '' }, at);
    const second = store.append('a', { kind: 'agent_message', agentId: 'lead', text: 'x' }, at);
    expect(second.seq).toBe(2);
    expect(store.read('a', 0).map((e) => e.seq)).toEqual([1, 2]);
    expect(store.read('a', 1).map((e) => e.seq)).toEqual([2]);
  });

  it('lists runs in the order they started, not by id', () => {
    const store = new SqliteEventStore(':memory:');
    const done = { kind: 'run_completed', summary: 'ok' } as const;
    store.append('zzz', done, new Date());
    store.append('aaa', done, new Date());
    store.append('zzz', done, new Date());
    expect(store.runIds()).toEqual(['zzz', 'aaa']);
  });

  it('refuses UPDATE and DELETE at the database level', () => {
    const store = new SqliteEventStore(':memory:');
    store.append('a', { kind: 'run_completed', summary: '' }, at);
    const db = (store as unknown as { db: { exec(sql: string): void } }).db;
    expect(() => db.exec("UPDATE events SET body = '{}'")).toThrow(/append-only/);
    expect(() => db.exec('DELETE FROM events')).toThrow(/append-only/);
  });

  it('rejects an event that fails the protocol schema before writing it', () => {
    const store = new SqliteEventStore(':memory:');
    expect(() => store.append('a', { kind: 'agent_message', agentId: '', text: 'x' }, at)).toThrow();
    expect(store.read('a', 0)).toEqual([]);
  });

  it('keeps events across reopening the file and does not re-run migrations', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'store-')), 'gather.db');
    const first = new SqliteEventStore(file);
    first.append('a', { kind: 'run_completed', summary: 'kept' }, at);
    first.close();
    const second = new SqliteEventStore(file);
    expect(second.read('a', 0)[0]?.event).toEqual({ kind: 'run_completed', summary: 'kept' });
    second.close();
  });
});

describe('isPathWithin', () => {
  const root = mkdtempSync(join(tmpdir(), 'within-'));
  const base = join(root, 'repo');
  mkdirSync(join(base, 'src'), { recursive: true });
  mkdirSync(join(root, 'repo2'));
  symlinkSync(join(root, 'repo2'), join(base, 'escape'));

  it('accepts relative and absolute paths inside, including ones not created yet', () => {
    expect(isPathWithin(base, 'src/new.ts')).toBe(true);
    expect(isPathWithin(base, join(base, 'src'))).toBe(true);
  });

  it('rejects prefix siblings, .. traversal and outbound symlinks', () => {
    expect(isPathWithin(base, join(root, 'repo2', 'x'))).toBe(false);
    expect(isPathWithin(base, '../repo2/x')).toBe(false);
    expect(isPathWithin(base, 'escape/x')).toBe(false);
  });
});
