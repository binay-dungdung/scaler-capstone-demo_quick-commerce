import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

// The demo runs on its own origin (http://localhost:5173 with npm run dev) and calls the API on another, which the
// API allows with CORS_ALLOWED_ORIGINS. Where the API is comes from public/config.json at runtime, not from the build,
// so one built image serves every environment.
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    strictPort: true,
  },
  preview: {
    port: 4173,
    strictPort: true,
  },
  build: {
    sourcemap: true,
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
});
