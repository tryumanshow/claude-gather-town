import type { Model } from '@theater/protocol';

export const MODEL_LABEL: Record<Model, string> = {
  'claude-fable-5-2': 'Fable 5.2',
  'claude-opus-5-5': 'Opus 5.5',
  'claude-sonnet-5-5': 'Sonnet 5.5',
  'claude-haiku-5-5': 'Haiku 5.5',
};

/** What the picker says about each model, so cost is not a surprise. */
export const MODEL_HINT: Record<Model, string> = {
  'claude-fable-5-2': 'Most capable; the most expensive per run.',
  'claude-opus-5-5': 'Strong at long, careful work.',
  'claude-sonnet-5-5': 'Balanced speed and cost.',
  'claude-haiku-5-5': 'Fastest and cheapest; for small tasks.',
};

export const DEFAULT_MODEL: Model = 'claude-fable-5-2';
