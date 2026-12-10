import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// The React app runs on 5173. The Cloudflare Worker (API + auth) runs on 8787.
// Both paths are proxied so the browser sees one origin.
export default defineConfig({
  plugins: [react()],
  server: {
    host: '127.0.0.1',
    port: 5173,
    proxy: {
      '/api': { target: 'http://127.0.0.1:8787' },
      '/auth': { target: 'http://127.0.0.1:8787' },
    },
  },
});
