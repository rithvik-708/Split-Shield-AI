import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  retries: 0,
  reporter: [['list']],
  use: {
    baseURL: 'http://localhost:5179',
    trace: 'retain-on-failure',
    viewport: { width: 1440, height: 900 },
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } }],
  // E2E_PROD=1 runs the suite against the minified production bundle (vite build + preview).
  webServer: {
    command: process.env.E2E_PROD
      ? 'npx vite build --mode e2e --outDir dist-e2e && npx vite preview --mode e2e --outDir dist-e2e --port 5179 --strictPort'
      : 'npx vite --mode e2e --port 5179 --strictPort',
    url: 'http://localhost:5179',
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
