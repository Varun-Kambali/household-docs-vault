// Home: the day, how much needs Varun, the four columns of what does, and what was filed lately.
// Pointing at a person in the sidebar fades everything that is not theirs (`spot`, passed down by
// the app); clicking a face keeps only theirs until it is cleared. Nothing here is a search box:
// the toolbar's box opens the palette.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'

import { NamedDot } from '../common/Person.tsx'
import { type PersonMark, usePersonMarks } from '../common/personColour.ts'
import { type Column, COLUMNS, type Counts, type TicketData } from './board.ts'
import { Faces } from './Faces.tsx'
import { RecentCard } from './RecentCard.tsx'
import { Summary } from './Summary.tsx'
import { Ticket } from './Ticket.tsx'
import { useBoard } from './useBoard.ts'
import { useRecent } from './useRecent.ts'
import { useTicketActions } from './useTicketActions.ts'

const FLASH_MS = 700

function dayWords(now: Date): { day: string; date: string } {
  return {
    day: now.toLocaleDateString('en-GB', { weekday: 'long' }),
    date: now.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }),
  }
}

// The first control of the next ticket in the column; with none, the column's heading. It is only
// moved when the keyboard was on the ticket whose line is closing.
function moveOnFrom(key: string): void {
  const slot = [...document.querySelectorAll<HTMLElement>('.home [data-ticket]')].find(
    (el) => el.dataset.ticket === key,
  )
  if (slot === undefined || !slot.contains(document.activeElement)) return
  let next = slot.nextElementSibling
  while (next !== null && next.querySelector('.left') !== null) next = next.nextElementSibling
  const target =
    next?.querySelector<HTMLElement>('.act a, .act button') ??
    next?.querySelector<HTMLElement>('.ti a')
  const heading = slot.closest('section')?.querySelector<HTMLElement>('h3')
  ;(target ?? heading)?.focus()
}

// The tickets below a slot that is about to leave, and how far they will move up. Once the slot is
// gone they start where they were and slide to their place, so the space closes by transform
// alone. With reduced motion they just move.
type Below = { moving: HTMLElement[]; by: number }

function measureBelow(key: string): Below | null {
  const slot = [...document.querySelectorAll<HTMLElement>('.home [data-ticket]')].find(
    (el) => el.dataset.ticket === key,
  )
  const next = slot?.nextElementSibling
  if (slot === undefined || !(next instanceof HTMLElement)) return null
  const moving: HTMLElement[] = []
  for (let el: Element | null = next; el instanceof HTMLElement; el = el.nextElementSibling)
    moving.push(el)
  return { moving, by: next.getBoundingClientRect().top - slot.getBoundingClientRect().top }
}

function slideUp({ moving, by }: Below): void {
  const calm =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  if (calm || by === 0) return
  for (const el of moving) {
    el.style.transition = 'none'
    el.style.transform = `translateY(${by}px)`
  }
  void document.body.offsetHeight // the start is drawn before the slide
  for (const el of moving) {
    el.style.transition = 'transform var(--dur-short) var(--ease)'
    el.style.transform = ''
    el.addEventListener('transitionend', () => (el.style.transition = ''), { once: true })
  }
}

export function HomePage({ spot, onChanged }: { spot: string | null; onChanged?: () => void }) {
  const marks = usePersonMarks()
  // The day is read once, when Home opens.
  const [now] = useState(() => dayWords(new Date()))
  const { board, errors, notes, retry, busy } = useBoard()
  const below = useRef<Below | null>(null)
  const tickets = useTicketActions({
    onClosing: moveOnFrom,
    onRemoving: (key) => {
      below.current = measureBelow(key)
    },
    onChanged: () => onChanged?.(),
  })
  const { recent, error: recentError, loading: recentBusy, retry: retryRecent } = useRecent()
  const [picked, setPicked] = useState<string | null>(null)
  const [flash, setFlash] = useState<Column | null>(null)
  // The part whose Try again was pressed: once it reads, the keyboard goes to its heading, because
  // the button it was on is gone.
  const refocusRef = useRef<Column | 'recent' | null>(null)
  const columns = useRef(new Map<Column, HTMLElement>())
  const faces = useRef<HTMLDivElement>(null)
  const flashTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  useEffect(() => () => clearTimeout(flashTimer.current), [])

  // Esc lifts the filter, unless something else (the palette) took the key.
  useEffect(() => {
    if (picked === null) return
    function onKey(event: KeyboardEvent): void {
      if (event.key === 'Escape' && !event.defaultPrevented) setPicked(null)
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [picked])

  const removed = tickets.gone
  useLayoutEffect(() => {
    if (below.current === null) return
    slideUp(below.current)
    below.current = null
    // Runs when a ticket has left the page; `removed` only says that one has.
    // oxlint-disable-next-line react/exhaustive-effect-dependencies
  }, [removed])

  useEffect(() => {
    const target = refocusRef.current
    if (target === null) return
    const failed =
      target === 'recent'
        ? recentError !== null
        : errors[target] !== undefined || notes[target] !== undefined
    const loading = target === 'recent' ? recentBusy : busy[target] === true
    if (loading) return
    if (failed) {
      // The read failed again: the button is still there, and a later read must not take the focus.
      refocusRef.current = null
      return
    }
    document.getElementById(target === 'recent' ? 'home-recent' : `home-col-${target}`)?.focus()
    refocusRef.current = null
  })

  function again(column: Column): void {
    refocusRef.current = column
    retry(column)
  }

  const people = [...marks.values()].filter((p) => p.slot !== null)
  const named = picked === null ? undefined : marks.get(picked)
  const owned = (ids: string[]): PersonMark[] =>
    ids.flatMap((id) => {
      const mark = marks.get(id)
      return mark === undefined ? [] : [mark]
    })
  // A picked face removes what is not theirs; a person pointed at in the sidebar only fades it.
  const keeps = (ids: string[]): boolean => picked === null || ids.includes(picked)
  const fades = (ids: string[]): boolean => picked === null && spot !== null && !ids.includes(spot)

  const go = useCallback((column: Column) => {
    const target = columns.current.get(column)
    const calm =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    target?.scrollIntoView({ behavior: calm ? 'auto' : 'smooth', block: 'start' })
    setFlash(column)
    clearTimeout(flashTimer.current)
    flashTimer.current = setTimeout(() => setFlash(null), FLASH_MS)
  }, [])

  function pick(id: string): void {
    setPicked((was) => (was === id ? null : id))
  }

  function showEveryone(): void {
    const id = picked
    setPicked(null)
    faces.current?.querySelector<HTMLElement>(`[data-person="${CSS.escape(id ?? '')}"]`)?.focus()
  }

  // What is on the page: this person's (when a face is picked), and not what was already dealt
  // with. A ticket that left a line behind no longer needs anyone, so the counts have dropped.
  const live = (ticket: TicketData): boolean =>
    keeps(ticket.owners) && !tickets.gone.has(ticket.key)
  const needing = (ticket: TicketData): boolean => live(ticket) && !tickets.lines.has(ticket.key)
  const total: Counts | null =
    board === null
      ? null
      : {
          answer: board.answer.filter(needing).length,
          due: board.due.filter(needing).length,
          expired: board.expired.filter(needing).length,
          missing: board.missing.filter(needing).length,
        }
  const cards = recent?.cards.filter((card) => keeps(card.people)) ?? []

  return (
    <div className="home">
      <div className="home-band" aria-hidden="true" />
      <div className="home-top">
        <div>
          <h1 tabIndex={-1}>{now.day}</h1>
          <p className="date">{now.date}</p>
        </div>
        <div ref={faces}>
          <Faces people={people} picked={picked} onPick={pick} />
        </div>
      </div>
      {named !== undefined && (
        <output className="spotline">
          Showing only <NamedDot person={named} label={`${named.short}'s papers`} />
          {' · '}
          <button type="button" className="lnk" onClick={showEveryone}>
            Show everyone
          </button>
        </output>
      )}
      {total !== null && (
        <Summary
          counts={total}
          errors={errors}
          partial={Object.keys(notes) as Column[]}
          filed={recent?.filedThisWeek ?? null}
          onGo={go}
        />
      )}
      <h2 className="secth">Needs you</h2>
      {board === null ? (
        <p className="home-wait" aria-busy="true">
          Loading what needs you.
        </p>
      ) : (
        <div className="board">
          {COLUMNS.map(({ id, title, empty }) => {
            const shown = board[id].filter(live)
            const failure = errors[id]
            const note = notes[id]
            return (
              <section
                key={id}
                ref={(element) => {
                  if (element === null) columns.current.delete(id)
                  else columns.current.set(id, element)
                }}
                className={`col col-${id}`}
                data-flash={flash === id || undefined}
                aria-labelledby={`home-col-${id}`}
              >
                <div className="colh">
                  <h3 id={`home-col-${id}`} tabIndex={-1}>
                    {title}
                  </h3>
                  <span className="c">{failure === undefined ? (total?.[id] ?? 0) : ''}</span>
                </div>
                {failure !== undefined ? (
                  <div className="col-error">
                    <p role="alert">{failure}</p>
                    <button
                      type="button"
                      className="b s"
                      aria-disabled={busy[id] === true || undefined}
                      onClick={() => {
                        if (busy[id] !== true) again(id)
                      }}
                    >
                      Try again
                    </button>
                  </div>
                ) : (
                  <>
                    {note !== undefined && (
                      <div className="col-error">
                        <p role="alert">Reminders could not be read. {note}</p>
                        <button
                          type="button"
                          className="b s"
                          aria-disabled={busy[id] === true || undefined}
                          onClick={() => {
                            if (busy[id] !== true) again(id)
                          }}
                        >
                          Try again
                        </button>
                      </div>
                    )}
                    {shown.length === 0 ? (
                      <p className="col-empty">
                        {named === undefined ? empty : `Nothing for ${named.short} here.`}
                      </p>
                    ) : (
                      <ul>
                        {shown.map((ticket) => (
                          <Ticket
                            key={ticket.key}
                            ticket={ticket}
                            owners={owned(ticket.owners)}
                            dim={fades(ticket.owners)}
                            line={tickets.lines.get(ticket.key)}
                            busy={tickets.busy.has(ticket.key)}
                            problem={tickets.problems.get(ticket.key)}
                            flung={tickets.flung.get(ticket.key)}
                            onAct={tickets.act}
                            onUndo={tickets.undo}
                          />
                        ))}
                      </ul>
                    )}
                  </>
                )}
              </section>
            )
          })}
        </div>
      )}
      <section className="recent" aria-labelledby="home-recent">
        <h2 id="home-recent" className="secth" tabIndex={-1}>
          Recently filed
        </h2>
        {recentError !== null ? (
          <div className="col-error">
            <p role="alert">{recentError}</p>
            <button
              type="button"
              className="b s"
              aria-disabled={recentBusy || undefined}
              onClick={() => {
                if (recentBusy) return
                refocusRef.current = 'recent'
                retryRecent()
              }}
            >
              Try again
            </button>
          </div>
        ) : recent === null ? (
          <p className="home-wait" aria-busy="true">
            Loading recent papers.
          </p>
        ) : recent.cards.length === 0 ? (
          <p className="col-empty">Nothing has been filed yet.</p>
        ) : cards.length === 0 ? (
          <p className="col-empty">Nothing recent for {named?.short ?? 'them'}.</p>
        ) : (
          <ul className="grid">
            {cards.map((card) => (
              <RecentCard
                key={card.documentId}
                card={card}
                owners={owned(card.people)}
                dim={fades(card.people)}
              />
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}
