import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { RemovePaper } from './RemovePaper.tsx'

const sent: { path: string; body: unknown }[] = []
let reply: () => Response

beforeEach(() => {
  sent.length = 0
  reply = () => new Response(JSON.stringify({ id: 4, state: 'discarded' }), { status: 200 })
  vi.stubGlobal(
    'fetch',
    vi.fn(async (path: string, init?: RequestInit) => {
      sent.push({ path, body: JSON.parse(String(init?.body)) })
      return reply()
    }),
  )
})
afterEach(() => vi.unstubAllGlobals())

function draw(card = false) {
  const onRemoved = vi.fn<(words: string) => void>()
  render(<RemovePaper id="d1" card={card} onRemoved={onRemoved} />)
  return onRemoved
}
const press = (name: string) => userEvent.click(screen.getByRole('button', { name }))

test('it asks first, says where the file goes, and Keep it changes nothing', async () => {
  const onRemoved = draw()
  await press('Remove this paper')
  const box = within(screen.getByRole('dialog', { name: 'Remove this paper?' }))
  expect(box.getByText(/Drive's trash, where it stays for 30 days/)).toBeTruthy()
  expect(box.queryByText(/secrets file/)).toBeNull()
  await userEvent.click(box.getByRole('button', { name: 'Keep it' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(sent).toEqual([])
  expect(onRemoved).not.toHaveBeenCalled()
})

test('a card says that its number stays in the secrets file', async () => {
  draw(true)
  await press('Remove this paper')
  expect(screen.getByText(/The card's number stays in the secrets file/)).toBeTruthy()
})

test('two quick taps on Yes send it once', async () => {
  const onRemoved = draw()
  await press('Remove this paper')
  const yes = screen.getByRole('button', { name: 'Yes, remove it' })
  yes.click()
  yes.click()
  await waitFor(() => expect(onRemoved).toHaveBeenCalledTimes(1))
  expect(sent).toEqual([{ path: '/v1/documents/d1/remove', body: { confirm: true } }])
  expect(onRemoved).toHaveBeenCalledWith(
    "Removed. To get it back within 30 days, restore the file from Drive's trash and move it to the Inbox folder there. Its notes and your own reminders do not come back.",
  )
})

test('a refusal stays in the sheet and the paper stays', async () => {
  const detail = 'The file was changed in Drive after it was filed, so nothing was removed.'
  reply = () => new Response(JSON.stringify({ detail }), { status: 409 })
  const onRemoved = draw()
  await press('Remove this paper')
  await press('Yes, remove it')
  expect((await screen.findByRole('alert')).textContent).toBe(detail)
  expect(onRemoved).not.toHaveBeenCalled()
})

test('a paper someone else removed a moment ago is gone all the same', async () => {
  reply = () => new Response(JSON.stringify({ detail: 'x' }), { status: 404 })
  const onRemoved = draw()
  await press('Remove this paper')
  await press('Yes, remove it')
  await waitFor(() => expect(onRemoved).toHaveBeenCalledWith('This paper was already removed.'))
})
