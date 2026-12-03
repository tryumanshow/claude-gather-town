import type { GatherApi } from '../src/ipcContract.js';

declare global {
  interface Window {
    gather: GatherApi;
  }
}
