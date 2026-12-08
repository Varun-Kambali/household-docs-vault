// What the config and the global setup share: the synthetic vault the dev app runs on, and the
// synthetic household password the sign-in flows use.
export const TS_HOST = 'vault.test.ts.net'
export const FAKE_SERVE_PORT = 8443
export const DEV_APP_PORT = 8720
export const FIXTURE_PORT = 4173
// Relative to the repository root, git-ignored (var/).
export const SYNTHETIC = 'var/e2e'
export const HOUSEHOLD_PASSWORD = 'synthetic-household-password'

export const devAppEnv = {
  VAULT_READER: 'stand-in',
  VAULT_PORT: String(DEV_APP_PORT),
  VAULT_TS_HOST: TS_HOST,
  VAULT_ROOT: `${SYNTHETIC}/vault`,
  VAULT_DB: `${SYNTHETIC}/vault.db`,
  VAULT_HOUSEHOLD: `${SYNTHETIC}/household.json`,
  VAULT_LOG_DIR: `${SYNTHETIC}/logs`,
  VAULT_RECORDINGS: `${SYNTHETIC}/recordings`,
}
