// Remind me on list rows: what each row says after a click, kept for the whole list. A row that
// was set shows "Reminder set for <date>" with Undo for ten seconds, and the text after that. One
// request for a row is in the air at a time, so a second click cannot make a second reminder, and
// Cmd+Z undoes the latest. Where the focus should go next is kept for takeFocus(), and the list
// moves it once the rows have drawn.
import { useCallback, useContext, useEffect, useRef, useState } from 'react'

import { api } from '../api/client.ts'
import type { RemindMeOut } from '../api/types.ts'
import { DueRefresh } from '../app/DueRefresh.ts'

export const UNDO_MS = 10_000

export type RemindState = {
  set: { id: number; due: string; undoable: boolean; existing: boolean } | null
  error: string | null
}
export type Focus = { doc: string; to: 'undo' | 'remind' | 'row' }

export function useRemindMe() {
  const refreshDue = useContext(DueRefresh)
  const [states, setStates] = useState<ReadonlyMap<string, RemindState>>(new Map())
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set())
  const inFlight = useRef(new Set<string>())
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>())
  const latest = useRef<string[]>([])
  const statesRef = useRef(states)
  const focus = useRef<Focus | null>(null)

  const patch = useCallback((doc: string, next: RemindState | null) => {
    setStates((have) => {
      const copy = new Map(have)
      if (next === null) copy.delete(doc)
      else copy.set(doc, next)
      statesRef.current = copy
      return copy
    })
  }, [])

  const guard = useCallback(async (doc: string, work: () => Promise<void>): Promise<void> => {
    if (inFlight.current.has(doc)) return
    inFlight.current.add(doc)
    setBusy(new Set(inFlight.current))
    try {
      await work()
    } finally {
      inFlight.current.delete(doc)
      setBusy(new Set(inFlight.current))
    }
  }, [])

  const stopTimer = useCallback((doc: string) => {
    clearTimeout(timers.current.get(doc))
    timers.current.delete(doc)
    latest.current = latest.current.filter((d) => d !== doc)
  }, [])

  const expire = useCallback(
    (doc: string) => {
      stopTimer(doc)
      // A timer runs only while the row is set, so there is a set to close.
      const set = statesRef.current.get(doc)!.set!
      const el = document.querySelector(`[data-doc="${CSS.escape(doc)}"]`)
      if (el?.contains(document.activeElement)) focus.current = { doc, to: 'row' }
      patch(doc, { set: { ...set, undoable: false }, error: null })
    },
    [patch, stopTimer],
  )

  const remind = useCallback(
    (doc: string, due: string): Promise<void> =>
      guard(doc, async () => {
        let made: RemindMeOut
        try {
          made = await api<RemindMeOut>('/v1/reminders', {
            method: 'POST',
            body: JSON.stringify({ document_id: doc, due }),
          })
        } catch (reason) {
          patch(doc, { set: null, error: (reason as Error).message })
          return
        }
        stopTimer(doc)
        if (!made.created) {
          // Already there from before: show it, but never offer to remove what this click did not
          // make. The link is gone, so the focus stays on the row.
          const el = document.querySelector(`[data-doc="${CSS.escape(doc)}"]`)
          if (el?.contains(document.activeElement)) focus.current = { doc, to: 'row' }
          patch(doc, { set: { id: made.id, due, undoable: false, existing: true }, error: null })
          return
        }
        focus.current = { doc, to: 'undo' }
        patch(doc, { set: { id: made.id, due, undoable: true, existing: false }, error: null })
        latest.current.push(doc)
        timers.current.set(
          doc,
          setTimeout(() => expire(doc), UNDO_MS),
        )
        refreshDue()
      }),
    [guard, patch, stopTimer, expire, refreshDue],
  )

  const undo = useCallback(
    (doc: string): Promise<void> =>
      guard(doc, async () => {
        // Only the Undo button and Cmd+Z reach here, and both exist only while the row is set.
        const set = statesRef.current.get(doc)!.set!
        try {
          await api(`/v1/reminders/custom/${set.id}`, { method: 'DELETE' })
        } catch (reason) {
          // The ten seconds may have gone while the request was out: keep the state as it is now,
          // so a closed window stays closed.
          patch(doc, {
            set: statesRef.current.get(doc)?.set ?? set,
            error: (reason as Error).message,
          })
          return
        }
        stopTimer(doc)
        focus.current = { doc, to: 'remind' }
        patch(doc, null)
        refreshDue()
      }),
    [guard, patch, stopTimer, refreshDue],
  )

  // Cmd+Z undoes the latest reminder whose Undo is still showing.
  const undoLatest = useCallback((): boolean => {
    const doc = latest.current[latest.current.length - 1]
    if (doc === undefined) return false
    void undo(doc)
    return true
  }, [undo])

  useEffect(() => {
    const held = timers.current
    return () => {
      for (const timer of held.values()) clearTimeout(timer)
    }
  }, [])

  // The focus wish, handed over once.
  const takeFocus = useCallback((): Focus | null => {
    const wish = focus.current
    focus.current = null
    return wish
  }, [])

  return { states, busy, remind, undo, undoLatest, takeFocus }
}
