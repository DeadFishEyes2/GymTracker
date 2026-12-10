import { defineConfig } from '@playwright/test';

export const MOCK_PORT = 8788;
export const WEB_PORT = 4173;

export default defineConfig({
  testDir: 'tests/e2e',
  testMatch: '**/*.spec.ts',
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: `http://localhost:${WEB_PORT}/`,
    browserName: 'chromium',
    hasTouch: true,
    isMobile: true,
    deviceScaleFactor: 2.125,
    colorScheme: 'dark',
    serviceWorkers: 'block',
  },
  webServer: [
    {
      command: `node tools/mock-server.mjs --port ${MOCK_PORT} --fresh --seed`,
      url: `http://localhost:${MOCK_PORT}/exec?action=ping&token=dev-token`,
      reuseExistingServer: false,
    },
    {
      command: `npm run build:web && npx vite preview --config frontend/vite.config.ts --port ${WEB_PORT} --strictPort`,
      url: `http://localhost:${WEB_PORT}/`,
      reuseExistingServer: false,
      timeout: 120_000,
    },
  ],
});
