import { useSyncExternalStore } from 'react';
import type { WorldStore } from '../world/store.ts';
import type { WorldState } from '../world/worldState.ts';

export function useWorld(store: WorldStore): WorldState {
  return useSyncExternalStore((onChange) => store.subscribe(onChange), () => store.current);
}
