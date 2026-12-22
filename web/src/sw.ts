// The service worker: it keeps the shell (the page and the built files) so the app opens on a
// phone when the Mac is asleep, and the app then says so. It also takes in papers shared from other
// apps (add/share.ts). It never touches the API: swPolicy.ts decides, and the API and the health
// check are always the real network. A new build installs and waits; the page shows "Update ready"
// and sends SKIP_WAITING when the person taps it (updates.ts).
import { takeShare } from './add/share.ts'
import { keepShared } from './add/sharedStore.ts'
import {
  APP_WINDOW,
  notificationOptions,
  openComingUp,
  pageAnswer,
  planFor,
  pushNotification,
} from './swPolicy.ts'

declare const self: ServiceWorkerGlobalScope & {
  __WB_MANIFEST: { url: string; revision: string | null }[]
}

// One cache per build, named from what it holds, so an old build's files go when a new one takes
// over and a half-written cache is never mistaken for a whole one.
// The plugin replaces this one reference with the list of built files (it must appear once).
// oxlint-disable-next-line no-underscore-dangle
const BUILT = self.__WB_MANIFEST
// The plugin lists the icons twice (once as built files, once from the manifest).
const FILES = [...new Set(BUILT.map((entry) => new URL(entry.url, self.location.origin).href))]
const SHELL = new URL('/index.html', self.location.origin).href
const REVISIONS = BUILT.map((entry) => `${entry.url}@${entry.revision ?? ''}`).join()
function digest(text: string): string {
  let h = 0
  for (const char of text) h = (Math.imul(h, 31) + char.charCodeAt(0)) | 0
  return (h >>> 0).toString(36)
}
const CACHE = `arca-shell-${digest(REVISIONS)}`
// How long a page waits for the Mac before the kept copy opens instead.
const WAIT_MS = 3000

self.addEventListener('install', (event) => {
  // No skipWaiting here: the new build waits until the person taps Update.
  event.waitUntil(
    caches
      .open(CACHE)
      // `reload` skips the browser's own HTTP cache, so the kept files are the server's.
      .then((cache) => cache.addAll(FILES.map((file) => new Request(file, { cache: 'reload' })))),
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) =>
        Promise.all(
          names
            .filter((name) => name.startsWith('arca-shell-') && name !== CACHE)
            .map((name) => caches.delete(name)),
        ),
      )
      .then(() => self.clients.claim()),
  )
})

// Which open windows are the installed app, one empty entry per window id. The browser stops the
// worker between events, so this is kept in a cache of its own; a new build leaves it alone.
const APP_WINDOWS = 'arca-windows'
const appWindowUrl = (id: string): string => new URL(`/app-window/${id}`, self.location.origin).href

async function rememberAppWindow(id: string): Promise<void> {
  const [cache, open] = await Promise.all([
    caches.open(APP_WINDOWS),
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }),
  ])
  await cache.put(appWindowUrl(id), new Response(null))
  const live = new Set([id, ...open.map((client) => client.id)].map(appWindowUrl))
  const gone = (await cache.keys()).filter((entry) => !live.has(entry.url))
  await Promise.all(gone.map((entry) => cache.delete(entry)))
}

async function isAppWindow(id: string): Promise<boolean> {
  const cache = await caches.open(APP_WINDOWS)
  return (await cache.match(appWindowUrl(id))) !== undefined
}

self.addEventListener('message', (event) => {
  const type = (event.data as { type?: string } | null)?.type
  if (type === 'SKIP_WAITING') void self.skipWaiting()
  if (type === APP_WINDOW && event.source instanceof Client) {
    event.waitUntil(rememberAppWindow(event.source.id))
  }
})

function kept(url: string): Promise<Response | undefined> {
  return caches.open(CACHE).then((cache) => cache.match(url))
}

// The page comes from the Mac when the Mac answers in time, otherwise from the kept copy.
function page(request: Request): Promise<Response> {
  const network = fetch(request)
  // If the kept copy wins the race, a later failure of this request is not an error to report.
  network.catch(() => undefined)
  const timeout = new Promise<null>((resolve) => setTimeout(() => resolve(null), WAIT_MS))
  return Promise.race([network, timeout])
    .then((answer) =>
      answer === null
        ? kept(SHELL).then((copy) => copy ?? network)
        : // serve answers a stopped Arca at once with a 502: open the kept app, which says why.
          kept(SHELL).then((copy) =>
            pageAnswer(answer.status, copy !== undefined) === 'kept' ? copy! : answer,
          ),
    )
    .catch(() => kept(SHELL).then((copy) => copy ?? Response.error()))
}

self.addEventListener('fetch', (event) => {
  const { request } = event
  const plan = planFor({
    url: request.url,
    method: request.method,
    mode: request.mode,
    origin: self.location.origin,
  })
  if (plan === 'network') return
  if (plan === 'share') {
    // 303 turns the post into an ordinary page load, so reloading Add never shares again.
    event.respondWith(
      takeShare(request, keepShared).then((to) =>
        Response.redirect(new URL(to, self.location.origin).href, 303),
      ),
    )
    return
  }
  if (plan === 'shell') event.respondWith(page(request))
  else event.respondWith(kept(request.url).then((copy) => copy ?? fetch(request)))
})

self.addEventListener('push', (event) => {
  const { title, body } = pushNotification(event.data?.text())
  event.waitUntil(self.registration.showNotification(title, notificationOptions(body)))
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  event.waitUntil(openComingUp(self.clients, self.location.origin, isAppWindow))
})
