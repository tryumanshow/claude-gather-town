import type { GatherApi } from '@theater/protocol';

declare global {
  interface Window {
    gather: GatherApi;
  }
}
