import { describe, expect, test } from 'vitest'

import {
  beforeWords,
  choiceLabel,
  leftWords,
  longDay,
  medicineOf,
  playWords,
  rowName,
  rowState,
  troubleWords,
  visitTitle,
  WHY_SENTENCES,
  whySentences,
} from './words.ts'
import served from '../../fixtures/visits.json'
import type { VisitLineOut, VisitOut } from '../api/types.ts'
import { gave, line, printed, said, visit } from './testData.ts'

describe('the words of the check screen', () => {
  test('the head and the days', () => {
    expect(visitTitle('Meera Rao')).toBe("Meera's visit")
    expect(longDay('2026-12-14')).toBe('14 December')
    expect(longDay('2026-12-14', true)).toBe('14 December 2026')
  })

  test.each([
    ['change', 'It sounds as if this was stopped.'],
    ['name', 'The name may be longer than what Arca wrote.'],
    ['doses', 'More than one strength was said.'],
    ['no_dose', 'No strength was heard.'],
    ['other_line', 'The lines say more about this medicine. Play them.'],
    ['not_listed', 'This is on the prescription, and one line may be about it.'],
    ['not_on_paper', 'This was heard, but is not on the prescription.'],
    ['no_name', 'Arca could not read the name in this row of the prescription.'],
    ['doubt', 'Arca is not sure it heard this right.'],
    ['unplaced', 'A line that Arca could not place may be about this.'],
    ['another_day', 'This prescription is from another day.'],
    ['not_all_read', 'Arca could not read all of this visit.'],
  ] as const)('why %s', (why, sentence) => {
    expect(whySentences(line({ why: [why] }))).toEqual([sentence])
  })

  test('a talked-about medicine says so, no prescription says nothing, two at most in order', () => {
    expect(whySentences(line({ why: ['change'], heard: said({ change: 'mentioned' }) }))).toEqual([
      'It sounds as if this was only talked about.',
    ])
    expect(whySentences(line({ why: ['no_paper'] }))).toEqual([])
    const differs = line({ why: ['doubt', 'change', 'strength'], heard: said({ doses: ['80'] }) })
    expect(whySentences(differs)).toEqual([WHY_SENTENCES.change, WHY_SENTENCES.strength])
  })

  const SAME = 'It may be the same medicine under another name.'
  test.each([
    [
      'heard',
      { heard: said({ name: 'amlodipine', doses: ['5 mg'] }), paper: null },
      ['Amlong 5 mg'],
      `Amlong 5 mg is printed and was not heard. ${SAME}`,
    ],
    [
      'printed',
      { heard: null, paper: printed({ name: 'Amlong', dose: '5 mg' }), clips: [] },
      ['amlodipine 5 mg'],
      `amlodipine 5 mg was heard and is not printed. ${SAME}`,
    ],
    [
      'heard, with two that are printed',
      { heard: said({ name: 'amlodipine', doses: ['5 mg'] }), paper: null },
      ['Amlong 5 mg', 'Concor 5 mg'],
      'Amlong 5 mg or Concor 5 mg is printed and was not heard. One of them may be the same medicine under another name.',
    ],
  ])('one medicine under two names, on the row that was %s', (_, records, other_names, words) => {
    const other = records.paper === null ? 'not_on_paper' : 'not_listed'
    const row = line({ why: [other, 'other_name'], other_names, ...records })
    expect(whySentences(row)).toEqual([words, WHY_SENTENCES[other]])
    expect(rowState(row)).toEqual({ tone: 'ask', text: 'Same medicine?' })
  })

  test.each([
    ['paper', 'As printed'],
    ['heard', 'As heard'],
    ['stopped', 'Stopped'],
    ['mentioned', 'Only talked about'],
    ['typed', 'Typed in'],
    ['not_medicine', 'Not a medicine'],
    ['ask', 'Ask the doctor'],
  ] as const)('an answered row: %s', (choice, text) => {
    const row = line({ state: 'close', answer: gave(choice) })
    expect(rowState(row)).toEqual({ tone: 'done', text })
  })

  test('rows that are not asked', () => {
    const same = line({
      state: 'same',
      needs: false,
      answer: gave('paper', 'Telma', '40 mg'),
    })
    expect(rowState(same)).toEqual({ tone: 'done', text: 'Same in both' })
    expect(rowState(line({ state: 'only_paper', needs: false }))).toEqual({
      tone: 'quiet',
      text: 'Printed, name not heard',
    })
  })

  test.each([
    [['change'], 'stopped', 'Stopped?'],
    [['change'], 'mentioned', 'Only talked about?'],
    [['doses'], 'new', 'Which strength?'],
    [['strength'], 'new', 'Which strength?'],
    [['no_dose'], 'new', 'Strength not heard'],
    [['name'], 'new', 'Which name?'],
    [['no_paper'], 'new', 'Only heard'],
    [['not_on_paper'], 'new', 'Only heard'],
    [['not_listed'], 'new', 'Heard differently?'],
    [['doubt'], 'new', 'Check this'],
    [['doubt', 'name'], 'new', 'Which name?'],
  ] as const)('an open row asks %s', (why, change, text) => {
    // Each question on a row it is true of.
    const has = (reason: string) => (why as readonly string[]).includes(reason)
    const heard = said({
      change,
      name: has('name') ? 'Telma AM' : 'Telma',
      doses: has('strength') ? ['80'] : [],
    })
    const row = line({ why: [...why], heard })
    expect(rowState(row)).toEqual({ tone: 'ask', text })
  })

  test('the name of a row: as answered, else as printed, else as heard', () => {
    expect(rowName(line({ paper: printed(), heard: said({ doses: ['80'] }) }))).toBe('Telma 40 mg')
    expect(rowName(line({ paper: null, heard: said({ doses: ['80'] }) }))).toBe('Telma 80')
    expect(rowName(line({ answer: gave('typed', 'Telma H', '40') }))).toBe('Telma H 40')
  })

  test('an open stop is named as heard, never with the printed strength', () => {
    const stop = (doses: string[]) =>
      line({ why: ['change'], heard: said({ doses, change: 'stopped' }), paper: printed() })
    expect(rowName(stop(['80']))).toBe('Telma 80')
    expect(rowName(stop([]))).toBe('Telma')
  })

  test('an open row with two strengths names both', () => {
    const two = (doses: string[]) => line({ why: ['strength'], heard: said({ doses }) })
    expect(rowName(two(['80']))).toBe('Telma, 40 mg or 80?')
    expect(rowName(two(['80', '20']))).toBe('Telma, 40 mg, 80 or 20?')
    // The same number with and without its unit is one strength.
    expect(rowName(two(['40']))).toBe('Telma 40 mg')
    expect(rowName(two(['forty']))).toBe('Telma 40 mg')
    expect(rowName(two(['0.04 g']))).toBe('Telma 40 mg')
  })

  test('a row answered without a strength shows none', () => {
    for (const choice of ['stopped', 'mentioned', 'ask', 'not_medicine'] as const) {
      const answer = gave(choice)
      expect(rowName(line({ answer, heard: said({ name: 'Telma AM', doses: ['80'] }) }))).toBe(
        'Telma AM',
      )
      expect(rowName(line({ answer, heard: null }))).toBe('Telma')
      expect(rowName(line({ answer: { ...answer, text: 'Telmikind' } }))).toBe('Telmikind')
    }
  })

  test('the answers', () => {
    const row = line({
      paper: printed(),
      heard: said({ doses: ['40 mg'] }),
      choices: [
        { choice: 'paper', name: 'Telma', dose: '40 mg' },
        { choice: 'heard', name: 'Telma', dose: '40 mg' },
      ],
    })
    expect(row.choices.map((c) => choiceLabel(row, c))).toEqual([
      'Telma 40 mg, still taking it',
      'Telma 40 mg',
    ])
    const plain = (choice: 'stopped' | 'mentioned' | 'typed' | 'not_medicine' | 'ask') =>
      choiceLabel(row, { choice, name: null, dose: null })
    expect(plain('stopped')).toBe('Stopped')
    expect(plain('mentioned')).toBe('Only talked about')
    expect(plain('typed')).toBe('Something else')
    expect(plain('not_medicine')).toBe('Not a medicine')
    expect(plain('ask')).toBe('Not sure, ask the doctor')
  })

  test('an answer from before is said as a fact', () => {
    const typed = { ...gave('typed', 'Telma H', '40'), name: 'Telma' }
    expect(beforeWords(typed, 'Telma')).toBe('Earlier answer: Telma H 40, typed in.')
    expect(beforeWords({ ...typed, ...gave('heard') }, 'Telma')).toBe('Earlier answer: As heard.')
  })

  test('what is left, three names at most', () => {
    const open = (name: string, part: 'medicine' | 'test' = 'medicine') =>
      line({ key: name + part, part, heard: said({ name }), paper: null })
    expect(leftWords(visit({ lines: [open('Telma')], left: 1 }))).toBe('1 answer left: Telma')
    expect(
      leftWords(visit({ lines: [open('Telma'), open('Glycomet'), open('x', 'test')], left: 3 })),
    ).toBe('3 answers left: Telma, Glycomet, the tests')
    expect(
      leftWords(visit({ lines: ['A', 'B', 'C', 'D', 'E'].map((n) => open(n)), left: 5 })),
    ).toBe('5 answers left: A, B, C, and 2 more')
  })

  test.each([
    ['cannot_open', 'This recording cannot be opened.'],
    ['not_made', 'The sound could not be made ready. Try again.'],
    ['crashed', 'Listening stopped before the end. Try again.'],
    ['too_long', 'This recording is over two hours.'],
    ['not_set_up', 'Listening is not set up on this Mac.'],
    ['something_new', 'Something went wrong. Try again.'],
    [
      'This was heard by an earlier Arca. Hear it again.',
      'This was heard by an earlier Arca. Hear it again.',
    ],
  ])('trouble %s', (code, words) => {
    expect(troubleWords(code)).toBe(words)
  })

  test('the length on a play button', () => {
    expect(playWords(6.2)).toBe('Play 6 s')
    expect(playWords(0.2)).toBe('Play 1 s')
    expect(playWords(150)).toBe('Play 3 min')
  })

  test('two rows of one medicine count as two, and the count adds up', () => {
    const open = (key: string, name: string) => line({ key, paper: printed({ name }) })
    const lines = [
      open('a', 'Telma'),
      open('b', 'Telma'),
      open('c', 'Glycomet'),
      open('d', 'Ecosprin'),
      open('e', 'Pan'),
      open('f', 'Pan'),
    ]
    expect(leftWords(visit({ lines, left: 6 }))).toBe(
      '6 answers left: Telma (2), Glycomet, Ecosprin, and 2 more',
    )
  })
})

const ALL = [...Object.keys(WHY_SENTENCES), 'no_paper'] as VisitLineOut['why']
const RECORDS = {
  'two names, two strengths': { heard: said({ name: 'Telma AM', doses: ['80'] }) },
  'one name, two strengths': { heard: said({ doses: ['80'] }) },
  'the same strength': { heard: said({ doses: ['40'] }) },
  'no strength heard': { heard: said() },
  'only heard': { heard: said({ doses: ['80'] }), paper: null },
  'only printed': { heard: null },
} satisfies Record<string, Partial<VisitLineOut>>

describe('a sentence is only said when it is true of the row', () => {
  const pairs = ALL.flatMap((a, at) => [[a], ...ALL.slice(at + 1).map((b) => [a, b])])

  test.each(Object.entries(RECORDS))('%s', (_, records) => {
    for (const why of pairs) {
      const row = line({ why, ...records })
      const { heard, paper } = row
      const names = heard !== null && paper?.name != null && heard.name.toLowerCase() !== 'telma'
      const strengths = paper !== null && (heard?.doses.some((d) => d !== '40') ?? false)
      const sentences = whySentences(row)
      const text = sentences.join(' ')
      const asked = rowState(row).text
      // What would be false of this row, and what one reason alone says.
      const untrue = [
        !names && 'two names',
        !strengths && 'different strengths',
        heard !== null && 'Another strength',
      ].filter((words) => words !== false && text.includes(words))
      expect({ why, untrue }).toEqual({ why, untrue: [] })
      expect(names || asked !== 'Which name?').toBe(true)
      expect(sentences.length).toBeLessThanOrEqual(2)
      expect(new Set(sentences).size).toBe(sentences.length)
      // Only that it may be another one here comes before a stop.
      const first = why.includes('other_name') ? 1 : 0
      expect(!why.includes('change') || sentences[first] === WHY_SENTENCES.change).toBe(true)
      const alone = why.length === 1 ? why[0] : undefined
      const unsaid = alone === 'strength' && !strengths
      const onlyPrinted = heard === null
      // A row that is only printed says nothing of a heard strength unless a row of its name has one.
      const wanted =
        unsaid || (alone === 'strength' && onlyPrinted)
          ? ['Arca could not settle this by itself.', 'Check this']
          : alone === 'name'
            ? [text, names ? 'Which name?' : 'Whole name?']
            : [text, asked]
      expect([text, asked]).toEqual(wanted)
    }
  })

  test('with the strengths the same, the next reason moves up', () => {
    const row = line({ why: ['change', 'strength', 'doses'], heard: said({ doses: ['40'] }) })
    expect(whySentences(row)).toEqual([WHY_SENTENCES.change, WHY_SENTENCES.doses])
  })
})

test('a day in an answer from before is written as a day', () => {
  const before = { ...gave('typed', '2027-01-20'), name: null }
  expect(beforeWords(before, '')).toBe('Earlier answer: 20 January 2027, typed in.')
})

describe('what is said of a strength', () => {
  const only = line({ why: ['strength'], heard: null, paper: printed({ dose: '80 mg' }) })
  const heard = (doses: string[]) =>
    line({ key: 'other', heard: said({ doses }), paper: printed({ dose: '40 mg' }) })

  test('another was heard only where a heard row of that name has one', () => {
    expect(whySentences(only, [only, heard(['40'])])).toEqual([
      'Another strength of this medicine was heard.',
    ])
    expect(whySentences(only, [only, heard([])])).toEqual([
      'The prescription prints two strengths of this medicine.',
    ])
  })

  test('where the paper prints none and one was heard', () => {
    const none = line({
      why: ['strength'],
      heard: said({ doses: ['40'] }),
      paper: printed({ dose: null }),
    })
    expect(whySentences(none)).toEqual(['The prescription prints no strength.'])
    expect(rowState(none).text).toBe('Which strength?')
  })

  test('nor is a second strength on the paper kept quiet, where none was heard', () => {
    const row = (key: string, dose: string, spoken: VisitLineOut['heard'] = null) =>
      line({ key, why: ['strength'], heard: spoken, paper: printed({ dose }) })
    const eighty = row('b', '80 mg')
    const all = [row('a', '40 mg', said({ doses: [] })), eighty]
    expect(whySentences(eighty, all)).toEqual([
      'The prescription prints two strengths of this medicine.',
    ])
    expect(rowState(eighty, all).text).toBe('Which strength?')
    expect(whySentences(eighty, [...all, row('c', '20 mg')])).toEqual([
      'The prescription prints 3 strengths of this medicine.',
    ])
  })

  test('a row that had settled by itself and is asked again says that both agree', () => {
    const row = line({ state: 'same', why: [], needs: true, answer: null })
    expect(rowState(row).text).toBe('Check this')
    expect(whySentences(row)).toEqual(['The recording and the prescription say the same.'])
    expect(whySentences({ ...row, needs: false })).toEqual([])
  })

  // A line that was not placed stands under a heading that says so; its own words are shown.
  test('no medicine row of the fixtures says "Check this" without a reason, asked or asked again', () => {
    const rows = Object.values(served as unknown as Record<string, VisitOut>).flatMap((v) =>
      v.lines
        .filter((l) => l.part === 'medicine' && l.choices.length > 0)
        .flatMap((l) => [l, { ...l, needs: true, answer: null }])
        .filter((l) => rowState(l, v.lines).text === 'Check this')
        .map((l) => ({ line: l, said: whySentences(l, v.lines) })),
    )
    expect(rows.length).toBeGreaterThan(0)
    expect(rows.filter(({ said: sentences }) => sentences.length === 0)).toEqual([])
  })
})

describe('a line that is there only to keep an answer', () => {
  const kept = (given: Partial<VisitLineOut> = {}) =>
    line({
      part: 'unplaced',
      state: null,
      heard: null,
      paper: null,
      about: 'Ecosprin',
      words: 'Stop the Ecosprin and the Pan.',
      ...given,
    })

  test('is called by its medicine', () => {
    expect(rowName(kept())).toBe('Ecosprin')
    expect(medicineOf(kept())).toBe('Ecosprin')
    expect(rowName(kept({ answer: gave('ask') }))).toBe('Ecosprin')
    expect(leftWords(visit({ lines: [kept(), kept({ about: 'Pan' })], left: 2 }))).toBe(
      '2 answers left: Ecosprin, Pan',
    )
  })

  const stop = { ...gave('stopped'), name: 'Telma' }

  test('the earlier answer names the medicine only where the row is called otherwise', () => {
    expect(beforeWords(stop, 'Telma')).toBe('Earlier answer: Stopped.')
    expect(beforeWords(stop, 'telma')).toBe('Earlier answer: Stopped.')
    expect(beforeWords({ ...stop, name: 'Telma H' }, 'Telma')).toBe(
      'Earlier answer for Telma H: Stopped.',
    )
  })
})

describe('a strength that agrees, on a paper with a second one', () => {
  const forty = line({
    why: ['strength'],
    heard: said({ doses: ['40'] }),
    paper: printed({ dose: '40 mg' }),
  })
  const eighty = line({ key: 'other', heard: null, paper: printed({ dose: '80 mg' }) })

  test('says so, and asks which', () => {
    expect(whySentences(forty, [forty, eighty])).toEqual([
      'The prescription also prints another strength of this medicine.',
    ])
    expect(rowState(forty, [forty, eighty]).text).toBe('Which strength?')
  })

  test('is not said where the paper prints it once', () => {
    const other = line({ key: 'other', heard: said({ doses: ['80'] }), paper: null })
    expect(whySentences(forty, [forty, other])).toEqual(['Arca could not settle this by itself.'])
    expect(rowState(forty, [forty, other]).text).toBe('Check this')
  })
})

describe('an earlier answer with its strength', () => {
  const stop = { ...gave('stopped', null, '75 mg'), name: 'Ecosprin' }

  test('is said with the medicine and the strength', () => {
    expect(beforeWords(stop, 'Ecosprin 75 mg')).toBe('Earlier answer: Ecosprin 75 mg, stopped.')
    expect(beforeWords(stop, 'Telma')).toBe('Earlier answer: Ecosprin 75 mg, stopped.')
  })

  test('without one, a row called by name and strengths needs no "for"', () => {
    const none = { ...stop, dose: null }
    expect(beforeWords(none, 'Ecosprin 40 mg / 75 mg')).toBe('Earlier answer: Stopped.')
    expect(beforeWords(none, 'Ecosprin AV')).toBe('Earlier answer for Ecosprin: Stopped.')
  })
})
