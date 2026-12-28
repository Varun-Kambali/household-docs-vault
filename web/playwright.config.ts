// The scenario flows at phone size: a Galaxy S24 (Chromium) and an iPhone 15 (WebKit).
//
// Two servers, both on 127.0.0.1 and neither touching the real vault:
// - the fixture API (scripts/fixture-api.ts, port 4173) serves the built app with recorded replies,
//   for flows that only look at the screens;
// - the dev app (port 8720) on a synthetic vault under var/e2e/ with the stand-in reader, for flows
//   that must file something. VAULT_TS_HOST is set, so no `tailscale status` lookup runs.
// A third process, scripts/fake_serve.py (port 8443), stands in for `tailscale serve` in front of
// the dev app. Chromium reaches it as https://vault.test.ts.net; sign-in flows run on Chromium
// only, and the iPhone checklist covers sign-in on WebKit.
//
// Order, made explicit: `npm run e2e` builds web/dist first, so both servers find it however they
// start (the dev app mounts the web UI only if dist/index.html exists when it starts; the fixture
// API serves the same files). The dev app's command removes var/e2e before it starts, so every run
// is a fresh vault, and e2e/global-setup.ts sets the household password once the servers are up.
import { existsSync } from 'node:fs'
import path from 'node:path'

import { defineConfig, devices } from '@playwright/test'

import {
  DEV_APP_PORT,
  FAKE_SERVE_PORT,
  FIXTURE_PORT,
  SYNTHETIC,
  TS_HOST,
  devAppEnv,
} from './e2e/env.ts'

if (!existsSync(path.resolve(import.meta.dirname, 'dist/index.html'))) {
  throw new Error('web/dist is not built. Run `npm run e2e`, which builds it first.')
}

// reuseExistingServer is false on purpose: a server already on 4173, 8720 or 8443 (a browser-pane
// preview, say) has other settings and maybe another branch's build, so a busy port fails loudly.
export default defineConfig({
  testDir: './e2e',
  globalSetup: './e2e/global-setup.ts',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: `http://127.0.0.1:${FIXTURE_PORT}`,
    trace: 'retain-on-failure',
  },
  projects: [
    {
      name: 'galaxy-s24',
      use: {
        ...devices['Galaxy S24'],
        ignoreHTTPSErrors: true,
        launchOptions: {
          args: [`--host-resolver-rules=MAP ${TS_HOST} 127.0.0.1:${FAKE_SERVE_PORT}`],
        },
      },
    },
    // Sign-in needs the Secure cookie over HTTPS through the fake serve, which only Chromium is
    // mapped to; WebKit sign-in is the real iPhone's checklist.
    { name: 'iphone-15', use: { ...devices['iPhone 15'] }, testIgnore: /signin\.spec\.ts/ },
    // A mouse on a wide screen, for the flows that must also work there (area filters and desktop layout).
    {
      name: 'desktop-chrome',
      use: { ...devices['Desktop Chrome'] },
      testMatch: /(?:area|desktop|visit)\.spec\.ts/,
    },
  ],
  webServer: [
    {
      name: 'fixture API',
      command: 'npm run fixture-api',
      url: `http://127.0.0.1:${FIXTURE_PORT}/healthz`,
      timeout: 180_000,
      reuseExistingServer: false,
    },
    {
      name: 'dev app',
      command: `rm -rf ${SYNTHETIC} && uv run vault run`,
      cwd: '..',
      env: devAppEnv,
      url: `http://127.0.0.1:${DEV_APP_PORT}/healthz`,
      timeout: 60_000,
      reuseExistingServer: false,
    },
    {
      name: 'fake serve',
      command: `uv run python scripts/fake_serve.py --port ${FAKE_SERVE_PORT} --ts-host ${TS_HOST} --login tester@example.com`,
      cwd: '..',
      url: `https://127.0.0.1:${FAKE_SERVE_PORT}/healthz`,
      ignoreHTTPSErrors: true,
      timeout: 30_000,
      reuseExistingServer: false,
    },
  ],
})
