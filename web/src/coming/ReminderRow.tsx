// One reminder: its due date, its title (a link to the document), who it is about, what state it
// is in, and its actions as quiet text links. A row that was just acted on keeps its place and
// says what happened in the line under the title, with Undo, so nothing leaves the list unseen.
import { useEffect, useRef, useState, type MouseEvent } from 'react'

import type { ReminderOut } from '../api/types.ts'
import { navigate } from '../app/location.ts'
import { hrefFor } from '../app/route.ts'
import { formatDate } from '../common/format.ts'
import { addDays, addMonths, statusOf } from './dates.ts'
import { StatusIcon } from './Icon.tsx'

export type Kind = 'done' | 'snoozed' | 'removed'
export type Note = { id: number; kind: Kind; r: ReminderOut; text: string }

const SHOWN_MS = 10_000
const MAX_AHEAD_DAYS = 365 // the API's furthest snooze

export function ReminderRow({
  r,
  today,
  names,
  note,
  onAct,
  onUndo,
  onExpire,
}: {
  r: ReminderOut
  today: string
  names: string[]
  note: Note | undefined
  onAct: (kind: Kind, r: ReminderOut, until?: string) => void
  onUndo: (note: Note) => void
  onExpire: (note: Note) => void
}) {
  const [menu, setMenu] = useState<'closed' | 'list' | 'date'>('closed')
  const [until, setUntil] = useState('')
  const wrap = useRef<HTMLDivElement>(null)
  const opener = useRef<HTMLButtonElement>(null)
  const status = statusOf(r, today)
  const href = hrefFor({ name: 'doc', id: r.document_id, page: 0, lines: null })
  const primary: Kind = r.custom ? 'removed' : 'done'
  const verb = r.custom ? 'Remove' : 'Done'

  // The line goes after ten seconds, and then so does the row.
  useEffect(() => {
    if (note === undefined) return
    const timer = setTimeout(() => onExpire(note), SHOWN_MS)
    return () => clearTimeout(timer)
  }, [note, onExpire])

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
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
      return
    event.preventDefault()
    navigate(href)
  }

  function snooze(date: string): void {
    setMenu('closed')
    onAct('snoozed', r, date)
  }

  return (
    <li className="reminder" data-reminder-row={r.key}>
      <time className="reminder-date" dateTime={r.due}>
        {formatDate(r.due)}
      </time>
      <div className="reminder-main">
        <a className="reminder-title" href={href} onClick={open}>
          {r.title}
        </a>
        <p className="reminder-meta">
          <span className={status.past ? 'status status-past' : 'status'}>
            <StatusIcon name={status.past ? 'circle-x' : 'clock'} />
            {status.text}
          </span>
          {names.length > 0 && <span>{names.join(', ')}</span>}
        </p>
        <output className="reminder-note">
          {note !== undefined && (
            <>
              <span>{note.text}</span>
              <button type="button" className="link-button" onClick={() => onUndo(note)}>
                Undo
              </button>
            </>
          )}
        </output>
      </div>
      <div className="reminder-actions" ref={wrap}>
        {note === undefined && (
          <>
            <button
              type="button"
              className="link-button"
              aria-label={`${verb}: ${r.title}`}
              onClick={() => onAct(primary, r)}
            >
              {verb}
            </button>
            <span className="snooze">
              <button
                type="button"
                ref={opener}
                className="link-button"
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
                          value={until}
                          min={addDays(today, 1)}
                          max={addDays(today, MAX_AHEAD_DAYS)}
                          onChange={(event) => setUntil(event.target.value)}
                        />
                      </label>
                      <button
                        type="button"
                        className="link-button"
                        disabled={until === ''}
                        onClick={() => snooze(until)}
                      >
                        Snooze to this date
                      </button>
                    </>
                  )}
                </fieldset>
              )}
            </span>
            {r.calendar_link !== null && (
              <a
                className="link-button"
                href={r.calendar_link}
                target="_blank"
                rel="noopener noreferrer"
              >
                Add to calendar <span className="visually-hidden">(opens in a new tab)</span>
              </a>
            )}
          </>
        )}
      </div>
    </li>
  )
}
