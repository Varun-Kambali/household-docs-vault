// Visits and lines made by hand, for tests.
import type { PrintedMedicineOut, VisitAnswerOut, VisitLineOut, VisitOut } from '../api/types.ts'

type Said = NonNullable<VisitLineOut['heard']>

export function said(given: Partial<Said> = {}): Said {
  return { name: 'Telma', doses: [], timing: null, duration: null, change: 'new', ...given }
}

export function printed(given: Partial<PrintedMedicineOut> = {}): PrintedMedicineOut {
  return {
    name: 'Telma',
    dose: '40 mg',
    timing: '1-0-0',
    duration: '30 days',
    place: null,
    ...given,
  }
}

/** An answer a person gave, with a mark that no other words have. */
export function gave(
  choice: VisitAnswerOut['choice'],
  text: string | null = null,
  dose: string | null = null,
): VisitAnswerOut {
  return { choice, text, dose, mark: [choice, text, dose].join('-') }
}

export function line(given: Partial<VisitLineOut> = {}): VisitLineOut {
  return {
    key: 'k1',
    part: 'medicine',
    words: null,
    about: null,
    day: null,
    state: 'close',
    why: [],
    other_names: [],
    heard: said(),
    paper: printed(),
    clips: [],
    choices: [],
    needs: true,
    beside: null,
    answer: null,
    before: null,
    once: null,
    ...given,
  }
}

/** The last question before Save, with the lines that stand beside it. */
export function last(given: Partial<VisitLineOut> = {}, lines: string[] = []): VisitLineOut {
  const clips = lines.map((words, at) => {
    const number = 2 * at + 3
    return { number, start: 10 * number, end: 10 * number + 4, words, heard: true, main: true }
  })
  return line({
    key: 'last',
    part: 'last',
    state: null,
    heard: null,
    paper: null,
    choices: [{ choice: 'nothing', name: null, dose: null }],
    clips,
    ...given,
  })
}

export function visit(given: Partial<VisitOut> = {}): VisitOut {
  return {
    id: 'doc-visit',
    person: 'p6',
    person_name: 'Meera Rao',
    day: '2026-12-14',
    day_known: true,
    state: 'to_check',
    trouble: null,
    noisy: false,
    seen: 'seen-1',
    locked: null,
    prescription: {
      id: 'doc-pdf',
      description: 'Prescription from Dr Iyer',
      day: '2026-12-14',
      day_printed: true,
    },
    no_prescription: false,
    others: [],
    lines: [],
    settled: [],
    left: 0,
    nowhere: [],
    failed: [],
    gaps: [],
    lines_said: 10,
    lines_heard: 10,
    mostly_unheard: false,
    mostly_unheard_words: null,
    confirmed_by: null,
    confirmed_at: null,
    ...given,
  }
}
