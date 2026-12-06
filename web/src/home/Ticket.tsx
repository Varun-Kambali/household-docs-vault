// One thing that needs attention, drawn as a paper with its owners pinned on it. Answer, Replace
// and Add it are links to where that work is done. Done, Snooze and Not needed happen in place:
// by button, or by swiping the ticket (right is Done, left is Snooze, where it has a reminder).
// An acted ticket leaves a line behind with a stamp and Undo for four seconds. Every state has
// words as well as colour: the status line carries an icon and a sentence.
import { useEffect, useId, useRef } from 'react'

import { Icon } from '../app/icons.tsx'
import { hrefFor } from '../app/route.ts'
import { Owners, Pins } from '../common/Person.tsx'
import type { PersonMark } from '../common/personColour.ts'
import { LOCKED_TITLE, type TicketData } from './board.ts'
import type { MorphKind } from '../app/morph.ts'
import { go, goMorph } from './go.ts'
import { STATUS_ICON } from './statusIcon.ts'
import type { Act, Line, Side } from './useTicketActions.ts'
import { useSwipe } from './useSwipe.ts'

function Link({
  href,
  label,
  name,
  primary,
  morph,
}: {
  href: string
  label: string
  name?: string
  primary: boolean
  morph?: MorphKind
}) {
  return (
    <a
      className={primary ? 'b p' : 'b s'}
      href={href}
      aria-label={name}
      onClick={morph === undefined ? go(href) : goMorph(href, morph)}
    >
      {label}
    </a>
  )
}

// A button that works in place. While its ticket is on its way, it stays and says it is busy.
function Do({
  label,
  name,
  primary,
  busy,
  onClick,
}: {
  label: string
  name: string
  primary: boolean
  busy: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      className={primary ? 'b p' : 'b s'}
      aria-label={name}
      aria-disabled={busy || undefined}
      onClick={() => {
        if (!busy) onClick()
      }}
    >
      {label}
    </button>
  )
}

const FLING_SIDE: Record<Act, Side> = { done: 'right', snooze: 'left', unneeded: 'left' }

export function Ticket({
  ticket,
  owners,
  dim,
  line,
  busy,
  problem,
  flung,
  onAct,
  onLanded,
  onUndo,
}: {
  ticket: TicketData
  owners: PersonMark[]
  dim: boolean
  line: Line | undefined // what the ticket left behind once it was acted on
  busy: boolean // an action or an Undo is on its way
  problem: string | undefined // what went wrong with the last one
  flung: Side | undefined // a swipe or a button press is on its way
  onAct: (ticket: TicketData, kind: Act, who: string, side: Side, swiped: boolean) => void
  onLanded: (key: string) => void // the card has finished flying
  onUndo: (ticket: TicketData) => void
}) {
  // A paper to open (no nominee found) is not a reminder: it has no Due colour or clock.
  const look = ticket.open === true ? 'open' : ticket.column
  const locked = ticket.column === 'answer' && ticket.title === LOCKED_TITLE
  const inbox = hrefFor({ name: 'inbox' })
  const paperHref =
    ticket.documentId === null
      ? null
      : hrefFor({ name: 'doc', id: ticket.documentId, page: 0, lines: null })
  const asksWho = ticket.column === 'answer' && ticket.maybe
  const who = owners[0]?.short ?? 'this person'
  // A button leaves the way its swipe does: Done to the right, Snooze and Not needed to the left.
  const act = (kind: Act, swiped = false): void =>
    onAct(ticket, kind, who, FLING_SIDE[kind], swiped)

  // Only a ticket with a reminder swipes. Right is Done, left is Snooze; an expired paper offers
  // Snooze only, so its swipe is left only and the keyboard has everything the swipe has.
  const remind = ticket.reminderKey !== null
  const canRight = remind && ticket.column === 'due'
  const canLeft = remind
  const card = useRef<HTMLDivElement>(null)
  useSwipe(card, {
    enabled: (canLeft || canRight) && !busy && line === undefined,
    onRight: canRight ? () => act('done', true) : undefined,
    onLeft: canLeft ? () => act('snooze', true) : undefined,
  })

  // The keyboard follows the ticket: to Undo while its line shows, back to its first button after.
  const undo = useRef<HTMLButtonElement>(null)
  const shown = line !== undefined
  // The flung card has landed when its transform stops. Where the card has no transition (reduced
  // motion turns them off), no end event will come, so it has landed at once.
  useEffect(() => {
    const el = card.current
    if (flung === undefined || el === null) return
    if (!(Number.parseFloat(getComputedStyle(el).transitionDuration) > 0)) onLanded(ticket.key)
    // Runs when a fling starts; the callback and key do not change what it checks.
    // oxlint-disable-next-line react-hooks/exhaustive-deps, react/exhaustive-effect-dependencies
  }, [flung])
  const had = useRef(false)
  const slot = useRef<HTMLLIElement>(null)
  const said = useId()
  useEffect(() => {
    if (shown) {
      // Only when the keyboard is still on this ticket (or nowhere): an answer that arrives late
      // must not pull it away from what the person is doing now.
      const on = document.activeElement
      if (on === null || on === document.body || slot.current?.contains(on) === true)
        undo.current?.focus()
    } else if (had.current) card.current?.querySelector<HTMLElement>('.act a, .act button')?.focus()
    had.current = shown
  }, [shown])

  return (
    <li
      ref={slot}
      className={`slot tk-${look}`}
      data-ticket={ticket.key}
      data-dim={dim || undefined}
      data-closing={line?.closing || undefined}
    >
      <div className="slot-in">
        <div className="stage">
          {(canLeft || canRight) && (
            <div className="under" aria-hidden="true">
              <span className="under-right">{canRight ? 'Done' : ''}</span>
              <span className="under-left">Snooze</span>
            </div>
          )}
          <div
            className="tk"
            ref={card}
            hidden={shown}
            data-fling={flung}
            onTransitionEnd={(event) => {
              if (event.target === card.current && event.propertyName === 'transform' && flung)
                onLanded(ticket.key)
            }}
          >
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
                {paperHref === null ? (
                  ticket.title
                ) : (
                  <a href={paperHref} onClick={goMorph(paperHref, 'paper')}>
                    {ticket.title}
                  </a>
                )}
              </p>
              {(owners.length > 0 || ticket.detail !== null) && (
                <p className="meta">
                  {asksWho && <span>Names on it:</span>}
                  <Owners people={owners} maybe={ticket.maybe} />
                  {ticket.detail !== null && (
                    <span className="detail">
                      {owners.length > 0 ? '· ' : ''}
                      {ticket.detail}
                    </span>
                  )}
                </p>
              )}
              <p className="stt">
                <Icon name={STATUS_ICON[look]} />
                {ticket.status}
              </p>
              <div className="act">
                {ticket.column === 'answer' && (
                  <Link href={inbox} primary label={locked ? 'Unlock' : 'Answer'} />
                )}
                {ticket.column === 'due' && ticket.open === true && paperHref !== null && (
                  <Link
                    href={paperHref}
                    primary={false}
                    label="Open"
                    morph="paper"
                    name={`Open: ${ticket.title}`}
                  />
                )}
                {ticket.column === 'due' && ticket.open !== true && (
                  <>
                    <Do
                      primary
                      label="Done"
                      name={`Done: ${ticket.title}`}
                      busy={busy}
                      onClick={() => act('done')}
                    />
                    <Do
                      primary={false}
                      label="Snooze"
                      name={`Snooze: ${ticket.title}`}
                      busy={busy}
                      onClick={() => act('snooze')}
                    />
                  </>
                )}
                {ticket.column === 'expired' && (
                  <>
                    <Link href={inbox} primary label="Replace" name={`Replace: ${ticket.title}`} />
                    {remind && (
                      <Do
                        primary={false}
                        label="Snooze"
                        name={`Snooze: ${ticket.title}`}
                        busy={busy}
                        onClick={() => act('snooze')}
                      />
                    )}
                  </>
                )}
                {ticket.column === 'missing' && ticket.checklist !== null && (
                  <>
                    <Link href={inbox} primary label="Add it" name={`Add it: ${ticket.title}`} />
                    <Do
                      primary={false}
                      label="Not needed"
                      name={`Not needed: ${ticket.title}`}
                      busy={busy}
                      onClick={() => act('unneeded')}
                    />
                  </>
                )}
              </div>
            </div>
          </div>
          {line !== undefined && (
            <div className="left" data-kind={line.kind}>
              <div className="txt">
                <p className="what">
                  {line.kind === 'done' ? <s>{ticket.title}</s> : ticket.title}
                </p>
                <output id={said}>{line.text}</output>
                <button
                  ref={undo}
                  type="button"
                  className="u"
                  aria-label={`Undo: ${ticket.title}`}
                  aria-describedby={said}
                  aria-disabled={busy || undefined}
                  onClick={() => {
                    if (!busy) onUndo(ticket)
                  }}
                >
                  Undo
                </button>
              </div>
              {line.stamp !== null && (
                <span className="stamp" aria-hidden="true">
                  {line.stamp.word}
                  <small>{line.stamp.date}</small>
                </span>
              )}
            </div>
          )}
        </div>
        {problem !== undefined && (
          <p className="tk-problem" role="alert">
            {problem}
          </p>
        )}
      </div>
    </li>
  )
}
