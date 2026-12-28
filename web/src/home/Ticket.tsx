// One thing that needs attention, rendered as a native <details> row in a sheet. Summary is one
// plain-text line (chevron, title, short need, people marks); opening reveals the small paper
// picture, full sentence and actions. Done and Snooze still swipe on the summary row for reminder
// tickets, and acted tickets leave an Undo line for four seconds.
import { useEffect, useId, useRef } from 'react'

import { Icon } from '../app/icons.tsx'
import { hrefFor } from '../app/route.ts'
import { Locked } from '../common/Locked.tsx'
import { Owners, Pins } from '../common/Person.tsx'
import type { PersonMark } from '../common/personColour.ts'
import type { TicketData } from './board.ts'
import type { MorphKind } from '../app/morph.ts'
import { go, goMorph } from './go.ts'
import { STATUS_ICON } from './statusIcon.ts'
import { SAY } from '../visits/words.ts'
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

const MAX_OWNERS = 4 // places for a person on a ticket's one line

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
  const locked = ticket.column === 'answer' && ticket.locked === true
  const inbox = hrefFor({ name: 'inbox' })
  const question = ticket.itemId === null ? inbox : hrefFor({ name: 'inbox', item: ticket.itemId })
  const paperHref =
    ticket.documentId === null
      ? null
      : hrefFor({ name: 'doc', id: ticket.documentId, page: 0, lines: null })
  const asksWho = ticket.column === 'answer' && ticket.maybe
  const who = owners[0]?.short ?? 'this person'
  // A button leaves the way its swipe does: Done to the right, Snooze and Not needed to the left.
  const act = (kind: Act, swiped = false): void =>
    onAct(ticket, kind, who, FLING_SIDE[kind], swiped)

  // Only a ticket with a reminder swipes, on its summary row. Right is Done, left is Snooze; an
  // expired paper offers Snooze only, so its swipe is left only and the keyboard has all of it.
  const remind = ticket.reminderKey !== null && ticket.notYours === undefined
  const canRight = remind && ticket.column === 'due'
  const canLeft = remind
  const card = useRef<HTMLDetailsElement>(null)
  const summaryRef = useRef<HTMLElement>(null)
  useSwipe(summaryRef, {
    target: card,
    enabled: (canLeft || canRight) && !busy && line === undefined,
    onRight: canRight ? () => act('done', true) : undefined,
    onLeft: canLeft ? () => act('snooze', true) : undefined,
  })

  // The keyboard follows the ticket: to Undo while its line shows, back to its first button (if
  // open) or its summary (if closed) after.
  const undo = useRef<HTMLButtonElement>(null)
  const shown = line !== undefined
  // The flung ticket has landed when its transform stops. Where it has no transition (reduced
  // motion turns them off), no end event will come, so it has landed at once.
  useEffect(() => {
    const el = card.current
    if (flung === undefined || el === null) return
    if (!(Number.parseFloat(getComputedStyle(el).transitionDuration) > 0)) onLanded(ticket.key)
    // Runs when a fling starts; the callback and key do not change what it checks.
    // oxlint-disable-next-line react/exhaustive-deps, react/exhaustive-effect-dependencies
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
    } else if (had.current) {
      const target = card.current?.open
        ? card.current.querySelector<HTMLElement>('.act a, .act button')
        : summaryRef.current
      ;(target ?? summaryRef.current)?.focus()
    }
    had.current = shown
  }, [shown])

  const thumb =
    ticket.column === 'missing' ? (
      <span className="gap" aria-hidden="true">
        <Pins people={owners} />
        <Icon name="id" />
      </span>
    ) : (
      <div className="page" aria-hidden="true">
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
    )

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
          <details
            className="tk"
            ref={card}
            hidden={shown}
            data-fling={flung}
            onTransitionEnd={(event) => {
              if (event.target === card.current && event.propertyName === 'transform' && flung)
                onLanded(ticket.key)
            }}
          >
            <summary className="tk-sum" ref={summaryRef}>
              <span className="tk-chev" aria-hidden="true">
                <Icon name="chev" />
              </span>
              <span className="tk-title">{ticket.title}</span>
              {ticket.need !== null && (
                <span className="tk-need" data-status={look}>
                  {ticket.need}
                </span>
              )}
              {owners.length > 0 && (
                <span className="tk-owners">
                  <Owners people={owners} max={MAX_OWNERS} maybe={ticket.maybe} />
                </span>
              )}
            </summary>
            <div className="tk-body">
              {paperHref === null ? (
                <div className="pv tk-thumb" aria-hidden="true">
                  {thumb}
                </div>
              ) : (
                <a
                  className="pv tk-thumb"
                  href={paperHref}
                  aria-label={`Open: ${ticket.title}`}
                  onClick={goMorph(paperHref, 'paper')}
                >
                  {thumb}
                </a>
              )}
              <div className="tk-content">
                {ticket.column === 'answer' && (
                  <>
                    <p className="tk-full">{ticket.full}</p>
                    {asksWho && owners.length > 0 && (
                      <p className="tk-names">
                        Names on it: {owners.map((o) => o.short).join(', ')}
                      </p>
                    )}
                  </>
                )}
                {(ticket.column === 'due' || ticket.column === 'expired') &&
                  ticket.open !== true && (
                    <p className="tk-status">
                      <span className="tag" data-status={look}>
                        <Icon name={STATUS_ICON[look]} />
                        <span>{ticket.full}</span>
                      </span>
                    </p>
                  )}
                {ticket.column === 'missing' && (
                  <p className="tk-status">
                    <span className="tag" data-status="missing">
                      <Icon name={STATUS_ICON[look]} />
                      <span>{ticket.status}</span>
                    </span>
                    {ticket.detail !== null && <span className="detail">{ticket.detail}</span>}
                  </p>
                )}
                {ticket.open === true && <p className="tk-full">{ticket.full}</p>}
                {ticket.notYours !== undefined && ticket.column !== 'missing' && (
                  <Locked why={ticket.notYours} />
                )}
                {ticket.open !== true && (ticket.column !== 'due' || remind) && (
                  <div className="act">
                    {ticket.visit !== undefined && (
                      <Link
                        href={hrefFor({ name: 'visit', id: ticket.visit })}
                        primary
                        label={
                          ticket.notYours !== undefined
                            ? 'See it'
                            : ticket.unheard
                              ? SAY.openVisit
                              : SAY.checkVisit
                        }
                      />
                    )}
                    {ticket.column === 'answer' && ticket.visit === undefined && (
                      <Link
                        href={question}
                        primary
                        label={
                          ticket.notYours !== undefined ? 'See it' : locked ? 'Unlock' : 'Answer'
                        }
                      />
                    )}
                    {ticket.column === 'due' && remind && (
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
                        <Link
                          href={inbox}
                          primary
                          label="Replace"
                          name={`Replace: ${ticket.title}`}
                        />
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
                        <Link
                          href={inbox}
                          primary
                          label="Add it"
                          name={`Add it: ${ticket.title}`}
                        />
                        {ticket.notYours === undefined && (
                          <Do
                            primary={false}
                            label="Not needed"
                            name={`Not needed: ${ticket.title}`}
                            busy={busy}
                            onClick={() => act('unneeded')}
                          />
                        )}
                      </>
                    )}
                  </div>
                )}
                {/* Adding a missing paper is open to everyone: only the list is someone's. */}
                {ticket.notYours !== undefined && ticket.column === 'missing' && (
                  <Locked why={ticket.notYours} />
                )}
              </div>
            </div>
          </details>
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
