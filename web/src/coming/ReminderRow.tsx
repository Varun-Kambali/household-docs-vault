// One reminder, as a row in its group's sheet: the title (a link to the document) with the date at
// the end of the line, then what state it is in as a tag and who it is about. On the Mac its
// actions are secondary buttons at the row's end; on a phone one button opens them in a sheet, with
// Done as the one filled button. What happened after an action is said by the page, in the one
// line under the count, so a row has nothing to show after it leaves.
import { useEffect, useId, useRef, useState, type MouseEvent } from 'react'

import type { ReminderOut } from '../api/types.ts'
import { navigate } from '../app/location.ts'
import { hrefFor } from '../app/route.ts'
import { formatDate } from '../common/format.ts'
import { Owners } from '../common/Person.tsx'
import type { PersonMark } from '../common/personColour.ts'
import { Sheet } from '../common/Sheet.tsx'
import { StatusIcon } from '../common/StatusIcon.tsx'
import { usePhone } from '../common/usePhone.ts'
import { Icon } from '../app/icons.tsx'
import { addDays, addMonths, statusOf } from './dates.ts'

export type Kind = 'done' | 'snoozed' | 'removed'
export type Note = { id: number; kind: Kind; r: ReminderOut; text: string }

const MAX_AHEAD_DAYS = 365 // the API's furthest snooze

export function ReminderRow({
  r,
  today,
  owners,
  busy,
  onAct,
}: {
  r: ReminderOut
  today: string
  owners: PersonMark[]
  busy: boolean
  onAct: (kind: Kind, r: ReminderOut, until?: string) => void
}) {
  const [menu, setMenu] = useState<'closed' | 'list' | 'date'>('closed')
  const [until, setUntil] = useState('')
  const phone = usePhone()
  const [sheet, setSheet] = useState(false)
  const hintId = useId()
  const rangeId = useId()
  const wrap = useRef<HTMLDivElement>(null)
  const opener = useRef<HTMLButtonElement>(null)
  const status = statusOf(r, today)
  const kind = status.past ? 'expired' : 'running'
  const href = hrefFor({ name: 'doc', id: r.document_id, page: 0, lines: null })
  const primary: Kind = r.custom ? 'removed' : 'done'
  const verb = r.custom ? 'Remove' : 'Done'

  const tomorrow = addDays(today, 1)
  const furthest = addDays(today, MAX_AHEAD_DAYS)
  const dateOk = until >= tomorrow && until <= furthest

  // The menu opens onto its first choice, and a click anywhere else closes it.
  useEffect(() => {
    if (menu === 'closed') return
    function away(event: PointerEvent): void {
      if (event.target instanceof Node && !wrap.current?.contains(event.target)) setMenu('closed')
    }
    document.addEventListener('pointerdown', away)
    return () => document.removeEventListener('pointerdown', away)
  }, [menu])
  useEffect(() => {
    if (menu === 'closed') return
    function onEscape(event: globalThis.KeyboardEvent): void {
      if (event.key !== 'Escape') return
      event.preventDefault()
      setMenu('closed')
      opener.current?.focus()
    }
    document.addEventListener('keydown', onEscape)
    return () => document.removeEventListener('keydown', onEscape)
  }, [menu])
  useEffect(() => {
    if (menu === 'list') wrap.current?.querySelector<HTMLElement>('.snooze-menu button')?.focus()
    if (menu === 'date') wrap.current?.querySelector<HTMLElement>('.snooze-menu input')?.focus()
  }, [menu])

  function open(event: MouseEvent<HTMLAnchorElement>): void {
    if (busy) {
      event.preventDefault()
      return
    }
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
      return
    event.preventDefault()
    navigate(href)
  }

  function snooze(date: string): void {
    setMenu('closed')
    if (!busy) onAct('snoozed', r, date)
  }

  const calendar =
    r.calendar_link !== null ? (
      <a
        className="b s"
        href={r.calendar_link}
        aria-disabled={busy || undefined}
        onClick={(event) => {
          if (busy) event.preventDefault()
        }}
        target="_blank"
        rel="noopener noreferrer"
      >
        Add to calendar <span className="visually-hidden">(opens in a new tab)</span>
      </a>
    ) : null

  // What a choice in the phone sheet does: close the sheet, then the same call as the Mac button.
  function inSheet(kindOf: Kind, date?: string): void {
    setSheet(false)
    if (busy) return
    if (date === undefined) onAct(kindOf, r)
    else onAct(kindOf, r, date)
  }

  return (
    <li className="reminder" data-reminder-row={r.key} data-status={kind}>
      <div className="reminder-main">
        <div className="reminder-line">
          <a
            className="reminder-title"
            href={href}
            aria-disabled={busy || undefined}
            onClick={open}
          >
            {r.title}
          </a>
          <time className="reminder-date" dateTime={r.due}>
            {formatDate(r.due)}
          </time>
        </div>
        <p className="reminder-meta">
          <span className="tag" data-status={kind === 'expired' ? 'expired' : 'due'}>
            <StatusIcon name={kind === 'expired' ? 'circle-x' : 'clock'} />
            {status.text}
          </span>
          {owners.length > 0 && (
            <span>
              <Owners people={owners} />
            </span>
          )}
          {r.custom && <span>Added by you</span>}
        </p>
      </div>
      {phone ? (
        <>
          <button
            type="button"
            className="reminder-more"
            aria-label={`Actions: ${r.title}`}
            aria-haspopup="dialog"
            onClick={() => setSheet(true)}
          >
            <Icon name="more" />
          </button>
          <Sheet open={sheet} title={r.title} onClose={() => setSheet(false)}>
            <div className="reminder-sheet">
              <button
                type="button"
                className="b p"
                data-autofocus
                aria-disabled={busy || undefined}
                onClick={() => inSheet(primary)}
              >
                {verb}
              </button>
              <fieldset className="reminder-snooze">
                <legend>Snooze for</legend>
                <button
                  type="button"
                  className="b s"
                  onClick={() => inSheet('snoozed', addDays(today, 7))}
                >
                  1 week
                </button>
                <button
                  type="button"
                  className="b s"
                  onClick={() => inSheet('snoozed', addMonths(today, 1))}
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
                  onClick={() => inSheet('snoozed', until)}
                >
                  Snooze to this date
                </button>
              </fieldset>
              {calendar !== null && (
                <a
                  className="b s"
                  href={r.calendar_link ?? undefined}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => setSheet(false)}
                >
                  Add to calendar <span className="visually-hidden">(opens in a new tab)</span>
                </a>
              )}
            </div>
          </Sheet>
        </>
      ) : (
        <div className="reminder-actions" ref={wrap}>
          <button
            type="button"
            className="b s"
            aria-label={`${verb}: ${r.title}`}
            aria-disabled={busy || undefined}
            onClick={() => {
              if (!busy) onAct(primary, r)
            }}
          >
            {verb}
          </button>
          <span className="snooze">
            <button
              type="button"
              ref={opener}
              className="b s"
              aria-label={`Snooze: ${r.title}`}
              aria-expanded={menu !== 'closed'}
              onClick={() => setMenu(menu === 'closed' ? 'list' : 'closed')}
            >
              Snooze
            </button>
            {menu !== 'closed' && (
              <fieldset className="snooze-menu">
                <legend className="visually-hidden">Snooze for</legend>
                <button
                  type="button"
                  className="link-button"
                  onClick={() => snooze(addDays(today, 7))}
                >
                  1 week
                </button>
                <button
                  type="button"
                  className="link-button"
                  onClick={() => snooze(addMonths(today, 1))}
                >
                  1 month
                </button>
                {menu === 'list' ? (
                  <button type="button" className="link-button" onClick={() => setMenu('date')}>
                    Choose a date
                  </button>
                ) : (
                  <>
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
                      className="link-button"
                      disabled={!dateOk}
                      onClick={() => snooze(until)}
                    >
                      Snooze to this date
                    </button>
                  </>
                )}
              </fieldset>
            )}
          </span>
          {calendar}
        </div>
      )}
    </li>
  )
}
