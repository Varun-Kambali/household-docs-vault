// Dates on Coming up are plain YYYY-MM-DD strings in the Mac's own day, the same day the API
// counts from. Nothing here uses a time of day, so no time zone can move a date.
import type { ReminderOut } from '../api/types.ts'
import { daysBetween } from '../common/days.ts'
import { dueWords } from '../common/dueWords.ts'

export { daysBetween }

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
]
const DAY_MS = 86_400_000

function parts(iso: string): [number, number, number] {
  const [y = 0, m = 1, d = 1] = iso.split('-').map(Number)
  return [y, m, d]
}

function fromUtc(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10)
}

export function todayIso(now: Date = new Date()): string {
  const month = String(now.getMonth() + 1).padStart(2, '0')
  const day = String(now.getDate()).padStart(2, '0')
  return `${now.getFullYear()}-${month}-${day}`
}

export function addDays(iso: string, days: number): string {
  const [y, m, d] = parts(iso)
  return fromUtc(Date.UTC(y, m - 1, d) + days * DAY_MS)
}

// A calendar month on, held to the last day of a shorter month (31 Jan + 1 month is 28 Feb).
export function addMonths(iso: string, months: number): string {
  const [y, m, d] = parts(iso)
  const index = y * 12 + (m - 1) + months
  const year = Math.floor(index / 12)
  const month = index % 12
  const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate()
  return fromUtc(Date.UTC(year, month, Math.min(d, last)))
}

export type Group = { id: string; heading: string; items: ReminderOut[] }

// Overdue (before today), This week (today to 6 days on), then a heading for each month of the
// due date. The year is written only for a month in another year than today's.
export function groupReminders(items: ReminderOut[], today: string): Group[] {
  const sorted = [...items].sort(
    (a, b) => a.due.localeCompare(b.due) || a.title.localeCompare(b.title),
  )
  const groups: Group[] = []
  const thisYear = parts(today)[0]
  for (const item of sorted) {
    const away = daysBetween(today, item.due)
    let id: string
    let heading: string
    if (away < 0) {
      id = 'overdue'
      heading = 'Overdue'
    } else if (away <= 6) {
      id = 'week'
      heading = 'This week'
    } else {
      const [y, m] = parts(item.due)
      id = `month-${y}-${m}`
      heading = `${MONTHS[m - 1]}${y === thisYear ? '' : ` ${y}`}`
    }
    const last = groups[groups.length - 1]
    if (last?.id === id) last.items.push(item)
    else groups.push({ id, heading, items: [item] })
  }
  return groups
}

export type Status = { text: string; past: boolean }

// Reminders about something that falls due, not something that runs out: they say "Due".
const DUE_RULES = new Set(['premium_due', 'card_payment_due', 'next_checkup'])

// The words beside a row's icon (design-system pages/coming-up.md, Status words). The date is in
// the row's own column, so a reminder that has passed says how long ago.
export function statusOf(r: ReminderOut, today: string): Status {
  const falls = r.custom || DUE_RULES.has(r.rule)
  const ago = daysBetween(r.due, today)
  if (ago > 0) {
    const how = `${ago} ${ago === 1 ? 'day' : 'days'} ago`
    return { text: falls ? `Was due ${how}` : `Expired ${how}`, past: true }
  }
  const words = dueWords(r.due, today, falls)
  return { text: words.text, past: words.kind === 'expired' }
}
