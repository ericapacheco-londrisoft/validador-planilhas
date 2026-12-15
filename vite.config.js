import { defineConfig } from 'vite';
// base relativa: o programa abre o index.html direto do disco.
export default defineConfig({ base: './', build: { chunkSizeWarningLimit: 2000 } });
