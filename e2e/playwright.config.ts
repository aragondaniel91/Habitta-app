import { readFileSync } from 'node:fs';
import { defineConfig, devices } from '@playwright/test';

// The Release A gate names its tests explicitly, so a renamed or removed spec cannot vanish quietly.
const releaseACoverage = JSON.parse(
  readFileSync(new URL('./release-a/coverage.json', import.meta.url), 'utf8'),
) as { required: Array<{ file: string }> };
const releaseARequiredFiles = [...new Set(releaseACoverage.required.map(({ file }) => file))];

const localBaseUrl = 'http://127.0.0.1:4173';
const baseURL = process.env.E2E_BASE_URL || localBaseUrl;
const useLocalWebServer = !process.env.E2E_BASE_URL;
const platformAdminBaseUrl = 'http://127.0.0.1:4174';

// The Worker only boots for the financial project, which is the run that owns Supabase
// credentials. Public browser runs never set them, so they keep starting just the web app.
const localWorkerUrl = 'http://127.0.0.1:8787';
const workerBaseUrl = process.env.E2E_API_BASE_URL || localWorkerUrl;
// Naming the local Worker explicitly is the same as leaving it unset: some specs read the variable.
const startLocalWorker =
  (!process.env.E2E_API_BASE_URL || process.env.E2E_API_BASE_URL === localWorkerUrl) &&
  Boolean(process.env.E2E_SUPABASE_URL) &&
  Boolean(process.env.E2E_SUPABASE_ANON_KEY);

const localWebEnvironment: Record<string, string> = {
  VITE_APP_ENV: 'e2e',
  // The board demo is opt-in; enable only for an authenticated local board run.
  VITE_ENABLE_BOARD_GROUPS_PREVIEW:
    process.env.HABITTA_LOCAL_BOARD_EMAIL && process.env.HABITTA_LOCAL_BOARD_PASSWORD
      ? 'true'
      : 'false',
  VITE_API_URL: workerBaseUrl,
  ...(startLocalWorker
    ? {
        VITE_SUPABASE_URL: process.env.E2E_SUPABASE_URL ?? '',
        VITE_SUPABASE_ANON_KEY: process.env.E2E_SUPABASE_ANON_KEY ?? '',
      }
    : {}),
};

const webServers = [
  ...(useLocalWebServer
    ? [
        {
          command: 'pnpm --filter @habitta/web exec vite --host 127.0.0.1 --port 4173',
          cwd: '..',
          env: localWebEnvironment,
          url: localBaseUrl,
          reuseExistingServer: !process.env.CI,
          timeout: 120_000,
        },
      ]
    : []),
  ...(useLocalWebServer
    ? [
        {
          command: 'node e2e/scripts/platform-admin-local-server.mjs',
          cwd: '..',
          url: platformAdminBaseUrl,
          reuseExistingServer: !process.env.CI,
          timeout: 120_000,
        },
      ]
    : []),
  ...(startLocalWorker
    ? [
        {
          // Local Supabase keys are the CLI's published defaults, not secrets.
          // Built once and served without an esbuild watcher: see scripts/start-local-worker.mjs
          // for the CI failure this prevents (Worker exiting mid-suite, then ECONNREFUSED).
          command: [
            'node e2e/scripts/start-local-worker.mjs',
            `--var SUPABASE_URL:${process.env.E2E_SUPABASE_URL}`,
            `--var SUPABASE_ANON_KEY:${process.env.E2E_SUPABASE_ANON_KEY}`,
            `--var CORS_ALLOWED_ORIGINS:${localBaseUrl}`,
          ].join(' '),
          cwd: '..',
          url: `${localWorkerUrl}/health`,
          reuseExistingServer: !process.env.CI,
          timeout: 120_000,
        },
      ]
    : []),
];

export default defineConfig({
  testDir: './tests',
  outputDir: './test-results',
  fullyParallel: false,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 2 : 0,
  ...(process.env.CI ? { workers: 1 } : {}),
  reporter: process.env.CI
    ? [['github'], ['html', { outputFolder: 'playwright-report', open: 'never' }]]
    : [['list'], ['html', { outputFolder: 'playwright-report', open: 'never' }]],
  use: {
    baseURL,
    locale: 'es-VE',
    timezoneId: 'America/Caracas',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
  },
  ...(webServers.length ? { webServer: webServers } : {}),
  projects: [
    {
      name: 'local-board',
      testMatch: /local-board-.*\.spec\.ts/,
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'public-chromium',
      testMatch: /public-.*\.spec\.ts/,
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'public-mobile',
      testMatch: /public-.*\.spec\.ts/,
      use: { ...devices['Pixel 7'] },
    },
    {
      name: 'financial-chromium',
      testMatch: /financial-.*\.spec\.ts/,
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'release-a-required',
      testMatch: releaseARequiredFiles.map((file) => `**/${file}`),
      use: { ...devices['Desktop Chrome'], trace: 'off', screenshot: 'off', video: 'off' },
    },
    {
      // Release E — Configuración, against the local stack of the Financial E2E workflow.
      name: 'release-e-settings',
      testMatch: /settings-release-e\.spec\.ts/,
      use: { ...devices['Desktop Chrome'], trace: 'off', video: 'off' },
    },
    {
      // This project is intentionally local-only: it has no production credentials or email.
      name: 'platform-admin-local',
      testMatch: /platform-admin-local-.*\.spec\.ts/,
      use: { ...devices['Desktop Chrome'], baseURL: platformAdminBaseUrl },
    },
  ],
});
