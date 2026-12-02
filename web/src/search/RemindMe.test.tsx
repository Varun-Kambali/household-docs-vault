import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import { DueRefresh } from '../app/DueRefresh.ts'
import { marksOf } from '../common/personColour.ts'
import { remindMade, reminderSettings, row, stubApi, type Call, type Reply } from '../test/api.ts'
import { ListResults } from './ListResults.tsx'

// The fixed day of these tests is 2026-11-29 (a Sunday).
beforeEach(() => vi.useFakeTimers({ now: new Date(2026, 10, 29, 10) }))
afterEach(() => vi.useRealTimers())

const PEOPLE = marksOf([
  { id: 'p1', name: 'Ravi Kumar Rao' },
  { id: 'p2', name: 'Kavita Rao' },
])

function replies(over: (call: Call) => Reply | undefined = () => undefined) {
  return stubApi((call) => {
    const own = over(call)
    if (own !== undefined) return own
    if (call.method === 'POST' && call.path === '/v1/reminders') {
      const body = call.body as { document_id: string; due: string }
      return {
        body: remindMade({
          key: `${body.document_id}:custom::${body.due}:c7`,
          document_id: body.document_id,
          due: body.due,
        }),
      }
    }
    if (call.method === 'DELETE' && call.path === '/v1/reminders/custom/7') return { status: 204 }
    return undefined
  })
}

const EXPIRY = 'expiry'

function draw(rows = [row({ date: '2026-12-20' })], refresh = vi.fn<() => void>()) {
  render(
    <DueRefresh.Provider value={refresh}>
      <ListResults rows={rows} role={EXPIRY} people={PEOPLE} />
    </DueRefresh.Provider>,
  )
  return refresh
}

async function settle(): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0)
  })
}

const remind = () => screen.queryByRole('button', { name: /^Remind me/ })
const undo = () => screen.queryByRole('button', { name: /^Undo/ })

async function set(): Promise<void> {
  fireEvent.click(remind()!)
  await settle()
}

describe('Remind me on a list row', () => {
  test("posts the row's document and date and shows the set line", async () => {
    const { calls } = replies()
    draw([row({ document_id: 'doc-9', date: '2026-12-20' })])
    await set()
    const posts = calls.filter((c) => c.method === 'POST')
    expect(posts).toHaveLength(1)
    expect(posts[0]).toMatchObject({
      path: '/v1/reminders',
      body: { document_id: 'doc-9', due: '2026-12-20' },
    })
    expect(screen.getByText('Reminder set for 20 Dec 2026')).toBeInTheDocument()
    expect(remind()).toBeNull()
    expect(undo()).toHaveFocus()
  })

  test('shows the first reminder date when the custom rule has lead times', async () => {
    replies((call) =>
      call.path === '/v1/settings/reminders'
        ? { body: reminderSettings({ leads: { custom: [{ days: 7 }, { days: 15 }] } }) }
        : undefined,
    )
    draw([row({ date: '2026-12-20' })])
    await set()
    // The longest lead (15 days) gives the earliest date.
    expect(
      screen.getByText('Reminder set for 20 Dec 2026 (first reminder 5 Dec 2026)'),
    ).toBeInTheDocument()
  })

  test('invents no lead: with none for the custom rule it says only the date', async () => {
    replies((call) =>
      call.path === '/v1/settings/reminders' ? { body: reminderSettings() } : undefined,
    )
    draw([row({ date: '2026-12-20' })])
    await set()
    expect(screen.getByText('Reminder set for 20 Dec 2026')).toBeInTheDocument()
  })

  test('a lead that would start before today adds nothing', async () => {
    replies((call) =>
      call.path === '/v1/settings/reminders'
        ? { body: reminderSettings({ leads: { custom: [{ days: 60 }] } }) }
        : undefined,
    )
    draw([row({ date: '2026-12-20' })])
    await set()
    expect(screen.getByText('Reminder set for 20 Dec 2026')).toBeInTheDocument()
  })

  test('a row without a date has no remind me', () => {
    replies()
    draw([row({ date: null })])
    expect(remind()).toBeNull()
  })

  test.each([
    ['yesterday', '2026-11-28', false],
    ['today', '2026-11-29', false],
    ['tomorrow', '2026-11-30', true],
    ['today and 365 days', '2027-11-29', true],
    ['today and 366 days', '2027-11-30', false],
  ])('the link at %s (%s) shows: %s', (_name, date, shown) => {
    replies()
    draw([row({ date })])
    expect(remind() !== null).toBe(shown)
  })

  test('the link says which document it is for', () => {
    replies()
    draw([row({ date: '2026-12-20' })])
    expect(remind()).toHaveAccessibleName('Remind me of Health policy on 20 Dec 2026')
  })

  test('Undo deletes the reminder by the id the API returned, and the link comes back', async () => {
    const { calls } = replies()
    draw()
    await set()
    fireEvent.click(undo()!)
    await settle()
    expect(calls.filter((c) => c.method === 'DELETE').map((c) => c.path)).toEqual([
      '/v1/reminders/custom/7',
    ])
    expect(screen.queryByText(/Reminder set for/)).toBeNull()
    expect(remind()).toHaveFocus()
  })

  test('Cmd+Z undoes the latest one', async () => {
    const { calls } = replies()
    draw()
    await set()
    fireEvent.keyDown(document, { key: 'z', metaKey: true })
    await settle()
    expect(calls.some((c) => c.method === 'DELETE')).toBe(true)
    expect(remind()).toBeInTheDocument()
  })

  test('after ten seconds the text stays and the Undo goes', async () => {
    replies()
    draw()
    await set()
    act(() => {
      vi.advanceTimersByTime(9_999)
    })
    expect(undo()).toBeInTheDocument()
    act(() => {
      vi.advanceTimersByTime(1)
    })
    expect(undo()).toBeNull()
    expect(screen.getByText('Reminder set for 20 Dec 2026')).toBeInTheDocument()
    // the focus was on Undo: it moves to the row, not to the page
    expect(document.activeElement).toBe(screen.getByRole('link', { name: /Health policy/ }))
  })

  test('a second click while the first is on its way posts once', async () => {
    let release: (reply: Reply) => void = () => undefined
    const held = new Promise<Reply>((resolve) => (release = resolve))
    const { calls } = replies((call) =>
      call.method === 'POST' && call.path === '/v1/reminders' ? held : undefined,
    )
    draw()
    const link = remind()!
    fireEvent.click(link)
    fireEvent.click(link)
    fireEvent.click(link)
    await settle()
    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(1)
    expect(link).toHaveAttribute('aria-disabled', 'true')
    release({ body: remindMade({ key: 'doc-a:custom::2026-12-20:c7', due: '2026-12-20' }) })
    await settle()
    expect(screen.getByText('Reminder set for 20 Dec 2026')).toBeInTheDocument()
  })

  test.each([
    [422, 'A reminder can be set from today to one year from today.'],
    [404, 'That document is not in the vault.'],
  ])('a refusal (%s) is one sentence on the row and the link stays', async (status, detail) => {
    replies((call) => (call.method === 'POST' ? { status, body: { detail } } : undefined))
    draw()
    await set()
    expect(screen.getByRole('alert')).toHaveTextContent(detail)
    expect(remind()).toBeInTheDocument()
    expect(screen.queryByText(/Reminder set for/)).toBeNull()
  })

  test('a refused Undo says so and keeps the line', async () => {
    replies((call) =>
      call.method === 'DELETE'
        ? { status: 404, body: { detail: 'That reminder is not there.' } }
        : undefined,
    )
    draw()
    await set()
    fireEvent.click(undo()!)
    await settle()
    expect(screen.getByRole('alert')).toHaveTextContent('That reminder is not there.')
    expect(screen.getByText('Reminder set for 20 Dec 2026')).toBeInTheDocument()
  })

  test('the set line is announced from a live region that is already there', async () => {
    replies()
    draw()
    const note = within(screen.getByRole('list', { name: 'Documents' })).getByRole('status')
    expect(note).toHaveTextContent('')
    await set()
    expect(note).toHaveTextContent('Reminder set for 20 Dec 2026')
  })

  test("each row keeps to its own document: setting one leaves the others' links", async () => {
    replies()
    draw([
      row({ document_id: 'a', date: '2026-12-20' }),
      row({ document_id: 'b', date: '2026-12-21' }),
    ])
    fireEvent.click(screen.getAllByRole('button', { name: /^Remind me/ })[0]!)
    await settle()
    expect(screen.getAllByRole('button', { name: /^Remind me/ })).toHaveLength(1)
    expect(screen.getByText('Reminder set for 20 Dec 2026')).toBeInTheDocument()
  })

  test('the sidebar count is asked to refresh after a set and after an Undo', async () => {
    replies()
    const refresh = draw()
    await set()
    expect(refresh).toHaveBeenCalledTimes(1)
    fireEvent.click(undo()!)
    await settle()
    expect(refresh).toHaveBeenCalledTimes(2)
  })

  test('with no provider around the list, a set still works', async () => {
    replies()
    render(<ListResults rows={[row({ date: '2026-12-20' })]} role={EXPIRY} people={PEOPLE} />)
    await set()
    expect(screen.getByText('Reminder set for 20 Dec 2026')).toBeInTheDocument()
  })

  test('Cmd+Z with nothing to undo, or after the Undo has gone, does nothing', async () => {
    const { calls } = replies()
    draw()
    fireEvent.keyDown(document, { key: 'z', metaKey: true })
    await set()
    act(() => {
      vi.advanceTimersByTime(10_000)
    })
    fireEvent.keyDown(document, { key: 'z', ctrlKey: true })
    fireEvent.keyDown(document, { key: 'x', metaKey: true })
    await settle()
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false)
  })

  test('Cmd+Z inside a text box is left to the box', async () => {
    const { calls } = replies()
    draw()
    await set()
    const box = document.body.appendChild(document.createElement('input'))
    fireEvent.keyDown(box, { key: 'z', metaKey: true })
    await settle()
    box.remove()
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false)
  })

  test('the Undo going while the focus is elsewhere leaves the focus alone', async () => {
    replies()
    draw()
    await set()
    const other = document.body.appendChild(document.createElement('button'))
    other.focus()
    act(() => {
      vi.advanceTimersByTime(10_000)
    })
    expect(other).toHaveFocus()
    other.remove()
  })

  test('a second set for a row whose Undo is showing starts the ten seconds again', async () => {
    replies()
    draw()
    await set()
    act(() => {
      vi.advanceTimersByTime(6_000)
    })
    fireEvent.click(undo()!)
    await settle()
    await set()
    act(() => {
      vi.advanceTimersByTime(6_000)
    })
    expect(undo()).toBeInTheDocument()
  })

  test('Undo deletes by the id of its own row, not a fixed one', async () => {
    let next = 7
    const { calls } = stubApi((call) => {
      if (call.method === 'POST' && call.path === '/v1/reminders') {
        const body = call.body as { document_id: string; due: string }
        const id = next++
        return { body: remindMade({ id, document_id: body.document_id, due: body.due }) }
      }
      if (call.method === 'DELETE') return { status: 204 }
      return undefined
    })
    draw([
      row({ document_id: 'a', date: '2026-12-20' }),
      row({ document_id: 'b', date: '2026-12-21' }),
    ])
    fireEvent.click(screen.getAllByRole('button', { name: /^Remind me/ })[0]!)
    await settle()
    fireEvent.click(screen.getAllByRole('button', { name: /^Remind me/ })[0]!)
    await settle()
    fireEvent.click(screen.getAllByRole('button', { name: /^Undo/ })[1]!)
    await settle()
    expect(calls.filter((c) => c.method === 'DELETE').map((c) => c.path)).toEqual([
      '/v1/reminders/custom/8',
    ])
  })

  test('an answer that says the reminder was already there shows it with no Undo', async () => {
    const { calls } = replies((call) =>
      call.method === 'POST' && call.path === '/v1/reminders'
        ? { body: remindMade({ created: false, due: '2026-12-20' }) }
        : undefined,
    )
    const refresh = draw()
    const link = remind()!
    link.focus()
    await set()
    expect(document.activeElement).toBe(screen.getByRole('link', { name: /Health policy/ }))
    expect(screen.getByText('Reminder already set for 20 Dec 2026')).toBeInTheDocument()
    expect(undo()).toBeNull()
    expect(remind()).toBeNull()
    fireEvent.keyDown(document, { key: 'z', metaKey: true })
    act(() => {
      vi.advanceTimersByTime(10_000)
    })
    await settle()
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false)
    expect(screen.getByText('Reminder already set for 20 Dec 2026')).toBeInTheDocument()
    expect(refresh).not.toHaveBeenCalled()
  })

  test('an Undo that fails after its ten seconds went does not bring Undo back', async () => {
    let fail: (reply: Reply) => void = () => undefined
    const held = new Promise<Reply>((resolve) => (fail = resolve))
    replies((call) => (call.method === 'DELETE' ? held : undefined))
    draw()
    await set()
    fireEvent.click(undo()!)
    await settle()
    act(() => {
      vi.advanceTimersByTime(10_000)
    })
    fail({ status: 404, body: { detail: 'That reminder is not there.' } })
    await settle()
    expect(screen.getByRole('alert')).toHaveTextContent('That reminder is not there.')
    expect(screen.getByText('Reminder set for 20 Dec 2026')).toBeInTheDocument()
    expect(undo()).toBeNull()
  })

  test('an Undo that fails inside its window keeps Undo', async () => {
    replies((call) =>
      call.method === 'DELETE'
        ? { status: 500, body: { detail: 'Something went wrong.' } }
        : undefined,
    )
    draw()
    await set()
    fireEvent.click(undo()!)
    await settle()
    expect(undo()).toBeInTheDocument()
  })

  test('Cmd+Z inside an editable element is left to it', async () => {
    const { calls } = replies()
    draw()
    await set()
    const area = document.body.appendChild(document.createElement('div'))
    area.setAttribute('contenteditable', 'true')
    fireEvent.keyDown(area, { key: 'z', metaKey: true })
    await settle()
    area.remove()
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false)
  })

  test('only a row that has the Remind me column wraps its path', () => {
    replies()
    draw([row({ document_id: 'a', date: '2026-12-20' }), row({ document_id: 'b', date: null })])
    const items = [...document.querySelectorAll('.list-item')]
    expect(items.map((i) => i.classList.contains('has-remind'))).toEqual([true, false])
  })
})
