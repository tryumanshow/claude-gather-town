import { mkdtempSync, mkdirSync, symlinkSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { describe, expect, it } from 'vitest';
import { isAllowedOrigin, parseAllowedOrigins } from '../originGuard.js';
import { isPathWithin } from '../pathGuard.js';

describe('isAllowedOrigin', () => {
  const allow = parseAllowedOrigins(undefined);

  it('accepts the Vite dev origins', () => {
    expect(isAllowedOrigin('http://localhost:5173', allow)).toBe(true);
    expect(isAllowedOrigin('http://127.0.0.1:5173', allow)).toBe(true);
  });

  it('rejects any other web origin', () => {
    expect(isAllowedOrigin('https://evil.example', allow)).toBe(false);
    expect(isAllowedOrigin('http://localhost:5174', allow)).toBe(false);
    expect(isAllowedOrigin('null', allow)).toBe(false);
  });

  it('accepts a missing Origin (non-browser local client)', () => {
    expect(isAllowedOrigin(undefined, allow)).toBe(true);
  });

  it('reads a comma-separated override', () => {
    const custom = parseAllowedOrigins('http://localhost:4173, http://localhost:9000');
    expect(isAllowedOrigin('http://localhost:4173', custom)).toBe(true);
    expect(isAllowedOrigin('http://localhost:5173', custom)).toBe(false);
  });
});

describe('isPathWithin', () => {
  const root = mkdtempSync(join(tmpdir(), 'guard-'));
  const home = join(root, 'home');
  const sibling = join(root, 'home2');
  mkdirSync(join(home, 'repo'), { recursive: true });
  mkdirSync(sibling, { recursive: true });
  writeFileSync(join(home, 'repo', 'a.txt'), 'a');
  writeFileSync(join(sibling, 'secret.txt'), 's');
  symlinkSync(sibling, join(home, 'link-out'));

  it('accepts the base itself and paths below it', () => {
    expect(isPathWithin(home, home)).toBe(true);
    expect(isPathWithin(home, join(home, 'repo', 'a.txt'))).toBe(true);
  });

  it('rejects a sibling that shares the base as a string prefix', () => {
    expect(isPathWithin(home, join(sibling, 'secret.txt'))).toBe(false);
  });

  it('rejects .. traversal', () => {
    expect(isPathWithin(home, join(home, 'repo', '..', '..', 'home2', 'secret.txt'))).toBe(false);
  });

  it('rejects a symlink that points outside the base', () => {
    expect(isPathWithin(home, join(home, 'link-out', 'secret.txt'))).toBe(false);
  });

  it('accepts a path that does not exist yet when its parent is inside', () => {
    expect(isPathWithin(home, join(home, 'repo', 'new.txt'))).toBe(true);
  });
});
