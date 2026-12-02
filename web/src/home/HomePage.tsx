// Home: the day, how much needs Varun, the four columns of what does, and what was filed lately.
// Pointing at a person in the sidebar fades everything that is not theirs (`spot`, passed down by
// the app); clicking a face keeps only theirs until it is cleared. Nothing here is a search box:
// the toolbar's box opens the palette.
import { useCallback, useContext, useEffect, useRef, useState } from 'react'

import { api } from '../api/client.ts'
import { DueRefresh } from '../app/DueRefresh.ts'
import { addDays, todayIso } from '../coming/dates.ts'
import { NamedDot } from '../common/Person.tsx'
import { type PersonMark, usePersonMarks } from '../common/personColour.ts'
import { type Column, COLUMNS, type TicketData, counts } from './board.ts'
import { Faces } from './Faces.tsx'
import { RecentCard } from './RecentCard.tsx'
import { Summary } from './Summary.tsx'
import { Ticket } from './Ticket.tsx'
import { useBoard } from './useBoard.ts'
import { useRecent } from './useRecent.ts'

const FLASH_MS = 700
const SNOOZE_DAYS = 7

function dayWords(now: Date): { day: string; date: string } {
  return {
    day: now.toLocaleDateString('en-GB', { weekday: 'long' }),
    date: now.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }),
  }
}

export function HomePage({ spot }: { spot: string | null }) {
  const marks = usePersonMarks()
  // The day is read once, when Home opens.
  const [now] = useState(() => dayWords(new Date()))
  const { board, errors, retry } = useBoard()
  const { recent, error: recentError, retry: retryRecent } = useRecent()
  const refreshDue = useContext(DueRefresh)
  const [picked, setPicked] = useState<string | null>(null)
  const [flash, setFlash] = useState<Column | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [refusal, setRefusal] = useState<string | null>(null)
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

  async function actOn(ticket: TicketData, kind: 'done' | 'snooze'): Promise<void> {
    if (ticket.reminderKey === null) return
    setBusy(ticket.key)
    setRefusal(null)
    try {
      const path = `/v1/reminders/${encodeURIComponent(ticket.reminderKey)}/${kind}`
      await api(
        path,
        kind === 'done'
          ? { method: 'POST' }
          : { method: 'POST', body: JSON.stringify({ until: addDays(todayIso(), SNOOZE_DAYS) }) },
      )
      retry('due')
      refreshDue()
    } catch (reason) {
      setRefusal((reason as Error).message)
    } finally {
      setBusy(null)
    }
  }

  const total = board === null ? null : counts(board)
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
      {total !== null && <Summary counts={total} filed={recent?.filedThisWeek ?? null} onGo={go} />}
      <h2 className="secth">Needs you</h2>
      {refusal !== null && (
        <p className="home-refusal" role="alert">
          {refusal}
        </p>
      )}
      {board === null ? (
        <p className="home-wait" aria-busy="true">
          Loading what needs you.
        </p>
      ) : (
        <div className="board">
          {COLUMNS.map(({ id, title, empty }) => {
            const all = board[id]
            const shown = all.filter((t) => keeps(t.owners))
            const failure = errors[id]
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
                  <h3 id={`home-col-${id}`}>{title}</h3>
                  <span className="c">{failure === undefined ? shown.length : ''}</span>
                </div>
                {failure !== undefined ? (
                  <div className="col-error">
                    <p role="alert">{failure}</p>
                    <button type="button" className="b s" onClick={() => retry(id)}>
                      Try again
                    </button>
                  </div>
                ) : shown.length === 0 ? (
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
                        busy={busy === ticket.key}
                        onDone={(t) => void actOn(t, 'done')}
                        onSnooze={(t) => void actOn(t, 'snooze')}
                      />
                    ))}
                  </ul>
                )}
              </section>
            )
          })}
        </div>
      )}
      <section className="recent" aria-labelledby="home-recent">
        <h2 id="home-recent" className="secth">
          Recently filed
        </h2>
        {recentError !== null ? (
          <div className="col-error">
            <p role="alert">{recentError}</p>
            <button type="button" className="b s" onClick={retryRecent}>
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
