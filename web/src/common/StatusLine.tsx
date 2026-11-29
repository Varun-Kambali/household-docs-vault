// A status as icon plus words, never colour alone (design-system pages/coming-up.md, Status
// words). Coming up and What we have both draw it here, so the two pages say the same thing.
import { daysBetween } from './days.ts'
import { formatDate } from './format.ts'
import { StatusIcon, type IconName } from './StatusIcon.tsx'

export type StatusKind = 'expired' | 'running' | 'missing' | 'on-file' | 'no-nominee'

const ICONS: Record<StatusKind, IconName> = {
  expired: 'circle-x',
  running: 'clock',
  missing: 'circle-dashed',
  'on-file': 'circle-check',
  'no-nominee': 'user-round-x',
}

export function StatusLine({ kind, text }: { kind: StatusKind; text: string }) {
  return (
    <span className={`status status-${kind}`}>
      <StatusIcon name={ICONS[kind]} />
      {text}
    </span>
  )
}

// The words for a date that has passed or is coming: "Expired on 1 Oct 2026", "Runs out in 25
// days". A reminder you added yourself says "Due" where a document says "Runs out".
export function dueWords(
  due: string,
  today: string,
  custom = false,
): { kind: 'expired' | 'running'; text: string } {
  const away = daysBetween(today, due)
  if (away < 0) {
    return { kind: 'expired', text: `${custom ? 'Was due on' : 'Expired on'} ${formatDate(due)}` }
  }
  if (away === 0) return { kind: 'running', text: custom ? 'Due today' : 'Runs out today' }
  return {
    kind: 'running',
    text: `${custom ? 'Due' : 'Runs out'} in ${away} ${away === 1 ? 'day' : 'days'}`,
  }
}
