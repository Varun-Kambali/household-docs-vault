// What the service worker does with a request. The worker keeps the shell only: the page, the
// built files, the icons and the manifest. It never touches `/v1` (the API, which holds papers and
// answers who is signed in) or `/healthz` (the Mac-away check must see the real network), so
// sw.ts asks this for every request and leaves a 'network' one alone.
export type Plan = 'network' | 'shell' | 'asset'

type Request = { url: string; method: string; mode: string; origin: string }

export function isApiPath(pathname: string): boolean {
  return pathname === '/healthz' || pathname === '/v1' || pathname.startsWith('/v1/')
}

// Always asked of the server: a new build has to reach the phone through them.
const FRESH = new Set(['/sw.js', '/manifest.webmanifest'])

export function planFor({ url, method, mode, origin }: Request): Plan {
  const target = new URL(url)
  if (method !== 'GET' || target.origin !== origin) return 'network'
  if (isApiPath(target.pathname) || FRESH.has(target.pathname)) return 'network'
  if (mode === 'navigate') return 'shell'
  // A file of the build has an extension; anything else is not ours to keep.
  return /\.[a-z0-9]+$/i.test(target.pathname) ? 'asset' : 'network'
}
