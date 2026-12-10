import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  build: {
    rollupOptions: {
      output: {
        manualChunks: {
          'vendor-react': ['react', 'react-dom', 'react-router-dom', 'react-helmet-async'],
          'vendor-clerk': ['@clerk/react'],
          'vendor-three': ['three'],
          'vendor-flow': ['@xyflow/react'],
          'vendor-motion': ['motion', 'lenis', 'sileo'],
          'vendor-icons': ['lucide-react'],
        },
      },
    },
    chunkSizeWarningLimit: 600,
  },
  server: {
    host: '0.0.0.0',
    port: 3000,
    allowedHosts: true,
    proxy: {
      '/api': {
        target: 'http://localhost:3000',
        changeOrigin: true,
      },
      '/telegram': {
        target: 'http://localhost:3000',
        changeOrigin: true,
      }
    }
  }
});
