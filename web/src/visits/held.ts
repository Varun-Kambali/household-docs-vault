// What a person was doing on a visit and has not got into the note: a form with something typed, or
// an answer on its way. It outlives the row it was in, the page and a sign-in, so that none of it
// disappears without a word. Memory only: nothing of a visit is kept on the phone.
import { useCallback, useSyncExternalStore } from 'react'

import type { LineAnswerIn, VisitAddIn, VisitAnswerOut, VisitLineOut } from '../api/types.ts'

export type Form = 'typed' | 'stopped' | 'which' | 'wrong' | 'day'

export type Draft = {
  // As typed; absent while the person has typed nothing.
  name?: string
  dose?: string
  // What the form had filled in by itself: only a difference from it is typed.
  filled?: { name: string; dose: string }
}

export type Sent = {
  body: LineAnswerIn | VisitAddIn
  words: string
  // What the line's answer was, and the added lines there were, when it was sent.
  was: VisitAnswerOut | null
  had: string[]
}

export type Held = {
  form?: Form // the one that is open
  // What each form of the row holds: going to another does not drop it.
  drafts?: Partial<Record<Form, Draft>>
  // The answer that was sent and is not yet seen in the visit.
  sent?: Sent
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

/** Whether the answer is the one that was sent: choice, words and strength. */
function matches(answer: VisitAnswerOut | null | undefined, body: Sent['body']): boolean {
  if (answer == null || answer.choice !== body.choice) return false
  if (body.text != null)
    return answer.text === body.text && (answer.dose ?? '') === (body.dose ?? '')
  return body.dose == null || answer.dose === body.dose
}

/** Whether the visit has what was sent. */
function arrived(key: string, sent: Sent, lines: VisitLineOut[]): boolean {
  if (key === 'add')
    return lines.some(
      (l) => l.part === 'added' && !sent.had.includes(l.key) && matches(l.answer, sent.body),
    )
  const line = lines.find((l) => l.key === key)
  if (sent.body.choice !== null) return matches(line?.answer, sent.body)
  // Taken back: the line is gone, or holds what it did not hold before.
  return (
    line?.answer == null ||
    line.answer.choice !== sent.was?.choice ||
    line.answer.text !== sent.was?.text ||
    line.answer.dose !== sent.was?.dose
  )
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

/** The visit was read again: what the Mac has is done. Says which keys were. */
export function settleHeld(visit: string, lines: VisitLineOut[], busy: string[]): string[] {
  const done: string[] = []
  for (const [key, held] of Object.entries(visits.get(visit) ?? EMPTY)) {
    if (busy.includes(key)) continue
    if (held.sent !== undefined && arrived(key, held.sent, lines)) {
      if (key === 'add') rounds.set(visit, addRound(visit) + 1)
    } else {
      const line = lines.find((l) => l.key === key)
      const drafts = Object.entries(held.drafts ?? {}) as [Form, Draft][]
      if (held.sent !== undefined || !drafts.some(([form, draft]) => holds(line, form, draft)))
        continue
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
