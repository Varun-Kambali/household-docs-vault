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
import { defineConfig, devices } from '@playwright/test'

const TS_HOST = 'vault.test.ts.net'
const FAKE_SERVE_PORT = 8443
const DEV_APP_PORT = 8720
const FIXTURE_PORT = 4173
const SYNTHETIC = 'var/e2e'

const devAppEnv = {
  VAULT_READER: 'stand-in',
  VAULT_PORT: String(DEV_APP_PORT),
  VAULT_TS_HOST: TS_HOST,
  VAULT_ROOT: `${SYNTHETIC}/vault`,
  VAULT_DB: `${SYNTHETIC}/vault.db`,
  VAULT_HOUSEHOLD: `${SYNTHETIC}/household.yaml`,
  VAULT_LOG_DIR: `${SYNTHETIC}/logs`,
  VAULT_RECORDINGS: `${SYNTHETIC}/recordings`,
}

// reuseExistingServer is false on purpose: a server already on 4173, 8720 or 8443 (a browser-pane
// preview, say) has other settings and maybe another branch's build, so a busy port fails loudly.
export default defineConfig({
  testDir: './e2e',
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
    { name: 'iphone-15', use: { ...devices['iPhone 15'] } },
  ],
  webServer: [
    {
      name: 'fixture API',
      command: 'npm run build && npm run fixture-api',
      url: `http://127.0.0.1:${FIXTURE_PORT}/healthz`,
      timeout: 180_000,
      reuseExistingServer: false,
    },
    {
      name: 'dev app',
      command: 'uv run vault run',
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
