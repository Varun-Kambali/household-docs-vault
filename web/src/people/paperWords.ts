// What a paper's card says about it: the status in words, with its date when it has one, and the
// other things the summary notes (a bill's due date, a date that could not be found, no nominee).
import type { SummaryRowOut } from '../api/types.ts'
import { dueWords } from '../common/dueWords.ts'
import { formatDate } from '../common/format.ts'
import { sentenceCase } from '../home/board.ts'

const NO_NOMINEE = /no nominee found/i

export function paperWords(row: SummaryRowOut, today: string): string {
  if ((row.status === 'expired' || row.status === 'running out') && row.due !== null)
    return dueWords(row.due, today).text
  if (row.status === 'expired') return 'Expired'
  if (row.status === 'running out') return 'Runs out soon'
  if (row.status === 'renewed') return 'Renewed'
  return 'On file'
}

// An on file row (a bill, a card statement) has a date, but its words are only "On file". The
// date is printed under the status, unless a detail already shows it.
function dueLine(row: SummaryRowOut): string | null {
  if (row.status !== 'on file' || row.due === null) return null
  const shown = formatDate(row.due)
  const present = row.key_details.some((d) => d.value === row.due || d.value === shown)
  return present ? null : `Due ${shown}`
}

// The whole line on a card: "Expired on 1 Oct 2026", "On file · Due 15 Nov 2026", "On file ·
// Date not found", "On file · No nominee found".
export function paperLine(row: SummaryRowOut, today: string): string {
  return [
    paperWords(row, today),
    dueLine(row),
    row.date_missing ? 'Date not found' : null,
    row.reason !== null && NO_NOMINEE.test(row.reason) ? 'No nominee found' : null,
  ]
    .filter((part): part is string => part !== null)
    .join(' · ')
}

export const titleOf = (row: SummaryRowOut): string => sentenceCase(row.type_label)
