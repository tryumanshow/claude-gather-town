import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import type { AuthStatus } from '@theater/protocol';
import { ModelAuth } from '@theater/protocol';

/** The subset of Electron's safeStorage this store needs; injectable for tests. */
export interface SafeStorageLike {
  isEncryptionAvailable(): boolean;
  /** Linux only; `basic_text` means no real keyring is available. */
  getSelectedStorageBackend?(): string;
  encryptString(plain: string): Buffer;
  decryptString(encrypted: Buffer): string;
}

/**
 * Model credentials encrypted with the OS keychain (Electron safeStorage).
 * Refuses to store anything when only a plaintext backend is available, rather than writing a readable secret.
 */
export class SecretStore {
  constructor(
    private readonly file: string,
    private readonly safeStorage: SafeStorageLike,
    private readonly platform: NodeJS.Platform = process.platform,
  ) {}

  private assertSecure(): void {
    if (!this.safeStorage.isEncryptionAvailable()) {
      throw new Error('The OS keychain is not available, so credentials cannot be stored securely.');
    }
    if (this.platform === 'linux' && this.safeStorage.getSelectedStorageBackend?.() === 'basic_text') {
      throw new Error('No keyring (GNOME Keyring or KWallet) is running; refusing to store credentials as plain text.');
    }
  }

  save(auth: ModelAuth): void {
    const valid = ModelAuth.parse(auth);
    this.assertSecure();
    writeFileSync(this.file, this.safeStorage.encryptString(JSON.stringify(valid)), { mode: 0o600 });
  }

  load(): ModelAuth | null {
    if (!existsSync(this.file)) return null;
    this.assertSecure();
    const parsed = ModelAuth.safeParse(JSON.parse(this.safeStorage.decryptString(readFileSync(this.file))));
    return parsed.success ? parsed.data : null;
  }

  /** What the renderer may know: whether and how credentials are set, never the secret itself. */
  status(): AuthStatus {
    try {
      const auth = this.load();
      return auth ? { configured: true, kind: auth.kind } : { configured: false };
    } catch {
      return { configured: false, problem: 'Saved credentials could not be read, so they need to be entered again. This happens when the OS keychain entry changed.' };
    }
  }
}
