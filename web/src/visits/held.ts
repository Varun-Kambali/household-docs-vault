// What a person was doing on a visit and has not got into the note: a form with something typed, or
// an answer on its way. It outlives the row it was in, the page and a sign-in, so that none of it
// disappears without a word. Memory only: nothing of a visit is kept on the phone.
import { useCallback, useSyncExternalStore } from 'react'

export type Form = 'typed' | 'stopped' | 'which' | 'wrong' | 'day'

export type Held = {
  form?: Form
  // As typed; absent while the person has typed nothing.
  name?: string
  dose?: string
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
  for (const listener of listeners) listener()
}

export function typedText(held: Held): string {
  return [held.name, held.dose]
    .map((part) => part?.trim())
    .filter(Boolean)
    .join(' ')
}

export function useHeld(visit: string): Store {
  return useSyncExternalStore(
    subscribe,
    useCallback(() => visits.get(visit) ?? EMPTY, [visit]),
  )
}
