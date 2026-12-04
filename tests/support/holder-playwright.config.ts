import { defineConfig } from '@playwright/test';
const port = Number(process.env.E2E_HOLDER_PORT ?? '6746');
if (
  !Number.isInteger(port) ||
  port < 1024 ||
  port > 65535 ||
  [3446, 5446, 5546, 5646].includes(port)
)
  throw new Error('Choose an isolated holder fixture port');
const baseURL = `https://localhost:${port}`;
export default defineConfig({
  testDir: '../e2e',
  testMatch: 'holder.spec.ts',
  workers: 1,
  retries: 0,
  timeout: 30_000,
  outputDir: '../../test-results/holder',
  use: {
    baseURL,
    ignoreHTTPSErrors: true,
    headless: true,
    trace: 'off',
    video: 'off',
    browserName: 'chromium',
  },
  webServer: {
    command: 'npm run cert && npm start',
    cwd: process.cwd(),
    url: `${baseURL}/health/ready`,
    ignoreHTTPSErrors: true,
    reuseExistingServer: false,
    timeout: 30_000,
    env: { APP_MODE: 'preview', APP_ORIGIN: baseURL, PORT: String(port) },
  },
});
