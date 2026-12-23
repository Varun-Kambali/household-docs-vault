// Remind me is offered for a date from tomorrow to a year ahead, the span the API accepts, on a
// paper this phone may change.
import type { RowOut } from '../api/types.ts'
import { daysBetween } from '../coming/dates.ts'

const MAX_AHEAD_DAYS = 365 // the API's furthest Remind me

export function canRemind(row: Pick<RowOut, 'date' | 'locked'>, today: string): boolean {
  if (row.date === null || row.locked != null) return false
  const away = daysBetween(today, row.date)
  return away >= 1 && away <= MAX_AHEAD_DAYS
}
