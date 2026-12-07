// Runs once, after the web servers are up and before the first test. The dev app has started on a
// fresh vault (its command removes var/e2e first), and the household password is set now through
// `vault password`, which the running app picks up at once. The password never reaches a log.
import { execFileSync } from 'node:child_process'
import path from 'node:path'

import { HOUSEHOLD_PASSWORD, devAppEnv } from './env.ts'

export default function globalSetup(): void {
  execFileSync('uv', ['run', 'python', 'scripts/e2e_set_password.py'], {
    cwd: path.resolve(import.meta.dirname, '../..'),
    env: { ...process.env, ...devAppEnv, E2E_HOUSEHOLD_PASSWORD: HOUSEHOLD_PASSWORD },
    stdio: ['ignore', 'ignore', 'inherit'],
  })
}
