// Remind me is offered for a date from tomorrow to a year ahead, the span the API accepts.
import { daysBetween } from '../coming/dates.ts'

const MAX_AHEAD_DAYS = 365 // the API's furthest Remind me

export function canRemind(date: string | null, today: string): date is string {
  if (date === null) return false
  const away = daysBetween(today, date)
  return away >= 1 && away <= MAX_AHEAD_DAYS
}
