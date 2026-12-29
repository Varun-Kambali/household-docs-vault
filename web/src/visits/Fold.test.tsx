// The lines that matter first: the others of a row stand folded under one button after them.
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import type { ClipOut, VisitLineOut, VisitOut } from '../api/types.ts'
import { stubApi } from '../test/api.ts'
import { clearHeld } from './held.ts'
import { last, line, visit } from './testData.ts'
import { VisitPage } from './VisitPage.tsx'

let sounds: { play: ReturnType<typeof vi.fn>; pause: ReturnType<typeof vi.fn> }
beforeEach(() => {
  // A person is slower than the half second a moved page holds its buttons for.
  let at = 0
  vi.spyOn(performance, 'now').mockImplementation(() => (at += 1000))
  Element.prototype.scrollIntoView = vi.fn<() => void>()
  sounds = {
    play: vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(),
    pause: vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined),
  }
})
afterEach(() => clearHeld())

/** Lines 1, 2, 3 ... of which these are main. */
const clips = (count: number, ...main: number[]): ClipOut[] =>
  Array.from({ length: count }, (_, at) => ({
    ...{ number: at + 1, start: 10 * at, end: 10 * at + 4, words: `Line ${at + 1}.` },
    ...{ heard: true, main: main.includes(at + 1) },
  }))
const telma = (given: Partial<VisitLineOut>): VisitLineOut =>
  line({
    key: 'telma',
    why: ['change'],
    choices: [{ choice: 'ask', name: null, dose: null }],
    ...given,
  })

function open(first: VisitOut) {
  const now = { visit: first }
  stubApi(() => ({ body: now.visit }))
  const user = userEvent.setup()
  return { user, now, view: render(<VisitPage id="doc-visit" />) }
}
const rowOf = (key: string) => document.querySelector<HTMLElement>(`[data-key="${key}"]`)!
const summaryOf = (key: string) => rowOf(key).querySelector('summary')!
const shown = () => [...document.querySelectorAll('q')].map((q) => q.textContent)
const button = (name: string) => screen.getByRole('button', { name })
const numbers = (...of: number[]) => of.map((n) => `Line ${n}.`)
async function openRow(lines: VisitLineOut[], key = 'telma') {
  const page = open(visit({ lines, left: 1 }))
  await screen.findByRole('button', { name: 'Save the note' })
  await page.user.click(summaryOf(key))
  return page
}

describe('the lines of a row', () => {
  test('first those that matter, in the order they were said, then one button', async () => {
    const { user } = await openRow([telma({ clips: clips(9, 2, 5, 8) })])
    expect(shown()).toEqual(numbers(2, 5, 8))
    const more = button('6 more lines from the visit')
    expect(more).toHaveAttribute('aria-expanded', 'false')
    await user.click(more)
    expect(shown()).toEqual(numbers(2, 5, 8, 1, 3, 4, 6, 7, 9))
    const fewer = button('Show fewer lines')
    expect(fewer).toHaveAttribute('aria-expanded', 'true')
    expect(fewer).toHaveFocus()
    await user.click(fewer)
    expect(shown()).toEqual(numbers(2, 5, 8))
    expect(button('6 more lines from the visit')).toHaveFocus()
  })

  test('one more is one line', async () => {
    await openRow([telma({ clips: clips(2, 1) })])
    expect(button('1 more line from the visit')).toBeVisible()
  })

  test.each([
    ['none', clips(4)],
    ['every one', clips(4, 1, 2, 3, 4)],
  ])('where %s matters more, all are shown and there is no button', async (_, all) => {
    await openRow([telma({ clips: all, why: ['doubt'] })])
    expect(shown()).toEqual(numbers(1, 2, 3, 4))
    expect(screen.queryByRole('button', { name: /more line|fewer lines/ })).toBeNull()
    expect(screen.queryByText('The doubt may come from one of these.')).toBeNull()
  })

  test('a doubt that may come from a folded line is said at the button, which stays shut', async () => {
    await openRow([telma({ clips: clips(5, 1), why: ['change', 'doubt'] })])
    expect(shown()).toEqual(numbers(1))
    expect(screen.getByText('The doubt may come from one of these.')).toBeVisible()
    expect(button('4 more lines from the visit')).toHaveAccessibleDescription(
      'The doubt may come from one of these.',
    )
  })

  test('without a doubt nothing is said', async () => {
    await openRow([telma({ clips: clips(5, 1) })])
    expect(screen.queryByText('The doubt may come from one of these.')).toBeNull()
  })

  test('each row keeps how it was left, also while the page is away, until the visit is over', async () => {
    const other = telma({ key: 'pan', clips: clips(3, 1) })
    const { user, view } = await openRow([telma({ clips: clips(5, 1) }), other])
    await user.click(button('4 more lines from the visit'))
    await user.click(summaryOf('pan'))
    await user.click(button('2 more lines from the visit'))
    await user.click(summaryOf('telma'))
    expect(button('Show fewer lines')).toBeVisible()
    view.unmount()
    render(<VisitPage id="doc-visit" />)
    await user.click(await waitFor(() => summaryOf('telma')))
    expect(button('Show fewer lines')).toBeVisible()
    act(() => clearHeld('doc-visit'))
    expect(button('4 more lines from the visit')).toBeVisible()
  })
})

describe('a line that plays', () => {
  const playIn = (words: string) =>
    within(screen.getByText(words).closest('li')!).getByRole('button', { name: 'Play 4 s' })
  const stops = () => screen.queryAllByRole('button', { name: 'Stop' })

  test('goes on when the others are opened and shut', async () => {
    const { user } = await openRow([telma({ clips: clips(5, 1) })])
    await user.click(playIn('Line 1.'))
    sounds.pause.mockClear()
    await user.click(button('4 more lines from the visit'))
    await user.click(button('Show fewer lines'))
    expect(stops()).toHaveLength(1)
    expect(sounds.pause).not.toHaveBeenCalled()
  })

  test('stops when it is folded away', async () => {
    const { user } = await openRow([telma({ clips: clips(5, 1) })])
    await user.click(button('4 more lines from the visit'))
    await user.click(playIn('Line 3.'))
    expect(stops()).toHaveLength(1)
    sounds.pause.mockClear()
    await user.click(button('Show fewer lines'))
    expect(sounds.pause).toHaveBeenCalled()
    await user.click(button('4 more lines from the visit'))
    expect(stops()).toHaveLength(0)
  })
})

describe('the last question', () => {
  const lines = numbers(...Array.from({ length: 16 }, (_, at) => at + 1))

  test('shows the first five, and is answered for all of them', async () => {
    const page = visit({ lines: [last({}, lines)], left: 1 })
    const { calls } = stubApi(() => ({ body: page }))
    const user = userEvent.setup()
    render(<VisitPage id="doc-visit" />)
    await user.click(await waitFor(() => summaryOf('last')))
    expect(shown()).toEqual(lines.slice(0, 5))
    await user.click(button('11 more lines from the visit'))
    expect(shown()).toEqual(lines)
    await user.click(button('Show fewer lines'))
    await user.click(button('Nothing else was stopped or changed'))
    expect(calls.find((c) => c.method === 'PUT')?.body).toMatchObject({
      at: last({}, lines).clips.map(({ number }) => number),
    })
  })

  test('has no button for five', async () => {
    await openRow([last({}, lines.slice(0, 5))], 'last')
    expect(shown()).toEqual(lines.slice(0, 5))
    expect(screen.queryByRole('button', { name: /more line/ })).toBeNull()
  })
})

test('a saved note has the same button inside its folded lines', async () => {
  const settled = {
    ...{
      part: 'medicine',
      choice: 'paper',
      name: 'Telma',
      dose: '40 mg',
      about: null,
      words: null,
    },
    ...{ day: null, timing: null, duration: null, heard: null, paper: null, by_person: true },
    ...{ order: 1, why: ['doubt'], clips: clips(5, 2, 4) },
  } as VisitOut['settled'][number]
  const beside = last({}, numbers(1, 2, 3, 4, 5, 6, 7)).clips
  const asked = { ...settled, part: 'last', choice: 'nothing', clips: beside } as typeof settled
  const { user } = open(visit({ state: 'confirmed', settled: [settled, asked] }))
  await user.click(await screen.findByText('In the recording (5)'))
  const row = within(screen.getByRole('region', { name: 'Medicines' }))
  const quoted = () =>
    [...document.querySelectorAll('[aria-label="Medicines"] q')].map((q) => q.textContent)
  expect(quoted()).toEqual(numbers(2, 4))
  expect(row.getByText('The doubt may come from one of these.')).toBeVisible()
  await user.click(row.getByRole('button', { name: '3 more lines from the visit' }))
  expect(quoted()).toEqual(numbers(2, 4, 1, 3, 5))
  await user.click(screen.getByText('Lines that were in sight at the last question'))
  expect(button('2 more lines from the visit')).toBeVisible()
})
