// The accessibility check: pa11y-ci with axe over the built app (run `npm run build` first), served
// by the fixture API (scripts/fixture-api.ts). Every screen pa11y.json lists, at 1440 and 375 px
// wide, in the light theme and then the dark one. Issues axe says need a person to review are
// reported as warnings and do not fail the check; every other issue does.
//
// Chrome is told to prefer reduced motion (pa11y.json), so every transition is off and a scan sees
// the settled screen, not a sheet still sliding in. With every transition off, the phone sheet is
// open the moment its element is visible, so the scenarios that open it need no settle step.
// pa11y.json is the light run as it is. The dark run is the same with Chrome told to prefer dark.
// Chrome is the system's (Google Chrome on the CI runner and on a Mac), or PUPPETEER_EXECUTABLE_PATH.

import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import puppeteer from 'puppeteer'

import { serve } from './fixture-api.ts'

const here = path.dirname(fileURLToPath(import.meta.url))
const CONFIG = path.resolve(here, '../pa11y.json')
const PA11Y = path.resolve(here, '../node_modules/.bin/pa11y-ci')
// Chrome's own setting for prefers-color-scheme: 1 is light, 0 is dark.
const SCHEME_FLAG = '--blink-settings=preferredColorScheme='
const SCHEMES: [string, number][] = [
  ['light', 1],
  ['dark', 0],
]
const CHROMES = [
  '/usr/bin/google-chrome',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
]

interface Screen {
  url: string
  viewport?: { width: number; height?: number; isMobile?: boolean }
  actions?: string[]
}

interface Config {
  defaults: { chromeLaunchConfig: { args: string[] } } & Record<string, unknown>
  urls: Screen[]
}

// A phone screen must never scroll sideways. html and body clip x-overflow (base.css) and screens
// scroll inside `.window-main` (window.css), so the document can never read wider than the window:
// the check measures `.window-main`, which is where a too-wide child shows up. Every 375 px screen
// in pa11y.json is opened as it first loads (the actions are not run) and measured.
const PHONE_MAX = 400
const SETTLE_MS = 15000

const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']

// Runs in the page before the app: `Date` is the real one with its clock moved ahead by 0 to 6
// days, so that today falls on the `want` weekday (no move when it already does).
function pinWeekday(want: number): void {
  const Real = Date
  const shift = ((want - new Real().getDay() + 7) % 7) * 86_400_000
  class Shifted extends Real {
    constructor(...args: unknown[]) {
      // @ts-expect-error the spread of unknown arguments is what Date accepts
      super(...(args.length === 0 ? [Real.now() + shift] : args))
    }
    static now(): number {
      return Real.now() + shift
    }
  }
  globalThis.Date = Shifted as DateConstructor
}

async function sidewaysOverflow(config: Config, executablePath: string): Promise<string[]> {
  const phones = config.urls.filter((screen) => (screen.viewport?.width ?? Infinity) <= PHONE_MAX)
  const browser = await puppeteer.launch({ executablePath, args: ['--no-sandbox'] })
  const wide: string[] = []
  try {
    for (const screen of phones) {
      const page = await browser.newPage()
      try {
        console.log(`measuring ${screen.url}`)
        await page.setViewport({ height: 812, ...screen.viewport!, width: screen.viewport!.width })
        // A scenario that names a weekday is measured on a day with it: Home's title is the weekday,
        // and the longest one is the widest. The page's clock moves ahead by 0 to 6 days
        // (see pinWeekday); the replies are not changed.
        const weekday = new URL(screen.url).searchParams.get('weekday')
        if (weekday !== null)
          await page.evaluateOnNewDocument(pinWeekday, WEEKDAYS.indexOf(weekday))
        await page.goto(screen.url, { waitUntil: 'networkidle0', timeout: SETTLE_MS })
        await page.waitForSelector('#main h1', { visible: true, timeout: SETTLE_MS })
        // The window scrolls inside `.window-main`; the sign-in screen has no window, only itself.
        await page.waitForSelector('.window-main, .signin', { timeout: SETTLE_MS })
        const [scroll, client] = (await page.evaluate(
          "(() => { const e = document.querySelector('.window-main, .signin'); return [e.scrollWidth, e.clientWidth] })()",
        )) as [number, number]
        if (scroll > client) wide.push(`${screen.url} is ${scroll}px wide in a ${client}px window`)
      } finally {
        await page.close()
      }
    }
  } finally {
    await browser.close()
  }
  console.log(`\nSideways overflow: ${phones.length} phone screens measured`)
  return wide
}

function run(command: string, args: string[], env: NodeJS.ProcessEnv): Promise<number> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: 'inherit', env })
    child.once('error', reject)
    child.once('exit', (code) => resolve(code ?? 1))
  })
}

async function main(): Promise<number> {
  const config = JSON.parse(await readFile(CONFIG, 'utf8')) as Config
  const env = { ...process.env }
  env.PUPPETEER_EXECUTABLE_PATH ??= CHROMES.find((chrome) => existsSync(chrome))
  if (env.PUPPETEER_EXECUTABLE_PATH === undefined) {
    console.error('no Chrome found: set PUPPETEER_EXECUTABLE_PATH to a Chrome or Chromium')
    return 1
  }
  const server = await serve()
  const folder = await mkdtemp(path.join(tmpdir(), 'pa11y-'))
  let failed = false
  try {
    const wide = await sidewaysOverflow(config, env.PUPPETEER_EXECUTABLE_PATH)
    for (const line of wide) console.error(`overflow: ${line}`)
    if (wide.length > 0) failed = true
    for (const [scheme, value] of SCHEMES) {
      const args = config.defaults.chromeLaunchConfig.args.map((arg) =>
        arg.startsWith(SCHEME_FLAG) ? `${SCHEME_FLAG}${value}` : arg,
      )
      const themed = {
        ...config,
        defaults: {
          ...config.defaults,
          chromeLaunchConfig: { ...config.defaults.chromeLaunchConfig, args },
        },
      }
      const file = path.join(folder, `pa11y-${scheme}.json`)
      await writeFile(file, JSON.stringify(themed))
      console.log(`\nThe ${scheme} theme: ${config.urls.length} screens`)
      if ((await run(PA11Y, ['--config', file], env)) !== 0) failed = true
    }
  } finally {
    server.close()
    await rm(folder, { recursive: true, force: true })
  }
  return failed ? 1 : 0
}

process.exit(await main())
