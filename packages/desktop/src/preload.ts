import { contextBridge, ipcRenderer } from 'electron';
import type { IpcRendererEvent } from 'electron';
import type { GatherApi } from '@theater/protocol';
import { CH } from './ipcContract.js';

function subscribe<A extends unknown[]>(channel: string, listener: (...args: A) => void): () => void {
  const wrapped = (_e: IpcRendererEvent, ...args: unknown[]): void => listener(...(args as A));
  ipcRenderer.on(channel, wrapped);
  return () => ipcRenderer.removeListener(channel, wrapped);
}

const api: GatherApi = {
  command: (envelope) => ipcRenderer.invoke(CH.command, envelope),
  onEvent: (listener) => subscribe(CH.event, listener),
  auth: {
    status: () => ipcRenderer.invoke(CH.authStatus),
    set: (auth) => ipcRenderer.invoke(CH.authSet, auth),
  },
  pickWorkspace: () => ipcRenderer.invoke(CH.pickWorkspace),
  newWorkspace: () => ipcRenderer.invoke(CH.newWorkspace),
  recentWorkspaces: () => ipcRenderer.invoke(CH.recentWorkspaces),
  openRecentWorkspace: (path) => ipcRenderer.invoke(CH.openRecentWorkspace, path),
  files: {
    list: (dir) => ipcRenderer.invoke(CH.listFiles, dir),
    read: (path) => ipcRenderer.invoke(CH.readFile, path),
  },
  terminal: {
    open: (cwd, cols, rows) => ipcRenderer.invoke(CH.termOpen, cwd, cols, rows),
    write: (id, data) => ipcRenderer.send(CH.termInput, id, data),
    resize: (id, cols, rows) => ipcRenderer.send(CH.termResize, id, cols, rows),
    close: (id) => ipcRenderer.send(CH.termClose, id),
    onData: (listener) => subscribe(CH.termData, listener),
    onExit: (listener) => subscribe(CH.termExit, listener),
  },
};

contextBridge.exposeInMainWorld('gather', api);
