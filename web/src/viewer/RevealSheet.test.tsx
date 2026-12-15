import { act, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import { stubApi } from '../test/api.ts'
import { RevealSheet } from './RevealSheet.tsx'

const MASTER = 'synthetic-master-password'
const WRONG = 'That is not the master password.'
const TOO_MANY = 'Too many tries. Wait a moment, then try again.'
const CARD_SECRET = { number: '4111111111111111', expiry: '09/29', cvv: '737' }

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

beforeEach(() => {
  vi.stubGlobal('navigator', {
    ...window.navigator,
    clipboard: {
      writeText: vi.fn<(text: string) => Promise<void>>(() => Promise.resolve()),
    },
  })
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('the card reveal sheet', () => {
  test('asks for the master password every time', async () => {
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
    const input = passwordField()
    expect(input).toHaveAttribute('type', 'password')
    expect(input).toHaveAttribute('autocomplete', 'current-password')

    await user.type(input, MASTER)
    await user.click(screen.getByRole('button', { name: 'Show' }))

    expect(await screen.findByText('4111 1111 1111 1111')).toBeInTheDocument()
    expect(screen.getByText('09/29')).toBeInTheDocument()
    expect(screen.getByText('737')).toBeInTheDocument()
    expect(screen.getByText('Hidden again in 30 seconds.')).toBeInTheDocument()

    // Closing clears the values at once; reopening asks for the password again without reusing it.
    await user.click(screen.getByRole('button', { name: 'Close' }))
    expect(screen.queryByText('4111 1111 1111 1111')).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Show card details' }))
    expect(passwordField()).toHaveValue('')
    expect(screen.queryByText('4111 1111 1111 1111')).not.toBeInTheDocument()
    expect(calls).toHaveLength(1)
  })

  test('hides the values after 30 s (fake timers)', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    stubApi((call) =>
      call.path === '/v1/documents/doc-card/secret' ? { body: CARD_SECRET } : undefined,
    )

    render(<Harness />)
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
  })

  test('Copy writes the value and clears the clipboard after 30 s; the sheet says clearing may not work in the background', async () => {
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

    render(<Harness />)
    await user.type(passwordField(), MASTER)
    await user.click(screen.getByRole('button', { name: 'Show' }))
    await screen.findByText('4111 1111 1111 1111')

    await user.click(screen.getByRole('button', { name: 'Copy card number' }))
    expect(written).toEqual(['4111111111111111'])
    expect(screen.getByRole('status')).toHaveTextContent(
      'Copied. The clipboard is cleared in 30 seconds if Arca is still open.',
    )

    await user.click(screen.getByRole('button', { name: 'Copy expiry' }))
    await user.click(screen.getByRole('button', { name: 'Copy CVV' }))
    expect(written).toEqual(['4111111111111111', '09/29', '737'])

    await act(() => vi.advanceTimersByTimeAsync(29_000))
    expect(written).toEqual(['4111111111111111', '09/29', '737'])

    await act(() => vi.advanceTimersByTimeAsync(1_000))
    expect(written).toEqual(['4111111111111111', '09/29', '737', ''])
  })

  test('reports empty password, non-ApiError failure, and clipboard rejection', async () => {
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
    // Empty submit via form bypasses native required validation and shows the validation line.
    fireEvent.submit(document.querySelector('form.reveal-form')!)
    expect(await screen.findByRole('alert')).toHaveTextContent('Type the master password.')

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

  test('clears the password field after a wrong password and handles 429 retry-after', async () => {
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
    const button = screen.getByRole('button', { name: 'Show' })
    expect(button).toBeDisabled()

    await act(() => vi.advanceTimersByTimeAsync(4_100))
    expect(button).toBeEnabled()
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
    fireEvent.submit(document.querySelector('form.reveal-form')!)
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
})
