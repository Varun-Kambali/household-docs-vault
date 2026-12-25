import { describe, expect, test } from 'vitest'

import {
  beforeWords,
  choiceLabel,
  leftWords,
  longDay,
  playWords,
  rowName,
  rowState,
  troubleWords,
  visitTitle,
  WHY_SENTENCES,
  whySentences,
} from './words.ts'
import { line, printed, said, visit } from './testData.ts'

describe('the words of the check screen', () => {
  test('the head and the days', () => {
    expect(visitTitle('Meera Rao')).toBe("Meera's visit")
    expect(longDay('2026-12-14')).toBe('14 December')
    expect(longDay('2026-12-14', true)).toBe('14 December 2026')
  })

  test.each([
    ['change', 'It sounds as if this was stopped.'],
    ['name', 'The two names are alike, but not the same.'],
    ['strength', 'The recording and the prescription give different strengths.'],
    ['doses', 'More than one strength was said.'],
    ['no_dose', 'No strength was heard.'],
    ['other_line', 'Another line says something else about this medicine.'],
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
    expect(whySentences(line({ why: ['doubt', 'change', 'strength'] }))).toEqual([
      WHY_SENTENCES.change,
      WHY_SENTENCES.strength,
    ])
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
    const row = line({ state: 'close', answer: { choice, text: null, dose: null } })
    expect(rowState(row)).toEqual({ tone: 'done', text })
  })

  test('rows that are not asked', () => {
    const same = line({
      state: 'same',
      needs: false,
      answer: { choice: 'paper', text: 'Telma', dose: '40 mg' },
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
    const row = line({ why: [...why], heard: said({ change }) })
    expect(rowState(row)).toEqual({ tone: 'ask', text })
  })

  test('the name of a row: as answered, else as printed, else as heard', () => {
    expect(rowName(line({ paper: printed(), heard: said({ doses: ['80'] }) }))).toBe('Telma 40 mg')
    expect(rowName(line({ paper: null, heard: said({ doses: ['80'] }) }))).toBe('Telma 80')
    expect(rowName(line({ answer: { choice: 'typed', text: 'Telma H', dose: '40' } }))).toBe(
      'Telma H 40',
    )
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
  })

  test('a row answered without a strength shows none', () => {
    for (const choice of ['stopped', 'mentioned', 'ask', 'not_medicine'] as const) {
      const answer = { choice, text: null, dose: null }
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
    expect(beforeWords({ choice: 'stopped', text: null, dose: null })).toBe(
      'Earlier answer: Stopped. The line has changed since.',
    )
    expect(beforeWords({ choice: 'heard', text: 'Telma', dose: '80' })).toBe(
      'Earlier answer: Telma 80, As heard. The line has changed since.',
    )
    // Which medicine was stopped is part of it.
    expect(beforeWords({ choice: 'stopped', text: 'Telma AM', dose: null })).toBe(
      'Earlier answer: Telma AM, Stopped. The line has changed since.',
    )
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
