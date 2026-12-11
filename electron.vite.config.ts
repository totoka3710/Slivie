import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig, externalizeDepsPlugin } from 'electron-vite';
import react from '@vitejs/plugin-react';

const mathjaxVersion: string = JSON.parse(
  readFileSync(resolve(__dirname, 'node_modules/mathjax-full/package.json'), 'utf8'),
).version;

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()],
    resolve: {
      alias: {
        '@shared': resolve(__dirname, 'src/shared'),
        '@main': resolve(__dirname, 'src/main'),
      },
    },
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    resolve: {
      alias: {
        '@shared': resolve(__dirname, 'src/shared'),
      },
    },
  },
  renderer: {
    resolve: {
      alias: {
        '@shared': resolve(__dirname, 'src/shared'),
        '@renderer': resolve(__dirname, 'src/renderer'),
      },
    },
    // mathjax-full/js/components/version.js falls back to eval("require") (undefined in the
    // sandboxed renderer) unless PACKAGE_VERSION is defined at build time.
    define: {
      PACKAGE_VERSION: JSON.stringify(mathjaxVersion),
    },
    plugins: [react()],
  },
});
