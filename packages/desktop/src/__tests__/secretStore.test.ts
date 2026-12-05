import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { SafeStorageLike } from '../secretStore.js';
import { SecretStore } from '../secretStore.js';

/** Reversible stand-in for the OS keychain cipher. */
function fakeSafeStorage(overrides: Partial<SafeStorageLike> = {}): SafeStorageLike {
  return {
    isEncryptionAvailable: () => true,
    encryptString: (plain) => Buffer.from(plain, 'utf8').reverse(),
    decryptString: (enc) => Buffer.from(enc).reverse().toString('utf8'),
    ...overrides,
  };
}

const file = (): string => join(mkdtempSync(join(tmpdir(), 'secrets-')), 'credentials.bin');

describe('SecretStore', () => {
  it('round-trips credentials without writing the key in plain text', () => {
    const path = file();
    const store = new SecretStore(path, fakeSafeStorage());
    store.save({ kind: 'api_key', apiKey: 'sk-ant-secret' });

    expect(readFileSync(path, 'utf8')).not.toContain('sk-ant-secret');
    expect(store.load()).toEqual({ kind: 'api_key', apiKey: 'sk-ant-secret' });
  });

  it('reports only the kind of credential to the renderer, never the secret', () => {
    const store = new SecretStore(file(), fakeSafeStorage());
    expect(store.status()).toEqual({ configured: false });
    store.save({ kind: 'api_key', apiKey: 'sk-ant-secret' });
    expect(store.status()).toEqual({ configured: true, kind: 'api_key' });
  });

  it('says why when saved credentials cannot be read, instead of looking unset', () => {
    const path = file();
    new SecretStore(path, fakeSafeStorage()).save({ kind: 'api_key', apiKey: 'sk-ant-secret' });
    const changedKeychain = new SecretStore(path, fakeSafeStorage({ decryptString: () => { throw new Error('bad decrypt'); } }));
    expect(changedKeychain.status()).toEqual({ configured: false, problem: expect.stringMatching(/could not be read/) });
    expect(new SecretStore(file(), fakeSafeStorage()).status()).toEqual({ configured: false });
  });

  it('refuses to store when no keychain is available', () => {
    const store = new SecretStore(file(), fakeSafeStorage({ isEncryptionAvailable: () => false }));
    expect(() => store.save({ kind: 'api_key', apiKey: 'k' })).toThrow(/keychain/);
  });

  it('refuses the plain-text backend on Linux', () => {
    const store = new SecretStore(file(), fakeSafeStorage({ getSelectedStorageBackend: () => 'basic_text' }), 'linux');
    expect(() => store.save({ kind: 'api_key', apiKey: 'k' })).toThrow(/plain text/);
  });

  it('rejects malformed credentials before touching disk', () => {
    const store = new SecretStore(file(), fakeSafeStorage());
    expect(() => store.save({ kind: 'api_key', apiKey: '' })).toThrow();
    expect(() => store.save({ kind: 'oauth', token: 'x' } as never)).toThrow();
  });
});
