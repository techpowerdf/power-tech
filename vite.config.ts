import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => {
  if (mode === 'homologacao') {
    const isSecureHomologVite = process.env.POWERTECH_HOMOLOG_VITE === '1';
    const isolatedEnvDir = (process.env.HOMOLOG_VITE_ENV_DIR || '').trim();
    if (!isSecureHomologVite || !isolatedEnvDir) {
      throw new Error(
        '[HomologVite][BLOQUEADO] Modo "homologacao" exige inicialização exclusiva via "npm run dev:homolog" ou "node scripts/start_vite_homolog.js".'
      );
    }

    const backendPort = (process.env.HOMOLOG_BACKEND_PORT || '4567').trim();
    const frontendPort = Number(process.env.HOMOLOG_VITE_PORT || 5173) || 5173;

    return {
      envDir: isolatedEnvDir,
      plugins: [react(), tailwindcss()],
      server: {
        port: frontendPort,
        strictPort: false,
        proxy: {
          '/api': {
            target: `http://127.0.0.1:${backendPort}`,
            changeOrigin: true
          }
        }
      }
    };
  }

  return {
    plugins: [react(), tailwindcss()],
    server: {
      port: 5173,
      strictPort: false,
      proxy: {
        '/api': {
          target: 'http://localhost:4567',
          changeOrigin: true
        }
      }
    }
  };
});
