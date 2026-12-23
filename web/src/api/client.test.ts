import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import {
  ApiError,
  SignInNeeded,
  api,
  holdUntilSessionKnown,
  onNoAnswer,
  onSignInNeeded,
  releaseHeldRequests,
  setMacAway,
  superseding,
} from './client.ts'

function reply(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

// A fetch that never answers until its request is aborted, as a slow API would.
function slowFetch() {
  return vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(
    (_url: string, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () =>
          reject(new DOMException('aborted', 'AbortError')),
        )
      }),
  )
}

afterEach(() => {
  vi.unstubAllGlobals()
})

// The error a request ends in, as the ApiError it is.
async function failure(request: Promise<unknown>): Promise<ApiError> {
  try {
    await request
  } catch (error) {
    if (error instanceof ApiError) return error
    throw error
  }
  throw new Error('the request did not fail')
}

describe('api', () => {
  test('returns the parsed JSON of a good answer', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn<() => Promise<Response>>().mockResolvedValue(reply(200, [{ id: 3 }])),
    )
    expect(await api<{ id: number }[]>('/v1/needs-a-look')).toEqual([{ id: 3 }])
  })

  test('an answer with no body (204) comes back as undefined, not a parse error', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 204 })))
    expect(await api('/v1/documents/a/reveal', { method: 'POST' })).toBeUndefined()
  })

  test('sends a form as it is, so the browser sets the multipart header', async () => {
    const fetchMock = vi
      .fn<(url: string, init?: RequestInit) => Promise<Response>>()
      .mockResolvedValue(reply(200, {}))
    vi.stubGlobal('fetch', fetchMock)
    await api('/v1/cards', { method: 'POST', body: new FormData() })
    const init = fetchMock.mock.calls[0]![1] as RequestInit
    expect(new Headers(init.headers).has('Content-Type')).toBe(false)
  })

  test('sends a JSON body with its header', async () => {
    const fetchMock = vi
      .fn<(url: string, init?: RequestInit) => Promise<Response>>()
      .mockResolvedValue(reply(200, {}))
    vi.stubGlobal('fetch', fetchMock)
    await api('/v1/search', { method: 'POST', body: JSON.stringify({ prompt: 'x' }) })
    const init = fetchMock.mock.calls[0]![1] as RequestInit
    expect(new Headers(init.headers).get('Content-Type')).toBe('application/json')
  })

  test('an error carries the detail sentence the API gave', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn<() => Promise<Response>>()
        .mockResolvedValue(reply(409, { detail: 'The file moved. Nothing was changed.' })),
    )
    const error = await failure(api('/v1/documents/1/undo', { method: 'POST' }))
    expect(error).toBeInstanceOf(ApiError)
    expect((error as ApiError).message).toBe('The file moved. Nothing was changed.')
    expect((error as ApiError).status).toBe(409)
  })

  test('a validation error list becomes one sentence, and a bare error a plain one', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn<() => Promise<Response>>()
        .mockResolvedValue(reply(422, { detail: [{ loc: ['body', 'prompt'], msg: 'too long' }] })),
    )
    const first = await failure(api('/v1/search'))
    expect(first.message).toBe('too long')
    vi.stubGlobal(
      'fetch',
      vi.fn<() => Promise<Response>>().mockResolvedValue(new Response('boom', { status: 500 })),
    )
    const second = await failure(api('/v1/search'))
    expect(second.message).toBe('This could not be read.')
    vi.stubGlobal(
      'fetch',
      vi.fn<() => Promise<Response>>().mockResolvedValue(new Response('boom', { status: 500 })),
    )
    const third = await failure(api('/v1/documents/1/undo', { method: 'POST', body: '{}' }))
    expect(third.message).toBe('Something went wrong. Nothing was changed.')
  })

  test('a stopped app is named, for a read and for a change (ctx-5)', async () => {
    for (const status of [502, 503, 504]) {
      vi.stubGlobal(
        'fetch',
        vi.fn(() => Promise.resolve(new Response('Bad Gateway', { status }))),
      )
      const read = await failure(api('/v1/board'))
      expect(read.message).toBe('Arca is not running on the Mac, so this could not be read.')
      const write = await failure(api('/v1/items/1/undo', { method: 'POST', body: '{}' }))
      expect(write.message).toBe('Arca is not running on the Mac. Nothing was changed.')
    }
  })

  test('a refusal the app wrote keeps its own sentence, whatever its status', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(reply(503, { detail: 'The reader is not running.' }))),
    )
    expect((await failure(api('/v1/board'))).message).toBe('The reader is not running.')
  })

  test('a POST that only reads fails as a read does', async () => {
    for (const path of ['/v1/search', '/v1/search/list']) {
      vi.stubGlobal(
        'fetch',
        vi.fn<() => Promise<Response>>().mockResolvedValue(new Response('boom', { status: 500 })),
      )
      const error = await failure(api(path, { method: 'POST', body: '{}' }))
      expect(error.message).toBe('This could not be read.')
    }
  })

  test('a network failure says the app cannot be reached', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn<() => Promise<Response>>().mockRejectedValue(new TypeError('Failed to fetch')),
    )
    const error = await failure(api('/healthz'))
    expect(error).toBeInstanceOf(ApiError)
    expect(error.message).toBe('The vault is not answering. Check that it is running.')
    expect(error.status).toBe(0)
  })

  test('an abort stays an abort, not an error to show', async () => {
    vi.stubGlobal('fetch', slowFetch())
    const controller = new AbortController()
    const pending = api('/v1/search', { signal: controller.signal })
    controller.abort()
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
  })
})

describe('superseding', () => {
  test('aborts a superseded request and carries the API detail on an error', async () => {
    const fetchMock = slowFetch()
    vi.stubGlobal('fetch', fetchMock)
    const latest = superseding()
    const first = latest('/v1/search')
    const firstSignal = (fetchMock.mock.calls[0]![1] as RequestInit).signal as AbortSignal
    expect(firstSignal.aborted).toBe(false)

    vi.stubGlobal(
      'fetch',
      vi
        .fn<() => Promise<Response>>()
        .mockResolvedValue(reply(422, { detail: 'Prompts can be up to 300 characters.' })),
    )
    const second = failure(latest('/v1/search'))

    await expect(first).rejects.toMatchObject({ name: 'AbortError' })
    expect(firstSignal.aborted).toBe(true)
    expect((await second).message).toBe('Prompts can be up to 300 characters.')
  })

  test('a finished request is not aborted by the next one', async () => {
    const fetchMock = vi.fn<() => Promise<Response>>(() => Promise.resolve(reply(200, { ok: 1 })))
    vi.stubGlobal('fetch', fetchMock)
    const latest = superseding()
    expect(await latest('/a')).toEqual({ ok: 1 })
    expect(await latest('/b')).toEqual({ ok: 1 })
  })
})

describe('a refusal that asks for a sign-in', () => {
  test('a 401 with the sign-in sentence raises SignInNeeded and tells every listener', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(reply(401, { detail: 'Sign in to use Arca.' })),
    )
    const heard = vi.fn<() => void>()
    const stop = onSignInNeeded(heard)
    const error = await failure(api('/v1/needs-a-look'))
    stop()
    expect(error).toBeInstanceOf(SignInNeeded)
    expect(error.status).toBe(401)
    expect(error.message).toBe('Sign in to use Arca.')
    expect(heard).toHaveBeenCalledTimes(1)
  })

  test('any other 401 stays a plain ApiError, and a stopped listener hears nothing', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(reply(401, { detail: 'Something else.' })))
    const heard = vi.fn<() => void>()
    onSignInNeeded(heard)()
    const error = await failure(api('/v1/needs-a-look'))
    expect(error).not.toBeInstanceOf(SignInNeeded)
    expect(heard).not.toHaveBeenCalled()
  })

  test('a 429 carries its Retry-After seconds', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ detail: 'Too many tries. Wait a moment, then try again.' }), {
          status: 429,
          headers: { 'Content-Type': 'application/json', 'Retry-After': '7' },
        }),
      ),
    )
    const error = await failure(api('/v1/session', { method: 'POST', body: '{}' }))
    expect(error.retryAfter).toBe(7)
  })
})

describe('requests held until the session is known', () => {
  beforeEach(() => {
    // A phone's page: the tailnet name, not a loopback one.
    vi.stubGlobal('location', new URL('https://vault.test.ts.net/'))
  })
  afterEach(() => {
    releaseHeldRequests()
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  function answering() {
    const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(() =>
      Promise.resolve(reply(200, [])),
    )
    vi.stubGlobal('fetch', fetchMock)
    return fetchMock
  }

  test('a data request waits for the answer, then goes', async () => {
    const fetchMock = answering()
    let open!: (go: boolean) => void
    holdUntilSessionKnown(new Promise<boolean>((resolve) => (open = resolve)))
    const pending = api<unknown[]>('/v1/people')
    await Promise.resolve()
    expect(fetchMock).not.toHaveBeenCalled()
    open(true)
    await expect(pending).resolves.toEqual([])
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  test('when the answer is sign in, a held request is refused and never sent', async () => {
    const fetchMock = answering()
    const heard = vi.fn<() => void>()
    const stop = onSignInNeeded(heard)
    holdUntilSessionKnown(Promise.resolve(false))
    await expect(api('/v1/people')).rejects.toBeInstanceOf(SignInNeeded)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(heard).toHaveBeenCalled()
    stop()
  })

  test('the session question itself is never held', async () => {
    const fetchMock = answering()
    holdUntilSessionKnown(new Promise<boolean>(() => undefined))
    await api('/v1/session')
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  test('an answer that never comes opens the gate after 8 seconds', async () => {
    vi.useFakeTimers()
    const fetchMock = answering()
    holdUntilSessionKnown(new Promise<boolean>(() => undefined))
    const pending = api<unknown[]>('/v1/people')
    await vi.advanceTimersByTimeAsync(7_900)
    expect(fetchMock).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(200)
    await expect(pending).resolves.toEqual([])
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  test('a held request whose signal aborts leaves the queue at once', async () => {
    const fetchMock = answering()
    holdUntilSessionKnown(new Promise<boolean>(() => undefined))
    const controller = new AbortController()
    const pending = api('/v1/people', { signal: controller.signal })
    controller.abort()
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  test('a request already aborted is never held or sent', async () => {
    const fetchMock = answering()
    holdUntilSessionKnown(new Promise<boolean>(() => undefined))
    const controller = new AbortController()
    controller.abort()
    await expect(api('/v1/people', { signal: controller.signal })).rejects.toMatchObject({
      name: 'AbortError',
    })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  test.each(['127.0.0.1', 'localhost', '[::1]'])(
    'a page on %s (the Mac) is never held',
    async (host) => {
      vi.stubGlobal('location', new URL(`http://${host}:8710/`))
      const fetchMock = answering()
      holdUntilSessionKnown(new Promise<boolean>(() => undefined))
      await api('/v1/people')
      expect(fetchMock).toHaveBeenCalledTimes(1)
    },
  )
})

describe('a request with no answer', () => {
  afterEach(() => vi.unstubAllGlobals())

  test('on a phone, the sentence points at the Mac, for a read and for a change', async () => {
    vi.stubGlobal('location', new URL('https://vault.test.ts.net/'))
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new TypeError('Failed to fetch'))),
    )
    await expect(api('/v1/board')).rejects.toThrow(
      'The Mac did not answer. This cannot be shown until it is back.',
    )
    await expect(api('/v1/inbox/x/answer', { method: 'POST', body: '{}' })).rejects.toThrow(
      'The Mac did not answer. Nothing was changed.',
    )
  })

  test('tells the reach check, for no answer and for the answer a stopped app gives', async () => {
    vi.stubGlobal('location', new URL('https://vault.test.ts.net/'))
    const told = vi.fn<() => void>()
    const stop = onNoAnswer(told)
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new TypeError('Failed to fetch'))),
    )
    await api('/v1/board').catch(() => undefined)
    expect(told).toHaveBeenCalledTimes(1)
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(new Response('Bad Gateway', { status: 502 }))),
    )
    await api('/v1/board').catch(() => undefined)
    expect(told).toHaveBeenCalledTimes(2)
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(reply(404, { detail: 'No such paper.' }))),
    )
    await api('/v1/board').catch(() => undefined)
    expect(told).toHaveBeenCalledTimes(2)
    stop()
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new TypeError('Failed to fetch'))),
    )
    await api('/v1/board').catch(() => undefined)
    expect(told).toHaveBeenCalledTimes(2)
  })

  describe('a Mac that never answers, as a sleeping one does', () => {
    const NOT_SHOWN = 'The Mac did not answer. This cannot be shown until it is back.'
    beforeEach(() => {
      vi.useFakeTimers()
      vi.stubGlobal('location', new URL('https://vault.test.ts.net/'))
    })
    afterEach(() => {
      vi.useRealTimers()
      setMacAway(false)
      releaseHeldRequests()
    })

    test('a read that is out ends when the Mac is found away, and its connection with it', async () => {
      const fetchMock = slowFetch()
      vi.stubGlobal('fetch', fetchMock)
      const board = failure(api('/v1/board'))
      const search = failure(api('/v1/search', { method: 'POST', body: '{}' }))
      await vi.advanceTimersByTimeAsync(4000)
      setMacAway(true)
      expect((await board).message).toBe(NOT_SHOWN)
      expect((await search).message).toBe(NOT_SHOWN)
      for (const [, init] of fetchMock.mock.calls) expect(init?.signal?.aborted).toBe(true)
    })

    test('a read the Mac still answers is not lost to a check that came back empty', async () => {
      let answer!: (response: Response) => void
      vi.stubGlobal(
        'fetch',
        vi.fn(
          (_url: string, init?: RequestInit) =>
            new Promise<Response>((resolve, reject) => {
              answer = resolve
              init?.signal?.addEventListener('abort', () =>
                reject(new DOMException('aborted', 'AbortError')),
              )
            }),
        ),
      )
      const board = api('/v1/board')
      setMacAway(true)
      await vi.advanceTimersByTimeAsync(3900)
      answer(reply(200, { tickets: [] }))
      expect(await board).toEqual({ tickets: [] })
    })

    test('a Mac that comes back in time does not end the read later', async () => {
      vi.stubGlobal('fetch', slowFetch())
      const ended = vi.fn<() => void>()
      void api('/v1/board').then(ended, ended)
      setMacAway(true)
      await vi.advanceTimersByTimeAsync(2000)
      setMacAway(false)
      await vi.advanceTimersByTimeAsync(20_000)
      expect(ended).not.toHaveBeenCalled()
    })

    test('a change is left to finish: it may have reached the Mac', async () => {
      vi.stubGlobal('fetch', slowFetch())
      const ended = vi.fn<() => void>()
      void api('/v1/items/1/retry', { method: 'POST' }).then(ended, ended)
      setMacAway(true)
      await vi.advanceTimersByTimeAsync(20_000)
      expect(ended).not.toHaveBeenCalled()
    })

    test('a read that waits to know who is there ends too', async () => {
      vi.stubGlobal('fetch', slowFetch())
      holdUntilSessionKnown(new Promise<boolean>(() => undefined))
      const board = failure(api('/v1/board'))
      setMacAway(true)
      await vi.advanceTimersByTimeAsync(4000)
      expect((await board).message).toBe(NOT_SHOWN)
    })

    test('a read begun while the Mac is away asks for a new look at once', async () => {
      vi.stubGlobal('fetch', slowFetch())
      const told = vi.fn<() => void>()
      const stop = onNoAnswer(told)
      setMacAway(true)
      const board = failure(api('/v1/board'))
      expect(told).toHaveBeenCalledTimes(1)
      setMacAway(true) // the new look says the same
      await vi.advanceTimersByTimeAsync(4000)
      expect((await board).message).toBe(NOT_SHOWN)
      expect(told).toHaveBeenCalledTimes(1) // ending a read is no reason to look again
      stop()
    })

    test('a read begun while the Mac is away goes on when the new look finds it back', async () => {
      let answer!: (response: Response) => void
      vi.stubGlobal(
        'fetch',
        vi.fn(() => new Promise<Response>((resolve) => (answer = resolve))),
      )
      setMacAway(true)
      const board = api('/v1/board')
      setMacAway(false)
      answer(reply(200, { tickets: [] }))
      expect(await board).toEqual({ tickets: [] })
    })

    test('a caller that gives up itself still gets an abort, not a sentence', async () => {
      vi.stubGlobal('fetch', slowFetch())
      const controller = new AbortController()
      const board = api('/v1/board', { signal: controller.signal })
      controller.abort()
      await expect(board).rejects.toHaveProperty('name', 'AbortError')
    })

    test('on the Mac itself no read is ended', async () => {
      vi.stubGlobal('location', new URL('http://localhost:8710/'))
      vi.stubGlobal('fetch', slowFetch())
      const ended = vi.fn<() => void>()
      void api('/v1/board').then(ended, ended)
      setMacAway(true)
      await vi.advanceTimersByTimeAsync(20_000)
      expect(ended).not.toHaveBeenCalled()
    })
  })

  test('an aborted request tells nobody', async () => {
    const told = vi.fn<() => void>()
    const stop = onNoAnswer(told)
    vi.stubGlobal('fetch', slowFetch())
    const controller = new AbortController()
    const call = api('/v1/board', { signal: controller.signal })
    controller.abort()
    await call.catch(() => undefined)
    expect(told).not.toHaveBeenCalled()
    stop()
  })
})
