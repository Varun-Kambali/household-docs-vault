// Two strengths of one medicine: which row an answer goes to, from the first tap to the saved note.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import { openVisit } from '../test/visitMac.tsx'
import { clearHeld } from './held.ts'

beforeEach(() => {
  // A person is slower than the half second a moved page holds its buttons for.
  let at = 0
  vi.spyOn(performance, 'now').mockImplementation(() => (at += 1000))
  Element.prototype.scrollIntoView = vi.fn<() => void>()
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined)
})
afterEach(() => clearHeld())

/** "T 40": taken, with 40. "S": stopped, without a strength. */
type Given = 'T' | 'T 40' | 'T 80' | 'S' | 'S 40' | 'S 80'
const GIVEN: Given[] = ['T', 'T 40', 'T 80', 'S', 'S 40', 'S 80']
const tapOf = (given: string) => (given.startsWith('S') ? 'Stopped' : 'Taking it')
const doseOf = (given: string) => given.split(' ')[1] ?? ''

// Down: what the form had added, and its row says. Across: what stands in the form since. In the
// cell: what the note says when nothing waits any more. Two in one cell are two lines.
const OWN_ROW: Record<Given, string[]> = {
  T: ['T', 'T 40', 'T 80', 'S', 'S 40', 'S 80'],
  'T 40': ['T', 'T 40', 'T 80', 'S', 'S 40', 'T 40, S 80'],
  'T 80': ['T', 'T 40', 'T 80', 'S', 'T 80, S 40', 'S 80'],
  S: ['T', 'T 40', 'T 80', 'S', 'S 40', 'S 80'],
  'S 40': ['T', 'T 40', 'S 40, T 80', 'S 40', 'S 40', 'S 80'],
  'S 80': ['T', 'S 80, T 40', 'T 80', 'S 80', 'S 40', 'S 80'],
}

describe('the form for a new medicine has added one, and other words stand in it since', () => {
  const cells = GIVEN.flatMap((own) =>
    GIVEN.map((words, at) => [own, words, OWN_ROW[own][at]!] as const),
  )
  test.each(cells)('"%s" is its row, "%s" is typed: %s', async (own, words, note) => {
    const page = await openVisit([])
    await page.type('Telma', doseOf(own))
    await page.lost(() => page.add(tapOf(own)))
    await page.type('Telma', doseOf(words))
    // Refused, as its code is used up; then sent on to its row, or as a line of its own.
    for (let taps = 0; taps < 3 && page.typed().length > 0; taps += 1) await page.add(tapOf(words))
    expect(page.typed()).toEqual([])
    // Now they wait at the row, in its form, or are done with.
    const waits = page.waits()
    expect(waits).toMatch(/^$|but did not use it/)
    const use = tapOf(words) === 'Taking it' && own.startsWith('S') ? 'Taking it' : 'Use this'
    if (waits !== '') await page.tap(page.openKey()!, use)
    expect(page.waits()).toBe('')
    expect(page.note()).toBe(note)
    await page.save()
    expect(page.settled()).toHaveLength(note.split(', ').length)
  })
})

describe('which row is the form’s own', () => {
  test('a dose is changed, and the reply to the second medicine is lost', async () => {
    const page = await openVisit([])
    await page.type('Telma', '40')
    await page.add('Stopped')
    await page.type('Telma', '80')
    await page.lost(() => page.add('Taking it'))
    await page.type('Telma', '20')
    await page.read()
    await page.add('Taking it')
    // To "Telma 80", which it had added, and not to the stop.
    const [stopped, taken] = page.lines()
    expect(page.openKey()).toBe(taken!.key)
    expect(page.fields(taken!.key)).toEqual(['Telma', '20'])
    await page.tap(taken!.key, 'Use this')
    expect(page.lines()[0]).toBe(stopped)
    expect([page.note(), page.waits()]).toEqual(['S 40, T 20', ''])
    await page.save()
    expect(page.settled().map(({ choice, dose }) => [choice, dose])).toEqual([
      ['stopped', '40'],
      ['typed', '20'],
    ])
  })

  test('the same where the page was not read, and the other strength is refused', async () => {
    const page = await openVisit([])
    await page.type('Telma', '40')
    await page.add('Stopped')
    await page.type('Telma', '80')
    await page.lost(() => page.add('Taking it'))
    await page.type('Telma', '20')
    await page.add('Taking it')
    expect(page.waits()).toContain('Your answer for Telma was not saved: Taking it, 20.')
    await page.add('Taking it')
    await page.tap(page.lines()[1]!.key, 'Use this')
    expect([page.note(), page.waits()]).toEqual(['S 40, T 20', ''])
  })

  test('a row that somebody else added is not, though the form had tried its name', async () => {
    const page = await openVisit([])
    await page.type('Dolo', '500')
    await page.lost(() => page.add('Taking it'))
    page.theirs(null, 'stopped', 'Rosuvas', '10')
    await page.type('Rosuvas', '20')
    await page.add('Taking it')
    expect(page.waits()).toContain('Your answer for Rosuvas was not saved: Taking it, 20.')
    await page.add('Taking it')
    const note = 'T Dolo 500, S Rosuvas 10, T Rosuvas 20'
    expect([page.note(), page.waits()]).toEqual([note, ''])
  })

  test('of two with the name it is the one added last, in whatever order they stand', async () => {
    const page = await openVisit([])
    await page.type('Telma', '40')
    await page.lost(() => page.add('Taking it'))
    await page.type('Telma', '80')
    await page.add('Stopped')
    await page.lost(() => page.add('Stopped'))
    await page.type('Telma', '85')
    // Somebody else corrects the first one, which then stands last, as on the Mac.
    page.set(page.lines().toReversed())
    await page.add('Stopped')
    await page.add('Stopped')
    await page.tap(page.openKey()!, 'Use this')
    expect([page.note(), page.waits()]).toEqual(['S 85, T 40', ''])
  })
})
