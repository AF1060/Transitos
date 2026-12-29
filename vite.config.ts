import path from 'path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'url';

const __dirname = fileURLToPath(new URL('.', import.meta.url));

// Vite "limpo": sem o plugin ziteId(), sem o script de runtime da Zite injetado no <head>,
// e sem os aliases para zitejs/db, zitejs/api, zitejs/auth, etc. — já não existem.
export default defineConfig({
  // Carimbo de build: a Netlify expõe `COMMIT_REF` durante o build. Serve para a app poder
  // dizer em Definições **que commit está no ar** — sem isto, um deploy dispensado (os "Deploy
  // skipped" da Netlify) deixava-nos a adivinhar se as novidades chegaram ao telemóvel.
  define: {
    __COMMIT_REF__: JSON.stringify(process.env.COMMIT_REF ?? process.env.VITE_COMMIT_REF ?? 'local'),
  },
  build: { target: 'esnext', sourcemap: false },
  plugins: [react()],
  resolve: {
    dedupe: ['react', 'react-dom'],
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
});
