import { defineConfig } from 'vite';
import tailwindcss from '@tailwindcss/vite';

const target = `http://127.0.0.1:${process.env.PORT ?? 4173}`;
export default defineConfig(({ mode }) => {
  const hosted = mode === 'hosted';
  return {
    root: 'client',
    base: hosted ? './' : '/',
    esbuild: { jsx: 'automatic' },
    envDir: '..',
    define: { 'import.meta.env.VITE_PUBLIC_DEMO': JSON.stringify(hosted) },
    plugins: [tailwindcss()],
    build: { outDir: hosted ? '../dist-hosted' : '../dist', emptyOutDir: true },
    server: { proxy: { '/api': target, '/socket.io': { target, ws: true } } }
  };
});
