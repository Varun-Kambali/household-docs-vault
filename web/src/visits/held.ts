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
  // What the row's forms held when it was sent.
  drafts?: Held['drafts']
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

/** A form that stops a medicine. */
export const isStop = (form: Form): boolean =>
  form === 'stopped' || form === 'which' || form === 'wrong'

/** A stop was tapped and its form stands open with no name in it, and the note has no stop. */
export function stopAsked(held: Held, line: VisitLineOut): boolean {
  const { form } = held
  return (
    form !== undefined &&
    isStop(form) &&
    draftText(held.drafts?.[form]) === '' &&
    line.answer?.choice !== 'stopped'
  )
}

// A line that may name two medicines: an answer about one says nothing about the other.
export const loose = (line: VisitLineOut): boolean =>
  line.part === 'unplaced' || line.part === 'doubted' || line.about !== null

// A new medicine: from its own form, or from what was typed on a row.
export const isAdd = (key: string): boolean => key === 'add' || key.startsWith('add|')
export const addKey = (row: string, form: Form, name: string): string =>
  `add|${row}|${form}|${name}`
/** The row a key belongs to. */
export const rowKey = (key: string): string => (key.startsWith('add|') ? key.split('|')[1]! : key)

/** The words of a changed form; none where something was only emptied. */
export function draftText(draft: Draft = {}): string {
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

/** All that stands in the changed form, to be said where the form itself cannot be seen. */
export function formWords(held: Held): string {
  const form = changedForm(held)
  if (form === undefined || typedText(held) === '') return ''
  const { name, dose } = held.drafts![form]!
  return [name?.trim(), dose?.trim()].filter(Boolean).join(' ')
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
  if (body.text != null && answer.text !== body.text) return false
  if (body.dose != null) return answer.dose === body.dose
  // A stop sent without a strength can come back with the row's own.
  return body.text == null || body.choice === 'stopped' || answer.dose === null
}

/** Whether the visit has what was sent. */
function inVisit(key: string, sent: Sent, lines: VisitLineOut[]): boolean {
  if (isAdd(key))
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

/** Whether the words and strength of one form are these. */
function says(
  form: Form,
  draft: Draft,
  choice: string | null,
  text: string,
  dose: string,
): boolean {
  return (
    choice === (isStop(form) ? 'stopped' : 'typed') &&
    draft.name?.trim() === text &&
    (isStop(form) || (draft.dose?.trim() ?? '') === dose)
  )
}

/** The row without the forms that are done. Nothing is kept of a row with nothing in it. */
function without(visit: string, key: string, done: (form: Form, draft: Draft) => boolean): void {
  const held = heldNow(visit, key)
  if (held === undefined) return
  const all = Object.entries(held.drafts ?? {}) as [Form, Draft][]
  const drafts = Object.fromEntries(all.filter(([form, draft]) => !done(form, draft)))
  // A form that is open stays, unless what it held is done.
  const gone = all.some(([form, draft]) => form === held.form && done(form, draft))
  const open = gone ? undefined : held.form
  const empty = open === undefined && Object.keys(drafts).length === 0 && held.sent === undefined
  hold(visit, key, empty ? null : { ...held, form: open, drafts })
}

/** "Not stopped": the question and what was typed in it are dropped. */
export function notStopped(visit: string, key: string): void {
  const held = heldNow(visit, key)
  if (held === undefined) return
  const all = Object.entries(held.drafts ?? {}) as [Form, Draft][]
  const drafts = Object.fromEntries(all.filter(([form]) => !isStop(form)))
  const empty = Object.keys(drafts).length === 0 && held.sent === undefined
  hold(visit, key, empty ? null : { ...held, form: undefined, drafts })
}

/** The person drops what one form holds. */
export function leaveOut(visit: string, key: string, form: Form): void {
  without(visit, key, (at) => at === form)
}

/** What was sent for this key is in the visit. `line` is the row as it was when it was sent. */
export function gotThrough(visit: string, key: string, line: VisitLineOut | undefined): void {
  const held = heldNow(visit, key)
  const body = held?.sent?.body
  if (held === undefined) return
  if (isAdd(key)) {
    hold(visit, key, null)
    const [, row, form] = key.split('|')
    if (row !== undefined) without(visit, row, (at) => at === form)
  } else if (body?.choice === null) {
    // Taking back says nothing about what was typed.
    hold(visit, key, { ...held, sent: undefined })
  } else if (line === undefined || !loose(line)) {
    // One medicine, one answer: the person has chosen.
    hold(visit, key, null)
  } else {
    // A stop that was tapped and not said is not answered by another answer about such a line.
    const asked =
      held.form !== undefined && isStop(held.form) && !draftText(held.drafts?.[held.form])
    const stays = asked && body?.choice !== 'stopped' ? held.form : undefined
    hold(visit, key, { ...held, sent: undefined, form: stays })
    without(
      visit,
      key,
      (form, draft) =>
        !changed(draft) ||
        says(form, draft, body?.choice ?? null, body?.text ?? '', body?.dose ?? ''),
    )
  }
}

/** What was typed since the answer was sent is no part of it, whoever's answer the Mac has. */
function keepLater(visit: string, key: string, held: Held): void {
  const all = Object.entries(held.drafts ?? {}) as [Form, Draft][]
  const later = all.filter(([form, d]) => changed(d) && held.sent!.drafts?.[form] !== d)
  if (later.length === 0) return
  const drafts = Object.fromEntries(later)
  const form = held.form !== undefined && drafts[held.form] ? held.form : undefined
  hold(visit, key, { label: held.label, names: held.names, form, drafts })
}

/** The visit was read again: what the Mac has is done. Says which keys were. */
export function settleHeld(visit: string, lines: VisitLineOut[], busy: string[]): string[] {
  const done: string[] = []
  for (const [key, held] of Object.entries(visits.get(visit) ?? EMPTY)) {
    if (busy.includes(key)) continue
    const line = lines.find((l) => l.key === rowKey(key))
    if (held.sent !== undefined) {
      if (!inVisit(key, held.sent, lines)) continue
      if (key === 'add') rounds.set(visit, addRound(visit) + 1)
      // It was the answer already: that it is there says nothing about what else was typed.
      if (matches(held.sent.was, held.sent.body)) hold(visit, key, { ...held, sent: undefined })
      else {
        gotThrough(visit, key, line)
        if (!isAdd(key)) keepLater(visit, key, held)
      }
      done.push(key)
    } else if (line?.answer != null) {
      // Only the form whose answer the Mac has.
      const { choice, text, dose } = line.answer
      const has = (form: Form, draft: Draft) => says(form, draft, choice, text ?? '', dose ?? '')
      const drafts = Object.entries(held.drafts ?? {}) as [Form, Draft][]
      if (drafts.some(([form, draft]) => has(form, draft))) without(visit, key, has)
    }
  }
  return done
}

export function useHeld(visit: string): Store {
  return useSyncExternalStore(
    subscribe,
    useCallback(() => visits.get(visit) ?? EMPTY, [visit]),
  )
}
