// What a person was doing on a visit and has not got into the note: a form with something typed, or
// an answer on its way. It outlives the row it was in, the page and a sign-in, so that none of it
// disappears without a word. Memory only: nothing of a visit is kept on the phone.
import { useCallback, useSyncExternalStore } from 'react'

import type { VisitLineOut } from '../api/types.ts'

export type Form = 'typed' | 'stopped' | 'which' | 'wrong' | 'day'

export type Draft = {
  // As typed; absent while the person has typed nothing.
  name?: string
  dose?: string
  // What the form had filled in by itself: only a difference from it is typed.
  filled?: { name: string; dose: string }
}

export type Held = {
  form?: Form // the one that is open
  // What each form of the row holds: going to another does not drop it.
  drafts?: Partial<Record<Form, Draft>>
  // The answer that was sent, in words, and whether the session ended before it got there.
  said?: string
  interrupted?: boolean
  // For a new medicine: which answer was sent, and the added lines there were then.
  add?: { choice: string; had: string[] }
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

/** Whether a form holds anything but what it filled in by itself: an emptied field counts. */
function changed({ name, dose, filled }: Draft = {}): boolean {
  return (
    (name !== undefined && name.trim() !== (filled?.name ?? '')) ||
    (dose !== undefined && dose.trim() !== (filled?.dose ?? ''))
  )
}

/** The words of a changed form; none where something was only emptied. */
function draftText(draft: Draft = {}): string {
  if (!changed(draft)) return ''
  const name = draft.name?.trim()
  const dose = draft.dose?.trim()
  if (name !== undefined && name !== (draft.filled?.name ?? ''))
    return [name, dose].filter(Boolean).join(' ')
  return dose !== undefined && dose !== (draft.filled?.dose ?? '') ? dose : ''
}

/** The form that holds something not sent: the open one if it does, else the first that does. */
export function changedForm(held: Held): Form | undefined {
  const forms = Object.keys(held.drafts ?? {}) as Form[]
  if (held.form !== undefined) forms.unshift(held.form)
  return forms.find((form) => changed(held.drafts?.[form]))
}

/** The words typed there; none where something was only emptied. */
export function typedText(held: Held): string {
  const form = changedForm(held)
  return form === undefined ? '' : draftText(held.drafts?.[form])
}

// How often the form for a new medicine was finished for the person, so that it starts again.
const rounds = new Map<string, number>()

export function addRound(visit: string): number {
  return rounds.get(visit) ?? 0
}

/** Whether the line holds what one form of a row was given. */
function holds(line: VisitLineOut | undefined, form: Form, draft: Draft): boolean {
  const answer = line?.answer
  if (answer == null || draft.name === undefined) return false
  const stop = form === 'stopped' || form === 'which' || form === 'wrong'
  return (
    answer.choice === (stop ? 'stopped' : 'typed') &&
    answer.text === draft.name.trim() &&
    (stop || (answer.dose ?? '') === (draft.dose?.trim() ?? ''))
  )
}

/** The visit was read again: a draft the Mac holds after all is done. Says which were. */
export function settleHeld(visit: string, lines: VisitLineOut[], busy: string[]): string[] {
  const done: string[] = []
  for (const [key, held] of Object.entries(visits.get(visit) ?? EMPTY)) {
    if (busy.includes(key)) continue
    const drafts = Object.entries(held.drafts ?? {}) as [Form, Draft][]
    if (key === 'add') {
      const [name, dose] = [held.drafts?.typed?.name?.trim(), held.drafts?.typed?.dose?.trim()]
      const there = lines.some(
        (l) =>
          l.part === 'added' &&
          !held.add?.had.includes(l.key) &&
          l.answer?.choice === held.add?.choice &&
          l.answer?.text === name &&
          (l.answer?.dose ?? '') === (dose ?? ''),
      )
      if (held.add === undefined || !there) continue
      rounds.set(visit, addRound(visit) + 1)
    } else {
      const line = lines.find((l) => l.key === key)
      if (!drafts.some(([form, draft]) => holds(line, form, draft))) continue
    }
    hold(visit, key, null)
    done.push(key)
  }
  return done
}

export function useHeld(visit: string): Store {
  return useSyncExternalStore(
    subscribe,
    useCallback(() => visits.get(visit) ?? EMPTY, [visit]),
  )
}
