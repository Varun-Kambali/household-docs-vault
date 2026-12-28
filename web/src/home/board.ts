// What needs Varun today, as four columns. Pure: the reads come in, the tickets go out, and
// today's date is handed in as an ISO string so a test can pick the day.
//
// - answer: a file waiting in "Needs a look" (a locked PDF, a copy, a person nobody could name).
// - due: a reminder dated today or later.
// - expired: a reminder past its date, and a What we have row that expired with no reminder.
// - missing: a What we have row that is not on file.
import type {
  ComingUpOut,
  NeedsALookOut,
  OpenVisitOut,
  SummaryOut,
  SummaryRowOut,
} from '../api/types.ts'
import { statusOf } from '../coming/dates.ts'
import { daysBetween } from '../common/days.ts'
import { dueWords } from '../common/dueWords.ts'
import { formatDate } from '../common/format.ts'
import { longDay, SAY, troubleWords, visitTitle } from '../visits/words.ts'

export type Column = 'answer' | 'due' | 'expired' | 'missing'

export type TicketData = {
  key: string
  column: Column
  title: string
  need: string | null
  full: string
  owners: string[]
  maybe: boolean // the owners are a guess, waiting for an answer
  status: string
  documentId: string | null
  itemId: number | null
  reminderKey: string | null
  checklist: { personId: string; docType: string } | null
  detail: string | null // where a missing paper is listed
  locked?: boolean // a locked PDF keeps its lock picture
  notYours?: string // why this phone may not change it, in the words of the Mac
  visit?: string // a doctor's visit to check: the only action goes to it
  unheard?: boolean // and one that could not be heard, which there is nothing to check in
  open?: boolean // the only action is to open the paper (a policy with no nominee found)
}

export const COLUMNS: { id: Column; title: string; empty: string }[] = [
  { id: 'answer', title: 'Needs your answer', empty: 'Nothing is waiting for your answer.' },
  { id: 'due', title: 'Due soon', empty: 'Nothing is due soon.' },
  { id: 'expired', title: 'Expired', empty: 'Nothing has expired.' },
  { id: 'missing', title: 'Missing', empty: 'Nothing is missing.' },
]

export type Board = Record<Column, TicketData[]>

export const sentenceCase = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1)

function shortDate(due: string, today: string): string {
  const away = daysBetween(today, due)
  if (away === 0) return 'today'
  if (away > 0) return `in ${away} ${away === 1 ? 'day' : 'days'}`
  const ago = -away
  return `${ago} ${ago === 1 ? 'day' : 'days'} ago`
}

function answerTicket(item: NeedsALookOut): TicketData {
  const locked = item.question.reason === 'locked' || item.question.answer_kind === 'unlock'
  const asksWho = item.question.answer_kind === 'person'
  // The people the question offers are the guesses; "Home" is a place, not a person to guess.
  const owners = asksWho
    ? item.question.options.map((o) => o.value).filter((id) => id !== 'home')
    : []
  return {
    key: `answer:${item.id}`,
    column: 'answer',
    title: item.paper ?? item.name,
    need: item.question.short,
    full: item.question.text,
    owners,
    maybe: owners.length > 0,
    status: locked ? 'Needs its password' : 'Waiting for your answer',
    documentId: null,
    itemId: item.id,
    reminderKey: null,
    checklist: null,
    detail: null,
    locked: locked || undefined,
    notYours: item.locked ?? undefined,
  }
}

function visitTicket(visit: OpenVisitOut): TicketData {
  const failed = visit.state === 'failed'
  const state = failed ? SAY.notHeardList : SAY.readyToCheck
  return {
    key: `visit:${visit.id}`,
    column: 'answer',
    title: `${visitTitle(visit.person_name)}, ${longDay(visit.day)}`,
    need: state,
    full: failed ? troubleWords(visit.trouble) : SAY.checkTicket,
    owners: [visit.person],
    maybe: false,
    status: state,
    documentId: visit.id,
    itemId: null,
    reminderKey: null,
    checklist: null,
    detail: null,
    visit: visit.id,
    unheard: failed,
    notYours: visit.locked ?? undefined,
  }
}

function summaryRows(summary: SummaryOut): SummaryRowOut[] {
  const seen = new Set<string>()
  const rows: SummaryRowOut[] = []
  for (const row of [...summary.attention, ...summary.groups.flatMap((g) => g.rows)]) {
    const id = `${row.document_id ?? ''}:${row.doc_type}`
    if (seen.has(id)) continue
    seen.add(id)
    rows.push(row)
  }
  return rows
}

export function buildBoard(input: {
  needs: NeedsALookOut[]
  coming: ComingUpOut
  summaries: ReadonlyMap<string, SummaryOut>
  today: string
  visits?: OpenVisitOut[]
}): Board {
  const { today } = input
  const board: Board = {
    answer: [
      ...input.needs.map(answerTicket),
      // One that is only being heard asks nothing yet.
      ...(input.visits ?? [])
        .filter((v) => v.state === 'to_check' || v.state === 'failed')
        .map(visitTicket),
    ],
    due: [],
    expired: [],
    missing: [],
  }

  const reminded = new Set<string>()
  // A paper whose reminder was marked done or snoozed has been dealt with: it does not come back
  // as an expired What we have row.
  const handled = new Set(input.coming.handled_documents)
  const reminders = [...input.coming.reminders].sort(
    (a, b) => a.due.localeCompare(b.due) || a.title.localeCompare(b.title),
  )
  for (const r of reminders) {
    reminded.add(r.document_id)
    const past = daysBetween(today, r.due) < 0
    const full = past
      ? statusOf(r, today).text
      : `${statusOf(r, today).text} · ${formatDate(r.due)}`
    board[past ? 'expired' : 'due'].push({
      key: `reminder:${r.key}`,
      column: past ? 'expired' : 'due',
      title: r.title,
      need: shortDate(r.due, today),
      full,
      owners: r.person_ids,
      maybe: false,
      status: full,
      documentId: r.document_id,
      itemId: null,
      reminderKey: r.key,
      checklist: null,
      detail: null,
      notYours: r.locked ?? undefined,
    })
  }

  const byDocument = new Map<string, TicketData>()
  for (const [personId, summary] of input.summaries) {
    for (const row of summaryRows(summary)) {
      if (row.status === 'missing') {
        const where = row.area === 'identity' ? 'on the ID checklist' : 'on the checklist'
        board.missing.push({
          key: `missing:${personId}:${row.doc_type}`,
          column: 'missing',
          title: sentenceCase(row.type_label),
          need: null,
          full: `Not on file · ${where}`,
          owners: [personId],
          maybe: false,
          status: 'Not on file',
          documentId: null,
          itemId: null,
          reminderKey: null,
          checklist: { personId, docType: row.doc_type },
          detail: where,
          notYours: summary.locked ?? undefined,
        })
      } else if (row.status === 'expired' && row.document_id !== null) {
        if (reminded.has(row.document_id) || handled.has(row.document_id)) continue
        // A paper two people hold is one ticket with both of them on it.
        const have = byDocument.get(row.document_id)
        if (have !== undefined) {
          if (!have.owners.includes(personId)) have.owners.push(personId)
          continue
        }
        const full = row.due !== null ? dueWords(row.due, today).text : (row.reason ?? 'Expired')
        const ticket: TicketData = {
          key: `expired:${row.document_id}`,
          column: 'expired',
          title: sentenceCase(row.type_label),
          need: row.due !== null ? shortDate(row.due, today) : null,
          full,
          owners: [personId],
          maybe: false,
          status: full,
          documentId: row.document_id,
          itemId: null,
          reminderKey: null,
          checklist: null,
          detail: null,
        }
        byDocument.set(row.document_id, ticket)
        board.expired.push(ticket)
      }
    }
  }
  return board
}

export type Counts = Record<Column, number>

export function counts(board: Board): Counts {
  return {
    answer: board.answer.length,
    due: board.due.length,
    expired: board.expired.length,
    missing: board.missing.length,
  }
}

export function headline(n: Counts): string {
  const total = n.answer + n.due + n.expired + n.missing
  if (total === 0) return 'Nothing needs you today'
  return `${total} ${total === 1 ? 'thing needs' : 'things need'} you today`
}

const NO_NOMINEE = /no nominee found/i

// The papers of one person that name nobody to inherit (an insurance policy with no nominee found).
// They are not one of Home's columns: the person's page lists them beside its other tickets.
export function nomineeTickets(summary: SummaryOut): TicketData[] {
  const found = new Map<string, TicketData>()
  for (const row of [...summary.attention, ...summary.groups.flatMap((g) => g.rows)]) {
    if (row.document_id === null || row.reason === null || !NO_NOMINEE.test(row.reason)) continue
    if (found.has(row.document_id)) continue
    found.set(row.document_id, {
      key: `nominee:${row.document_id}`,
      column: 'due',
      title: sentenceCase(row.type_label),
      need: 'No nominee found',
      full: 'No nominee is named on this policy.',
      owners: [summary.person_id],
      maybe: false,
      status: 'No nominee found',
      documentId: row.document_id,
      itemId: null,
      reminderKey: null,
      checklist: null,
      detail: null,
      open: true,
    })
  }
  return [...found.values()]
}
