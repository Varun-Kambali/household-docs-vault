// What a person was doing on a visit and has not got into the note: a form with something typed, or
// an answer on its way. It outlives the row it was in, the page and a sign-in, so that none of it
// disappears without a word. Memory only: nothing of a visit is kept on the phone.
import { useCallback, useSyncExternalStore } from 'react'

import type { VisitLineOut } from '../api/types.ts'

export type Form = 'typed' | 'stopped' | 'which' | 'wrong' | 'day'

export type Held = {
  form?: Form
  // As typed; absent while the person has typed nothing.
  name?: string
  dose?: string
  // What the form had filled in by itself: only a difference from it is typed.
  filled?: { name: string; dose: string }
  // The answer that was sent, in words, and whether the session ended before it got there.
  said?: string
  interrupted?: boolean
  // The row as it was: what it was called, and the names to find what took its place.
  label: string
  names: string[]
}

export type Store = Readonly<Record<string, Held>>

const EMPTY: Store = {}
const visits = new Map<string, Store>()
const listeners = new Set<() => void>()

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function hold(visit: string, key: string, held: Held | null): void {
  const { [key]: _old, ...rest } = visits.get(visit) ?? EMPTY
  visits.set(visit, held === null ? rest : { ...rest, [key]: held })
  for (const listener of listeners) listener()
}

export function heldNow(visit: string, key: string): Held | undefined {
  return visits.get(visit)?.[key]
}

export function clearHeld(visit?: string): void {
  if (visit === undefined) visits.clear()
  else visits.delete(visit)
  if (visit === undefined) rounds.clear()
  for (const listener of listeners) listener()
}

export function typedText(held: Held): string {
  const name = held.name?.trim()
  const dose = held.dose?.trim()
  if (name !== undefined && name !== (held.filled?.name ?? ''))
    return [name, dose].filter(Boolean).join(' ')
  return dose !== undefined && dose !== (held.filled?.dose ?? '') ? dose : ''
}

// How often the form for a new medicine was finished for the person, so that it starts again.
const rounds = new Map<string, number>()

export function addRound(visit: string): number {
  return rounds.get(visit) ?? 0
}

/** The visit was read again: a draft the Mac holds after all is done. */
export function settleHeld(visit: string, lines: VisitLineOut[], busy: string[]): void {
  for (const [key, held] of Object.entries(visits.get(visit) ?? EMPTY)) {
    if (busy.includes(key) || held.name === undefined) continue
    const name = held.name.trim()
    const dose = held.dose?.trim() ?? ''
    if (key === 'add') {
      const there = lines.some(
        (l) => l.part === 'added' && l.answer?.text === name && (l.answer.dose ?? '') === dose,
      )
      if (held.said === undefined || !there) continue
      rounds.set(visit, addRound(visit) + 1)
    } else {
      const answer = lines.find((l) => l.key === key)?.answer
      const stop = held.form === 'stopped' || held.form === 'which' || held.form === 'wrong'
      const there =
        answer != null &&
        answer.choice === (stop ? 'stopped' : 'typed') &&
        answer.text === name &&
        (stop || (answer.dose ?? '') === dose)
      if (!there) continue
    }
    hold(visit, key, null)
  }
}

export function useHeld(visit: string): Store {
  return useSyncExternalStore(
    subscribe,
    useCallback(() => visits.get(visit) ?? EMPTY, [visit]),
  )
}
