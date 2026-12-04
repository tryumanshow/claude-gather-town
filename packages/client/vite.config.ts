import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';

/** Builds the renderer for Electron: loaded from file://, so asset paths are relative. */
export default defineConfig({
  base: './',
  plugins: [react()],
  resolve: {
    alias: {
      '@theater/shared': path.resolve(__dirname, '../shared/src'),
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    chunkSizeWarningLimit: 2000,
  },
});
