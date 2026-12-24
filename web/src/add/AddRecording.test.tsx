import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, test, vi } from 'vitest'

import { announceMacBack, ReachContext, type Reach, type ReachState } from '../app/reach.ts'
import { resetSession } from '../app/useSession.ts'
import { stubApi } from '../test/api.ts'
import { AddPage } from './AddPage.tsx'
import { heldPapers, heldRow, resetHeldStore } from './heldStore.ts'
import { keepShared } from './sharedStore.ts'
import { senderIdle } from '../test/sender.ts'
import { resetTrayStore } from './trayStore.ts'

const PEOPLE = [
  { id: 'p1', name: 'Ravi Rao' },
  { id: 'p2', name: 'Kavita Rao' },
]

function phone(person: string | null) {
  return {
    kind: 'tailnet',
    password_set: true,
    device: { id: 'd1', name: 'Phone', person },
  }
}

function serve(person: string | null, people: 'ok' | 'away' = 'ok') {
  stubApi((call) => {
    if (call.path === '/v1/session') return { body: phone(person) }
    if (call.path === '/v1/people')
      return people === 'ok' ? { body: PEOPLE } : { status: 503, body: { detail: 'Away' } }
    if (call.path === '/v1/papers/recent') return { body: [] }
    if (call.path === '/v1/papers' && call.method === 'POST')
      return { status: 503, body: { detail: 'Away' } }
    return undefined
  })
}

function renderAdd(reach: Reach = 'ok') {
  const value: ReachState = { reach, retry: () => undefined, onGood: () => () => undefined }
  return render(
    <ReachContext.Provider value={value}>
      <AddPage />
    </ReachContext.Provider>,
  )
}

async function pick(container: HTMLElement, files: File[]) {
  const user = userEvent.setup({ applyAccept: false })
  const input = container.querySelector('input[accept^="application/pdf"]') as HTMLInputElement
  await user.upload(input, files)
  return user
}

const recording = () => new File([new Uint8Array(8)], 'Voice 001.m4a', { type: 'audio/mp4' })

afterEach(async () => {
  await senderIdle()
  resetTrayStore()
  resetHeldStore()
  resetSession()
  vi.restoreAllMocks()
})

describe('a recording in Add', () => {
  test("asks whose visit on its own row, with the phone's person already chosen", async () => {
    serve('p2')
    const { container } = renderAdd()
    const user = await pick(container, [recording()])
    const whose = await screen.findByRole('combobox', { name: 'Whose visit?' })
    await waitFor(() => expect(whose).toHaveValue('p2'))
    expect(screen.getByText('Ask the doctor before you record.')).toBeInTheDocument()
    expect(screen.getByText('1 recording')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Send' }))
    await waitFor(async () => expect((await heldPapers())[0]?.person).toBe('p2'))
  })

  test('a phone that has not said whose it is must choose before sending', async () => {
    serve(null)
    const { container } = renderAdd()
    const user = await pick(container, [recording()])
    const whose = await screen.findByRole('combobox', { name: 'Whose visit?' })
    expect(whose).toHaveValue('')
    const send = screen.getByRole('button', { name: 'Send' })
    expect(send).toBeDisabled()
    expect(send).toHaveAccessibleDescription('Choose whose visit it was.')
    await user.selectOptions(whose, 'p1')
    expect(send).toBeEnabled()
    await user.click(send)
    await waitFor(async () => expect((await heldPapers())[0]?.person).toBe('p1'))
  })

  test('with the people list out of reach it can still be sent, and the Mac asks', async () => {
    serve(null, 'away')
    const { container } = renderAdd('mac-away')
    const user = await pick(container, [recording()])
    expect(await screen.findByText('The Mac will ask whose visit this was.')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Send' }))
    await waitFor(async () => expect(await heldPapers()).toHaveLength(1))
  })

  test('with nobody in the household yet it can be sent, and the Mac asks', async () => {
    stubApi((call) => {
      if (call.path === '/v1/people' || call.path === '/v1/papers/recent') return { body: [] }
      return undefined
    })
    const { container } = renderAdd()
    await pick(container, [recording()])
    expect(await screen.findByText('The Mac will ask whose visit this was.')).toBeInTheDocument()
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled()
  })

  test('a photo alone has no question and no line about the doctor', async () => {
    serve('p1')
    const { container } = renderAdd()
    await pick(container, [new File(['x'], 'bill.jpg', { type: 'image/jpeg' })])
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument()
    expect(screen.queryByText('Ask the doctor before you record.')).not.toBeInTheDocument()
  })

  test('a large recording shared from a recorder lands in the tray', async () => {
    serve('p1')
    const big = new File([new Uint8Array(26 * 1024 * 1024)], 'visit.m4a', { type: 'audio/mp4' })
    await keepShared([big])
    renderAdd()
    const whose = await screen.findByRole('combobox', { name: 'Whose visit?' })
    await waitFor(() => expect(whose).toHaveValue('p1'))
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    // The Mac does not take it, so it is held on the phone, whole, like any paper.
    await userEvent.setup().click(screen.getByRole('button', { name: 'Send' }))
    await waitFor(async () => expect((await heldPapers())[0]?.pages[0]?.size).toBe(big.size))
    const [paper] = await heldPapers()
    expect((await heldRow(paper!.clientId))!.pages[0]!.bytes.byteLength).toBe(big.size)
  })

  test('with the Mac away a phone that has a person sends none, and says the Mac will ask', async () => {
    serve('p2', 'away')
    const { container } = renderAdd('mac-away')
    const user = await pick(container, [recording()])
    expect(await screen.findByText('The Mac will ask whose visit this was.')).toBeInTheDocument()
    expect(screen.queryByText(/your own visit/)).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Send' }))
    await waitFor(async () => expect(await heldPapers()).toHaveLength(1))
    expect((await heldPapers())[0]).not.toHaveProperty('person')
  })

  test("when the list comes back before Send, the phone's person is chosen as usual", async () => {
    serve('p2', 'away')
    const { container, rerender } = renderAdd('mac-away')
    await pick(container, [recording()])
    await screen.findByText('The Mac will ask whose visit this was.')
    serve('p2')
    rerender(
      <ReachContext.Provider
        value={{ reach: 'ok', retry: () => undefined, onGood: () => () => undefined }}
      >
        <AddPage />
      </ReachContext.Provider>,
    )
    act(() => announceMacBack())
    const whose = await screen.findByRole('combobox', { name: 'Whose visit?' })
    await waitFor(() => expect(whose).toHaveValue('p2'))
  })

  test('what is shared while Add is open is taken when the app is looked at again', async () => {
    serve('p1')
    renderAdd()
    await screen.findByRole('heading', { level: 1, name: 'Add' })
    await keepShared([recording()])
    act(() => window.dispatchEvent(new Event('focus')))
    expect(await screen.findByText('Voice 001.m4a')).toBeInTheDocument()
  })
})
