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
import { formatDate } from '../common/format.ts'
import type { TicketData } from './board.ts'

export const LINE_MS = 4000 // how long the line stays, with Undo
export const CLOSE_MS = 240 // the space closing: the same as --dur-short
export const SNOOZE_DAYS = 7

export type Act = 'done' | 'snooze' | 'unneeded'
export type Side = 'left' | 'right' // which way a swipe flung the ticket

export type Line = {
  id: number
  kind: Act
  text: string
  stamp: { word: string; date: string } | null
  closing: boolean
}

type Kept = Line & { previous: ChecklistOut['checklist'] | null }

const asLine = ({ previous: _previous, ...line }: Kept): Line => line

let counter = 0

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
  onChanged: () => void
}) {
  const [kept, setKept] = useState<ReadonlyMap<string, Kept>>(new Map())
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set())
  const [problems, setProblems] = useState<ReadonlyMap<string, string>>(new Map())
  const [flung, setFlung] = useState<ReadonlyMap<string, Side>>(new Map())
  const [gone, setGone] = useState<ReadonlySet<string>>(new Set())
  const inFlight = useRef(new Set<string>())
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>())
  const latest = useRef(options)
  useEffect(() => {
    latest.current = options
  })

  useEffect(() => {
    const held = timers.current
    return () => {
      for (const timer of held.values()) clearTimeout(timer)
    }
  }, [])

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
        setKept((have) => {
          const line = have.get(key)
          return line === undefined ? have : new Map(have).set(key, { ...line, closing: true })
        })
        timers.current.set(
          key,
          setTimeout(() => {
            timers.current.delete(key)
            setGone((have) => new Set(have).add(key))
            setKept((have) => {
              const next = new Map(have)
              next.delete(key)
              return next
            })
          }, CLOSE_MS),
        )
      }, LINE_MS),
    )
  }, [])

  useEffect(() => {
    again.current = startTimer
  }, [startTimer])

  const act = useCallback(
    async (ticket: TicketData, kind: Act, who: string | null, side: Side | null): Promise<void> => {
      const { key } = ticket
      if (!hold(key)) return
      drop(setProblems, key)
      if (side !== null) put(setFlung, key, side)
      const today = todayIso()
      let previous: ChecklistOut['checklist'] | null = null
      let until = ''
      try {
        if (kind === 'unneeded') {
          const list = await api<ChecklistOut>('/v1/settings/checklist')
          previous = list.checklist
          const { personId, docType } = ticket.checklist!
          const mine = (previous[personId] ?? []).filter((t) => t !== docType)
          await api<ChecklistOut>('/v1/settings/checklist', {
            method: 'PUT',
            body: JSON.stringify({ checklist: { ...previous, [personId]: mine } }),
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
      counter += 1
      const line: Kept = {
        id: counter,
        kind,
        closing: false,
        previous,
        text:
          kind === 'done'
            ? 'Marked done today.'
            : kind === 'snooze'
              ? `Back on ${formatDate(until)}.`
              : who === null
                ? 'Taken off the checklist.'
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
    [hold, release, startTimer],
  )

  const undo = useCallback(
    async (ticket: TicketData): Promise<void> => {
      const { key } = ticket
      const line = kept.get(key)
      if (line === undefined || line.closing || !hold(key)) return
      drop(setProblems, key)
      try {
        if (line.kind === 'unneeded')
          await api<ChecklistOut>('/v1/settings/checklist', {
            method: 'PUT',
            body: JSON.stringify({ checklist: line.previous }),
          })
        else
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
    [kept, hold, release, startTimer],
  )

  const lines = new Map([...kept].map(([key, line]) => [key, asLine(line)] as const))
  return { lines, busy, problems, flung, gone, act, undo }
}
