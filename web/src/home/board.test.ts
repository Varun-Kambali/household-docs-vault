import { describe, expect, test } from 'vitest'

import {
  LICENCE,
  PAN_MISSING,
  PASSPORT,
  lockedItem,
  reminder,
  summary,
  summaryRow,
  waitingItem,
} from '../test/api.ts'
import { buildBoard, counts, headline } from './board.ts'

const TODAY = '2026-11-29'
const NO_REMINDERS = { reminders: [], count_due_now: 0, handled_documents: [] }

function board(over: Partial<Parameters<typeof buildBoard>[0]> = {}) {
  return buildBoard({
    needs: [],
    coming: NO_REMINDERS,
    summaries: new Map(),
    today: TODAY,
    ...over,
  })
}

describe('buildBoard', () => {
  test('a reminder due today or later is due soon; one past its date is expired', () => {
    const result = board({
      coming: {
        count_due_now: 2,
        handled_documents: [],
        reminders: [
          reminder({ key: 'a', due: TODAY, title: 'Renew passport' }),
          reminder({ key: 'b', due: '2026-12-20', title: 'Pay premium' }),
          reminder({ key: 'c', due: '2026-11-28', title: 'Renew licence' }),
        ],
      },
    })
    expect(result.due.map((t) => t.title)).toEqual(['Renew passport', 'Pay premium'])
    expect(result.expired.map((t) => t.title)).toEqual(['Renew licence'])
    expect(result.due[0]).toMatchObject({
      column: 'due',
      reminderKey: 'a',
      documentId: 'doc-a',
      owners: ['p2'],
      maybe: false,
      status: 'Runs out today · 29 Nov 2026',
    })
    expect(result.expired[0]?.status).toBe('Expired 1 day ago')
  })

  test('an expired what-we-have row with no reminder becomes an expired ticket', () => {
    const result = board({ summaries: new Map([['p1', summary()]]) })
    expect(result.expired).toEqual([
      {
        key: 'expired:doc-pp',
        column: 'expired',
        title: 'Passport',
        need: '59 days ago',
        full: 'Expired on 1 Oct 2026',
        owners: ['p1'],
        maybe: false,
        status: 'Expired on 1 Oct 2026',
        documentId: 'doc-pp',
        itemId: null,
        reminderKey: null,
        checklist: null,
        detail: null,
      },
    ])
  })

  test('an expired row that already has a reminder is not shown twice', () => {
    const result = board({
      summaries: new Map([['p1', summary()]]),
      coming: {
        count_due_now: 1,
        handled_documents: [],
        reminders: [
          reminder({
            key: 'pp',
            document_id: 'doc-pp',
            due: '2026-10-01',
            title: 'Renew passport',
          }),
        ],
      },
    })
    expect(result.expired.map((t) => t.title)).toEqual(['Renew passport'])
  })

  test('an expired row whose reminder was marked done or snoozed is left out', () => {
    const result = board({
      summaries: new Map([['p1', summary()]]),
      coming: { reminders: [], count_due_now: 0, handled_documents: ['doc-pp'] },
    })
    expect(result.expired).toEqual([])
    // A paper that was not handled still shows.
    expect(board({ summaries: new Map([['p1', summary()]]) }).expired.map((t) => t.title)).toEqual([
      'Passport',
    ])
  })

  test('a paper that two people hold is one expired ticket with both owners', () => {
    const shared = summary({ attention: [PASSPORT], groups: [] })
    const result = board({
      summaries: new Map([
        ['p1', shared],
        ['p2', { ...shared, person_id: 'p2' }],
      ]),
    })
    expect(result.expired).toHaveLength(1)
    expect(result.expired[0]?.owners).toEqual(['p1', 'p2'])
  })

  test('a missing what-we-have row becomes a missing ticket with its checklist entry', () => {
    const result = board({ summaries: new Map([['p1', summary()]]) })
    expect(result.missing).toEqual([
      {
        key: 'missing:p1:pan',
        column: 'missing',
        title: 'PAN card',
        need: null,
        full: 'Not on file · on the ID checklist',
        owners: ['p1'],
        maybe: false,
        status: 'Not on file',
        documentId: null,
        itemId: null,
        reminderKey: null,
        checklist: { personId: 'p1', docType: 'pan' },
        detail: 'on the ID checklist',
      },
    ])
  })

  test('rows that only the groups list are read too, and none is counted twice', () => {
    const only = summary({
      attention: [],
      groups: [{ area: 'identity', rows: [PAN_MISSING, PAN_MISSING] }],
    })
    expect(board({ summaries: new Map([['p1', only]]) }).missing).toHaveLength(1)
  })

  test('a needs-a-look question with two candidate people has both as maybe owners', () => {
    const result = board({ needs: [waitingItem()] })
    expect(result.answer[0]).toMatchObject({
      key: 'answer:7',
      itemId: 7,
      owners: ['p1', 'p2'],
      maybe: true,
      title: 'Prescription',
      need: 'Whose is it?',
      full: 'Prescription with no name I know on it. Whose is it?',
      status: 'Waiting for your answer',
    })
  })

  test('a locked item has no owner', () => {
    const result = board({ needs: [lockedItem()] })
    expect(result.answer[0]).toMatchObject({
      title: 'policy-locked.pdf',
      need: 'Needs its password',
      full: 'This PDF is locked. Unlock it with its password to read it.',
      owners: [],
      maybe: false,
      status: 'Needs its password',
      detail: null,
      locked: true,
    })
  })

  test('licences that only run out soon are not tickets', () => {
    const only = summary({ attention: [LICENCE, summaryRow({ status: 'renewed' })], groups: [] })
    const result = board({ summaries: new Map([['p1', only]]) })
    expect(result.expired).toEqual([])
    expect(result.missing).toEqual([])
  })
})

describe('the summary words', () => {
  const none = { answer: 0, due: 0, expired: 0, missing: 0 }

  test('counts: "6 things need you today"; with none, "Nothing needs you today"', () => {
    expect(headline({ answer: 2, due: 1, expired: 1, missing: 2 })).toBe('6 things need you today')
    expect(headline({ ...none, due: 1 })).toBe('1 thing needs you today')
    expect(headline(none)).toBe('Nothing needs you today')
  })

  test('counts are the length of each column', () => {
    const result = board({ needs: [lockedItem()] })
    expect(counts(result)).toEqual({ answer: 1, due: 0, expired: 0, missing: 0 })
  })

  test('an answer ticket is titled by its paper and needs its short question', () => {
    const result = board({ needs: [waitingItem()] })
    expect(result.answer[0]).toMatchObject({
      title: 'Prescription',
      need: 'Whose is it?',
      full: 'Prescription with no name I know on it. Whose is it?',
    })
  })

  test('an answer ticket with no type is titled by its file name', () => {
    const item = waitingItem({
      name: 'unknown-scan.pdf',
      paper: null,
      question: {
        reason: 'type_unsure',
        text: 'What kind of document is this?',
        short: 'What kind of paper?',
        answer_kind: 'type',
        options: [],
        field: null,
      },
    } as Parameters<typeof waitingItem>[0])
    const result = board({ needs: [item] })
    expect(result.answer[0]).toMatchObject({
      title: 'unknown-scan.pdf',
      need: 'What kind of paper?',
      full: 'What kind of document is this?',
    })
  })

  test('a due ticket carries the short date and its full date line', () => {
    const result = board({
      coming: {
        count_due_now: 1,
        handled_documents: [],
        reminders: [reminder({ key: 'd', due: '2026-12-14', title: 'Renew health policy' })],
      },
    })
    expect(result.due[0]).toMatchObject({
      title: 'Renew health policy',
      need: 'in 15 days',
      full: 'Runs out in 15 days · 14 Dec 2026',
    })
  })
})
