import type { Scene } from './sceneModel.ts';
import { EMPTY_SCENE } from './sceneModel.ts';

/**
 * Hands the latest scene to the game scene. The scene may start after the first one is published
 * (Phaser boots asynchronously), so a new subscriber gets the latest one at once.
 */
let latest: Scene = EMPTY_SCENE;
const subscribers = new Set<(scene: Scene) => void>();

export function publishScene(scene: Scene): void {
  latest = scene;
  for (const subscriber of subscribers) subscriber(scene);
}

export function subscribeScene(subscriber: (scene: Scene) => void): () => void {
  subscribers.add(subscriber);
  subscriber(latest);
  return () => subscribers.delete(subscriber);
}
