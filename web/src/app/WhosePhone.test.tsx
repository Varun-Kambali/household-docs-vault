import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import { Locked } from '../common/Locked.tsx'
import { WhosePhone } from './WhosePhone.tsx'
import { ask, refreshSession, resetSession, useSession } from './useSession.ts'

const PEOPLE = [
  { id: 'p1', name: 'Ravi Kumar Rao', aliases: [], papers: 2, moving: 0 },
  { id: 'p2', name: 'Kavita Rao', aliases: [], papers: 1, moving: 0 },
]
const PHONE = {
  id: 'd1',
  name: 'Android phone',
  platform: 'android',
  last_used: '2026-12-23T04:00:00Z',
  this_device: true,
  reveals: [],
  calendar_links: [],
}

let person: string | null
let people: typeof PEOPLE
let kind: 'mac' | 'tailnet'
let refuse: string | null
let login: string
const puts: { path: string; body: unknown }[] = []

function answer(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

beforeEach(() => {
  window.localStorage.clear()
  person = null
  people = PEOPLE
  kind = 'tailnet'
  refuse = null
  login = 'd1'
  puts.length = 0
  vi.stubGlobal(
    'fetch',
    vi.fn(async (path: string, init?: RequestInit) => {
      if (path === '/v1/session')
        return answer(200, {
          kind,
          device: kind === 'mac' ? null : { ...PHONE, id: login, person },
          password_set: true,
        })
      if (path === '/v1/people') return answer(200, people)
      if (init?.method === 'PUT') {
        puts.push({ path, body: JSON.parse(String(init.body)) })
        if (refuse !== null) return answer(503, { detail: refuse })
        person = (JSON.parse(String(init.body)) as { person: string }).person
        return answer(200, { ...PHONE, person })
      }
      throw new Error(`not expected: ${path}`)
    }),
  )
})
afterEach(() => {
  resetSession()
  vi.unstubAllGlobals()
})

function Round() {
  return <output aria-label="round">{useSession().saidRound}</output>
}

async function open() {
  render(
    <>
      <Round />
      <Locked why="This is Kavita Rao's paper. Only Kavita Rao or the Mac can change it." />
      <WhosePhone />
    </>,
  )
  act(() => ask())
}
const sheet = () => screen.findByRole('dialog', { name: 'Whose phone is this?' })

describe('Whose phone is this?', () => {
  test('a phone that has not said is asked, and one tap answers it', async () => {
    await open()
    const box = within(await sheet())
    await userEvent.click(box.getByRole('button', { name: 'Kavita Rao' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(puts).toEqual([{ path: '/v1/devices/d1/person', body: { person: 'p2' } }])
    // Every screen reads again: what this phone may change has changed.
    expect(screen.getByLabelText('round').textContent).toBe('1')
  })

  test('it opens on its words, so the Enter that signed in cannot pick a name', async () => {
    await open()
    const box = await sheet()
    expect(document.activeElement?.textContent).toMatch(/^This phone can then change/)
    await userEvent.keyboard('{Enter}')
    expect(puts).toEqual([])
    expect(box).toBeVisible()
    await userEvent.tab()
    expect(within(box).getByRole('button', { name: 'Ravi Kumar Rao' })).toHaveFocus()
  })

  test('Not now closes it, and a locked paper offers the question again', async () => {
    await open()
    await userEvent.click(within(await sheet()).getByRole('button', { name: 'Not now' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(puts).toEqual([])
    expect(screen.getByText('To change papers, first say whose phone this is.')).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Say whose phone this is' }))
    expect(await sheet()).toBeTruthy()
  })

  test('Not now is kept for this sign-in, and the next sign-in asks again', async () => {
    await open()
    await userEvent.click(within(await sheet()).getByRole('button', { name: 'Not now' }))
    act(() => resetSession())
    act(() => ask())
    await screen.findByText('To change papers, first say whose phone this is.')
    expect(screen.queryByRole('dialog')).toBeNull()
    login = 'd2'
    act(() => resetSession())
    act(() => ask())
    expect(await sheet()).toBeTruthy()
  })

  test('an answer is not kept as Not now: once the person is gone it asks again', async () => {
    await open()
    await userEvent.click(within(await sheet()).getByRole('button', { name: 'Kavita Rao' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    person = null // taken out of the household on the Mac
    await act(() => refreshSession())
    expect(await sheet()).toBeTruthy()
    expect(screen.getByLabelText('round').textContent).toBe('2')
  })

  test('waking reads whose phone it is again, and only a change is news', async () => {
    person = 'p1'
    await open()
    await waitFor(() => expect(screen.queryByText(/first say whose/)).toBeNull())
    await act(() => refreshSession())
    expect(screen.getByLabelText('round').textContent).toBe('0')
    person = 'p2' // the Mac said so meanwhile
    await act(() => refreshSession())
    expect(screen.getByLabelText('round').textContent).toBe('1')
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  test('a refusal stays in the sheet, in the words of the Mac', async () => {
    refuse = 'The vault folder cannot be reached right now. Nothing was changed.'
    await open()
    const box = within(await sheet())
    await userEvent.click(box.getByRole('button', { name: 'Ravi Kumar Rao' }))
    expect((await box.findByRole('alert')).textContent).toBe(refuse)
    expect(screen.getByLabelText('round').textContent).toBe('0')
  })

  test.each([
    ['a phone that has said', () => (person = 'p1')],
    ['the Mac', () => (kind = 'mac')],
    ['a household with nobody in it yet', () => (people = [])],
  ])('%s is not asked', async (_name, given) => {
    given()
    await open()
    await waitFor(() => expect(vi.mocked(fetch)).toHaveBeenCalled())
    await act(async () => {
      await new Promise((done) => setTimeout(done, 20))
    })
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  test('a phone that has said reads whose the paper is, with nothing to press', async () => {
    person = 'p1'
    await open()
    expect(await screen.findByText(/^This is Kavita Rao's paper/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Say whose phone this is' })).toBeNull()
  })
})
