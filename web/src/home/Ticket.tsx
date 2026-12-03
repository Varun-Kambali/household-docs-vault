// One thing that needs attention, drawn as a paper with its owners pinned on it. Its two actions
// are links to where the work is done and can be undone: the Inbox, Coming up, a person's page.
// The swipe, the stamp and Undo that do it in place come with the next task. Every state has
// words as well as colour: the status line carries an icon and a sentence.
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

function Action({
  href,
  primary,
  label,
  name,
}: {
  href: string
  primary: boolean
  label: string
  name?: string
}) {
  return (
    <a className={primary ? 'b p' : 'b s'} href={href} aria-label={name} onClick={go(href)}>
      {label}
    </a>
  )
}

export function Ticket({
  ticket,
  owners,
  dim,
}: {
  ticket: TicketData
  owners: PersonMark[]
  dim: boolean
}) {
  const locked = ticket.column === 'answer' && ticket.title === LOCKED_TITLE
  const inbox = hrefFor({ name: 'inbox' })
  const coming = hrefFor({ name: 'coming' })
  const document =
    ticket.documentId === null
      ? null
      : hrefFor({ name: 'doc', id: ticket.documentId, page: 0, lines: null })
  const person =
    ticket.checklist === null ? null : hrefFor({ name: 'person', id: ticket.checklist.personId })
  const asksWho = ticket.column === 'answer' && ticket.maybe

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
          {(owners.length > 0 || ticket.detail !== null) && (
            <p className="meta">
              {asksWho && <span>Names on it:</span>}
              <Owners people={owners} maybe={ticket.maybe} />
              {ticket.detail !== null && (
                <span>
                  {owners.length > 0 ? '· ' : ''}
                  {ticket.detail}
                </span>
              )}
            </p>
          )}
          <p className="stt">
            <Icon name={STATUS_ICON[ticket.column]} />
            {ticket.status}
          </p>
          <div className="act">
            {ticket.column === 'answer' && (
              <Action href={inbox} primary label={locked ? 'Unlock' : 'Answer'} />
            )}
            {ticket.column === 'due' && (
              <>
                <Action href={coming} primary label="Done" name={`Done: ${ticket.title}`} />
                <Action
                  href={coming}
                  primary={false}
                  label="Snooze"
                  name={`Snooze: ${ticket.title}`}
                />
              </>
            )}
            {ticket.column === 'expired' && (
              <>
                <Action href={inbox} primary label="Replace" name={`Replace: ${ticket.title}`} />
                {ticket.reminderKey !== null && (
                  <Action
                    href={coming}
                    primary={false}
                    label="Snooze"
                    name={`Snooze: ${ticket.title}`}
                  />
                )}
              </>
            )}
            {ticket.column === 'missing' && person !== null && (
              <>
                <Action href={inbox} primary label="Add it" name={`Add it: ${ticket.title}`} />
                <Action
                  href={person}
                  primary={false}
                  label="Not needed"
                  name={`Not needed: ${ticket.title}`}
                />
              </>
            )}
          </div>
        </div>
      </div>
    </li>
  )
}
