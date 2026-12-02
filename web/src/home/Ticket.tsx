// One thing that needs attention, drawn as a paper with its owners pinned on it. Buttons only for
// now: the swipe, the stamp and Undo come with the next task. Every state has words as well as
// colour: the status line carries an icon and a sentence.
import type { MouseEvent } from 'react'

import { Icon, type IconName } from '../app/icons.tsx'
import { navigate } from '../app/location.ts'
import { hrefFor } from '../app/route.ts'
import { Owners, Pins } from '../common/Person.tsx'
import type { PersonMark } from '../common/personColour.ts'
import { type Column, LOCKED_TITLE, type TicketData } from './board.ts'

const STATUS_ICON: Record<Column, IconName> = {
  answer: 'help',
  due: 'clock',
  expired: 'x',
  missing: 'dash',
}

// A link that moves inside the page; a click with a modifier is left to the browser.
function go(href: string) {
  return (event: MouseEvent<HTMLAnchorElement>): void => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
      return
    event.preventDefault()
    navigate(href)
  }
}

export function Ticket({
  ticket,
  owners,
  dim,
  busy,
  onDone,
  onSnooze,
}: {
  ticket: TicketData
  owners: PersonMark[]
  dim: boolean
  busy: boolean
  onDone: (ticket: TicketData) => void
  onSnooze: (ticket: TicketData) => void
}) {
  const locked = ticket.column === 'answer' && ticket.title === LOCKED_TITLE
  const inbox = hrefFor({ name: 'inbox' })
  const document =
    ticket.documentId === null
      ? null
      : hrefFor({ name: 'doc', id: ticket.documentId, page: 0, lines: null })
  const act = ticket.reminderKey !== null

  return (
    <li className={`slot tk-${ticket.column}`} data-dim={dim || undefined}>
      <div className="tk">
        {ticket.column === 'missing' ? (
          <div className="pv miss" aria-hidden="true">
            <span className="gap">
              <Pins people={owners} />
              <Icon name="id" />
            </span>
          </div>
        ) : (
          <div className="pv" aria-hidden="true">
            <div className="page">
              <Pins people={owners} maybe={ticket.maybe} />
              {locked ? (
                <span className="page-lock">
                  <Icon name="lock" />
                </span>
              ) : (
                <>
                  <i className="h" />
                  <i />
                  <i className="s" />
                  <i />
                </>
              )}
            </div>
          </div>
        )}
        <div className="in">
          <p className="ti">
            {document === null ? (
              ticket.title
            ) : (
              <a href={document} onClick={go(document)}>
                {ticket.title}
              </a>
            )}
          </p>
          {owners.length > 0 && (
            <p className="meta">
              <Owners people={owners} maybe={ticket.maybe} />
            </p>
          )}
          <p className="stt">
            <Icon name={STATUS_ICON[ticket.column]} />
            {ticket.status}
          </p>
          <div className="act">
            {ticket.column === 'answer' && (
              <a className="b p" href={inbox} onClick={go(inbox)}>
                {locked ? 'Unlock' : 'Answer'}
              </a>
            )}
            {ticket.column === 'missing' && (
              <a className="b p" href={inbox} onClick={go(inbox)}>
                Add it
              </a>
            )}
            {act && (
              <>
                <button
                  type="button"
                  className="b p"
                  aria-label={`Done: ${ticket.title}`}
                  aria-disabled={busy || undefined}
                  onClick={() => {
                    if (!busy) onDone(ticket)
                  }}
                >
                  Done
                </button>
                <button
                  type="button"
                  className="b s"
                  aria-label={`Snooze: ${ticket.title}`}
                  aria-disabled={busy || undefined}
                  onClick={() => {
                    if (!busy) onSnooze(ticket)
                  }}
                >
                  Snooze
                </button>
              </>
            )}
            {ticket.column === 'expired' && !act && document !== null && (
              <a className="b p" href={document} onClick={go(document)}>
                Open
              </a>
            )}
          </div>
        </div>
      </div>
    </li>
  )
}
