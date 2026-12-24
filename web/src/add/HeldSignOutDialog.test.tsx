import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import type { DeviceOut } from '../api/types.ts'
import { resetSession, signOut, useSession } from '../app/useSession.ts'
import { stubApi } from '../test/api.ts'
import { HeldSignOutDialog } from './HeldSignOutDialog.tsx'
import * as heldStore from './heldStore.ts'
import { heldPapers, holdPaper } from './heldStore.ts'
import * as sender from './sender.ts'

const PHONE: DeviceOut = {
  id: 'd-phone',
  name: 'Android phone',
  platform: 'android',
  last_used: '2026-12-09T09:00:00Z',
  this_device: true,
  reveals: [],
  calendar_links: [],
}

function blob(text: string): Blob {
  return new Blob([text], { type: 'image/jpeg' })
}

beforeEach(() => {
  resetSession()
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    this.removeAttribute('open')
  }
})

afterEach(() => {
  vi.restoreAllMocks()
})

function Host() {
  useSession()
  return <HeldSignOutDialog />
}

describe('sign-out check', () => {
  test('signing out with papers waiting asks: Send first or Discard', async () => {
    await holdPaper({ clientId: 'c-ask', pages: [blob('a')], names: ['a.jpg'], addedAt: 100 })
    stubApi((call) =>
      call.path === '/v1/session' && call.method === 'GET'
        ? { body: { kind: 'tailnet', device: PHONE } }
        : undefined,
    )
    const user = userEvent.setup()
    render(<Host />)

    let pending!: Promise<void>
    act(() => {
      pending = signOut()
    })

    const dialog = await screen.findByRole('dialog', { name: '1 paper waiting on this phone' })
    expect(within(dialog).getByRole('button', { name: 'Send first' })).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Discard' })).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Cancel' })).toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await pending
  })

  test('allows sign-out immediately when no papers are waiting', async () => {
    const { calls } = stubApi((call) => {
      if (call.path === '/v1/session' && call.method === 'GET') {
        return { body: { kind: 'tailnet', device: PHONE } }
      }
      if (call.path === '/v1/session' && call.method === 'DELETE') {
        return { status: 204 }
      }
      return undefined
    })

    render(<Host />)
    await act(async () => {
      await signOut()
    })
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(calls.some((c) => c.method === 'DELETE' && c.path === '/v1/session')).toBe(true)
  })

  test('Cancel keeps both the session and the waiting papers', async () => {
    await holdPaper({ clientId: 'c-1', pages: [blob('a')], names: ['a.jpg'], addedAt: 100 })
    const { calls } = stubApi((call) => {
      if (call.path === '/v1/session' && call.method === 'GET') {
        return { body: { kind: 'tailnet', device: PHONE } }
      }
      if (call.path === '/v1/session' && call.method === 'DELETE') {
        return { status: 204 }
      }
      return undefined
    })

    const user = userEvent.setup()
    render(<Host />)

    let done = false
    let pending!: Promise<void>
    act(() => {
      pending = signOut().then(() => {
        done = true
      })
    })

    const dialog = await screen.findByRole('dialog', { name: '1 paper waiting on this phone' })
    expect(within(dialog).getByRole('button', { name: 'Send first' })).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Discard' })).toBeInTheDocument()
    const cancel = within(dialog).getByRole('button', { name: 'Cancel' })
    expect(cancel).toHaveFocus()

    await user.click(cancel)
    await pending
    expect(done).toBe(true)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false)
    expect(await heldPapers()).toHaveLength(1)
  })

  test('Send first sends waiting papers, then signs out', async () => {
    await holdPaper({ clientId: 'c-1', pages: [blob('a')], names: ['a.jpg'], addedAt: 100 })
    await holdPaper({ clientId: 'c-2', pages: [blob('b')], names: ['b.jpg'], addedAt: 200 })

    const order: string[] = []
    stubApi((call) => {
      if (call.path === '/v1/session' && call.method === 'GET') {
        return { body: { kind: 'tailnet', device: PHONE } }
      }
      if (call.path === '/v1/papers' && call.method === 'POST') {
        order.push('POST /v1/papers')
        return {
          status: 201,
          body: { client_id: 'c-1', item_id: 1, state: 'reading', title: 'a.jpg' },
        }
      }
      if (call.path === '/v1/session' && call.method === 'DELETE') {
        order.push('DELETE /v1/session')
        return { status: 204 }
      }
      return undefined
    })

    const user = userEvent.setup()
    render(<Host />)

    let pending!: Promise<void>
    act(() => {
      pending = signOut()
    })

    const dialog = await screen.findByRole('dialog', { name: '2 papers waiting on this phone' })
    await user.click(within(dialog).getByRole('button', { name: 'Send first' }))
    await pending

    expect(order).toEqual(['POST /v1/papers', 'POST /v1/papers', 'DELETE /v1/session'])
    expect(await heldPapers()).toEqual([])
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  test('Discard drops waiting papers, then signs out without posting them', async () => {
    await holdPaper({ clientId: 'c-1', pages: [blob('a')], names: ['a.jpg'], addedAt: 100 })

    const { calls } = stubApi((call) => {
      if (call.path === '/v1/session' && call.method === 'GET') {
        return { body: { kind: 'tailnet', device: PHONE } }
      }
      if (call.path === '/v1/session' && call.method === 'DELETE') {
        return { status: 204 }
      }
      return undefined
    })

    const user = userEvent.setup()
    render(<Host />)

    let pending!: Promise<void>
    act(() => {
      pending = signOut()
    })

    const dialog = await screen.findByRole('dialog')
    await user.click(within(dialog).getByRole('button', { name: 'Discard' }))
    await pending

    expect(calls.some((c) => c.path === '/v1/papers')).toBe(false)
    expect(calls.some((c) => c.method === 'DELETE' && c.path === '/v1/session')).toBe(true)
    expect(await heldPapers()).toEqual([])
  })

  test('Send first keeps the dialog open with an error if the Mac is still away', async () => {
    await holdPaper({ clientId: 'c-1', pages: [blob('a')], names: ['a.jpg'], addedAt: 100 })

    const { calls } = stubApi((call) => {
      if (call.path === '/v1/session' && call.method === 'GET') {
        return { body: { kind: 'tailnet', device: PHONE } }
      }
      if (call.path === '/v1/papers' && call.method === 'POST') {
        return { status: 503, body: { detail: 'Could not reach the Mac.' } }
      }
      if (call.path === '/v1/session' && call.method === 'DELETE') {
        return { status: 204 }
      }
      return undefined
    })

    const user = userEvent.setup()
    render(<Host />)

    let pending!: Promise<void>
    act(() => {
      pending = signOut()
    })

    const dialog = await screen.findByRole('dialog')
    await user.click(within(dialog).getByRole('button', { name: 'Send first' }))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'The Mac is asleep or out of reach. The paper is still on this phone.',
    )
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false)

    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await pending
    expect(await heldPapers()).toHaveLength(1)
  })

  test('Send first settles without DELETE when POST /v1/papers answers 401', async () => {
    await holdPaper({ clientId: 'c-401', pages: [blob('a')], names: ['a.jpg'], addedAt: 100 })

    const { calls } = stubApi((call) => {
      if (call.path === '/v1/session' && call.method === 'GET') {
        return { body: { kind: 'tailnet', device: PHONE } }
      }
      if (call.path === '/v1/papers' && call.method === 'POST') {
        return { status: 401, body: { detail: 'Sign in to use Arca.' } }
      }
      if (call.path === '/v1/session' && call.method === 'DELETE') {
        return { status: 204 }
      }
      return undefined
    })

    const user = userEvent.setup()
    render(<Host />)

    let pending!: Promise<void>
    act(() => {
      pending = signOut()
    })

    const dialog = await screen.findByRole('dialog')
    await user.click(within(dialog).getByRole('button', { name: 'Send first' }))
    await act(async () => {
      await pending
    })

    expect(calls.some((c) => c.method === 'DELETE')).toBe(false)
    expect(await heldPapers()).toHaveLength(1)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  test('Escape cancels the sign-out dialog and keeps both', async () => {
    await holdPaper({ clientId: 'c-esc', pages: [blob('a')], names: ['a.jpg'], addedAt: 100 })
    const { calls } = stubApi((call) => {
      if (call.path === '/v1/session' && call.method === 'GET') {
        return { body: { kind: 'tailnet', device: PHONE } }
      }
      return undefined
    })

    const user = userEvent.setup()
    render(<Host />)

    let pending!: Promise<void>
    act(() => {
      pending = signOut()
    })

    await screen.findByRole('dialog')
    await user.keyboard('{Escape}')
    await pending
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false)
    expect(await heldPapers()).toHaveLength(1)
  })

  test('sendHeld or dropPaper rejecting resets busy, shows error, and Cancel/Escape work again', async () => {
    await holdPaper({ clientId: 'c-err', pages: [blob('a')], names: ['a.jpg'], addedAt: 100 })
    stubApi((call) =>
      call.path === '/v1/session' && call.method === 'GET'
        ? { body: { kind: 'tailnet', device: PHONE } }
        : undefined,
    )
    const sendSpy = vi.spyOn(sender, 'sendHeld').mockRejectedValueOnce(new Error('Store closed.'))
    const dropSpy = vi
      .spyOn(heldStore, 'dropPaper')
      .mockRejectedValueOnce(new Error('Drop failed.'))

    const user = userEvent.setup()
    render(<Host />)

    let pending!: Promise<void>
    act(() => {
      pending = signOut()
    })

    const dialog = await screen.findByRole('dialog')
    await user.click(within(dialog).getByRole('button', { name: 'Send first' }))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Store closed.')
    expect(within(dialog).getByRole('button', { name: 'Cancel' })).toBeEnabled()

    await user.click(within(dialog).getByRole('button', { name: 'Discard' }))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Drop failed.')
    expect(within(dialog).getByRole('button', { name: 'Cancel' })).toBeEnabled()

    await user.keyboard('{Escape}')
    await act(async () => {
      await pending
    })
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    sendSpy.mockRestore()
    dropSpy.mockRestore()
  })

  test('Send first with probe failing shows the phone Mac-away sentence for 1 and 2 papers with all buttons enabled', async () => {
    await holdPaper({ clientId: 'c-p1', pages: [blob('a')], names: ['a.jpg'], addedAt: 100 })
    stubApi((call) => {
      if (call.path === '/v1/session' && call.method === 'GET') {
        return { body: { kind: 'tailnet', device: PHONE } }
      }
      if (call.path === '/healthz') throw new TypeError('Failed to fetch')
      return undefined
    })

    const user = userEvent.setup()
    render(<Host />)

    let pending1!: Promise<void>
    act(() => {
      pending1 = signOut()
    })

    const dialog1 = await screen.findByRole('dialog', { name: '1 paper waiting on this phone' })
    await user.click(within(dialog1).getByRole('button', { name: 'Send first' }))
    expect(await within(dialog1).findByRole('alert')).toHaveTextContent(
      'The Mac is asleep or out of reach. The paper is still on this phone.',
    )
    expect(within(dialog1).getByRole('button', { name: 'Send first' })).toBeEnabled()
    expect(within(dialog1).getByRole('button', { name: 'Discard' })).toBeEnabled()
    expect(within(dialog1).getByRole('button', { name: 'Cancel' })).toBeEnabled()

    await user.click(within(dialog1).getByRole('button', { name: 'Cancel' }))
    await pending1

    await holdPaper({ clientId: 'c-p2', pages: [blob('b')], names: ['b.jpg'], addedAt: 200 })
    let pending2!: Promise<void>
    act(() => {
      pending2 = signOut()
    })

    const dialog2 = await screen.findByRole('dialog', { name: '2 papers waiting on this phone' })
    await user.click(within(dialog2).getByRole('button', { name: 'Send first' }))
    expect(await within(dialog2).findByRole('alert')).toHaveTextContent(
      'The Mac is asleep or out of reach. The papers are still on this phone.',
    )
    expect(within(dialog2).getByRole('button', { name: 'Send first' })).toBeEnabled()
    expect(within(dialog2).getByRole('button', { name: 'Discard' })).toBeEnabled()
    expect(within(dialog2).getByRole('button', { name: 'Cancel' })).toBeEnabled()

    await user.click(within(dialog2).getByRole('button', { name: 'Cancel' }))
    await pending2
  })

  test('Send first keeps a 3-attempt server error sentence when done stops with held papers remaining', async () => {
    await holdPaper({ clientId: 'c-5xx', pages: [blob('a')], names: ['a.jpg'], addedAt: 100 })
    stubApi((call) => {
      if (call.path === '/v1/session' && call.method === 'GET') {
        return { body: { kind: 'tailnet', device: PHONE } }
      }
      if (call.path === '/v1/papers' && call.method === 'POST') {
        return { status: 500, body: { detail: 'Reader crashed.' } }
      }
      return undefined
    })

    // Pre-seed two prior 500 attempts so the Send first run hits attempt 3 and ends with stopped 'done'.
    await sender.sendHeld()
    await sender.sendHeld()

    const user = userEvent.setup()
    render(<Host />)

    let pending!: Promise<void>
    act(() => {
      pending = signOut()
    })

    const dialog = await screen.findByRole('dialog', { name: '1 paper waiting on this phone' })
    await user.click(within(dialog).getByRole('button', { name: 'Send first' }))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Reader crashed.')

    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await pending
  })

  test('Discard drops only the snapshotted papers through discardHeldPaper and stays open if new papers arrived', async () => {
    await holdPaper({ clientId: 'c-old', pages: [blob('a')], names: ['a.jpg'], addedAt: 100 })
    const discardSpy = vi.spyOn(sender, 'discardHeldPaper')
    const { calls } = stubApi((call) => {
      if (call.path === '/v1/session' && call.method === 'GET') {
        return { body: { kind: 'tailnet', device: PHONE } }
      }
      if (call.path === '/v1/session' && call.method === 'DELETE') {
        return { status: 204 }
      }
      return undefined
    })

    const user = userEvent.setup()
    render(<Host />)

    let pending!: Promise<void>
    act(() => {
      pending = signOut()
    })

    const dialog = await screen.findByRole('dialog', { name: '1 paper waiting on this phone' })
    // Another paper arrives while the dialog is open.
    await act(async () => {
      await holdPaper({ clientId: 'c-new', pages: [blob('b')], names: ['b.jpg'], addedAt: 200 })
    })

    await user.click(within(dialog).getByRole('button', { name: 'Discard' }))
    expect(discardSpy).toHaveBeenCalledWith('c-old')
    expect(discardSpy).not.toHaveBeenCalledWith('c-new')
    await waitFor(async () => expect(await heldPapers()).toMatchObject([{ clientId: 'c-new' }]))
    expect(calls.some((c) => c.method === 'DELETE' && c.path === '/v1/session')).toBe(false)
    expect(
      await screen.findByRole('dialog', { name: '1 paper waiting on this phone' }),
    ).toBeInTheDocument()

    // Discarding again now drops c-new and signs out. The title stays the same while the first
    // discard finishes, so wait for the button: a click on a disabled one does nothing.
    const discard = within(dialog).getByRole('button', { name: 'Discard' })
    await waitFor(() => expect(discard).toBeEnabled())
    await user.click(discard)
    await pending
    expect(discardSpy).toHaveBeenCalledWith('c-new')
    expect(await heldPapers()).toEqual([])
    expect(calls.some((c) => c.method === 'DELETE' && c.path === '/v1/session')).toBe(true)
  })

  test('if what is held cannot be read, it asks instead of signing out in silence', async () => {
    await holdPaper({ clientId: 'c-1', pages: [blob('a')], names: ['a.jpg'], addedAt: 100 })
    const { calls } = stubApi((call) => {
      if (call.path === '/v1/session' && call.method === 'GET') {
        return { body: { kind: 'tailnet', device: PHONE } }
      }
      if (call.path === '/v1/session' && call.method === 'DELETE') return { status: 204 }
      return undefined
    })
    vi.spyOn(heldStore, 'heldPapers').mockRejectedValue(new DOMException('gone', 'UnknownError'))
    const signedOut = () => calls.some((c) => c.method === 'DELETE')
    const user = userEvent.setup()
    render(<Host />)

    let pending!: Promise<void>
    act(() => {
      pending = signOut()
    })
    let dialog = await screen.findByRole('dialog')
    expect(dialog).toHaveTextContent('Papers may be waiting on this phone')
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await act(async () => {
      await pending
    })
    expect(signedOut()).toBe(false)

    act(() => {
      pending = signOut()
    })
    dialog = await screen.findByRole('dialog')
    expect(within(dialog).queryByRole('button', { name: 'Discard' })).not.toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: 'Sign out anyway' }))
    await act(async () => {
      await pending
    })
    expect(signedOut()).toBe(true)
  })

  test('Discard after a failed Send first drops only the remaining papers', async () => {
    await holdPaper({ clientId: 'c-1', pages: [blob('a')], names: ['a.jpg'], addedAt: 100 })
    await holdPaper({ clientId: 'c-2', pages: [blob('b')], names: ['b.jpg'], addedAt: 200 })
    const discardSpy = vi.spyOn(sender, 'discardHeldPaper')
    const sendSpy = vi.spyOn(sender, 'sendHeld').mockImplementationOnce(async () => {
      await heldStore.dropPaper('c-1')
      return { sent: 1, stopped: 'retry' }
    })

    stubApi((call) => {
      if (call.path === '/v1/session' && call.method === 'GET') {
        return { body: { kind: 'tailnet', device: PHONE } }
      }
      if (call.path === '/v1/session' && call.method === 'DELETE') {
        return { status: 204 }
      }
      return undefined
    })

    const user = userEvent.setup()
    render(<Host />)

    let pending!: Promise<void>
    act(() => {
      pending = signOut()
    })

    const dialog = await screen.findByRole('dialog', { name: '2 papers waiting on this phone' })
    await user.click(within(dialog).getByRole('button', { name: 'Send first' }))
    expect(
      await screen.findByRole('dialog', { name: '1 paper waiting on this phone' }),
    ).toBeInTheDocument()

    await user.click(within(dialog).getByRole('button', { name: 'Discard' }))
    await pending
    expect(discardSpy).toHaveBeenCalledTimes(1)
    expect(discardSpy).toHaveBeenCalledWith('c-2')
    sendSpy.mockRestore()
  })

  test('a second sign-out check while the dialog is open answers false without replacing the first', async () => {
    await holdPaper({ clientId: 'c-open', pages: [blob('a')], names: ['a.jpg'], addedAt: 100 })
    const { calls } = stubApi((call) => {
      if (call.path === '/v1/session' && call.method === 'GET') {
        return { body: { kind: 'tailnet', device: PHONE } }
      }
      if (call.path === '/v1/session' && call.method === 'DELETE') {
        return { status: 204 }
      }
      return undefined
    })

    const user = userEvent.setup()
    render(<Host />)

    let firstDone = false
    let first!: Promise<void>
    act(() => {
      first = signOut().then(() => {
        firstDone = true
      })
    })
    const dialog = await screen.findByRole('dialog', { name: '1 paper waiting on this phone' })

    // Second sign-out call returns without triggering DELETE or replacing the first dialog promise.
    await act(async () => {
      await signOut()
    })
    expect(firstDone).toBe(false)
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false)

    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await first
    expect(firstDone).toBe(true)
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false)
  })
})
