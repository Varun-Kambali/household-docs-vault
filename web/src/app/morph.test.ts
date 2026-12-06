import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { morphNavigate, waitForElement } from './morph.ts'

type Stub = { calls: number; names: (string | undefined)[]; release: () => void }

// A View Transitions stand-in: it runs the callback in a microtask, as the browser does, and
// `finished` settles once the callback's promise has.
function canMorph(source?: HTMLElement, hold = false): Stub {
  let release = (): void => undefined
  // `finished` waits for the callback and for the animation, which a test can end by hand.
  const animation = new Promise<void>((resolve) => (release = resolve))
  const seen: Stub = { calls: 0, names: [], release: () => release() }
  if (!hold) seen.release()
  Object.defineProperty(document, 'startViewTransition', {
    configurable: true,
    value: (change: () => Promise<void> | void) => {
      seen.calls++
      seen.names.push(source?.style.viewTransitionName)
      const updateCallbackDone = Promise.resolve().then(change)
      return {
        finished: updateCallbackDone.then(() => animation),
        ready: updateCallbackDone.then(() => undefined),
        updateCallbackDone,
        skipTransition: () => undefined,
      }
    },
  })
  return seen
}

function card(): { link: HTMLAnchorElement; page: HTMLElement } {
  document.body.innerHTML =
    '<div class="tk"><div class="pv"><div class="page"></div></div><a href="/doc/a">Passport</a></div>'
  return {
    link: document.querySelector<HTMLAnchorElement>('a')!,
    page: document.querySelector<HTMLElement>('.page')!,
  }
}

function openViewer(): void {
  window.addEventListener(
    'vault:locationchange',
    () => document.body.insertAdjacentHTML('beforeend', '<div class="viewer-page"></div>'),
    { once: true },
  )
}

function named(): Element[] {
  return [...document.querySelectorAll<HTMLElement>('*')].filter(
    (el) => (el.style.viewTransitionName ?? '') !== '',
  )
}

beforeEach(() => window.history.replaceState(null, '', '/'))
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  Reflect.deleteProperty(document, 'startViewTransition')
  document.body.innerHTML = ''
  document.documentElement.classList.remove('morphing')
  window.history.replaceState(null, '', '/')
})

test('falls back to a plain navigate without the API', () => {
  const { link } = card()
  morphNavigate('/doc/a', 'paper', link)
  expect(window.location.pathname).toBe('/doc/a')
  expect(named()).toHaveLength(0)
})

test('falls back under reduced motion', () => {
  const { link, page } = card()
  const seen = canMorph(page)
  vi.stubGlobal(
    'matchMedia',
    vi.fn((query: string) => ({ matches: query.includes('reduce'), media: query })),
  )
  morphNavigate('/doc/a', 'paper', link)
  expect(seen.calls).toBe(0)
  expect(window.location.pathname).toBe('/doc/a')
})

test('names the source before the snapshot and moves the name to the target', async () => {
  const { link, page } = card()
  const seen = canMorph(page, true)
  openViewer()
  morphNavigate('/doc/a', 'paper', link)
  expect(seen.calls).toBe(1)
  expect(seen.names[0]).toBe('arca-paper')
  expect(document.documentElement).toHaveClass('morphing')
  await vi.waitFor(() =>
    expect(document.querySelector<HTMLElement>('.viewer-page')?.style.viewTransitionName).toBe(
      'arca-paper',
    ),
  )
  expect(page.style.viewTransitionName).toBe('')
  seen.release()
  await vi.waitFor(() => expect(document.documentElement).not.toHaveClass('morphing'))
  expect(named()).toHaveLength(0)
})

test('gives up on the target after 300 ms and leaves no name behind', async () => {
  const { link, page } = card()
  canMorph(page)
  vi.useFakeTimers()
  morphNavigate('/doc/a', 'paper', link)
  await vi.advanceTimersByTimeAsync(300)
  expect(window.location.pathname).toBe('/doc/a')
  expect(named()).toHaveLength(0)
  expect(document.documentElement).not.toHaveClass('morphing')
})

test('a second morph while one runs leaves no name behind', async () => {
  const { link } = card()
  canMorph()
  vi.useFakeTimers()
  openViewer()
  morphNavigate('/doc/a', 'paper', link)
  morphNavigate('/doc/b', 'paper', link)
  await vi.advanceTimersByTimeAsync(400)
  expect(window.location.pathname).toBe('/doc/b')
  expect(named()).toHaveLength(0)
  expect(document.documentElement).not.toHaveClass('morphing')
})

test('waitForElement resolves at once, on insertion, or null after the wait', async () => {
  document.body.innerHTML = '<p class="here"></p>'
  expect(await waitForElement('.here', 50)).toBe(document.querySelector('.here'))

  const later = waitForElement('.later', 500)
  document.body.insertAdjacentHTML('beforeend', '<p class="later"></p>')
  expect(await later).toBe(document.querySelector('.later'))

  vi.useFakeTimers()
  const never = waitForElement('.never', 50)
  await vi.advanceTimersByTimeAsync(50)
  expect(await never).toBeNull()
})

test('a person link morphs from its face to the page head', async () => {
  document.body.innerHTML = '<a href="/people/p1"><span class="av"></span></a>'
  const face = document.querySelector<HTMLElement>('.av')!
  const seen = canMorph(face)
  window.addEventListener(
    'vault:locationchange',
    () =>
      document.body.insertAdjacentHTML(
        'beforeend',
        '<div class="pp-head"><i class="av-page"></i></div>',
      ),
    { once: true },
  )
  morphNavigate('/people/p1', 'person', document.querySelector('a')!)
  expect(seen.names).toEqual(['arca-person'])
  await vi.waitFor(() => expect(document.documentElement).not.toHaveClass('morphing'))
  expect(named()).toHaveLength(0)
})

test('a transition that throws at start still navigates and leaves nothing behind', async () => {
  const { link, page } = card()
  Object.defineProperty(document, 'startViewTransition', {
    configurable: true,
    value: () => {
      throw new Error('cannot start')
    },
  })
  morphNavigate('/doc/a', 'paper', link)
  expect(window.location.pathname).toBe('/doc/a')
  expect(named()).toHaveLength(0)
  expect(page.style.viewTransitionName).toBe('')
  expect(document.documentElement).not.toHaveClass('morphing')

  canMorph(page)
  openViewer()
  morphNavigate('/doc/b', 'paper', link)
  await vi.waitFor(() => expect(document.documentElement).not.toHaveClass('morphing'))
  expect(named()).toHaveLength(0)
})

test('a morph calls `after` once, after the address has changed', async () => {
  const { link, page } = card()
  canMorph(page)
  openViewer()
  let pathAtAfter = ''
  const after = vi.fn<() => void>(() => {
    pathAtAfter = window.location.pathname
  })
  morphNavigate('/doc/a', 'paper', link, after)
  await vi.waitFor(() => expect(document.documentElement).not.toHaveClass('morphing'))
  expect(after).toHaveBeenCalledTimes(1)
  expect(pathAtAfter).toBe('/doc/a')
})

test('`after` also runs on the reduced-motion path and on the throw path', () => {
  const { link, page } = card()
  const plain = vi.fn<() => void>()
  morphNavigate('/doc/a', 'paper', link, plain)
  expect(plain).toHaveBeenCalledTimes(1)

  canMorph(page)
  vi.stubGlobal(
    'matchMedia',
    vi.fn((query: string) => ({ matches: query.includes('reduce'), media: query })),
  )
  const reduced = vi.fn<() => void>()
  morphNavigate('/doc/b', 'paper', link, reduced)
  expect(reduced).toHaveBeenCalledTimes(1)
  vi.unstubAllGlobals()

  Object.defineProperty(document, 'startViewTransition', {
    configurable: true,
    value: () => {
      throw new Error('cannot start')
    },
  })
  const thrown = vi.fn<() => void>()
  morphNavigate('/doc/c', 'paper', link, thrown)
  expect(thrown).toHaveBeenCalledTimes(1)
  expect(window.location.pathname).toBe('/doc/c')
})

test('a click on the address you are already on starts no transition and names nothing', () => {
  const { link, page } = card()
  const seen = canMorph(page)
  window.history.replaceState(null, '', '/doc/a?x=1')
  const after = vi.fn<() => void>()
  morphNavigate('/doc/a?x=1', 'paper', link, after)
  expect(seen.calls).toBe(0)
  expect(named()).toHaveLength(0)
  expect(after).toHaveBeenCalledTimes(1)
})
