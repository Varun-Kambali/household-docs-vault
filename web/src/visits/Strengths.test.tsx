// Two strengths of one medicine: which row an answer goes to, from the first tap to the saved note.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import { byHand, openVisit, telma } from '../test/visitMac.tsx'
import { clearHeld } from './held.ts'
import { gave, line } from './testData.ts'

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

  test('it is so while a later try has no reply, whatever somebody else added', async () => {
    const page = await openVisit([])
    await page.type('Telma', '80')
    await page.lost(() => page.add('Taking it'))
    await page.type('Telma', '20')
    await page.add('Stopped')
    // A change of dose: a line of its own, and it does not reach the Mac.
    await page.away(() => page.add('Stopped'))
    page.theirs(null, 'stopped', 'Telma')
    await page.read()
    await page.add('Taking it')
    expect(page.openKey()).toBe(page.lines()[0]!.key)
    await page.tap(page.openKey()!, 'Use this')
    // The words in the form stand in place of what was sent from it.
    expect([page.note(), page.waits()]).toEqual(['T 20, S', ''])
  })

  test('what was sent and has no reply is its own by the code, as soon as it is there', async () => {
    const page = await openVisit([])
    await page.type('Telma', '40')
    await page.add('Stopped')
    await page.type('Telma', '80')
    await page.lost(() => page.add('Taking it'))
    await page.type('Telma', '80')
    await page.away(() => page.add('Stopped'))
    await page.read()
    await page.add('Stopped')
    expect(page.openKey()).toBe(page.lines()[1]!.key)
    await page.tap(page.openKey()!, 'Use this')
    expect([page.note(), page.waits()]).toEqual(['S 40, S 80', ''])
  })

  test('other words after that are no second try, though a stop of any strength says them', async () => {
    const page = await openVisit([])
    await page.type('Telma', '40')
    await page.add('Taking it')
    await page.type('Telma', '20')
    await page.lost(() => page.add('Stopped'))
    await page.type('Telma', '75')
    await page.away(() => page.add('Stopped'))
    await page.read()
    await page.type('Telma', '')
    await page.add('Stopped')
    // Its row says it: a stop of Telma.
    expect(page.openKey()).toBe(page.lines()[1]!.key)
    expect([page.note(), page.waits()]).toEqual(['T 40, S 20', ''])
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

// Down: the strengths printed and heard. Across: the answer of the row. In the cell: what the note
// says after "Telma 40", stopped, was typed in the form for a new medicine and sent.
const ANSWERS = ['open', '?', 'T', 'S', 'T 40', 'S 40', 'T 80', 'S 80'] as const
const ONE_LINE = ['S 40', 'S 40', 'S 40', 'S 40', 'S 40', 'S 40', 'T 80, S 40', 'S 80, S 40']
const TWO_LINES = ANSWERS.map((of) => (/ 40$/.test(of) ? 'S 40' : `${of}, S 40`))
const SHOWN: [string, string | null, string[] | null, string[]][] = [
  ['no strength', null, [], ONE_LINE],
  ['40 printed', '40 mg', [], ONE_LINE],
  ['40 heard', null, ['40'], ONE_LINE],
  ['80 printed', '80 mg', [], TWO_LINES],
  ['80 heard', null, ['eighty'], TWO_LINES],
  ['40 heard, 80 printed', '80 mg', ['40'], TWO_LINES],
  ['80 heard, 40 printed', '40 mg', ['80'], TWO_LINES],
  ['both heard', null, ['40', 'eighty'], TWO_LINES],
]

describe('"Telma 40, stopped" goes to a row that shows no other strength', () => {
  const cells = SHOWN.flatMap(([shown, paper, heard, notes]) =>
    ANSWERS.map((given, at) => [shown, given, notes[at]!, paper, heard] as const),
  )
  test.each(cells)('%s, answered "%s": %s', async (_, given, note, paper, heard) => {
    const choice = given === '?' ? 'ask' : given.startsWith('S') ? 'stopped' : 'typed'
    const text = given === '?' ? null : 'Telma'
    const answer = given === 'open' ? null : gave(choice, text, doseOf(given) || null)
    const page = await openVisit([telma('a', paper, heard, answer)])
    await page.type('Telma', '40')
    await page.add('Stopped')
    expect(page.typed()).toEqual([])
    if (page.waits() !== '') await page.tap('a', 'Use this')
    expect([page.note(), page.waits()]).toEqual([note, ''])
    await page.save()
    // With its question open the note cannot be saved.
    const lines = note.startsWith('open') ? 0 : note.split(', ').length
    expect(page.settled()).toHaveLength(lines)
  })
})

describe('a row answered without a strength shows what was printed and heard', () => {
  /** The row is answered by its own buttons, then a stop is typed in the form for a new medicine. */
  const then = async (paper: string, heard: string, first: 'T' | 'S', dose: string) => {
    const page = await openVisit([telma('a', paper, [heard])])
    await page.toggle('a')
    if (first === 'S') await page.tap('a', 'Stopped')
    else {
      await page.tap('a', 'Something else')
      page.fill('a', 'Telma', '')
      await page.tap('a', 'Use this')
    }
    await page.type('Telma', dose)
    await page.add('Stopped')
    expect(page.waits()).toBe('')
    await page.save()
    return page
  }

  test.each([
    ['taken', '80 mg', '40', 'T', '40', 'T, S 40'],
    ['stopped, and then the stop of a third strength', '40 mg', '85', 'S', '80', 'S, S 80'],
    ['stopped, and then the stop of one of them', '80 mg', '40', 'S', '40', 'S, S 40'],
  ] as const)('%s: both are in the note', async (_, paper, heard, first, dose, note) => {
    const page = await then(paper, heard, first, dose)
    const said = page.settled().map((l) => [l.choice === 'stopped' ? 'S' : 'T', l.dose])
    expect(said.map((of) => of.filter(Boolean).join(' ')).join(', ')).toBe(note)
  })
})

describe('"Stopped" on a row of Telma 40 mg is about that strength', () => {
  const one = () => telma('a', '40 mg', ['40'])

  test('what is sent says so, and comes back as it is printed', async () => {
    const page = await openVisit([one()])
    await page.toggle('a')
    await page.tap('a', 'Stopped')
    expect(page.api.calls.find((c) => c.method === 'PUT')!.body).toMatchObject({
      choice: 'stopped',
      dose: '40 mg',
    })
    expect(page.lines()[0]!.answer).toMatchObject({ choice: 'stopped', text: null, dose: '40 mg' })
    expect(page.waits()).toBe('')
    await page.save()
    expect(page.settled()).toHaveLength(1)
  })

  test('the one that was typed on the row before is meant, as the row says by then', async () => {
    const page = await openVisit([telma('a', '40 mg', ['40'], gave('typed', 'Telma', '20'))])
    await page.toggle('a')
    await page.tap('a', 'Stopped')
    expect([page.note(), page.waits()]).toEqual(['S 20', ''])
  })

  test('of two strengths none is sent: nobody said which', async () => {
    const page = await openVisit([telma('a', '40 mg', ['80'])])
    await page.toggle('a')
    await page.tap('a', 'Stopped')
    expect(page.api.calls.find((c) => c.method === 'PUT')!.body).not.toHaveProperty('dose')
    expect([page.note(), page.waits()]).toEqual(['S', ''])
  })

  const SAID = 'Your answer for Telma was not saved: Telma 40 mg, stopped.'

  test('somebody else has stopped Telma 20 there by now', async () => {
    const page = await openVisit([one()])
    await page.toggle('a')
    page.theirs('a', 'stopped', 'Telma', '20')
    await page.tap('a', 'Stopped')
    expect(page.note()).toBe('S 20')
    expect(page.waits()).toContain(SAID)
    await page.save()
    expect(page.settled()).toEqual([])
    // Looked at, it stands on the row as the question, and ends only by a tap that says so.
    await page.beside('Look again')
    expect(page.waits()).toContain('You tapped Stopped for Telma 40 mg, but the note does not say')
    await page.tap('a', 'Telma')
    expect([page.note(), page.waits()]).toEqual(['S 40', ''])
  })

  test('or has typed Telma 20 and tapped "Stopped" then', async () => {
    const page = await openVisit([one()])
    await page.toggle('a')
    page.theirs('a', 'typed', 'Telma', '20')
    page.theirs('a', 'stopped')
    expect(page.note()).toBe('S 20')
    await page.tap('a', 'Stopped')
    expect(page.waits()).toContain(SAID)
    await page.beside('Look again')
    await page.beside('Leave it out')
    expect([page.note(), page.waits()]).toEqual(['S 20', ''])
  })

  test('or the tap was lost first, and the note is saved by then', async () => {
    const page = await openVisit([one()])
    await page.toggle('a')
    await page.away(() => page.tap('a', 'Stopped'))
    page.theirs('a', 'stopped', 'Telma', '20')
    await page.read()
    expect(page.waits()).toContain(SAID)
    page.confirm()
    await page.read()
    expect(page.waits()).toContain('Your answer for Telma is not in it: Telma 40 mg, stopped.')
  })

  test('a stop of the same strength is that answer, whoever gave it', async () => {
    const page = await openVisit([one()])
    await page.toggle('a')
    page.theirs('a', 'stopped', 'Telma', '40 mg')
    await page.tap('a', 'Stopped')
    expect([page.note(), page.waits()]).toEqual(['S 40', ''])
  })
})

describe('a stop without a name keeps the strength of its row on every way', () => {
  /** "Stopped" on Telma 40 mg is not saved, and by then `lines` stand in place of its row. */
  const moved = async (...lines: Parameters<typeof openVisit>[0]) => {
    const page = await openVisit([telma('a', '40 mg', ['40'])])
    await page.toggle('a')
    await page.away(() => page.tap('a', 'Stopped'))
    page.set(lines)
    await page.read()
    expect(page.waits()).toContain('Telma')
    await page.beside('Look again')
    return page
  }

  test('not to another strength that somebody else added', async () => {
    const page = await moved(byHand('x', gave('typed', 'Telma', '20')))
    expect(page.openKey()).toBe('x')
    expect(page.waits()).toContain('Your answer for Telma was not saved: Telma 40 mg, stopped.')
    await page.save()
    expect(page.settled()).toEqual([])
    await page.beside('Leave it out')
    expect([page.note(), page.waits()]).toEqual(['T 20', ''])
  })

  test.each([
    ['of that strength', byHand('x', gave('typed', 'Telma', '40'))],
    ['without one', byHand('x', gave('typed', 'Telma'))],
    ['on the paper, without one', telma('x', null, [])],
  ])('with it to a row %s, by the name', async (_, row) => {
    const page = await moved(row)
    await page.tap('x', 'Telma')
    expect([page.note(), page.waits()]).toEqual(['S 40', ''])
  })

  test.each([
    ['of that strength', byHand('x', gave('typed', 'Telma', '40'))],
    ['without one', byHand('x', gave('typed', 'Telma'))],
    ['on the paper, without one', telma('x', null, [])],
  ])('and to a row %s, by "Stopped" there', async (_, row) => {
    const page = await moved(row)
    await page.tap('x', 'Stopped')
    expect([page.note(), page.waits()]).toEqual(['S 40', ''])
  })

  const kept = (about: string) =>
    line({
      ...{ key: 'k', part: 'unplaced', state: null, heard: null, paper: null, about },
      choices: telma('k', null, null).choices,
    })

  test('not to a line that keeps an answer about another strength', async () => {
    const page = await moved(kept('Telma 80 mg'))
    expect(page.openKey()).toBe('k')
    expect(page.waits()).toContain('Your answer for Telma was not saved: Telma 40 mg, stopped.')
  })

  test.each(['Telma 40 mg', 'Telma 40 mg / 80 mg', 'Telma'])(
    'with its name to a line that is kept for %s',
    async (about) => {
      const page = await moved(kept(about))
      expect(page.waits()).toContain('You tapped Stopped for Telma 40 mg, but the note does not')
      expect(page.fields('k')).toEqual(['Telma', '40 mg'])
      await page.tap('k', 'Use this')
      expect([page.note(), page.waits()]).toEqual(['S 40', ''])
    },
  )

  test('in a visit that is closed by then it is looked for with that strength', async () => {
    const page = await moved(byHand('x', gave('typed', 'Telma', '40')))
    const other = (dose: string) => byHand('y', gave('stopped', 'Telma', dose))
    page.set([...page.lines(), other('20')], { locked: 'This is Meera’s recording.' })
    await page.read()
    expect(page.waits()).toContain('Your answer for Telma 40 is not in it: Telma 40 mg, stopped.')
    page.set([page.lines()[0]!, other('40')])
    await page.read()
    expect(page.waits()).toBe('')
  })

  test('nor is one lost under the answer to another on its own row', async () => {
    const page = await openVisit([telma('a', '40 mg', ['40']), telma('b', '80 mg', ['80'])])
    await page.toggle('a')
    await page.away(() => page.tap('a', 'Stopped'))
    await page.toggle('b')
    await page.away(() => page.tap('b', 'Stopped'))
    page.theirs('a', 'typed', 'Telma', '80')
    page.set(page.lines().slice(0, 1))
    await page.read()
    const SAID = 'Your answer for Telma was not saved: Telma 40 mg, stopped.'
    expect(page.waits()).toContain(SAID)
    await page.beside('Look again', 1)
    expect(page.waits()).toContain('You tapped Stopped for Telma 80 mg, but the note does not say')
    await page.tap('a', 'Telma')
    expect(page.note()).toBe('S 80')
    expect(page.waits()).toContain('Your answer for Telma was not saved: Telma 40 mg, Stopped.')
  })

  test('two of them do not take each other’s place', async () => {
    const page = await openVisit([telma('a', '40 mg', ['40']), telma('b', '80 mg', ['80'])])
    await page.toggle('a')
    await page.away(() => page.tap('a', 'Stopped'))
    await page.toggle('b')
    await page.away(() => page.tap('b', 'Stopped'))
    page.set([byHand('x', gave('typed', 'Telma'))])
    await page.read()
    await page.beside('Look again')
    await page.beside('Look again', 1)
    expect(page.waits()).toContain('You tapped Stopped for Telma 40 mg, but the note does not say')
    expect(page.waits()).toContain('Your answer for Telma was not saved: Telma 80 mg, stopped.')
    await page.tap('x', 'Telma')
    await page.beside('Look again')
    expect(page.note()).toBe('S 40')
    expect(page.waits()).toContain('Your answer for Telma was not saved: Telma 80 mg, stopped.')
  })
})
