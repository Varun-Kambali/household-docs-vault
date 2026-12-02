// The rows of a list, one line each in date order, under a count in plain words. Each row is a
// link that opens the file in the viewer, so Tab, Enter and "open in a new tab" all work. The
// date is the one the list is about (the expiry for an expiry list, the document date when no
// date is named), and a row with no such date says so.
import { useEffect, useLayoutEffect } from 'react'

import type { RowOut } from '../api/types.ts'
import { daysBetween, todayIso } from '../coming/dates.ts'
import { formatDate } from '../common/format.ts'
import { CARD_NOTE, isCard, typeLabel } from '../common/labels.ts'
import { NamedDot } from '../common/Person.tsx'
import type { PersonMark } from '../common/personColour.ts'
import { keyParts } from './rowText.ts'
import { openRow } from './openAt.ts'
import { orderRows } from './order.ts'
import { RemindMe } from './RemindMe.tsx'
import { useRemindMe } from './useRemindMe.ts'

// The API stops a list at this many rows (the default limit of Searcher.list in search/retrieve.py).
export const LIST_LIMIT = 500

const FIELDS = ['INPUT', 'SELECT', 'TEXTAREA']
const editable = (el: HTMLElement): boolean =>
  el.isContentEditable || el.closest('[contenteditable]:not([contenteditable="false"])') !== null
const MAX_AHEAD_DAYS = 365 // the API's furthest Remind me

// Remind me is offered for a date from tomorrow to a year ahead, the span the API accepts.
function canRemind(date: string | null, today: string): date is string {
  if (date === null) return false
  const away = daysBetween(today, date)
  return away >= 1 && away <= MAX_AHEAD_DAYS
}

export function ListResults({
  rows,
  role,
  people,
}: {
  rows: RowOut[]
  role: string | null
  people: ReadonlyMap<string, PersonMark>
}) {
  const ordered = orderRows(rows, role)
  const today = todayIso()
  const { states, busy, remind, undo, undoLatest, takeFocus } = useRemindMe()

  // Move the focus where the last click wanted it, once the rows have drawn. It runs after each
  // draw but touches the page only when a click left a wish, and takes the wish at once.
  useLayoutEffect(() => {
    const wish = takeFocus()
    if (wish === null) return
    const item = document.querySelector(`[data-doc="${CSS.escape(wish.doc)}"]`)
    const target =
      wish.to === 'undo'
        ? item?.querySelector<HTMLElement>('.remind-undo')
        : wish.to === 'remind'
          ? item?.querySelector<HTMLElement>('.remind-link')
          : item?.querySelector<HTMLElement>('.list-row')
    target?.focus()
  })

  useEffect(() => {
    function onKey(event: KeyboardEvent): void {
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'z') return
      const on = event.target instanceof HTMLElement ? event.target : null
      if (on !== null && (FIELDS.includes(on.tagName) || editable(on))) return
      if (undoLatest()) event.preventDefault()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [undoLatest])
  return (
    <>
      <p className="list-count">
        {rows.length >= LIST_LIMIT
          ? `Showing the first ${LIST_LIMIT} documents`
          : `${rows.length} ${rows.length === 1 ? 'document' : 'documents'}`}
      </p>
      <ul className="list-rows" aria-label="Documents">
        {ordered.map((row) => {
          const remindable = canRemind(row.date, today) || states.get(row.document_id)?.set != null
          const owners = row.people.map((id) => people.get(id)).filter((mark) => mark !== undefined)
          return (
            <li
              key={row.document_id}
              className={remindable ? 'list-item has-remind' : 'list-item'}
              data-doc={row.document_id}
            >
              <a className="list-row" href={openRow(row)}>
                <span className="list-date">
                  {row.date === null ? (
                    'No date'
                  ) : (
                    <time dateTime={row.date}>{formatDate(row.date)}</time>
                  )}
                </span>
                <span className="list-type">{typeLabel(row.doc_type)}</span>
                <span className="list-people">
                  {owners.map((owner) => (
                    <NamedDot key={owner.id} person={owner} />
                  ))}
                </span>
                <span className="list-fields">
                  {isCard(row.doc_type)
                    ? CARD_NOTE
                    : keyParts(row, { dropRowDate: true }).map((part) => (
                        <span
                          key={part.name}
                          className={part.identifier ? 'key-part identifier' : 'key-part'}
                        >
                          {part.text}
                        </span>
                      ))}
                </span>
                <span className="list-path" title={row.rel_path}>
                  {row.rel_path}
                </span>
              </a>
              {remindable && (
                <RemindMe
                  doc={row.document_id}
                  docType={row.doc_type}
                  due={row.date ?? ''}
                  state={states.get(row.document_id)}
                  busy={busy.has(row.document_id)}
                  onRemind={(doc, due) => void remind(doc, due)}
                  onUndo={(doc) => void undo(doc)}
                />
              )}
            </li>
          )
        })}
      </ul>
    </>
  )
}
