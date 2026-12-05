// What happens when a ticket is acted on in place: Done and Snooze on a reminder, Not needed on a
// missing paper. The ticket leaves a line behind (a stamp for Done and Snooze, and Undo) for four
// seconds, then its space closes. Several tickets can be in flight at once, each held to one
// action at a time. A refusal puts the ticket back and is kept for that ticket, so it is said next
// to it. The board itself is not read again: the ticket is hidden here, and the screen reads fresh
// when it is opened next.
import { useCallback, useEffect, useRef, useState } from 'react'

import { api } from '../api/client.ts'
import type { ChecklistOut } from '../api/types.ts'
import { addDays, todayIso } from '../coming/dates.ts'
import { cssMs } from '../common/cssMs.ts'
import { formatDate } from '../common/format.ts'
import { reducedMotion } from '../common/reducedMotion.ts'
import type { TicketData } from './board.ts'

export const LINE_MS = 4000 // how long the line stays, with Undo
export const SNOOZE_DAYS = 7

// The longest a fling is waited for: the fling's own time (--dur-short) and some slack.
export const flightMs = (): number => cssMs('--dur-short', 240) + cssMs('--dur-micro', 160)

// The space closing takes --dur-short. With reduced motion nothing fades or slides, so there is no
// close to wait for.
function closeMs(): number {
  return reducedMotion() ? 0 : cssMs('--dur-short', 240)
}

export type Act = 'done' | 'snooze' | 'unneeded'
export type Side = 'left' | 'right' // which way a swipe or a button flung the ticket

export type Line = {
  kind: Act
  text: string
  stamp: { word: string; date: string } | null
  closing: boolean
}

// What Undo of a Not needed puts back: the paper, on that person's list, where it was.
type Restore = { personId: string; docType: string; index: number }

type Kept = Line & { restore: Restore | null }

const asLine = ({ restore: _restore, ...line }: Kept): Line => line

type Setter<T> = (fn: (have: ReadonlyMap<string, T>) => ReadonlyMap<string, T>) => void

// Put a value under a key, or take the key out, of a map held in state.
const put = <T>(set: Setter<T>, key: string, value: T): void =>
  set((have) => new Map(have).set(key, value))
const drop = <T>(set: Setter<T>, key: string): void =>
  set((have) => {
    const next = new Map(have)
    next.delete(key)
    return next
  })

export function useTicketActions(options: {
  // The line is about to close: a chance to move the keyboard before its Undo goes.
  onClosing: (key: string) => void
  // The slot is about to leave the page: a chance to measure what is below it.
  onRemoving: (key: string) => void
  onChanged: () => void
}) {
  const [kept, setKept] = useState<ReadonlyMap<string, Kept>>(new Map())
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set())
  const [problems, setProblems] = useState<ReadonlyMap<string, string>>(new Map())
  const [flung, setFlung] = useState<ReadonlyMap<string, Side>>(new Map())
  const [gone, setGone] = useState<ReadonlySet<string>>(new Set())
  const inFlight = useRef(new Set<string>())
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>())
  // A fling that has ended before the answer is in is remembered; one the answer is waiting on
  // resolves it. The timer is only a safety net for an end event that never comes.
  const flown = useRef(new Set<string>())
  const waiting = useRef(
    new Map<string, { done: () => void; timer: ReturnType<typeof setTimeout> }>(),
  )
  // The checklist is one stored value that a write replaces whole. Every change to it reads it
  // fresh and writes it back one at a time, and changes only the one paper, so two tickets (or an
  // Undo and a new action) never undo each other.
  const checklistQueue = useRef<Promise<unknown>>(Promise.resolve())
  const changeChecklist = useCallback(
    <T>(
      change: (list: Record<string, string[]>) => { list: Record<string, string[]>; out: T } | null,
    ) => {
      const run = checklistQueue.current
        .catch(() => undefined)
        .then(async (): Promise<T | null> => {
          const read = await api<ChecklistOut>('/v1/settings/checklist')
          const made = change(read.checklist)
          if (made === null) return null
          await api<ChecklistOut>('/v1/settings/checklist', {
            method: 'PUT',
            body: JSON.stringify({ checklist: made.list }),
          })
          return made.out
        })
      checklistQueue.current = run
      return run
    },
    [],
  )
  const latest = useRef(options)
  useEffect(() => {
    latest.current = options
  })

  useEffect(() => {
    const held = timers.current
    const flights = waiting.current
    return () => {
      for (const timer of held.values()) clearTimeout(timer)
      for (const { timer } of flights.values()) clearTimeout(timer)
      flights.clear()
    }
  }, [])

  // The card of a ticket has finished its fling.
  const landed = useCallback((key: string) => {
    const flight = waiting.current.get(key)
    if (flight === undefined) {
      flown.current.add(key)
      return
    }
    clearTimeout(flight.timer)
    waiting.current.delete(key)
    flight.done()
  }, [])
  const untilLanded = useCallback(
    (key: string): Promise<void> =>
      new Promise((resolve) => {
        if (flown.current.delete(key)) return resolve()
        const timer = setTimeout(() => landed(key), flightMs())
        waiting.current.set(key, { done: resolve, timer })
      }),
    [landed],
  )

  const hold = useCallback((key: string): boolean => {
    if (inFlight.current.has(key)) return false
    inFlight.current.add(key)
    setBusy(new Set(inFlight.current))
    return true
  }, [])
  const release = useCallback((key: string) => {
    inFlight.current.delete(key)
    setBusy(new Set(inFlight.current))
  }, [])

  const again = useRef<(key: string) => void>(() => undefined)
  const startTimer = useCallback((key: string) => {
    clearTimeout(timers.current.get(key))
    timers.current.set(
      key,
      setTimeout(() => {
        // An Undo that is still on its way keeps the line open until it has an answer.
        if (inFlight.current.has(key)) {
          again.current(key)
          return
        }
        timers.current.delete(key)
        latest.current.onClosing(key)
        setKept(
          (have) =>
            new Map(
              [...have].map(([at, line]) => [at, at === key ? { ...line, closing: true } : line]),
            ),
        )
        timers.current.set(
          key,
          setTimeout(() => {
            timers.current.delete(key)
            latest.current.onRemoving(key)
            setGone((have) => new Set(have).add(key))
            setKept((have) => {
              const next = new Map(have)
              next.delete(key)
              return next
            })
          }, closeMs()),
        )
      }, LINE_MS),
    )
  }, [])

  useEffect(() => {
    again.current = startTimer
  }, [startTimer])

  const act = useCallback(
    async (
      ticket: TicketData,
      kind: Act,
      who: string,
      side: Side,
      swiped: boolean,
    ): Promise<void> => {
      const { key } = ticket
      if (!hold(key)) return
      drop(setProblems, key)
      flown.current.delete(key)
      // A swipe flings the card as it is let go; a button flings it when the answer arrives.
      if (swiped && !reducedMotion()) put(setFlung, key, side)
      const today = todayIso()
      let restore: Restore | null = null
      let until = ''
      try {
        if (kind === 'unneeded') {
          const { personId, docType } = ticket.checklist!
          restore = await changeChecklist((list) => {
            const mine = list[personId] ?? []
            const index = mine.indexOf(docType)
            // Not on the list: there is nothing to change, so nothing is written.
            if (index < 0) return null
            return {
              list: { ...list, [personId]: mine.filter((t) => t !== docType) },
              out: { personId, docType, index },
            }
          })
        } else if (kind === 'done') {
          await api(`/v1/reminders/${encodeURIComponent(ticket.reminderKey!)}/done`, {
            method: 'POST',
          })
        } else {
          until = addDays(today, SNOOZE_DAYS)
          await api(`/v1/reminders/${encodeURIComponent(ticket.reminderKey!)}/snooze`, {
            method: 'POST',
            body: JSON.stringify({ until }),
          })
        }
      } catch (reason) {
        drop(setFlung, key)
        put(setProblems, key, (reason as Error).message)
        release(key)
        return
      }
      // The card leaves, then its line shows. With reduced motion there is no fling to wait for.
      if (!reducedMotion()) {
        put(setFlung, key, side)
        await untilLanded(key)
      }
      const line: Kept = {
        kind,
        closing: false,
        restore,
        text:
          kind === 'done'
            ? 'Marked done today.'
            : kind === 'snooze'
              ? `Back on ${formatDate(until)}.`
              : `Taken off ${who}'s checklist.`,
        stamp:
          kind === 'done'
            ? { word: 'DONE', date: formatDate(today) }
            : kind === 'snooze'
              ? { word: 'SNOOZED', date: `until ${formatDate(until)}` }
              : null,
      }
      put(setKept, key, line)
      drop(setFlung, key)
      release(key)
      startTimer(key)
      latest.current.onChanged()
    },
    [hold, release, startTimer, changeChecklist, untilLanded],
  )

  const undo = useCallback(
    async (ticket: TicketData): Promise<void> => {
      const { key } = ticket
      const line = kept.get(key)
      if (line === undefined || line.closing || !hold(key)) return
      drop(setProblems, key)
      try {
        if (line.kind === 'unneeded') {
          const back = line.restore
          // A paper that was not on the list when it was taken off has nothing to put back.
          if (back !== null)
            await changeChecklist((list) => {
              const mine = list[back.personId] ?? []
              if (mine.includes(back.docType)) return null
              const restored = [...mine]
              restored.splice(Math.min(back.index, restored.length), 0, back.docType)
              return { list: { ...list, [back.personId]: restored }, out: null }
            })
        } else
          await api(`/v1/reminders/${encodeURIComponent(ticket.reminderKey!)}/state`, {
            method: 'DELETE',
          })
      } catch (reason) {
        put(setProblems, key, (reason as Error).message)
        release(key)
        startTimer(key) // time to read what went wrong
        return
      }
      clearTimeout(timers.current.get(key))
      timers.current.delete(key)
      drop(setKept, key)
      release(key)
      latest.current.onChanged()
    },
    [kept, hold, release, startTimer, changeChecklist],
  )

  const lines = new Map([...kept].map(([key, line]) => [key, asLine(line)] as const))
  return { lines, busy, problems, flung, gone, act, undo, landed }
}
