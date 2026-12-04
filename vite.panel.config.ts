import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  base: './',
  build: { outDir: 'chrome/extension/panel', emptyOutDir: true, modulePreload: false, rollupOptions: { input: 'panel.html' } },
});
