import type { SceneAgent } from './sceneModel.ts';

/**
 * Hands the latest scene model to the game scene. The scene may start after the first model
 * is published (Phaser boots asynchronously), so a new subscriber gets the latest one at once.
 */
let latest: readonly SceneAgent[] = [];
const subscribers = new Set<(model: readonly SceneAgent[]) => void>();

export function publishScene(model: readonly SceneAgent[]): void {
  latest = model;
  for (const subscriber of subscribers) subscriber(model);
}

export function subscribeScene(subscriber: (model: readonly SceneAgent[]) => void): () => void {
  subscribers.add(subscriber);
  subscriber(latest);
  return () => subscribers.delete(subscriber);
}
