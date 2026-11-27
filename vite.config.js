import { defineConfig } from 'vite';
import tailwindcss from '@tailwindcss/vite';

const target = `http://127.0.0.1:${process.env.PORT ?? 4173}`;
export default defineConfig({
  root: 'client',
  esbuild: { jsx: 'automatic' },
  envDir: '..',
  plugins: [tailwindcss()],
  build: { outDir: '../dist', emptyOutDir: true },
  server: { proxy: { '/api': target, '/socket.io': { target, ws: true } } }
});
