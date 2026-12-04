import type { CSSProperties } from 'react';

export const color = {
  bg: '#0f0f1e',
  panel: '#15152a',
  border: '#2a2a4e',
  text: '#e0e0e0',
  muted: '#8a8aa8',
  accent: '#e94560',
  ok: '#2ecc71',
  warn: '#f39c12',
  error: '#e74c3c',
} as const;

export const button = (tone: string = color.accent, filled = false): CSSProperties => ({
  background: filled ? tone : 'transparent',
  color: filled ? '#fff' : tone,
  border: `1px solid ${tone}`,
  borderRadius: 6,
  padding: '6px 12px',
  fontSize: 12,
  fontWeight: 600,
  cursor: 'pointer',
});
