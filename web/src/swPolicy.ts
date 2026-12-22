// What the service worker does with a request. The worker keeps the shell only: the page, the
// built files, the icons and the manifest. It never touches `/v1` (the API, which holds papers and
// answers who is signed in), `/cal` (calendar feeds) or `/healthz` (the Mac-away check must see
// the real network), so sw.ts asks this for every request and leaves a 'network' one alone.
import { SHARE_PATH } from './add/share.ts'

export type Plan = 'network' | 'shell' | 'asset' | 'share'

type Request = { url: string; method: string; mode: string; origin: string }

export function isApiPath(pathname: string): boolean {
  return (
    pathname === '/healthz' ||
    pathname === '/v1' ||
    pathname.startsWith('/v1/') ||
    pathname === '/cal' ||
    pathname.startsWith('/cal/')
  )
}

// Always asked of the server: a new build has to reach the phone through them.
const FRESH = new Set(['/sw.js', '/manifest.webmanifest'])

export function planFor({ url, method, mode, origin }: Request): Plan {
  const target = new URL(url)
  const sharing = method === 'POST' && mode === 'navigate' && target.pathname === SHARE_PATH
  if (sharing && target.origin === origin) return 'share'
  if (method !== 'GET' || target.origin !== origin) return 'network'
  if (isApiPath(target.pathname) || FRESH.has(target.pathname)) return 'network'
  if (mode === 'navigate') return 'shell'
  // A file of the build has an extension; anything else is not ours to keep.
  return /\.[a-z0-9]+$/i.test(target.pathname) ? 'asset' : 'network'
}

// What `tailscale serve` answers when the Mac is on but nothing is listening behind it. The app's
// own check (reach.ts) reads the same set, so both agree on what "Arca is stopped" means.
export const STOPPED_STATUSES: ReadonlySet<number> = new Set([502, 503, 504])

// A page load the Mac answered: serve's "stopped" answer is a raw error page, so when a kept copy
// of the app exists it opens instead, and the app then says why. Any other answer is the Mac's.
export function pageAnswer(status: number, hasKept: boolean): 'kept' | 'network' {
  return hasKept && STOPPED_STATUSES.has(status) ? 'kept' : 'network'
}

const DEFAULT_TITLE = 'Arca'
const DEFAULT_BODY = 'Something is due soon.'

export function pushNotification(rawText: string | null | undefined): {
  title: string
  body: string
} {
  if (typeof rawText !== 'string' || rawText.trim() === '') {
    return { title: DEFAULT_TITLE, body: DEFAULT_BODY }
  }
  try {
    const parsed: unknown = JSON.parse(rawText)
    if (typeof parsed !== 'object' || parsed === null) {
      return { title: DEFAULT_TITLE, body: DEFAULT_BODY }
    }
    const note = (parsed as { notification?: unknown }).notification
    if (typeof note !== 'object' || note === null) {
      return { title: DEFAULT_TITLE, body: DEFAULT_BODY }
    }
    const rawTitle = (note as { title?: unknown }).title
    const rawBody = (note as { body?: unknown }).body
    const title = typeof rawTitle === 'string' && rawTitle.trim() !== '' ? rawTitle : DEFAULT_TITLE
    const body = typeof rawBody === 'string' && rawBody.trim() !== '' ? rawBody : DEFAULT_BODY
    return { title, body }
  } catch {
    return { title: DEFAULT_TITLE, body: DEFAULT_BODY }
  }
}

export function notificationOptions(body: string): {
  body: string
  tag: string
  icon: string
} {
  return { body, tag: 'arca-digest', icon: '/icons/icon-192.png' }
}

export const OPEN_COMING_UP = 'open-coming-up'
// What the installed app sends the worker on every start. A worker cannot tell an app window from
// a browser tab by itself.
export const APP_WINDOW = 'app-window'
const ACK_TIMEOUT_MS = 1000

export type PushClient = {
  id: string
  url: string
  focus(): Promise<unknown>
  navigate(url: string): Promise<unknown>
  postMessage?(message: unknown, transfer?: Transferable[]): void
}

export type PushClients = {
  matchAll(options: {
    type: 'window'
    includeUncontrolled: boolean
  }): Promise<readonly PushClient[]>
  openWindow(url: string): Promise<unknown>
}

function askWindowToOpen(client: PushClient, timeoutMs: number): Promise<boolean> {
  const postMessage = client.postMessage
  if (typeof postMessage !== 'function' || typeof MessageChannel === 'undefined') {
    return Promise.resolve(false)
  }
  return new Promise<boolean>((resolve) => {
    let settled = false
    const channel = new MessageChannel()
    const finish = (ok: boolean): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      channel.port1.onmessage = null
      channel.port1.close()
      resolve(ok)
    }
    const timer = setTimeout(() => finish(false), timeoutMs)
    channel.port1.onmessage = () => finish(true)
    try {
      postMessage.call(client, { type: OPEN_COMING_UP }, [channel.port2])
    } catch {
      finish(false)
    }
  })
}

// Only the installed app's own window is brought back. A browser tab left open on Arca is passed
// over: with no app window, openWindow starts the installed app on Android (Chrome does so for an
// app used in the last 10 days, and opens a tab after that).
export async function openComingUp(
  clients: PushClients,
  origin: string,
  isAppWindow: (id: string) => Promise<boolean>,
  timeoutMs = ACK_TIMEOUT_MS,
): Promise<void> {
  const target = new URL('/coming-up', origin).href
  const list = await clients.matchAll({ type: 'window', includeUncontrolled: true })
  const appWindows = await Promise.all(list.map((client) => isAppWindow(client.id)))
  const ours = list.find((client, i) => {
    try {
      return appWindows[i] === true && new URL(client.url).origin === origin
    } catch {
      return false
    }
  })
  if (ours !== undefined) {
    try {
      await ours.focus()
      if (await askWindowToOpen(ours, timeoutMs)) return
      await ours.navigate(target)
      return
    } catch {
      // Window vanished or refused navigate; fall back to opening a new window.
    }
  }
  await clients.openWindow('/coming-up')
}
