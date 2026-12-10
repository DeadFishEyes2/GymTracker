import preact from '@preact/preset-vite';
import { resolve } from 'node:path';
import { defineConfig } from 'vite';

const root = __dirname;
const buildId = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 12);

export default defineConfig({
  root,
  // Relative base: works on GitHub Pages under /<repo>/ and on any other static host.
  base: './',
  plugins: [preact()],
  define: {
    __BUILD_ID__: JSON.stringify(buildId),
  },
  server: {
    port: 5173,
    fs: { allow: [resolve(root, '..')] },
  },
  preview: {
    port: 4173,
  },
  build: {
    outDir: resolve(root, 'dist'),
    emptyOutDir: true,
    target: 'es2020',
    rollupOptions: {
      input: {
        index: resolve(root, 'index.html'),
        sw: resolve(root, 'src/sw.ts'),
      },
      output: {
        // The service worker must live at the site root under a fixed name.
        entryFileNames: (chunk) => (chunk.name === 'sw' ? 'sw.js' : 'assets/[name]-[hash].js'),
      },
    },
  },
});
