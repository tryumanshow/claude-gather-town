import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

/** Builds the renderer for Electron: loaded from file://, so asset paths are relative. */
export default defineConfig({
  base: './',
  plugins: [react()],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    chunkSizeWarningLimit: 2000,
  },
});
