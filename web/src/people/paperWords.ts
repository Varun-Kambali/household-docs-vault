// What a paper's card says about it: the status in words, with its date when it has one.
import type { SummaryRowOut } from '../api/types.ts'
import { dueWords } from '../common/dueWords.ts'

export function paperWords(row: SummaryRowOut, today: string): string {
  if ((row.status === 'expired' || row.status === 'running out') && row.due !== null)
    return dueWords(row.due, today).text
  if (row.status === 'expired') return 'Expired'
  if (row.status === 'running out') return 'Runs out soon'
  if (row.status === 'renewed') return 'Renewed'
  return 'On file'
}

// The API names a kind in the middle of a sentence ("passport"); a card starts with it.
export function titleOf(row: SummaryRowOut): string {
  return row.type_label.charAt(0).toUpperCase() + row.type_label.slice(1)
}
