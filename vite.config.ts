import path from 'path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ command, mode, isPreview }) => {
  const mock = mode === 'mock';
  if (mock && (command !== 'serve' || isPreview)) {
    throw new Error('Mock mode is available only on the development server.');
  }
  return {
    server: {
      port: 3000,
      host: mock ? '127.0.0.1' : '0.0.0.0',
    },
    plugins: [react()],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
        ...(mock ? { '../utils/supabase': path.resolve(__dirname, 'tests/e2e/mock/supabase.ts') } : {}),
      },
    },
    build: {
      manifest: 'asset-manifest.json', // read by public/sw.js to precache every chunk
      rollupOptions: {
        output: {
          manualChunks: {
            'vendor-react': ['react', 'react-dom', 'react-router-dom'],
            'vendor-motion': ['framer-motion'],
            'vendor-charts': ['recharts'],
            'vendor-supabase': ['@supabase/supabase-js'],
          },
        },
      },
    },
  };
});
