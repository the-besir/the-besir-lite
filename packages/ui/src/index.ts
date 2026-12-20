export * from './primitives';
export * from './overlay';
export * from './channel';
export * from './charts';

export const SENTIMENT_COLOR = {
  pos: 'var(--c-viz-pos)',
  mix: 'var(--c-viz-mix)',
  neg: 'var(--c-viz-neg)',
  neu: 'var(--c-viz-neu)',
} as const;
