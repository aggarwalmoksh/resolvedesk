import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ mode }) => {
  // Load frontend environment so VITE_BACKEND_PORT from .env files is available
  const env = loadEnv(mode, process.cwd(), 'VITE_');
  const backendPort = process.env.VITE_BACKEND_PORT || env.VITE_BACKEND_PORT || 3000;
  const backendTarget = `http://localhost:${backendPort}`;

  return {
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
          target: backendTarget,
          changeOrigin: true,
          configure: (proxy) => {
            proxy.on('error', (err, req, res) => {
              if (res && res.writeHead && !res.headersSent) {
                res.writeHead(503, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({
                  error: `Backend API is currently starting or unreachable on port ${backendPort}. Please start your backend with "npm run dev".`
                }));
              }
            });
          }
        },
        '/telegram': {
          target: backendTarget,
          changeOrigin: true,
        }
      }
    }
  };
});
