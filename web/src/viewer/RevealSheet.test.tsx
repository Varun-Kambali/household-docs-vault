import { act, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import { stubApi } from '../test/api.ts'
import { resetClipboardGuardForTest } from './clipboardGuard.ts'
import { RevealSheet } from './RevealSheet.tsx'

const MASTER = 'synthetic-master-password'
const WRONG = 'That is not the master password.'
const TOO_MANY = 'Too many tries. Wait a moment, then try again.'
const CARD_SECRET = { number: '4111111111111111', expiry: '09/29', cvv: '737' }
const COPIED_TEXT =
  'Copied. Arca clears the clipboard after 30 seconds, or at your first tap in Arca after that.'
const COPIED_ANDROID_TEXT =
  'Copied. Your keyboard may keep this in its clipboard history. Delete it there after you paste it.'

function Harness({ startOpen = true }: { startOpen?: boolean }) {
  const [open, setOpen] = useState(startOpen)
  return (
    <div className="viewer">
      <button type="button" onClick={() => setOpen(true)}>
        Show card details
      </button>
      <RevealSheet documentId="doc-card" open={open} onClose={() => setOpen(false)} />
    </div>
  )
}

function passwordField(): HTMLInputElement {
  return screen.getByLabelText('Master password')
}

function setVisibility(state: DocumentVisibilityState): void {
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    value: state,
  })
  act(() => {
    document.dispatchEvent(new Event('visibilitychange'))
  })
}

// act() flushes every update before it returns, so a hide sent through it would pass even
// without flushSync. This sends the event bare and lets the test read the DOM straight after.
function hideOutsideAct(): void {
  const env = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  const was = env.IS_REACT_ACT_ENVIRONMENT
  env.IS_REACT_ACT_ENVIRONMENT = false
  try {
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' })
    document.dispatchEvent(new Event('visibilitychange'))
  } finally {
    env.IS_REACT_ACT_ENVIRONMENT = was
  }
}

beforeEach(() => {
  vi.stubGlobal('navigator', {
    ...window.navigator,
    clipboard: {
      writeText: vi.fn<(text: string) => Promise<void>>(() => Promise.resolve()),
    },
  })
})

afterEach(() => {
  resetClipboardGuardForTest()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    value: 'visible',
  })
})

describe('the card reveal sheet', () => {
  test('asks for the master password every time with an isolated secrets username field', async () => {
    const user = userEvent.setup()
    const { calls } = stubApi((call) => {
      if (call.path === '/v1/documents/doc-card/secret' && call.method === 'POST') {
        return { body: CARD_SECRET }
      }
      return undefined
    })

    render(<Harness startOpen={false} />)
    await user.click(screen.getByRole('button', { name: 'Show card details' }))

    expect(screen.getByRole('heading', { name: 'Card details' })).toBeInTheDocument()
    const form = document.querySelector('form.card-secret-form')!
    const username = form.querySelector<HTMLInputElement>('input[name="username"]')!
    expect(username).toBeInTheDocument()
    expect(username).toHaveAttribute('autocomplete', 'username')
    expect(username).toHaveValue('Arca secrets file')
    expect(username).toHaveAttribute('readonly')
    expect(username).toHaveAttribute('tabindex', '-1')
    expect(username).toHaveAttribute('aria-hidden', 'true')
    expect(username).toHaveClass('visually-hidden')

    const input = passwordField()
    expect(input).toHaveAttribute('type', 'password')
    expect(input).toHaveAttribute('autocomplete', 'current-password')
    expect(input).toBeRequired()

    const statusRegion = screen.getByRole('status')
    expect(statusRegion).toHaveTextContent('')

    await user.type(input, MASTER)
    await user.click(screen.getByRole('button', { name: 'Show' }))

    expect(await screen.findByText('4111 1111 1111 1111')).toBeInTheDocument()
    expect(screen.getByText('09/29')).toBeInTheDocument()
    expect(screen.getByText('737')).toBeInTheDocument()
    expect(screen.getByText('Hidden again in 30 seconds.')).toBeInTheDocument()
    expect(screen.getByRole('status')).toBe(statusRegion)

    // Focus moves to the revealed values group; definition list uses dl > div > dt + dd cleanly.
    const details = document.querySelector<HTMLElement>('.card-secret-details')!
    expect(details).toHaveAttribute('tabindex', '-1')
    expect(details).toHaveFocus()
    const dl = details.querySelector('dl.card-secret-fields')!
    const rows = Array.from(dl.children)
    expect(rows).toHaveLength(3)
    for (const row of rows) {
      expect(row.tagName).toBe('DIV')
      expect(Array.from(row.children).map((el) => el.tagName)).toEqual(['DT', 'DD'])
      expect(within(row as HTMLElement).getByRole('button', { name: /^Copy / })).toBeInTheDocument()
    }

    // Closing clears the values at once; reopening asks for the password again without reusing it.
    await user.click(screen.getByRole('button', { name: 'Close' }))
    expect(screen.queryByText('4111 1111 1111 1111')).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Show card details' }))
    expect(passwordField()).toHaveValue('')
    expect(screen.queryByText('4111 1111 1111 1111')).not.toBeInTheDocument()
    expect(calls).toHaveLength(1)
  })

  test('hides the values after 30 s (fake timers), refocuses password, and announces status', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    stubApi((call) =>
      call.path === '/v1/documents/doc-card/secret' ? { body: CARD_SECRET } : undefined,
    )

    render(<Harness />)
    const statusRegion = screen.getByRole('status')
    await user.type(passwordField(), MASTER)
    await user.click(screen.getByRole('button', { name: 'Show' }))

    expect(await screen.findByText('4111 1111 1111 1111')).toBeInTheDocument()
    expect(screen.getByText('Hidden again in 30 seconds.')).toBeInTheDocument()

    await act(() => vi.advanceTimersByTimeAsync(10_000))
    expect(screen.getByText('Hidden again in 20 seconds.')).toBeInTheDocument()
    expect(screen.getByText('4111 1111 1111 1111')).toBeInTheDocument()

    await act(() => vi.advanceTimersByTimeAsync(19_000))
    expect(screen.getByText('Hidden again in 1 second.')).toBeInTheDocument()

    await act(() => vi.advanceTimersByTimeAsync(1_000))
    expect(screen.queryByText('4111 1111 1111 1111')).not.toBeInTheDocument()
    expect(screen.queryByText('09/29')).not.toBeInTheDocument()
    expect(screen.queryByText('737')).not.toBeInTheDocument()
    expect(passwordField()).toHaveValue('')
    expect(passwordField()).toHaveFocus()
    expect(screen.getByRole('status')).toBe(statusRegion)
    expect(statusRegion).toHaveTextContent('Card details hidden.')
  })

  test('clears values synchronously on hide right after response and on pagehide', async () => {
    const user = userEvent.setup()
    let resolveSecret!: (reply: { body: typeof CARD_SECRET }) => void
    const pendingSecret = new Promise<{ body: typeof CARD_SECRET }>((r) => {
      resolveSecret = r
    })
    stubApi((call) => (call.path === '/v1/documents/doc-card/secret' ? pendingSecret : undefined))

    render(<Harness />)
    await user.type(passwordField(), 'in-progress')
    setVisibility('hidden')
    expect(passwordField()).toHaveValue('')
    expect(screen.getByRole('status')).toHaveTextContent('')
    setVisibility('visible')

    await user.type(passwordField(), MASTER)
    await user.click(screen.getByRole('button', { name: 'Show' }))
    await act(async () => {
      resolveSecret({ body: CARD_SECRET })
      await Promise.resolve()
    })

    // Fire hidden right after the response resolves, outside act(): the values must leave the DOM
    // inside the event itself (flushSync), before an app-switcher snapshot can be taken.
    expect(screen.getByText('4111 1111 1111 1111')).toBeInTheDocument()
    hideOutsideAct()
    expect(screen.queryByText('4111 1111 1111 1111')).not.toBeInTheDocument()
    expect(document.body.innerHTML).not.toContain('4111')
    expect(screen.getByRole('status')).toHaveTextContent('Card details hidden.')
    await act(async () => {})
    expect(passwordField()).toHaveFocus()

    // Also clears on pagehide (bfcache).
    setVisibility('visible')
    stubApi((call) =>
      call.path === '/v1/documents/doc-card/secret' ? { body: CARD_SECRET } : undefined,
    )
    await user.type(passwordField(), MASTER)
    await user.click(screen.getByRole('button', { name: 'Show' }))
    expect(await screen.findByText('4111 1111 1111 1111')).toBeInTheDocument()

    act(() => {
      window.dispatchEvent(new Event('pagehide'))
    })
    expect(screen.queryByText('4111 1111 1111 1111')).not.toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('Card details hidden.')
  })

  test('an answer that arrives while the page is hidden is never shown', async () => {
    const user = userEvent.setup()
    let resolveSecret!: (reply: { body: typeof CARD_SECRET }) => void
    const pendingSecret = new Promise<{ body: typeof CARD_SECRET }>((r) => {
      resolveSecret = r
    })
    stubApi((call) => (call.path === '/v1/documents/doc-card/secret' ? pendingSecret : undefined))

    render(<Harness />)
    await user.type(passwordField(), MASTER)
    await user.click(screen.getByRole('button', { name: 'Show' }))
    setVisibility('hidden')
    await act(async () => {
      resolveSecret({ body: CARD_SECRET })
      await Promise.resolve()
    })

    expect(screen.queryByText('4111 1111 1111 1111')).not.toBeInTheDocument()
    expect(document.body.innerHTML).not.toContain('4111')
    expect(screen.getByRole('status')).toHaveTextContent('Card details hidden.')
    setVisibility('visible')
    expect(passwordField()).toHaveValue('')
    expect(screen.getByRole('button', { name: 'Show' })).toBeEnabled()
  })

  test('arms the 30 s clipboard clear even when unmounted before writeText resolves', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    const written: string[] = []
    let resolveCopy!: () => void
    vi.stubGlobal('navigator', {
      ...window.navigator,
      clipboard: {
        writeText: vi.fn<(text: string) => Promise<void>>((text: string) => {
          written.push(text)
          if (written.length === 1) {
            return new Promise<void>((resolve) => {
              resolveCopy = resolve
            })
          }
          return Promise.resolve()
        }),
      },
    })
    stubApi((call) =>
      call.path === '/v1/documents/doc-card/secret' ? { body: CARD_SECRET } : undefined,
    )

    const view = render(<Harness />)
    await user.type(passwordField(), MASTER)
    await user.click(screen.getByRole('button', { name: 'Show' }))
    await screen.findByText('4111 1111 1111 1111')

    await user.click(screen.getByRole('button', { name: 'Copy card number' }))
    view.unmount()
    await act(async () => {
      resolveCopy()
      await Promise.resolve()
    })

    await act(() => vi.advanceTimersByTimeAsync(30_000))
    expect(written).toEqual(['4111111111111111', ''])
  })

  test('Copy writes the value, clears the clipboard after 30 s even after unmount, and states the rule', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    const written: string[] = []
    vi.stubGlobal('navigator', {
      ...window.navigator,
      clipboard: {
        writeText: vi.fn<(text: string) => Promise<void>>((text: string) => {
          written.push(text)
          return Promise.resolve()
        }),
      },
    })
    stubApi((call) =>
      call.path === '/v1/documents/doc-card/secret' ? { body: CARD_SECRET } : undefined,
    )

    const view = render(<Harness />)
    await user.type(passwordField(), MASTER)
    await user.click(screen.getByRole('button', { name: 'Show' }))
    await screen.findByText('4111 1111 1111 1111')

    await user.click(screen.getByRole('button', { name: 'Copy card number' }))
    expect(written).toEqual(['4111111111111111'])
    expect(screen.getByRole('status')).toHaveTextContent(COPIED_TEXT)
    // The note changing must not pull focus back to the values group (effects flushed first).
    await act(() => vi.advanceTimersByTimeAsync(0))
    expect(screen.getByRole('button', { name: 'Copy card number' })).toHaveFocus()

    await act(() => vi.advanceTimersByTimeAsync(10_000))
    await user.click(screen.getByRole('button', { name: 'Copy expiry' }))
    await user.click(screen.getByRole('button', { name: 'Copy CVV' }))
    expect(written).toEqual(['4111111111111111', '09/29', '737'])

    // Closing the sheet or unmounting the viewer leaves the shared clipboard clear armed.
    view.unmount()

    await act(() => vi.advanceTimersByTimeAsync(29_000))
    expect(written).toEqual(['4111111111111111', '09/29', '737'])

    await act(() => vi.advanceTimersByTimeAsync(1_000))
    expect(written).toEqual(['4111111111111111', '09/29', '737', ''])
  })

  test('on Android the line after a copy says the keyboard may keep it, and the clear still runs', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    const written: string[] = []
    vi.stubGlobal('navigator', {
      ...window.navigator,
      userAgentData: { platform: 'Android' },
      clipboard: {
        writeText: vi.fn<(text: string) => Promise<void>>((text: string) => {
          written.push(text)
          return Promise.resolve()
        }),
      },
    })
    stubApi((call) =>
      call.path === '/v1/documents/doc-card/secret' ? { body: CARD_SECRET } : undefined,
    )

    render(<Harness />)
    await user.type(passwordField(), MASTER)
    await user.click(screen.getByRole('button', { name: 'Show' }))
    await screen.findByText('4111 1111 1111 1111')
    await user.click(screen.getByRole('button', { name: 'Copy card number' }))

    expect(screen.getByRole('status')).toHaveTextContent(COPIED_ANDROID_TEXT)
    expect(screen.queryByText(COPIED_TEXT)).not.toBeInTheDocument()

    await act(() => vi.advanceTimersByTimeAsync(30_000))
    expect(written).toEqual(['4111111111111111', ''])
  })

  test('reports non-ApiError failure and clipboard rejection', async () => {
    const user = userEvent.setup()
    vi.stubGlobal('navigator', {
      ...window.navigator,
      clipboard: {
        writeText: vi.fn<(text: string) => Promise<void>>(() =>
          Promise.reject(new Error('denied')),
        ),
      },
    })
    const { fetchMock } = stubApi((call) =>
      call.path === '/v1/documents/doc-card/secret' ? { body: CARD_SECRET } : undefined,
    )

    render(<Harness />)
    fetchMock.mockRejectedValueOnce(new Error('network'))
    await user.type(passwordField(), MASTER)
    await user.click(screen.getByRole('button', { name: 'Show' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The vault is not answering. Check that it is running.',
    )

    await user.type(passwordField(), MASTER)
    await user.click(screen.getByRole('button', { name: 'Show' }))
    await screen.findByText('4111 1111 1111 1111')
    await user.click(screen.getByRole('button', { name: 'Copy card number' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not copy. Select the value above instead.',
    )
  })

  test('clears the password field after a wrong password and keeps 429 problem across reopen', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    const { fetchMock } = stubApi(() => undefined)
    fetchMock
      .mockImplementationOnce(() =>
        Promise.resolve(
          new Response(JSON.stringify({ detail: WRONG }), {
            status: 403,
            headers: { 'Content-Type': 'application/json' },
          }),
        ),
      )
      .mockImplementationOnce(() =>
        Promise.resolve(
          new Response(JSON.stringify({ detail: TOO_MANY }), {
            status: 429,
            headers: { 'Content-Type': 'application/json', 'Retry-After': '4' },
          }),
        ),
      )

    render(<Harness />)
    await user.type(passwordField(), 'wrong-guess')
    await user.click(screen.getByRole('button', { name: 'Show' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(WRONG)
    expect(passwordField()).toHaveValue('')
    expect(passwordField()).toHaveFocus()

    await user.type(passwordField(), 'second-guess')
    await user.click(screen.getByRole('button', { name: 'Show' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(TOO_MANY)
    expect(passwordField()).toHaveValue('')
    expect(screen.getByRole('button', { name: 'Show' })).toBeDisabled()

    // Reopening the sheet while throttled still shows the reason and disabled button (M7).
    await user.click(screen.getByRole('button', { name: 'Close' }))
    await user.click(screen.getByRole('button', { name: 'Show card details' }))
    expect(screen.getByRole('alert')).toHaveTextContent(TOO_MANY)
    const reopenedButton = screen.getByRole('button', { name: 'Show' })
    expect(reopenedButton).toBeDisabled()

    await act(() => vi.advanceTimersByTimeAsync(4_100))
    expect(reopenedButton).toBeEnabled()
    expect(screen.getByRole('alert')).toBeEmptyDOMElement()
  })

  test('Show password toggles type between password and text', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    const toggle = screen.getByRole('button', { name: 'Show password' })
    expect(toggle).toHaveAttribute('aria-pressed', 'false')
    expect(passwordField()).toHaveAttribute('type', 'password')
    await user.type(passwordField(), MASTER)
    await user.click(toggle)
    expect(toggle).toHaveAttribute('aria-pressed', 'true')
    expect(passwordField()).toHaveAttribute('type', 'text')
    expect(passwordField()).toHaveValue(MASTER)
    await user.click(toggle)
    expect(passwordField()).toHaveAttribute('type', 'password')
  })

  test('handles missing expiry and cvv without Copy buttons for missing fields', async () => {
    const user = userEvent.setup()
    stubApi((call) =>
      call.path === '/v1/documents/doc-card/secret'
        ? { body: { number: '4111111111111111', expiry: '', cvv: null } }
        : undefined,
    )
    render(<Harness />)
    await user.type(passwordField(), MASTER)
    await user.click(screen.getByRole('button', { name: 'Show' }))
    await screen.findByText('4111 1111 1111 1111')
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getAllByText('Not stored')).toHaveLength(2)
    expect(within(dialog).getAllByRole('button', { name: /^Copy / })).toHaveLength(1)
  })

  test('closing while a request is in flight aborts it cleanly, and 429 defaults wait to 1 s', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    const { calls } = stubApi(() => 'hang')
    const view = render(<Harness />)
    await user.type(passwordField(), MASTER)
    await user.click(screen.getByRole('button', { name: 'Show' }))
    fireEvent.submit(document.querySelector('form.card-secret-form')!)
    expect(calls).toHaveLength(1)
    expect(calls[0]?.signal?.aborted).toBe(false)
    await user.click(screen.getByRole('button', { name: 'Close' }))
    expect(calls[0]?.signal?.aborted).toBe(true)
    view.unmount()

    stubApi(() => ({ status: 429, body: { detail: TOO_MANY } }))
    render(<Harness />)
    await user.type(passwordField(), MASTER)
    await user.click(screen.getByRole('button', { name: 'Show' }))
    const button = screen.getByRole('button', { name: 'Show' })
    expect(button).toBeDisabled()
    await act(() => vi.advanceTimersByTimeAsync(1_050))
    expect(button).toBeEnabled()
  })

  test('ignores resolve if unmounted before request finishes', async () => {
    const user = userEvent.setup()
    let resolve!: (reply: { body: typeof CARD_SECRET }) => void
    const pending = new Promise<{ body: typeof CARD_SECRET }>((r) => {
      resolve = r
    })
    const { calls } = stubApi(() => pending)
    const view = render(<Harness />)
    await user.type(passwordField(), MASTER)
    await user.click(screen.getByRole('button', { name: 'Show' }))
    expect(calls).toHaveLength(1)
    view.unmount()
    await act(async () => {
      resolve({ body: CARD_SECRET })
      await Promise.resolve()
    })
  })

  test('hiding while a reveal is in flight aborts it so nothing appears after returning, and a new request keeps busy until done', async () => {
    const user = userEvent.setup()
    let resolveFirst!: (reply: { body: typeof CARD_SECRET }) => void
    let resolveSecond!: (reply: { body: typeof CARD_SECRET }) => void
    const first = new Promise<{ body: typeof CARD_SECRET }>((r) => {
      resolveFirst = r
    })
    const second = new Promise<{ body: typeof CARD_SECRET }>((r) => {
      resolveSecond = r
    })
    const { calls } = stubApi((call) => {
      if (call.path === '/v1/documents/doc-card/secret') {
        return calls.length === 1 ? first : second
      }
      return undefined
    })

    render(<Harness />)
    await user.type(passwordField(), MASTER)
    await user.click(screen.getByRole('button', { name: 'Show' }))
    expect(calls).toHaveLength(1)
    expect(calls[0]?.signal?.aborted).toBe(false)

    // Hide the page, come back, then let the first answer arrive.
    setVisibility('hidden')
    setVisibility('visible')
    await act(async () => {
      resolveFirst({ body: CARD_SECRET })
      await Promise.resolve()
    })

    expect(calls[0]?.signal?.aborted).toBe(true)
    expect(screen.queryByText('4111 1111 1111 1111')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Show' })).toBeEnabled()

    // Start a second reveal; it works again and finishes cleanly.
    await user.type(passwordField(), MASTER)
    await user.click(screen.getByRole('button', { name: 'Show' }))
    expect(calls).toHaveLength(2)
    expect(screen.getByRole('button', { name: 'Show' })).toBeDisabled()

    await act(async () => {
      resolveSecond({ body: CARD_SECRET })
      await Promise.resolve()
    })
    expect(await screen.findByText('4111 1111 1111 1111')).toBeInTheDocument()
  })
})
