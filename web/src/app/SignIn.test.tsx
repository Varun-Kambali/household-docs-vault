import { StrictMode } from 'react'
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import { stubApi } from '../test/api.ts'
import { loadStyles } from '../test/styles.ts'
import { SignIn } from './SignIn.tsx'
import { resetSession } from './useSession.ts'

const PASSWORD = 'synthetic-household-password'
const WRONG = 'That is not the household password.'
const TOO_MANY = 'Too many tries. Wait a moment, then try again.'

beforeEach(() => resetSession())
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

function field(): HTMLInputElement {
  return screen.getByLabelText('Household password')
}

describe('the sign-in screen', () => {
  test('one password field, 16 px class, autocomplete current-password, no hint text', () => {
    loadStyles()
    render(<SignIn onSignedIn={() => undefined} />)
    expect(document.querySelectorAll('input[type=password]')).toHaveLength(1)
    const input = field()
    expect(input).toHaveAttribute('type', 'password')
    expect(input).toHaveAttribute('autocomplete', 'current-password')
    // .prompt is the text field class the phone rule raises to 16 px, with the 44 px hit target.
    expect(input).toHaveClass('prompt')
    expect(document.querySelectorAll('button[type=submit]')).toHaveLength(1)
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 1, name: 'Sign in' })).toBeInTheDocument()
    // No hint about the password (NIST, D-034): nothing but the label, the field and the button.
    expect(document.querySelector('.hint')).toBeNull()
    expect(screen.queryByText(/hint|remind|forgot|starts with|characters/i)).toBeNull()
  })

  test('says why it is asking when a session ended by itself, and nothing otherwise', () => {
    const why = 'Your sign-in ended. Sign in to carry on where you were.'
    const { rerender } = render(<SignIn onSignedIn={() => undefined} />)
    expect(screen.queryByText(why)).toBeNull()
    rerender(<SignIn ended onSignedIn={() => undefined} />)
    expect(screen.getByText(why)).toBeVisible()
  })

  test('signs in with the typed password, then reports it', async () => {
    const user = userEvent.setup()
    const done = vi.fn<() => void>()
    const { calls } = stubApi((call) =>
      call.method === 'POST' ? { body: { device: { id: 'd' } } } : undefined,
    )
    render(<SignIn onSignedIn={done} />)
    await user.type(field(), `${PASSWORD}{Enter}`)
    await waitFor(() => expect(done).toHaveBeenCalledTimes(1))
    expect(calls[0]).toMatchObject({
      method: 'POST',
      path: '/v1/session',
      body: { password: PASSWORD },
    })
  })

  test('a wrong password shows the server sentence and keeps the field', async () => {
    const user = userEvent.setup()
    const done = vi.fn<() => void>()
    stubApi(() => ({ status: 403, body: { detail: WRONG } }))
    render(<SignIn onSignedIn={done} />)
    await user.type(field(), 'not-it-at-all')
    await user.click(screen.getByRole('button', { name: 'Sign in' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(WRONG)
    expect(field()).toHaveValue('not-it-at-all')
    expect(field()).toHaveFocus()
    expect(field()).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeEnabled()
    expect(done).not.toHaveBeenCalled()
  })

  test('429 shows the wait sentence and disables the button for Retry-After seconds', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    const { fetchMock } = stubApi(() => undefined)
    fetchMock.mockImplementation(() =>
      Promise.resolve(
        new Response(JSON.stringify({ detail: TOO_MANY }), {
          status: 429,
          headers: { 'Content-Type': 'application/json', 'Retry-After': '5' },
        }),
      ),
    )
    render(<SignIn onSignedIn={() => undefined} />)
    await user.type(field(), PASSWORD)
    await user.click(screen.getByRole('button', { name: 'Sign in' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(TOO_MANY)
    const button = screen.getByRole('button', { name: 'Sign in' })
    expect(button).toBeDisabled()
    await act(() => vi.advanceTimersByTimeAsync(4_000))
    expect(button).toBeDisabled()
    await act(() => vi.advanceTimersByTimeAsync(1_100))
    expect(button).toBeEnabled()
    expect(field()).toHaveValue(PASSWORD)
  })

  test('Show password switches the field between password and text, and says which', async () => {
    const user = userEvent.setup()
    render(<SignIn onSignedIn={() => undefined} />)
    const toggle = screen.getByRole('button', { name: 'Show password' })
    expect(toggle).toHaveAttribute('type', 'button')
    // Icon only: the name comes from aria-label, so the field keeps the row.
    expect(toggle.textContent).toBe('')
    expect(toggle).toHaveAttribute('aria-pressed', 'false')
    expect(field()).toHaveAttribute('type', 'password')
    await user.type(field(), PASSWORD)
    await user.click(toggle)
    expect(toggle).toHaveAttribute('aria-pressed', 'true')
    expect(field()).toHaveAttribute('type', 'text')
    expect(field()).toHaveValue(PASSWORD)
    await user.click(toggle)
    expect(field()).toHaveAttribute('type', 'password')
    expect(toggle).toHaveAttribute('aria-pressed', 'false')
  })

  test('a hidden username lets the password manager file the household password, and is never sent', async () => {
    const user = userEvent.setup()
    const { calls } = stubApi((call) =>
      call.method === 'POST' ? { body: { device: { id: 'd' } } } : undefined,
    )
    render(<SignIn onSignedIn={() => undefined} />)
    const name = document.querySelector<HTMLInputElement>('input[autocomplete="username"]')!
    expect(name).toHaveValue('Arca household')
    expect(name).toHaveAttribute('aria-hidden', 'true')
    expect(name).toHaveAttribute('tabindex', '-1')
    expect(name).toHaveAttribute('readonly')
    expect(screen.queryByRole('textbox')).toBeNull()
    await user.type(field(), `${PASSWORD}{Enter}`)
    await vi.waitFor(() => expect(calls).toHaveLength(1))
    expect(calls[0]?.body).toEqual({ password: PASSWORD })
  })

  test('shows the error and re-enables the button after a failed sign-in under StrictMode', async () => {
    const user = userEvent.setup()
    stubApi(() => ({ status: 403, body: { detail: WRONG } }))
    render(
      <StrictMode>
        <SignIn onSignedIn={() => undefined} />
      </StrictMode>,
    )
    await user.type(field(), 'wrong-pass')
    await user.click(screen.getByRole('button', { name: 'Sign in' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(WRONG)
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeEnabled()
  })
})
