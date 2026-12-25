// Visits and lines made by hand, for tests.
import type { PrintedMedicineOut, VisitLineOut, VisitOut } from '../api/types.ts'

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

export function line(given: Partial<VisitLineOut> = {}): VisitLineOut {
  return {
    key: 'k1',
    part: 'medicine',
    words: null,
    about: null,
    day: null,
    state: 'close',
    why: [],
    heard: said(),
    paper: printed(),
    clips: [],
    choices: [],
    needs: true,
    beside: null,
    answer: null,
    before: null,
    ...given,
  }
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
    failed: [],
    gaps: [],
    confirmed_by: null,
    confirmed_at: null,
    ...given,
  }
}
