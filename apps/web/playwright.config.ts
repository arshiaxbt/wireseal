// SPDX-License-Identifier: AGPL-3.0-only
import { defineConfig, devices } from '@playwright/test';

const baseURL = process.env.E2E_BASE_URL ?? 'http://127.0.0.1:3000';
const isCI = Boolean(process.env.CI);

export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  forbidOnly: isCI,
  retries: isCI ? 1 : 0,
  workers: isCI ? 2 : undefined,
  timeout: 30_000,
  expect: {
    timeout: 10_000,
  },
  reporter: [
    ...(isCI ? ([['github'], ['list']] as const) : ([['list']] as const)),
    [
      '@argos-ci/playwright/reporter',
      {
        // Upload in CI via GitHub Actions OIDC (id-token: write) / Tokenless — never requires ARGOS_TOKEN.
        uploadToArgos: isCI,
      },
    ],
  ],
  use: {
    baseURL,
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        launchOptions: {
          args: ['--disable-lcd-text', '--font-render-hinting=none'],
        },
      },
    },
  ],
  webServer: process.env.E2E_SKIP_WEBSERVER
    ? undefined
    : {
        command: 'pnpm --filter @wireseal/web exec next start -H 127.0.0.1 -p 3000',
        url: baseURL,
        reuseExistingServer: !isCI,
        timeout: 120_000,
      },
});
