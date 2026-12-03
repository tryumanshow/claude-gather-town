import type { CommandResult, ModelAuth } from '@theater/core';
import type { EventEnvelope } from '@theater/protocol';
import type { AuthStatus } from './secretStore.js';

/** IPC channel names shared by main and preload. The renderer only sees `window.gather`. */
export const CH = {
  command: 'gather:command',
  event: 'gather:event',
  authStatus: 'gather:auth:status',
  authSet: 'gather:auth:set',
  pickWorkspace: 'gather:workspace:pick',
  termOpen: 'gather:term:open',
  termInput: 'gather:term:input',
  termResize: 'gather:term:resize',
  termClose: 'gather:term:close',
  termData: 'gather:term:data',
  termExit: 'gather:term:exit',
} as const;

/** The whole surface the renderer gets. No Node, no ipcRenderer, no file paths it did not pick. */
export interface GatherApi {
  command(envelope: unknown): Promise<CommandResult>;
  onEvent(listener: (envelope: EventEnvelope) => void): () => void;
  auth: {
    status(): Promise<AuthStatus>;
    set(auth: ModelAuth): Promise<AuthStatus>;
  };
  /** Opens the OS folder picker; resolves to null when cancelled. */
  pickWorkspace(): Promise<string | null>;
  terminal: {
    open(cwd: string, cols: number, rows: number): Promise<string>;
    write(id: string, data: string): void;
    resize(id: string, cols: number, rows: number): void;
    close(id: string): void;
    onData(listener: (id: string, data: string) => void): () => void;
    onExit(listener: (id: string, exitCode: number) => void): () => void;
  };
}
