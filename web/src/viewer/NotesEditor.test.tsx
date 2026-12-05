import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import { stubApi, type Call } from '../test/api.ts'
import { loadStyles } from '../test/styles.ts'
import { NotesEditor } from './NotesEditor.tsx'

beforeEach(() => vi.useFakeTimers({ shouldAdvanceTime: true }))
afterEach(() => vi.useRealTimers())

function show(
  stored = { paper: 'Steel cupboard', login: '' },
  extra: (call: Call) => ReturnType<Parameters<typeof stubApi>[0]> = () => undefined,
) {
  const api = stubApi((call) => {
    const mine = extra(call)
    if (mine !== undefined) return mine
    if (call.path === '/v1/documents/doc-a/notes' && call.method === 'GET') return { body: stored }
    if (call.path === '/v1/documents/doc-a/notes' && call.method === 'PUT')
      return { body: call.body }
    return undefined
  })
  // The viewer's stylesheet starts at its root, so the notes are drawn inside it, as in the app.
  render(
    <div className="viewer">
      <NotesEditor documentId="doc-a" />
    </div>,
  )
  return api
}

const puts = (calls: Call[]) => calls.filter((c) => c.method === 'PUT')

describe('NotesEditor', () => {
  test('shows the two notes as they are stored', async () => {
    show()
    expect(await screen.findByLabelText('Where the paper is')).toHaveValue('Steel cupboard')
    expect(screen.getByLabelText('Where the login is')).toHaveValue('')
  })

  test('saves on Enter, sends both notes, and says Saved', async () => {
    const { calls } = show()
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    const login = await screen.findByLabelText('Where the login is')
    await user.type(login, 'Use the mobile number{Enter}')
    await waitFor(() => expect(puts(calls)).toHaveLength(1))
    expect(puts(calls)[0]?.body).toEqual({
      paper: 'Steel cupboard',
      login: 'Use the mobile number',
    })
    expect(await screen.findByText('Saved')).toBeInTheDocument()
    // The line goes away by itself.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000)
    })
    expect(screen.queryByText('Saved')).toBeNull()
  })

  test('saves on blur, and a blur straight after Enter does not send it twice', async () => {
    const { calls } = show()
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    const paper = await screen.findByLabelText('Where the paper is')
    await user.type(paper, ' top shelf{Enter}')
    await user.tab()
    await waitFor(() => expect(puts(calls)).toHaveLength(1))
    expect(puts(calls)[0]?.body).toMatchObject({ paper: 'Steel cupboard top shelf' })
  })

  test('sends nothing when nothing changed', async () => {
    const { calls } = show()
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    const paper = await screen.findByLabelText('Where the paper is')
    await user.click(paper)
    await user.tab()
    expect(puts(calls)).toHaveLength(0)
  })

  test('shows how many characters are left near the 200 limit', async () => {
    show({ paper: 'x'.repeat(185), login: '' })
    const paper = await screen.findByLabelText('Where the paper is')
    expect(paper).toHaveAttribute('maxlength', '200')
    expect(screen.getByText('15 characters left')).toBeInTheDocument()
    expect(screen.getAllByText(/characters left/)).toHaveLength(1)
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    await user.type(paper, 'y'.repeat(20))
    expect(paper).toHaveValue('x'.repeat(185) + 'y'.repeat(15))
    expect(screen.getByText('0 characters left')).toBeInTheDocument()
  })

  test('a card number is refused beside the field, and the field keeps its text', async () => {
    show({ paper: '', login: '' }, (call) =>
      call.method === 'PUT'
        ? { status: 422, body: { detail: 'Card numbers go in Secrets.kdbx.' } }
        : undefined,
    )
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    const login = await screen.findByLabelText('Where the login is')
    await user.type(login, 'card in the drawer{Enter}')
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('Card numbers go in Secrets.kdbx.')
    expect(login).toHaveAccessibleDescription(/Card numbers go in Secrets.kdbx./)
    expect(login).toHaveValue('card in the drawer')
    expect(screen.queryByText('Saved')).toBeNull()
  })

  test('a refused login stays beside the login while the paper edit saves with a clean login', async () => {
    const card = (call: Call) =>
      (call.body as { login?: string } | undefined)?.login?.includes('card')
    const { calls } = show({ paper: 'Steel cupboard', login: '' }, (call) =>
      call.method === 'PUT' && card(call)
        ? { status: 422, body: { detail: 'Card numbers go in Secrets.kdbx.' } }
        : undefined,
    )
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    const login = await screen.findByLabelText('Where the login is')
    await user.type(login, 'card in the drawer{Enter}')
    await screen.findByRole('alert')
    const paper = screen.getByLabelText('Where the paper is')
    await user.type(paper, ' top shelf')
    await user.tab()
    expect(await screen.findByText('Saved')).toBeInTheDocument()
    const sent = puts(calls)
    expect(sent).toHaveLength(2)
    expect(sent[1]?.body).toEqual({ paper: 'Steel cupboard top shelf', login: '' })
    expect(login).toHaveAccessibleDescription(/Card numbers go in Secrets.kdbx./)
    expect(paper).not.toHaveAccessibleDescription(/Card numbers/)
    expect(login).toHaveValue('card in the drawer')
  })

  test('a refused note is not sent again on blur until its text changes', async () => {
    const { calls } = show({ paper: '', login: '' }, (call) =>
      call.method === 'PUT' ? { status: 422, body: { detail: 'No cards.' } } : undefined,
    )
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    const login = await screen.findByLabelText('Where the login is')
    await user.type(login, 'card{Enter}')
    await screen.findByRole('alert')
    await user.tab()
    expect(puts(calls)).toHaveLength(1)
    await user.click(login)
    await user.type(login, 's')
    await user.tab()
    await waitFor(() => expect(puts(calls)).toHaveLength(2))
  })

  test('a save that fails after a newer one was sent does not show its refusal', async () => {
    let release: ((reply: { status: number; body: object }) => void) | undefined
    const first = new Promise<{ status: number; body: object }>((resolve) => {
      release = resolve
    })
    const { calls } = show({ paper: '', login: '' }, (call) =>
      call.method === 'PUT' && (call.body as { login: string }).login === 'a' ? first : undefined,
    )
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    const login = await screen.findByLabelText('Where the login is')
    await user.type(login, 'a{Enter}')
    await user.type(login, 'b{Enter}')
    release?.({ status: 422, body: { detail: 'Old text refused.' } })
    expect(await screen.findByText('Saved')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).toBeNull()
    await user.tab()
    expect(puts(calls).map((c) => (c.body as { login: string }).login)).toEqual(['a', 'ab'])
  })

  test('a note that could not be read says so, and Try again reads it again', async () => {
    let fail = true
    const { calls } = show(undefined, (call) =>
      fail && call.method === 'GET'
        ? { status: 500, body: { detail: 'The notes could not be read.' } }
        : undefined,
    )
    expect(await screen.findByRole('alert')).toHaveTextContent('The notes could not be read.')
    fail = false
    await userEvent
      .setup({ advanceTimers: vi.advanceTimersByTime })
      .click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByLabelText('Where the paper is')).toHaveValue('Steel cupboard')
    expect(calls.filter((c) => c.method === 'GET')).toHaveLength(2)
  })

  test('another document starts with its own notes', async () => {
    const api = stubApi((call) =>
      call.method === 'GET'
        ? { body: { paper: call.path.includes('doc-b') ? 'Locker' : 'Steel cupboard', login: '' } }
        : undefined,
    )
    const { rerender } = render(<NotesEditor documentId="doc-a" />)
    expect(await screen.findByLabelText('Where the paper is')).toHaveValue('Steel cupboard')
    // The same element type in the same place, so the editor stays mounted and only its id moves.
    rerender(<NotesEditor documentId="doc-b" />)
    await waitFor(() => expect(screen.getByLabelText('Where the paper is')).toHaveValue('Locker'))
    expect(api.calls.length).toBe(2)
  })

  test('tells you not to type the password, and the login box is described by that line', async () => {
    show()
    const login = await screen.findByLabelText('Where the login is')
    const hint = 'Say where it is kept, such as your password manager. Never type the password.'
    expect(screen.getByText(hint)).toBeInTheDocument()
    expect(login).toHaveAccessibleDescription(hint)
    expect(screen.getByLabelText('Where the paper is')).not.toHaveAccessibleDescription(hint)
  })

  test('the labels are muted captions, as the field labels beside them', async () => {
    loadStyles()
    show()
    const label = (await screen.findByLabelText('Where the paper is')).previousElementSibling
    expect(getComputedStyle(label as Element).fontWeight).not.toBe('var(--weight-strong)')
    expect(getComputedStyle(label as Element).color).toBe('var(--color-text-muted)')
  })
})
