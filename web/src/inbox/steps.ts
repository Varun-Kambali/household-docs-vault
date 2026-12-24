// The words and status marks for each step the activity log records, and day/clock formats.
import type { ActivityOut } from '../api/types.ts'
import { daysBetween } from '../common/days.ts'
import type { IconName } from '../common/StatusIcon.tsx'

const STEPS: Record<string, string> = {
  noticed: 'Found',
  checked: 'Checked',
  read: 'Read',
  filed: 'Filed',
  needs_a_look: 'Needs a look',
  waiting: 'Waiting',
  undone: 'Undone',
  answered: 'Answered',
  discarded: 'Discarded',
  kept_both: 'Kept both',
  unlocked: 'Unlocked',
  secrets: 'Secrets',
  gone: 'Gone',
  retried: 'Tried again',
  error: 'Problem',
  phone: 'Phone',
  added: 'Added',
  household: 'Household',
  heard: 'Heard',
}

export function stepLabel(step: string): string {
  return STEPS[step] ?? step.replace(/_/g, ' ')
}

export type StepTone = 'done' | 'answer' | 'expired' | 'missing'

export type StepStatus = {
  label: string
  tone: StepTone
  icon: IconName
}

const STEP_STATUS: Record<string, StepStatus> = {
  filed: { label: 'Filed', tone: 'done', icon: 'circle-check' },
  needs_a_look: { label: 'Needs you', tone: 'answer', icon: 'clock' },
  waiting: { label: 'Waiting', tone: 'answer', icon: 'clock' },
  error: { label: 'Problem', tone: 'expired', icon: 'circle-x' },
  undone: { label: 'Undone', tone: 'missing', icon: 'refresh-ccw' },
  discarded: { label: 'Discarded', tone: 'missing', icon: 'circle-dashed' },
  kept_both: { label: 'Kept both', tone: 'missing', icon: 'circle-check' },
  answered: { label: 'Answered', tone: 'missing', icon: 'circle-check' },
  noticed: { label: 'Found', tone: 'missing', icon: 'circle-dashed' },
  read: { label: 'Read', tone: 'missing', icon: 'circle-dashed' },
  checked: { label: 'Checked', tone: 'missing', icon: 'circle-dashed' },
  unlocked: { label: 'Unlocked', tone: 'missing', icon: 'circle-check' },
  secrets: { label: 'Secrets', tone: 'missing', icon: 'circle-dashed' },
  gone: { label: 'Gone', tone: 'missing', icon: 'circle-dashed' },
  retried: { label: 'Tried again', tone: 'missing', icon: 'refresh-ccw' },
  phone: { label: 'Phone', tone: 'missing', icon: 'circle-check' },
  added: { label: 'Added', tone: 'missing', icon: 'circle-dashed' },
  household: { label: 'Household', tone: 'missing', icon: 'circle-check' },
  heard: { label: 'Heard', tone: 'missing', icon: 'circle-check' },
}

// A recording that could not be listened to.
const NOT_HEARD: StepStatus = { label: 'Not heard', tone: 'missing', icon: 'circle-dashed' }

// A filing that was taken back on a later day: its row is history, not where the paper is now.
const TAKEN_BACK: StepStatus = {
  label: 'Filed, then undone',
  tone: 'missing',
  icon: 'refresh-ccw',
}

// A filed paper that someone removed, which is not the same as a file nobody wanted filed.
const REMOVED: StepStatus = { label: 'Removed', tone: 'missing', icon: 'circle-x' }

export function stepStatus(step: string, undoneLater = false, outcome = ''): StepStatus {
  if (step === 'discarded' && outcome === 'removed') return REMOVED
  if (step === 'filed' && undoneLater) return TAKEN_BACK
  if (step === 'heard' && outcome === 'not_heard') return NOT_HEARD
  return STEP_STATUS[step] ?? { label: stepLabel(step), tone: 'missing', icon: 'circle-dashed' }
}

// Who did it and from where: "Ravi Kumar Rao, Android phone". Arca's own steps have no name.
export function byWords(entry: Pick<ActivityOut, 'by_name' | 'by_device'>): string | null {
  const parts = [entry.by_name, entry.by_device].filter((part) => part != null && part !== '')
  if (parts.length === 0) return null
  return entry.by_name == null ? `From ${parts[0]}` : `By ${parts.join(', ')}`
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

// Formats YYYY-MM-DD as "Today", "Yesterday", or "Mon, 7 Dec".
export function formatTimelineDay(day: string, today: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day)
  if (match === null) return day
  const diff = daysBetween(day, today)
  if (diff === 0) return 'Today'
  if (diff === 1) return 'Yesterday'
  const [year, month, date] = [Number(match[1]), Number(match[2]), Number(match[3])]
  const at = new Date(Date.UTC(year, month - 1, date))
  if (at.getUTCFullYear() !== year || at.getUTCMonth() !== month - 1 || at.getUTCDate() !== date)
    return day
  const inYear = match[1] === today.slice(0, 4) ? '' : ` ${match[1]}`
  return `${WEEKDAYS[at.getUTCDay()]}, ${date} ${MONTHS[month - 1]}${inYear}`
}

const WHEN = new Intl.DateTimeFormat('en-IN', {
  day: 'numeric',
  month: 'short',
  hour: 'numeric',
  minute: '2-digit',
})

export function formatWhen(iso: string): string {
  const at = new Date(iso)
  return Number.isNaN(at.getTime()) ? iso : WHEN.format(at)
}

const DAY = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short' })
const CLOCK = new Intl.DateTimeFormat('en-IN', { hour: 'numeric', minute: '2-digit' })

// The activity list shows the day once as a heading and the clock time on each row.
export function formatDay(iso: string): string {
  const at = new Date(iso)
  return Number.isNaN(at.getTime()) ? iso : DAY.format(at)
}

// The local calendar day as YYYY-MM-DD: a key and an HTML id, which cannot hold a space.
const DAY_KEY = new Intl.DateTimeFormat('en-CA', {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
})

export function dayKey(iso: string): string {
  const at = new Date(iso)
  return Number.isNaN(at.getTime()) ? iso.replace(/\s+/g, '-') : DAY_KEY.format(at)
}

export function formatClock(iso: string): string {
  const at = new Date(iso)
  return Number.isNaN(at.getTime()) ? iso : CLOCK.format(at)
}

// "Kavita Rao/Health/2026-09-20 Prescription.pdf" is filed in "Kavita Rao / Health".
export function whereFiled(path: string | null): string | null {
  if (path === null) return null
  const folders = path.split('/').slice(0, -1)
  return folders.length === 0 ? null : folders.join(' / ')
}
