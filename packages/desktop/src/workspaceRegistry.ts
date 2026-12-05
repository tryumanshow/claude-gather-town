import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';

const LIMIT = 10;

/**
 * Folders the user picked in the OS dialog, newest first, kept across restarts so they can be
 * reopened from a list. Only a folder picked this way can be reopened: the list carries the user's
 * earlier choice, it never adds a folder of its own.
 */
export class WorkspaceRegistry {
  private folders: string[];

  constructor(private readonly file: string) {
    this.folders = WorkspaceRegistry.load(file);
  }

  private static load(file: string): string[] {
    try {
      const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'));
      return Array.isArray(parsed) ? parsed.filter((f): f is string => typeof f === 'string') : [];
    } catch {
      return [];
    }
  }

  remember(folder: string): void {
    this.folders = [folder, ...this.folders.filter((f) => f !== folder)].slice(0, LIMIT);
    writeFileSync(this.file, JSON.stringify(this.folders), { mode: 0o600 });
  }

  /** Remembered folders that still exist, newest first. */
  recent(): string[] {
    return this.folders.filter((f) => existsSync(f) && statSync(f).isDirectory());
  }

  /** Whether `folder` is exactly one the user picked before. */
  isRemembered(folder: string): boolean {
    return this.recent().includes(folder);
  }
}
