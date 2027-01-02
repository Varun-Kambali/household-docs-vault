// What a person was doing on a visit and has not got into the note: a form with something typed, a
// stop that has no name yet, or an answer on its way. It outlives the row it was in, the page and
// a sign-in, so that none of it disappears without a word. Memory only: nothing of a visit is
// kept on the phone. What of it the page has to say is decided in waiting.ts.
import { useCallback, useSyncExternalStore } from 'react'

import type {
  LineAnswerIn,
  VisitAddIn,
  VisitAnswerOut,
  VisitLineOut,
  VisitOut,
  VisitSettledOut,
} from '../api/types.ts'
import { sameStrength } from './strength.ts'

export type Form = 'typed' | 'stopped' | 'which' | 'wrong' | 'day'

export type Draft = {
  // As typed; absent while the person has typed nothing.
  name?: string
  dose?: string
  // What the form had filled in by itself: only a difference from it is typed.
  filled?: { name: string; dose: string }
  // "Stopped" was tapped, and the note had no stop: which one is still to be said.
  asked?: true
  // What that tap was about, where its row had one medicine: it is the same wherever it is asked.
  of?: { name: string; dose?: string }
  // Where it was begun elsewhere: new each time, or a form that is open would not show it.
  from?: string
}
type Drafts = Partial<Record<Form, Draft>>

export type Sent = {
  body: LineAnswerIn | VisitAddIn
  words: string
  // The visit it was sent on: only one that was read later can prove that it got through.
  on: VisitOut
  // What the line's answer was, and the added lines there were, when it was sent.
  was: VisitAnswerOut | null
  had: string[]
  // Of a new medicine: the code it was sent with.
  once?: string
  // What the row's forms held when it was sent.
  drafts?: Drafts
  // The Mac did not take it: somebody else was faster. What is there now is not from this.
  refused?: true
}

/** The row as it was: what it was called, and the names to find what took its place. */
export type About = {
  label: string
  names: string[]
  part?: VisitLineOut['part']
  // What was heard and printed: a saved note has them too, but no keys.
  words?: string | null
  heard?: VisitLineOut['heard']
  paper?: VisitLineOut['paper']
}

export type Held = About & {
  // Of the form for a new medicine: the codes of what it has added, the last one last. By them it
  // knows its own rows, whatever they say by now and whoever else added one of that name.
  own?: string[]
  form?: Form // the one that is open
  // What each form of the row holds: going to another does not drop it.
  drafts?: Drafts
  // The answer that was sent and is not yet seen in the visit.
  sent?: Sent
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

export function useHeld(visit: string): Store {
  return useSyncExternalStore(
    subscribe,
    useCallback(() => visits.get(visit) ?? EMPTY, [visit]),
  )
}

// The rows whose other lines are shown too, by visit.
const unfolded = new Map<string, ReadonlySet<string>>()

export function unfold(visit: string, row: string, open: boolean): void {
  const rows = new Set(unfolded.get(visit))
  if (open) rows.add(row)
  else rows.delete(row)
  unfolded.set(visit, rows)
  for (const listener of listeners) listener()
}

export function useUnfolded(visit: string, row: string): boolean {
  return useSyncExternalStore(
    subscribe,
    useCallback(() => unfolded.get(visit)?.has(row) === true, [visit, row]),
  )
}

// How often the page itself emptied or filled the form for a new medicine, so that it starts again.
const rounds = new Map<string, number>()

export function addRound(visit: string): number {
  return rounds.get(visit) ?? 0
}

const startAgain = (visit: string): unknown => rounds.set(visit, addRound(visit) + 1)

type Once = { once: string; had: string[] }

// The code each form for a new medicine sends with every try, by visit and key: the Mac adds what
// has the same one once, also when the first reply was lost, and shows it on the row. With it the
// added lines that there were at the first try: the same that came since is not missing, whoever
// gave it.
const codes = new Map<string, Record<string, Once>>()

export function onceFor(visit: string, key: string, had: string[]): Once {
  const of = codes.get(visit) ?? {}
  const one = of[key] ?? { once: crypto.randomUUID(), had }
  codes.set(visit, { ...of, [key]: one })
  return one
}

/** The form is done with: the next medicine gets a code of its own. */
export function newOnce(visit: string, key: string): void {
  const { [key]: _old, ...rest } = codes.get(visit) ?? {}
  codes.set(visit, rest)
}

/** A form that stops a medicine. */
export const isStop = (form: Form): boolean =>
  form === 'stopped' || form === 'which' || form === 'wrong'

// A line that may name two medicines: an answer about one says nothing about the other.
export const isUnplaced = (part: VisitLineOut['part'] | undefined): boolean =>
  part === 'unplaced' || part === 'doubted'
export const loose = (line: VisitLineOut): boolean => isUnplaced(line.part) || line.about !== null

export const isMedicine = (part: VisitLineOut['part'] | undefined): boolean =>
  part === undefined ||
  !['missing', 'test', 'next_visit', 'reason', 'finding', 'last'].includes(part)

// A new medicine: from its own form, or from what was typed on a row.
export const isAdd = (key: string): boolean => key === 'add' || key.startsWith('add|')
export const addKey = (row: string, form: Form, name: string): string =>
  `add|${row}|${form}|${name}`
/** The row a key belongs to. */
export const rowKey = (key: string): string => (key.startsWith('add|') ? key.split('|')[1]! : key)

/** The codes of what the form for a new medicine added itself, the last one last. What it sent
 * without a reply is one of them as soon as a row shows its code. */
export const ownCodes = ({ own = [], sent }: Held): (string | undefined)[] => [...own, sent?.once]

/** Whether the form for a new medicine added this row itself. */
export const isOwnRow = (form: Held | undefined, { once }: VisitLineOut): boolean =>
  once !== null && form !== undefined && ownCodes(form).includes(once)

const withOwn = (form: Held, once: string): Held => ({
  ...form,
  own: [...(form.own ?? []).filter((code) => code !== once), once],
})

/** Whether a form holds anything but what it filled in by itself: an emptied field counts. */
export function changed({ name, dose, filled }: Draft): boolean {
  return (
    (name !== undefined && name.trim() !== (filled?.name ?? '')) ||
    (dose !== undefined && dose.trim() !== (filled?.dose ?? ''))
  )
}

/** The words of a changed form; none where something was only emptied. */
export function draftText(draft: Draft): string {
  if (!changed(draft)) return ''
  const name = draft.name?.trim()
  const dose = draft.dose?.trim()
  if (name !== undefined && name !== (draft.filled?.name ?? ''))
    return [name, dose].filter(Boolean).join(' ')
  return dose !== undefined && dose !== (draft.filled?.dose ?? '') ? dose : ''
}

/** A stop that was tapped, and which one is not said yet. */
export const asks = (draft: Draft): boolean => draft.asked === true && draftText(draft) === ''

export function draftsOf(held: Held | undefined): [Form, Draft][] {
  return Object.entries(held?.drafts ?? {}) as [Form, Draft][]
}

type Given = { choice: string | null; text?: string | null; dose?: string | null }

/** Whether the answer is the one that was sent: choice, words and strength. */
function matches(answer: Given | null | undefined, body: Sent['body']): boolean {
  if (answer == null || answer.choice !== body.choice) return false
  if (body.text != null && answer.text !== body.text) return false
  if (body.dose != null)
    return body.choice === 'stopped'
      ? sameStrength(answer.dose ?? '', body.dose)
      : answer.dose === body.dose
  // A stop sent without a strength can come back with the row's own.
  return body.text == null || body.choice === 'stopped' || answer.dose === null
}

/** The words of the form for a new medicine, beside the button that was tapped for them: a stop
 * stays one until the other button is tapped. */
export function tapped(body: VisitAddIn): { form: Form; drafts: Drafts } {
  const form = body.choice === 'stopped' ? 'stopped' : 'typed'
  return { form, drafts: { [form]: { name: body.text, dose: body.dose ?? '' } } }
}

/** Whether a form says what an answer says: its choice, name and strength; a stop without a name
 * is said by any stop, but for one of another strength than it was about. The form for a new
 * medicine has a button for each choice. */
export function says(form: Form, draft: Draft, given: Given, either = false): boolean {
  if (asks(draft)) return given.choice === 'stopped' && isSameDose(draft.of?.dose, given.dose)
  return (
    (either || given.choice === (isStop(form) ? 'stopped' : 'typed')) &&
    given.text != null &&
    draft.name?.trim() === given.text &&
    (isStop(form) && !either
      ? saysDose(draft, given)
      : (draft.dose?.trim() ?? '') === (given.dose ?? ''))
  )
}

/** Whether a stop has the strength that was asked for, if one was. */
export const isSameDose = (asked: string | null | undefined, dose?: string | null): boolean =>
  asked == null || sameStrength(asked, dose ?? '')

/** On a row a stop without a strength is said by one that has the row's own, but not where a
 * strength that stood in the form was emptied. */
const saysDose = ({ dose, filled }: Draft, given: Given): boolean =>
  dose?.trim() ? sameStrength(dose, given.dose ?? '') : !filled?.dose || given.dose == null

export const alike = (a: string | null | undefined, b: string): boolean =>
  a?.toLowerCase() === b.toLowerCase()

// How a strength begins, printed or as it was said.
const STRENGTH =
  /^ (\d|(an? )?(half|quarter|hundred)|point|zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thir|fif|twen|forty)/

/** Whether a line that keeps an answer is about the medicine of this name. It is called by the
 * name with its strengths, "Telma 40 mg / 80 mg"; "Telma H 40 mg" is another medicine. */
export function isAbout(about: string | null, name: string): boolean {
  if (about === null || !alike(about.slice(0, name.length), name)) return false
  const rest = about.slice(name.length)
  return rest === '' || STRENGTH.test(rest)
}

/** The strengths that such a line was about. */
export const aboutDoses = (about: string, name: string): string[] =>
  isAbout(about, name)
    ? about
        .slice(name.length)
        .split(' / ')
        .flatMap((dose) => dose.trim() || [])
    : []

/** Whether a line of a saved note is about this medicine. */
export const isIn = (l: VisitSettledOut, name = ''): boolean =>
  isAbout(l.about, name) || [l.name, l.heard?.name, l.paper?.name].some((n) => alike(n, name))

/** Whether the row itself is still there: by its key, or in a saved note by its records. One that
 * was added has none, only its name. */
const hasRow = (visit: VisitOut, key: string, held: Held): boolean =>
  visit.lines.some((l) => l.key === key) ||
  visit.settled.some(
    (l) =>
      recordsOf(l) === recordsOf(held) &&
      (held.part !== 'added' || held.names.some((n) => isIn(l, n))),
  )

type Records = Pick<VisitSettledOut, 'heard' | 'paper'>
type OnRow = Given & Partial<Records>
const recordsOf = ({ heard, paper }: Partial<Records>): string =>
  JSON.stringify([paper?.name, paper?.dose, heard?.name, heard?.doses])

/** A stop without a name is about the medicine of its row, where that has no other name. */
function named(given: OnRow, name: string | null | undefined): Given {
  if (given.choice !== 'stopped' || given.text != null) return given
  const names = [given.heard?.name, given.paper?.name].filter((n) => n != null)
  return names.length > 0 && names.every((n) => alike(name, n)) ? { ...given, text: name } : given
}

const answerOn = (line: VisitLineOut | undefined): OnRow | null =>
  line?.answer ? { ...line.answer, heard: line.heard, paper: line.paper } : null

/** The answers of a saved note about what is held here. Its lines have no keys any more: the row
 * itself is the one with the same records, or else any that has the name. */
function saved(visit: VisitOut, held: Held, name = held.label): OnRow[] {
  const about = visit.settled.filter(
    (l) =>
      (held.part === 'last' && l.part === 'last') ||
      (held.words && l.words === held.words) ||
      alike(l.words, held.label) ||
      [name, ...held.names].some((n) => isIn(l, n)),
  )
  const own = about.filter((l) => recordsOf(l) === recordsOf(held))
  const rows = own.length > 0 ? own : about
  return rows.map((l) => ({ ...l, text: l.name ?? l.day }))
}

/** Nothing of it can be changed here any more. */
export const isClosed = (visit: VisitOut): boolean =>
  visit.state === 'confirmed' || visit.locked !== null

/** Whether a visit that is closed says of this medicine that it is taken, or stopped, on whatever
 * row: by its name, and with its strength where one is given. */
export function tellsOf(
  visit: VisitOut,
  { part }: Held,
  stop: boolean,
  name = '',
  dose = '',
): boolean {
  if (!isClosed(visit) || !isMedicine(part) || name === '') return false
  const told: Pick<VisitSettledOut, 'choice' | 'name' | 'dose' | 'heard' | 'paper'>[] =
    visit.state === 'confirmed'
      ? visit.settled
      : visit.lines.flatMap(({ answer, heard, paper }) =>
          answer === null ? [] : [{ ...answer, name: answer.text, heard, paper }],
        )
  return told.some(
    (l) =>
      (stop ? ['stopped'] : ['paper', 'heard', 'typed']).includes(l.choice) &&
      alike(l.name ?? l.heard?.name ?? l.paper?.name, name) &&
      (dose === '' || sameStrength(l.dose ?? '', dose)),
  )
}

/** The one name a row had, if it had one: a stop without a name is about that. */
export const onlyName = ({ names }: Held): string | undefined =>
  names.every((n) => alike(n, names[0]!)) ? names[0] : undefined

/** Whether a stop with this name is about the row it stands on. */
const isOwn = ({ part, names }: Held, name?: string | null): boolean =>
  part === 'medicine' && names.some((n) => alike(name, n))

/** The one strength that was printed and heard, under this name where one is given. None where there
 * are two: nobody knows which of them is meant. */
export function onlyDose({ paper, heard }: Partial<Records>, name?: string): string | undefined {
  const of = [paper, heard].map((its) => name === undefined || alike(its?.name, name))
  const doses = [of[0] ? paper?.dose : null, ...((of[1] && heard?.doses) || [])]
  const [first, ...rest] = doses.filter((dose) => dose != null)
  return rest.every((dose) => sameStrength(dose, first!)) ? first : undefined
}

/** The strength that a stop tapped on this row is about, as the person sees it there: the one that
 * was given for this medicine on the row before, else the only one it shows. The Mac finds the same
 * one; said with the tap it cannot become that of an answer the person has not seen. */
export function seenDose(line: VisitLineOut, name?: string): string | undefined {
  const { answer, paper, heard } = line
  const own = heard?.name ?? paper?.name ?? answer?.text ?? ''
  const isGiven = answer !== null && ['typed', 'stopped'].includes(answer.choice)
  const isIts = isGiven && alike(answer.text ?? own, name ?? own)
  return (isIts ? answer.dose : null) ?? onlyDose(line, name)
}

/** The stop without a name that is still asked here, if one is, and the form it is asked in. */
export const questionOf = (held: Held | undefined): [Form, Draft] | undefined =>
  draftsOf(held).find(([, draft]) => asks(draft))

/** Whether the row of a stop without a name says that another medicine than its own was stopped:
 * that is not this stop, whoever gave it and whatever became of this one. */
export const isOther = ({ part, names }: About, name?: string | null): boolean =>
  part === 'medicine' && name != null && !names.some((n) => alike(name, n))

/** Whether the visit has what was sent. */
function inVisit(visit: VisitOut, key: string, held: Held, sent: Sent): boolean {
  const { body, was, had, refused } = sent
  const stop = body.choice === 'stopped'
  // A stop without a name is about its row; only where that is gone, about the medicine.
  const isThere = hasRow(visit, key, held)
  const name = body.text ?? (stop && !isThere ? onlyName(held) : undefined)
  // A stop with the name of its own row is about that row, not about the other strength.
  const own = stop && isThere && isOwn(held, body.text)
  const dose = body.dose ?? (stop && body.text == null ? onlyDose(held) : undefined)
  if (!own && tellsOf(visit, held, stop, name, dose ?? '')) return true
  // Any other stop there is one of another strength.
  if (body.text == null && name !== undefined) return false
  const isIt = (given: OnRow | null): boolean =>
    given !== null &&
    matches(named(given, body.text), { ...body, dose }) &&
    !(stop && body.text == null && isOther(held, given.text))
  if (visit.state === 'confirmed') {
    const now = saved(visit, held, body.text ?? held.label)
    const taken = was === null ? undefined : { ...was, dose: was.dose ?? undefined }
    return body.choice === null
      ? taken === undefined || !now.some((given) => matches(given, taken))
      : now.some(isIt)
  }
  if (isAdd(key))
    return visit.lines.some(
      (l) =>
        ((l.part === 'added' && !had.includes(l.key)) ||
          // or as the answer of the line it was sent beside, whoever gave it
          l.key === rowKey(key)) &&
        matches(l.answer, body),
    )
  const answer = answerOn(visit.lines.find((l) => l.key === key))
  if (body.choice !== null) return isIt(answer)
  // Taken back: the line holds what it did not hold before, or is gone, as one that was added is
  // then. Where somebody else was faster, that is their answer, and this one was not taken back.
  if (refused || held.part === 'added') return answer == null
  return (
    answer == null ||
    answer.choice !== was?.choice ||
    answer.text !== was?.text ||
    answer.dose !== was?.dose
  )
}

/** Keeps what is not over. Nothing is kept of a row with nothing in it. */
function keep(
  visit: string,
  key: string,
  held: Held,
  stays: (form: Form, draft: Draft) => boolean,
): void {
  const drafts: Drafts = Object.fromEntries(draftsOf(held).filter((at) => stays(...at)))
  // A form that is open stays, unless what it held is over.
  const open = held.form
  const form =
    open !== undefined && (held.drafts?.[open] === undefined || drafts[open]) ? open : undefined
  const empty = form === undefined && Object.keys(drafts).length === 0 && held.sent === undefined
  // Its words are done with, or went on elsewhere: the form for a new medicine starts again.
  const gone = empty || Object.keys(drafts).length < draftsOf(held).length
  if (key === 'add' && gone) startAgain(visit)
  if (key === 'add' && empty) newOnce(visit, key)
  hold(visit, key, empty ? null : { ...held, form, drafts })
}

// What ends an entry. All of it is here, and nothing else ends one: not a row that changes,
// settles by itself, folds into "only noise" or goes.
//
// (a) The Mac has that very answer. What is dropped with it is only what says the same.
// (b) On a row of one medicine, a test or a day, another answer of the person got through. What
//     was typed or asked there after that answer was sent is no part of it, and stays.
// (c) The person's own tap on something that says so ("Leave it out", "Not stopped", "Hear it
//     again", signing out), or emptying what they typed.
//
// A stop that was refused, or begun and not said, ends only by "Not stopped", "Leave it out" or
// its arrival in the visit: (b) does not end it, nor does looking at it again or opening another
// form. It stays the open question of its row.

/** (a) and (b): what was sent for this key is in the visit. `line` is the row as it was then. Where
 * another row says it, only (a). */
export function gotThrough(
  visit: string,
  key: string,
  line: VisitLineOut | undefined,
  isThere = true,
): void {
  const held = heldNow(visit, key)
  if (isAdd(key)) newOnce(visit, key)
  if (held?.sent === undefined) return
  const { body, drafts: then, once } = held.sent
  const rest = { ...held, sent: undefined }
  if (key === 'add') {
    // Words typed in the form since can be about the medicine that is there now.
    keep(visit, key, withOwn(rest, once!), (...at) => !says(...at, body, true))
  } else if (isAdd(key)) {
    hold(visit, key, null)
    const later = (...at: [Form, Draft]): boolean => !says(...at, body)
    const from = heldNow(visit, rowKey(key))
    if (from !== undefined) keep(visit, rowKey(key), from, later)
    // So do words for the same medicine in the form for a new one.
    const form = heldNow(visit, 'add')
    if (draftsOf(form).some(([, { name }]) => alike(name?.trim(), body.text!)))
      keep(visit, 'add', withOwn(form!, once!), later)
  } else if (body.choice === null) {
    keep(visit, key, rest, () => true) // taking back says nothing about what was typed
  } else {
    // A saved note has no lines: what kind of row it was is kept with what is held.
    const one = isThere && (line === undefined ? !isUnplaced(held.part) : !loose(line))
    const other = (form: Form): boolean => isStop(form) && body.choice !== 'stopped'
    const stays = (form: Form, draft: Draft): boolean =>
      (changed(draft) || draft.asked === true) &&
      (one ? then?.[form] !== draft || other(form) : !says(form, draft, body))
    // An open form closes with the answer; a stop that has no name yet stays open.
    const open = held.form === undefined ? undefined : held.drafts?.[held.form]
    const form = open !== undefined && (one || open.asked) && stays(held.form!, open)
    keep(visit, key, { ...rest, form: form ? held.form : undefined }, stays)
  }
}

/** (a): the visit was read again, or an answer is back, and then `only` that one is looked at: what
 * is typed elsewhere is held against the next visit. Says which keys are over. */
export function settleHeld(visit: VisitOut, busy: string[], only?: string[]): string[] {
  const over: string[] = []
  for (const key of Object.keys(visits.get(visit.id) ?? EMPTY)) {
    // As it is by now: what one of them ends can end words of another.
    const held = heldNow(visit.id, key)
    if (held === undefined || busy.includes(key) || only?.includes(key) === false) continue
    const line = visit.lines.find((l) => l.key === rowKey(key))
    if (held.sent && held.sent.on !== visit && inVisit(visit, key, held, held.sent)) {
      over.push(key)
      // It was the answer already: that it is there says nothing about what else was typed.
      if (matches(held.sent.was, held.sent.body)) hold(visit.id, key, { ...held, sent: undefined })
      else gotThrough(visit.id, key, line, hasRow(visit, key, held))
    }
    // Its code is used up: the form had added a medicine with it, and no reply came. That one
    // stands.
    else if (held.sent?.refused && held.sent.on !== visit && isAdd(key)) {
      newOnce(visit.id, key)
      if (key === 'add') hold(visit.id, key, withOwn(held, held.sent.once!))
    }
    // The same given by somebody else.
    const now = heldNow(visit.id, key)
    const answers = visit.state === 'confirmed' ? saved(visit, held) : [answerOn(line)]
    const answersIt = (form: Form, draft: Draft, at: OnRow): boolean =>
      says(form, draft, named(at, draft.name?.trim())) &&
      // Which one was stopped is not answered by a medicine that the row does not have.
      !(asks(draft) && isOther(held, at.text))
    const same = (form: Form, draft: Draft): boolean => {
      const { name, dose } = (asks(draft) ? draft.of : draft) ?? {}
      return (
        answers.some((at) => at !== null && answersIt(form, draft, at)) ||
        (!(isStop(form) && isOwn(held, name?.trim()) && hasRow(visit, key, held)) &&
          tellsOf(visit, held, isStop(form), name?.trim(), dose?.trim()))
      )
    }
    if (now !== undefined && draftsOf(now).some((at) => same(...at)))
      keep(visit.id, key, now, (form, draft) => !same(form, draft))
  }
  return over
}

/** Somebody else was faster with this row. */
export function refuse(visit: string, key: string): void {
  const held = heldNow(visit, key)
  if (held?.sent !== undefined) hold(visit, key, { ...held, sent: { ...held.sent, refused: true } })
}

/** (c): the person drops one form of a row, or the answer that was sent and what says the same. */
export function leaveOut(visit: string, key: string, form?: Form): void {
  const held = heldNow(visit, key)
  if (held === undefined) return
  if (form !== undefined) {
    // A stop without a name is one question, in whichever forms of the row it stands.
    const isAll = asks(held.drafts?.[form] ?? {})
    return keep(visit, key, held, (at, draft) => at !== form && !(isAll && asks(draft)))
  }
  const body = held.sent?.body
  const row = rowKey(key)
  const stays = (at: Form, draft: Draft): boolean =>
    body === undefined || !says(at, draft, body, key === 'add')
  keep(visit, key, { ...held, sent: undefined }, stays)
  const from = row === key ? undefined : heldNow(visit, row)
  if (from !== undefined) keep(visit, row, from, stays)
}

/** A refused answer is given anew, and what its forms hold stays. For a stop see `goOn`. */
export function unsend(visit: string, key: string): void {
  const held = heldNow(visit, key)
  if (held !== undefined) keep(visit, key, { ...held, sent: undefined }, () => true)
}

/** A new medicine that was not saved is in its form again, which can hold another one since. A stop
 * is one there too, whatever was tapped for the same words since. */
export function writeAgain(visit: string): void {
  const held = heldNow(visit, 'add')
  if (held?.sent === undefined) return
  const body = held.sent.body as VisitAddIn
  if (draftsOf(held).some((at) => says(...at, body, true))) {
    if (body.choice === 'stopped') hold(visit, 'add', { ...held, ...tapped(body) })
    return unsend(visit, 'add')
  }
  startAgain(visit)
  hold(visit, 'add', { ...held, label: body.text, ...tapped(body), sent: undefined })
}

/** (c): "Not stopped" drops the question and what was typed in it. */
export function notStopped(visit: string, key: string): void {
  const held = heldNow(visit, key)
  if (held !== undefined) keep(visit, key, { ...held, form: undefined }, (form) => !isStop(form))
}

/** (c): signing out, or "Hear it again". */
export function clearHeld(visit?: string): void {
  if (visit === undefined) {
    visits.clear()
    rounds.clear()
    codes.clear()
    unfolded.clear()
  } else {
    visits.delete(visit)
    codes.delete(visit)
    unfolded.delete(visit)
  }
  for (const listener of listeners) listener()
}
