/**
 * Builds the Manifest V3 extension into dist-extension/.
 * Load it via chrome://extensions → Developer mode → Load unpacked.
 */
import { copyFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const outDir = resolve(__dirname, 'dist-extension');

const copyManifest = (): Plugin => ({
  name: 'splitshield-copy-manifest',
  closeBundle() {
    mkdirSync(outDir, { recursive: true });
    copyFileSync(resolve(__dirname, 'extension/manifest.json'), resolve(outDir, 'manifest.json'));
  },
});

export default defineConfig({
  root: resolve(__dirname, 'extension'),
  envDir: __dirname,
  base: './',
  publicDir: false,
  plugins: [react(), tailwindcss(), copyManifest()],
  build: {
    outDir,
    emptyOutDir: true,
    target: 'es2022',
    rolldownOptions: {
      input: {
        sidepanel: resolve(__dirname, 'extension/sidepanel.html'),
        background: resolve(__dirname, 'extension/background.ts'),
      },
      output: {
        entryFileNames: '[name].js',
        chunkFileNames: 'chunks/[name]-[hash].js',
        assetFileNames: 'assets/[name]-[hash][extname]',
      },
    },
  },
});
