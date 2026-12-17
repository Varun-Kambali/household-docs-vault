import { describe, expect, test } from 'vitest'

import { STOPPED_STATUSES, isApiPath, pageAnswer, planFor } from './swPolicy.ts'

const ORIGIN = 'https://mac.example.ts.net'
const req = (path: string, extra: Partial<Parameters<typeof planFor>[0]> = {}) =>
  planFor({ url: ORIGIN + path, method: 'GET', mode: 'cors', origin: ORIGIN, ...extra })

describe('the service worker plan', () => {
  test('the API, calendar feeds and the health check are never touched', () => {
    for (const path of [
      '/v1/activity',
      '/v1/session',
      '/v1/items/3/pages/0.png',
      '/cal/token.ics',
      '/cal',
      '/healthz',
    ])
      expect(req(path)).toBe('network')
    expect(isApiPath('/v1')).toBe(true)
    expect(isApiPath('/v1x')).toBe(false)
    expect(isApiPath('/cal/token.ics')).toBe(true)
    expect(isApiPath('/cal')).toBe(true)
    expect(isApiPath('/calendar')).toBe(false)
  })

  test('a page navigation gets the shell, from the network first', () => {
    expect(req('/doc/12', { mode: 'navigate' })).toBe('shell')
    expect(req('/', { mode: 'navigate' })).toBe('shell')
  })

  test('a navigation to an API or calendar path is still the network', () => {
    expect(req('/v1/anything', { mode: 'navigate' })).toBe('network')
    expect(req('/cal/token.ics', { mode: 'navigate' })).toBe('network')
  })

  test('files of the build are served from the cache first', () => {
    expect(req('/assets/app-abc.js')).toBe('asset')
    expect(req('/icons/icon-192.png')).toBe('asset')
    expect(req('/favicon.svg')).toBe('asset')
  })

  test('writes and other origins are not ours', () => {
    expect(req('/assets/app-abc.js', { method: 'POST' })).toBe('network')
    expect(
      planFor({ url: 'https://other.example/x.js', method: 'GET', mode: 'cors', origin: ORIGIN }),
    ).toBe('network')
  })

  test('the service worker file and the manifest are always fetched fresh', () => {
    expect(req('/sw.js')).toBe('network')
    expect(req('/manifest.webmanifest')).toBe('network')
  })
})

describe('what a page load shows when the Mac answers', () => {
  test('serve answering 502, 503 or 504 means Arca is stopped: the kept page wins when there is one', () => {
    for (const status of [502, 503, 504]) {
      expect(STOPPED_STATUSES.has(status)).toBe(true)
      expect(pageAnswer(status, true)).toBe('kept')
      // No kept copy yet (a first visit): the answer itself is all there is.
      expect(pageAnswer(status, false)).toBe('network')
    }
  })

  test('every other answer is the page from the Mac, kept copy or not', () => {
    for (const status of [200, 304, 401, 404, 500])
      for (const has of [true, false]) expect(pageAnswer(status, has)).toBe('network')
  })
})
