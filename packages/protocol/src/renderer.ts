import { z } from 'zod';
import type { EventEnvelope } from './events.js';

/** How the agent runtime authenticates. Consumer claude.ai login (OAuth) is deliberately not an option. */
export const ModelAuth = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('api_key'), apiKey: z.string().min(1) }),
  z.strictObject({ kind: z.literal('bedrock'), region: z.string().min(1) }),
  z.strictObject({ kind: z.literal('vertex'), projectId: z.string().min(1), region: z.string().min(1) }),
]);
export type ModelAuth = z.infer<typeof ModelAuth>;

/** What the renderer may know about credentials: whether and how they are set, never the secret. */
export type AuthStatus =
  /** `problem`: saved credentials exist but could not be read (for example, the keychain entry changed). */
  | { configured: false; problem?: string }
  | { configured: true; kind: ModelAuth['kind'] };

export type CommandResult =
  | { ok: true; runId?: string; events?: EventEnvelope[]; runIds?: string[] }
  | { ok: false; error: string };

/** One entry of a folder listing. */
export interface FileEntry {
  name: string;
  path: string;
  isDirectory: boolean;
}

/** The whole surface the renderer gets (`window.gather`). No Node, no ipcRenderer, no paths it did not pick. */
export interface GatherApi {
  command(envelope: unknown): Promise<CommandResult>;
  onEvent(listener: (envelope: EventEnvelope) => void): () => void;
  auth: {
    status(): Promise<AuthStatus>;
    set(auth: ModelAuth): Promise<AuthStatus>;
  };
  /** Opens the OS folder picker; resolves to null when cancelled. */
  pickWorkspace(): Promise<string | null>;
  /** Picks or creates a folder for a new project and makes it a git repository if it is not one. */
  newWorkspace(): Promise<string | null>;
  /** Folders picked before, newest first. */
  recentWorkspaces(): Promise<string[]>;
  /** Reopens a folder picked before; null when it is not one of them. */
  openRecentWorkspace(path: string): Promise<string | null>;
  /** Read-only access to the files of a picked folder or a run's worktree. */
  files: {
    list(dir: string): Promise<FileEntry[]>;
    read(path: string): Promise<{ text: string } | { error: string }>;
  };
  terminal: {
    open(cwd: string, cols: number, rows: number): Promise<string>;
    write(id: string, data: string): void;
    resize(id: string, cols: number, rows: number): void;
    close(id: string): void;
    onData(listener: (id: string, data: string) => void): () => void;
    onExit(listener: (id: string, exitCode: number) => void): () => void;
  };
}
