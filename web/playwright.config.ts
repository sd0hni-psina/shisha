import { defineConfig, devices } from '@playwright/test';

const isCI = Boolean(process.env.CI);
const port = 4173;
const baseURL = `http://localhost:${port}`;

// The login specs run against a real API on a seeded database (tech.md §14 v4). CI must provide it;
// locally `make e2e` does, and without it those specs skip.
const databaseURL = process.env.E2E_DATABASE_URL;
const apiPort = 8090;
const apiOrigin = `http://localhost:${apiPort}`;
if (isCI && !databaseURL) {
  throw new Error('E2E_DATABASE_URL is required in CI: the login specs need a seeded API');
}

export default defineConfig({
  testDir: 'tests/e2e',
  fullyParallel: true,
  forbidOnly: isCI,
  retries: isCI ? 1 : 0,
  reporter: isCI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL,
    trace: 'on-first-retry',
  },
  webServer: [
    ...(databaseURL
      ? [
          {
            // Migrate, reseed and serve one binary: every run starts from the mockup venue.
            command: 'go build -o bin/e2e-api ./cmd/api && ./bin/e2e-api migrate && ./bin/e2e-api seed -reset && ./bin/e2e-api serve',
            cwd: '../server',
            url: `${apiOrigin}/healthz`,
            reuseExistingServer: false,
            timeout: 180_000,
            env: {
              APP_ENV: 'test',
              DATABASE_URL: databaseURL,
              HTTP_ADDR: `:${apiPort}`,
              PUBLIC_ORIGIN: baseURL,
              COOKIE_DOMAIN: 'localhost',
              PUSH_PROVIDER: 'fake',
              LOG_LEVEL: 'warn',
              // Every spec reaches the API from one address through vite preview, and most log the owner
              // in; the Go API tests cover the address limits (tech.md §14 v10).
              ADDR_LIMITS: 'off',
            },
          },
        ]
      : []),
    {
      // The service worker only exists in a production build, so e2e always runs against preview.
      command: `npm run build && npm run preview -- --port ${port} --strictPort`,
      url: baseURL,
      reuseExistingServer: !isCI,
      timeout: 180_000,
      env: { API_ORIGIN: apiOrigin },
    },
  ],
  projects: [
    // Full Chromium in new headless mode: the slim headless shell denies notifications, and the push
    // tests need them.
    { name: 'chromium', use: { ...devices['Desktop Chrome'], channel: 'chromium' } },
    { name: 'webkit', use: { ...devices['Desktop Safari'] } },
  ],
});
