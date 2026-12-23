import { isMacHost } from '../app/macHost.ts'
import { STOPPED_STATUSES } from '../swPolicy.ts'

// One way to call the API. Every request goes to this page's own origin (the dev server proxies
// /v1 to the API), and a refusal comes back as an ApiError whose message is the sentence the API
// wrote, so a screen can show it as it is.

// A write that failed without a sentence says nothing was changed; a read changed nothing to begin
// with, so it says only that it could not be read.
const FALLBACK = 'Something went wrong. Nothing was changed.'
const READ_FALLBACK = 'This could not be read.'
// POSTs that only read (the query travels in the body); the backend keeps the same list.
const READ_POSTS = new Set(['/v1/search', '/v1/search/list'])
const UNREACHABLE = 'The vault is not answering. Check that it is running.'
// A phone cannot check whether the app is running; the line at the top says why the Mac is not
// answering, so a box on the screen only says what did not happen.
const PHONE_UNREACHABLE_READ = 'The Mac did not answer. This cannot be shown until it is back.'
const PHONE_UNREACHABLE_WRITE = 'The Mac did not answer. Nothing was changed.'
// The Mac is on and Arca is not running: serve answers 502 for it, with no sentence of its own.
const STOPPED_READ = 'Arca is not running on the Mac, so this could not be read.'
const STOPPED_WRITE = 'Arca is not running on the Mac. Nothing was changed.'

function unreachable(read: boolean): string {
  if (isMacHost(window.location.hostname)) return UNREACHABLE
  return read ? PHONE_UNREACHABLE_READ : PHONE_UNREACHABLE_WRITE
}

export class ApiError extends Error {
  readonly status: number
  // The rest of the refusal's body (a partly refused answer-many lists `answered` and `refused`).
  readonly body: Record<string, unknown>
  // Seconds the API asked the caller to wait (its Retry-After header on a 429), else null.
  readonly retryAfter: number | null

  constructor(
    message: string,
    status: number,
    body: Record<string, unknown> = {},
    retryAfter: number | null = null,
  ) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.body = body
    this.retryAfter = retryAfter
  }
}

// What the sign-in gate says to a request without a session (access/gate.py, SIGN_IN).
const SIGN_IN = 'Sign in to use Arca.'

// A refusal that means "sign in first": the session is gone, or was never there.
export class SignInNeeded extends ApiError {
  constructor(message: string, body: Record<string, unknown> = {}) {
    super(message, 401, body)
    this.name = 'SignInNeeded'
  }
}

const signInListeners = new Set<() => void>()
const noAnswerListeners = new Set<() => void>()

// Told whenever a request gets no answer, or the answer serve gives for a stopped app (502 to
// 504), so the reach check looks again at once instead of waiting for its timer: a Mac that goes
// to sleep while the app is open shows the Mac-away line on the next failed request.
export function onNoAnswer(listener: () => void): () => void {
  noAnswerListeners.add(listener)
  return () => {
    noAnswerListeners.delete(listener)
  }
}

function tellNoAnswer(): void {
  for (const listener of [...noAnswerListeners]) listener()
}

// A sleeping Mac refuses nothing and answers nothing, so a read sent to it would wait for ever. Only
// the reach check has a time limit: when it finds the Mac away it says so here, and every read that
// is out ends as a refused one does. The screens read again by themselves when the Mac is back.
// Each read has as long as the check has, because a check can miss a Mac that is only slow.
const READ_AT_LEAST_MS = 4000
let macIsAway = false
const readsOut = new Set<() => void>()

export function setMacAway(away: boolean): void {
  if (isMacHost(window.location.hostname)) return
  macIsAway = away
  if (away) for (const end of [...readsOut]) end()
}

// A read that ends when the Mac is found away, with its connection: a browser keeps only a few to
// one place, and those that hang would hold up the next ones. A change is never ended this way. It
// may have reached the Mac, so nobody could say whether it was made.
async function endedWhenAway<T>(
  init: RequestInit,
  go: (init: RequestInit) => Promise<T>,
): Promise<T> {
  const controller = new AbortController()
  const outer = init.signal
  const abort = (): void => controller.abort()
  const begun = Date.now()
  let away = false
  let timer: ReturnType<typeof setTimeout> | undefined
  const end = (): void => {
    clearTimeout(timer)
    const left = READ_AT_LEAST_MS - (Date.now() - begun)
    if (left > 0) {
      timer = setTimeout(() => {
        if (macIsAway) end()
      }, left)
      return
    }
    away = true
    abort()
  }
  if (outer?.aborted) abort()
  outer?.addEventListener('abort', abort, { once: true })
  readsOut.add(end)
  // It was away a moment ago: look again now, so this read goes on if the Mac has woken.
  if (macIsAway) tellNoAnswer()
  try {
    return await go({ ...init, signal: controller.signal })
  } catch (error) {
    if (away && isAbort(error)) throw new ApiError(unreachable(true), 0)
    throw error
  } finally {
    clearTimeout(timer)
    readsOut.delete(end)
    outer?.removeEventListener('abort', abort)
  }
}

// Told whenever any request is refused with the sign-in sentence, so the shell can ask for the
// password wherever in the app the session ended. Returns the way to stop listening.
export function onSignInNeeded(listener: () => void): () => void {
  signInListeners.add(listener)
  return () => {
    signInListeners.delete(listener)
  }
}

// While the page asks who is there (GET /v1/session), every other /v1 request waits for the
// answer, so a signed-out phone never sends a list, a count or a search the gate would refuse. The
// answer opens the gate, or (a refusal to sign in) keeps it shut: a held request is then refused
// with the sign-in sentence without leaving the phone. Nothing holds requests until the page has
// started the question, so a screen on its own (in a test, say) behaves as before.
let session: Promise<boolean> | null = null

// A question that is never answered must not park every read: after this long the gate opens.
const SESSION_WAIT_MS = 8000

// Starts holding. `answered` settles true to go ahead, false when the sign-in screen is needed.
// The Mac (a loopback page) is never held: it needs no sign-in, and its reads must not wait.
export function holdUntilSessionKnown(answered: Promise<boolean>): void {
  if (isMacHost(window.location.hostname)) return
  let timer: ReturnType<typeof setTimeout> | undefined
  const gaveUp = new Promise<boolean>((resolve) => {
    timer = setTimeout(() => resolve(true), SESSION_WAIT_MS)
  })
  session = Promise.race([answered, gaveUp]).finally(() => clearTimeout(timer))
}

// Lets requests go again (signed in, or the question failed in a way that is not a refusal).
export function releaseHeldRequests(): void {
  session = null
}

// The held request's wait, which ends at once if the caller aborts it.
function untilKnown(
  gate: Promise<boolean>,
  signal: AbortSignal | null | undefined,
): Promise<boolean> {
  if (signal == null) return gate
  if (signal.aborted) return Promise.reject(new DOMException('aborted', 'AbortError'))
  return new Promise<boolean>((resolve, reject) => {
    const abort = (): void => reject(new DOMException('aborted', 'AbortError'))
    signal.addEventListener('abort', abort, { once: true })
    gate.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort))
  })
}

const isHeld = (path: string) => path.startsWith('/v1/') && !path.startsWith('/v1/session')

type Detail = string | { msg?: unknown }[] | undefined

// The API's `detail` is a sentence, or (for a request it could not read) a list of problems.
function sentence(detail: Detail, read: boolean, status: number): string {
  if (typeof detail === 'string' && detail !== '') return detail
  if (Array.isArray(detail)) {
    const first = detail[0]?.msg
    if (typeof first === 'string' && first !== '') return first
  }
  if (STOPPED_STATUSES.has(status)) return read ? STOPPED_READ : STOPPED_WRITE
  return read ? READ_FALLBACK : FALLBACK
}

function isAbort(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'AbortError'
}

export function api<T>(path: string, init?: RequestInit & { signal?: AbortSignal }): Promise<T> {
  const headers = new Headers(init?.headers)
  // A form (a card upload) is left to the browser, which writes its boundary into the header.
  const isForm = init?.body instanceof FormData
  if (init?.body !== undefined && !isForm && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json')
  }
  const read = isRead(path, init)
  const go = (sent: RequestInit): Promise<T> => request<T>(path, sent, read)
  return read ? endedWhenAway({ ...init, headers }, go) : go({ ...init, headers })
}

function isRead(path: string, init: RequestInit | undefined): boolean {
  return (init?.method ?? 'GET').toUpperCase() === 'GET' || READ_POSTS.has(path.split('?')[0]!)
}

async function request<T>(path: string, init: RequestInit, read: boolean): Promise<T> {
  if (session !== null && isHeld(path) && !(await untilKnown(session, init.signal))) {
    for (const listener of [...signInListeners]) listener()
    throw new SignInNeeded(SIGN_IN)
  }
  let response: Response
  try {
    response = await fetch(path, init)
  } catch (error) {
    // A request that was aborted on purpose is not a failure to show.
    if (isAbort(error)) throw error
    tellNoAnswer()
    throw new ApiError(unreachable(read), 0)
  }
  if (!response.ok) {
    if (STOPPED_STATUSES.has(response.status)) tellNoAnswer()
    const body = (await response.json().catch(() => null)) as
      ({ detail?: Detail } & Record<string, unknown>) | null
    const { detail, ...rest } = body ?? {}
    const message = sentence(detail, read, response.status)
    if (response.status === 401 && detail === SIGN_IN) {
      for (const listener of [...signInListeners]) listener()
      throw new SignInNeeded(message, rest)
    }
    const wait = Number(response.headers.get('Retry-After'))
    throw new ApiError(
      message,
      response.status,
      rest,
      response.status === 429 && Number.isFinite(wait) && wait > 0 ? wait : null,
    )
  }
  // 204: the request worked and there is nothing to read (Show in folder).
  if (response.status === 204) return undefined as T
  return (await response.json()) as T
}

// A caller for one box that is typed into: each call aborts the one before it, so a slow answer
// to an old prompt can never arrive after, and replace, the answer to the new one.
export function superseding(): <T>(path: string, init?: RequestInit) => Promise<T> {
  let current: AbortController | undefined
  return <T>(path: string, init?: RequestInit) => {
    current?.abort()
    const controller = new AbortController()
    current = controller
    return api<T>(path, { ...init, signal: controller.signal })
  }
}

export { isAbort }
