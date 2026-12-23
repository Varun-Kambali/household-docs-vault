// The phone's actions for one reminder, in the page's one bottom sheet: Done (or Remove) as the one
// filled button, the Snooze choices shown directly, and Add to calendar. The page holds a single
// sheet however many reminders it lists, so `r` says which reminder it is open for (null: closed).
// A choice closes the sheet and then makes the same call as the Mac button; a reminder whose call
// is still on its way keeps the sheet open and does nothing.
import { useId, useState } from 'react'

import type { ReminderOut } from '../api/types.ts'
import { formatDate } from '../common/format.ts'
import { Locked } from '../common/Locked.tsx'
import { Sheet } from '../common/Sheet.tsx'
import { addDays, addMonths } from './dates.ts'
import type { Kind } from './ReminderRow.tsx'

const MAX_AHEAD_DAYS = 365 // the API's furthest snooze

export function ReminderSheet({
  r,
  today,
  busy,
  onAct,
  onClose,
  opener,
}: {
  r: ReminderOut | null
  today: string
  busy: boolean
  onAct: (kind: Kind, r: ReminderOut, until?: string) => void
  onClose: () => void
  opener?: () => HTMLElement | null
}) {
  return (
    <Sheet open={r !== null} title={r?.title ?? ''} onClose={onClose} opener={opener}>
      {r !== null && <Body r={r} today={today} busy={busy} onAct={onAct} onClose={onClose} />}
    </Sheet>
  )
}

// Mounted only while the sheet is open, so a typed date is gone when it closes.
function Body({
  r,
  today,
  busy,
  onAct,
  onClose,
}: {
  r: ReminderOut
  today: string
  busy: boolean
  onAct: (kind: Kind, r: ReminderOut, until?: string) => void
  onClose: () => void
}) {
  const [until, setUntil] = useState('')
  const hintId = useId()
  const rangeId = useId()
  const tomorrow = addDays(today, 1)
  const furthest = addDays(today, MAX_AHEAD_DAYS)
  const dateOk = until >= tomorrow && until <= furthest
  const primary: Kind = r.custom ? 'removed' : 'done'

  function choose(kind: Kind, date?: string): void {
    if (busy) return
    onClose()
    if (date === undefined) onAct(kind, r)
    else onAct(kind, r, date)
  }

  const calendar = r.calendar_link !== null && (
    <a
      className="b s"
      href={r.calendar_link}
      target="_blank"
      rel="noopener noreferrer"
      onClick={onClose}
    >
      Add to calendar <span className="visually-hidden">(opens in a new tab)</span>
    </a>
  )
  if (r.locked != null)
    return (
      <div className="reminder-sheet">
        <Locked why={r.locked} />
        {calendar}
      </div>
    )

  return (
    <div className="reminder-sheet">
      <button
        type="button"
        className="b p"
        data-autofocus
        aria-disabled={busy || undefined}
        onClick={() => choose(primary)}
      >
        {r.custom ? 'Remove' : 'Done'}
      </button>
      <fieldset className="reminder-snooze">
        <legend>Snooze for</legend>
        <button
          type="button"
          className="b s"
          aria-disabled={busy || undefined}
          onClick={() => choose('snoozed', addDays(today, 7))}
        >
          1 week
        </button>
        <button
          type="button"
          className="b s"
          aria-disabled={busy || undefined}
          onClick={() => choose('snoozed', addMonths(today, 1))}
        >
          1 month
        </button>
        <label>
          Snooze until
          <input
            type="date"
            aria-describedby={`${hintId} ${rangeId}`}
            value={until}
            min={tomorrow}
            max={furthest}
            onChange={(event) => setUntil(event.target.value)}
          />
        </label>
        <p className="snooze-hint" id={hintId}>
          Tomorrow to {formatDate(furthest)}
        </p>
        <p className="snooze-hint snooze-range" id={rangeId}>
          {until !== '' && !dateOk ? 'Choose a date in that range.' : ''}
        </p>
        <button
          type="button"
          className="b s"
          disabled={!dateOk}
          aria-disabled={busy || undefined}
          onClick={() => choose('snoozed', until)}
        >
          Snooze to this date
        </button>
      </fieldset>
      {calendar}
    </div>
  )
}
