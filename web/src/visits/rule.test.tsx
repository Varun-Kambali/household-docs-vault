// One rule for the check screen, walked at random. Whatever a person sent, typed or tapped is at
// every moment (a) in the visit as the Mac has it, (b) said beside Save as not in the note yet,
// with a button that does something about it, or (c) dropped by their own tap on what says so.
// While anything is in (b), Save waits, and else it does not. The test keeps its own record of
// what the person did, and a stand-in for the Mac that refuses, loses and delays, and in which
// other people answer, file another prescription and save the note. Nor is anything written that
// the person could not know: an answer over one that was not on the page, or one medicine twice.
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import served from '../../fixtures/visits.json'
import type { VisitAnswerOut, VisitLineOut, VisitOut } from '../api/types.ts'
import { stubApi, type Call, type Reply } from '../test/api.ts'
import { clearHeld } from './held.ts'
import { VisitPage } from './VisitPage.tsx'

const WALKS = Number(import.meta.env.VITE_RULE_WALKS ?? 30)
const FIRST = Number(import.meta.env.VITE_RULE_FIRST ?? 1)
const STEPS = 45
const SERVED = served as unknown as Record<string, VisitOut>
// With a line that may name two medicines, one that is there to keep an answer, two rows of one
// medicine, a row of two names, folded lines, and one medicine under two names.
const VISITS = ['', '-failed', '-kept', '-twice', '-odd', '-lines', '-sixteen', '-pair'].map(
  (name) => `doc-visit${name}`,
)
const FIRST_PAPER = SERVED['doc-visit']!.lines[0]!.paper!
const NAMES = ['Telma', 'Clopidogrel', 'Ecosprin', 'Atorvas', 'Dolo', '']
const DOSES = ['', '20', '40', '75']
const DAYS: Record<string, string> = { '2027-01-05': '5 January', '2027-01-09': '9 January' }

beforeEach(() => {
  let at = 0
  // A person is slower than the half second a moved page holds its buttons for.
  vi.spyOn(performance, 'now').mockImplementation(() => (at += 1000))
  Element.prototype.scrollIntoView = vi.fn<() => void>()
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined)
  URL.createObjectURL = vi.fn<() => string>(() => 'blob:page')
  URL.revokeObjectURL = vi.fn<() => void>()
})
afterEach(() => clearHeld())

function random(seed: number) {
  let at = Math.imul(seed, 2654435761)
  const next = (): number => {
    at = (at + 0x6d2b79f5) | 0
    let t = Math.imul(at ^ (at >>> 15), 1 | at)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  next()
  return { next, of: <T,>(list: readonly T[]): T => list[Math.floor(next() * list.length)]! }
}

type Refusal = { status: number; body: { detail: string } }
type Body = {
  choice: string | null
  text?: string
  dose?: string
  shown?: string | null
  at?: number[]
  once?: string
}
/** What a stop without a name is about; the strength is empty where the row showed none, or two. */
type Stop = { name: string; dose: string }
/** What one form of a row holds. */
type Form = {
  row: string // its key, or "add"
  kind: string
  name: string
  dose: string
  filled: string // what it holds by itself
  asked: boolean // "Stopped" was tapped, and which one is still to be said
  of?: Stop | undefined // what that tap was about, where the row had one medicine
  dosed: boolean // it has a field for the strength
}
type Sent = {
  id: string
  row: string
  body: Body
  was: VisitAnswerOut | null
  on: VisitOut // the page as it was: only what is read later can prove that it got through
  lines: VisitLineOut[] // the visit when it was tapped, and what the forms held
  forms: Form[]
  label: string // of the button
  refused?: true // the Mac said that somebody else was faster
}
/** What a closed visit says of one row. */
type Told = Pick<VisitOut['settled'][number], 'choice' | 'name' | 'dose' | 'paper' | 'heard'> & {
  key?: string
}
/** One thing that is not in the note. */
type Item = { id: string; row: string; sent?: Sent; form?: Form; nowhere?: true }
// The form for a new medicine is one, whichever of its buttons was tapped.
const idOf = ({ row, kind }: Form): string => `${row} ${row === 'add' ? 'form' : kind}`
const saidId = (el: HTMLElement | null | undefined): string | undefined =>
  el?.dataset['id']?.replace(/^add (typed|stopped)$/, 'add form')

const all = <T extends HTMLElement>(selector: string, root: ParentNode = document) => [
  ...root.querySelectorAll<T>(selector),
]
const words = (el: Element): string => el.textContent?.trim() ?? ''
const byWords = (text: string) =>
  all<HTMLButtonElement>('button').find((button) => words(button) === text)
const rowEl = (key: string) =>
  document.querySelector<HTMLElement>(key === 'add' ? '.visit-add' : `[data-key="${key}"]`)
const openRow = () =>
  document.querySelector('.visit-row details[open]')?.closest<HTMLElement>('[data-key]') ?? null
const keyOf = (row: HTMLElement): string => row.dataset['key'] ?? 'add'

async function settle(): Promise<void> {
  for (let i = 0; i < 3; i += 1) await act(() => new Promise<void>((done) => setTimeout(done, 0)))
}

const unplaced = (l: VisitLineOut): boolean => l.part === 'unplaced' || l.part === 'doubted'
// A line that may name two medicines: an answer about one of them says nothing about the other.
const loose = (l: VisitLineOut): boolean => unplaced(l) || l.about !== null
const lastOf = (l: VisitLineOut) => l.choices.at(-1)!.choice
const isTick = (l: VisitLineOut | undefined): boolean =>
  l?.part === 'reason' || l?.part === 'finding'
const isAdd = (id: string): boolean => /^add[ |].*sent$/.test(id)
const isStop = (kind: string): boolean => ['stopped', 'which', 'wrong'].includes(kind)
/** Whether a row is about this medicine: by its records, its answer, or the answer it keeps. */
const isAbout = (l: VisitLineOut, name: string): boolean =>
  ['medicine', 'added', 'unplaced', 'doubted'].includes(l.part) &&
  [l.paper?.name, l.heard?.name, l.answer?.text, l.about?.replace(/ \d.*$/, '')].some(
    (n) => n?.toLowerCase() === name.toLowerCase(),
  )
const figure = (given: string | null | undefined) => /\d+/.exec(given ?? '')?.[0]
/** What an answer says and nothing beside it, else all that was printed or heard. */
const strengthsOf = ({ answer, paper, heard }: VisitLineOut) =>
  (answer && !['ask', 'mentioned', 'not_medicine'].includes(answer.choice)
    ? [answer.dose]
    : [paper?.dose, ...(heard?.doses ?? [])]
  )
    .map(figure)
    .filter(Boolean)
/** The strengths that a row shows: of its answer where that has one, else of the answer about this
 * medicine that it keeps, or all that was printed and heard. */
const shownOn = (l: VisitLineOut, name: string): (string | undefined)[] => {
  const given = strengthsOf(l)
  if (given.length > 0) return given
  const kept = [...(l.about?.matchAll(/ (\d+)/g) ?? [])].map(([, of]) => of)
  if (l.about === null) return strengthsOf({ ...l, answer: null })
  return isAbout({ ...l, answer: null }, name) ? kept : []
}
/** The name of a row that has one. */
const nameOf = (l: VisitLineOut | undefined): string | undefined => {
  if (l?.part !== 'medicine' || l.about !== null) return undefined
  const [name, other] = [l.paper?.name, l.heard?.name].filter((n) => n != null)
  return other === undefined || other.toLowerCase() === name!.toLowerCase() ? name : undefined
}
/** The one strength that stands on a row for this name, as the Mac finds it too: what a person gave
 * there for it, else what was printed and heard, where that is one. */
const strengthOn = (l: VisitLineOut, name = l.heard?.name ?? l.paper?.name ?? ''): string => {
  const isIt = (of: string | null | undefined): boolean => of?.toLowerCase() === name.toLowerCase()
  const { answer, paper, heard } = l
  const isGiven = answer?.choice === 'typed' || answer?.choice === 'stopped'
  if (isGiven && answer.dose !== null && isIt(answer.text ?? heard?.name ?? paper?.name))
    return answer.dose
  const known = [isIt(paper?.name) ? paper!.dose : null, ...(isIt(heard?.name) ? heard!.doses : [])]
  const [first, ...rest] = known.filter((of) => of != null)
  return first !== undefined && rest.every((of) => figure(of) === figure(first)) ? first : ''
}
/** Only a printed medicine that nobody asks about has no form for other words. */
const hasForm = (l: VisitLineOut): boolean => l.choices.some((c) => c.choice === 'typed')
const isOne = (a: string | null | undefined, b: string): boolean => figure(a) === figure(b)
/** The rows that a medicine typed in the form for a new one is already, in the order of the page.
 * This repeats a rule of the page (`rowOf` in waiting.ts), so a walk cannot find a mistake in the
 * rule itself: that is what the tests of the form for a new medicine are for, and the two checks in
 * `follow`, which look only at what was typed and at what the row shows. */
const rowsOf = (lines: VisitLineOut[], { name, dose, kind }: Form): VisitLineOut[] => {
  const called = lines.filter(
    (l) =>
      l.choices.length > 0 &&
      isAbout(l.answer?.text ? { ...l, paper: null, heard: null, about: null } : l, name),
  )
  // A stop of one strength is no answer for another one on the same row.
  const same = called.filter((l) => {
    if (dose === '' || kind !== 'stopped')
      return dose === '' || strengthsOf(l).includes(figure(dose))
    const shown = shownOn(l, name)
    return shown.length > 0 && shown.every((of) => of === figure(dose))
  })
  // A row without a strength takes the one that was typed, where it has a form for it.
  const none = called.filter((l) =>
    kind === 'stopped' ? shownOn(l, name).length === 0 : strengthsOf(l).length === 0 && hasForm(l),
  )
  const rows = same.length > 0 ? same : none
  return [...rows.filter((l) => !unplaced(l)), ...rows.filter(unplaced)]
}
const textOf = ({ name, dose, filled }: Form): string => {
  if (`${name}|${dose}` === filled) return ''
  return name === filled.split('|')[0] ? dose : [name, dose].filter(Boolean).join(' ')
}
const isChanged = ({ name, dose, filled }: Form): boolean => `${name}|${dose}` !== filled
const recordsOf = ({ paper, heard }: Pick<VisitLineOut, 'paper' | 'heard'>): string =>
  JSON.stringify([paper?.name, paper?.dose, heard])

/** Another strength with the other button is a change of dose: both lines are meant. */
const isOtherDose = ({ answer }: VisitLineOut, kind: string, dose: string): boolean =>
  (answer?.choice === 'stopped') !== (kind === 'stopped') &&
  Boolean(answer?.dose && dose) &&
  figure(answer!.dose) !== figure(dose)

/** What a form of this row holds before anything is typed. */
function fills(line: VisitLineOut | undefined, kind: string, of?: Stop): string {
  if (line === undefined) return '|'
  // At a line that is no row a stop that came from one has its name and strength.
  if (kind === 'stopped' && unplaced(line) && of !== undefined) return `${of.name}|${of.dose}`
  const { answer, heard, paper, part } = line
  if (part === 'added') return `${answer?.text ?? ''}|${answer?.dose ?? ''}`
  if (isStop(kind)) return '|'
  if (part === 'test') return `${answer?.text ?? line.words ?? ''}|`
  if (kind === 'day') return `${answer?.text ?? ''}|`
  if (answer?.choice === 'typed') return `${answer.text ?? ''}|${answer.dose ?? ''}`
  return heard?.name.toLowerCase() === paper?.name?.toLowerCase() ? `${paper?.name ?? ''}|` : '|'
}

/** Whether an answer says what a form says. The form for a new medicine gives both answers. */
function says(form: Form, given: Body | VisitAnswerOut): boolean {
  if (form.asked && textOf(form) === '')
    return given.choice === 'stopped' && (!form.of?.dose || isOne(given.dose, form.of.dose))
  const stop = isStop(form.kind)
  return (
    (form.row === 'add' || given.choice === (stop ? 'stopped' : 'typed')) &&
    given.text === form.name &&
    (!stop || form.row === 'add'
      ? (given.dose ?? '') === form.dose
      : form.dose === ''
        ? !form.dosed || !form.filled.split('|')[1] || given.dose == null
        : figure(given.dose) === figure(form.dose))
  )
}
/** The answer of a row. A stop without a name is about the one medicine of the row. */
const answerOn = (line: VisitLineOut | undefined, name = ''): VisitAnswerOut | null => {
  if (!line?.answer || line.answer.choice !== 'stopped' || line.answer.text !== null)
    return line?.answer ?? null
  const names = [line.paper?.name, line.heard?.name].filter((n) => n != null)
  const isIt = names.length > 0 && names.every((n) => n.toLowerCase() === name.toLowerCase())
  return isIt ? { ...line.answer, text: name } : line.answer
}
/** Whether the row says that another medicine than its own was stopped. That is no answer to a stop
 * without a name. */
const isOther = (line: VisitLineOut | undefined): boolean =>
  line?.part === 'medicine' &&
  line.answer?.choice === 'stopped' &&
  line.answer.text !== null &&
  !isAbout({ ...line, answer: null }, line.answer.text)
/** Whether the answer of a row says what a form holds. */
const saysNow = (line: VisitLineOut | undefined, form: Form): boolean => {
  const answer = answerOn(line, form.name)
  if (answer === null || (form.asked && textOf(form) === '' && isOther(line))) return false
  return says(form, answer)
}
const isAnswer = (answer: VisitAnswerOut | null | undefined, { choice, text, dose }: Body) =>
  answer != null &&
  answer.choice === choice &&
  (text === undefined || answer.text === text) &&
  // A stop sent without a strength can come back with the row's own.
  (dose === undefined
    ? text === undefined || choice === 'stopped' || answer.dose === null
    : choice === 'stopped'
      ? figure(answer.dose) === figure(dose)
      : answer.dose === dose)

const isSame = (a: VisitAnswerOut | null, b: VisitAnswerOut | null): boolean =>
  JSON.stringify([a?.choice, a?.text, a?.dose]) === JSON.stringify([b?.choice, b?.text, b?.dose])
/** The mark of the answer a line shows; none for one that followed by itself. */
const markOf = ({ answer, before }: VisitLineOut): string | null => (before ?? answer)?.mark ?? null

async function walk(seed: number) {
  const rng = random(seed)
  const log: string[] = []
  const visit = rng.of(VISITS)
  let now: VisitOut = { ...structuredClone(SERVED[visit]!), id: 'doc-visit', others: [] }
  // The person's own record.
  const sent = new Map<string, Sent>()
  const forms = new Map<string, Form>()
  const tapped = new Map<string, Pick<Sent, 'lines' | 'forms' | 'label'>>() // on each row, at its last tap
  const added = new Map<string, string>() // what a tap on "Add ..." adds, and from where
  const faults: string[] = []
  let made = 0
  const ownCodes: string[] = [] // the codes of what the form for a new medicine added
  const addedDose = new Map<string, string>() // the strength of a stop that such a tap adds
  const tries = new Map<string, string>() // the lines that a form added, and nobody was told
  const marks = new Set<string | null | undefined>() // of what this phone answered
  const stands = new Set<string>() // what was taken back and has an answer again
  let asAdded: { choice: string; text: string } | null = null // tapped in that form, not sent yet
  const taps = new Set<string>() // rows with a tap of their own that may not be sent yet
  const unfolded = new Set<string>() // the rows whose other lines are shown
  let sends = 0
  let signedOut = false
  let release: (() => void) | null = null // a reply that is on its way
  let flying: Sent | null = null

  const fail = (what: string): void => {
    faults.push(what)
    log.push(`BROKEN ${what}`)
  }
  let view = now // the visit as the page was given it last
  let last = now.lines // before another person saved the note
  const everyRow = new Map(now.lines.map((l) => [l.key, l])) // every row the page ever had
  let away = 0 // for so many steps the phone has no connection
  let deaf = false // what is read does not arrive
  let next: 'ok' | 'lost' | 'refused' | null = null // how the next answer ends, else at random
  const lineAt = (key: string) => view.lines.find((l) => l.key === key)
  const isOpen = (of = view): boolean => of.state === 'to_check' && of.locked === null
  const change = (lines: VisitLineOut[], more: Partial<VisitOut> = {}): void => {
    made += 1
    const left = lines.filter((l) => l.needs && l.answer === null).length
    now = { ...now, ...more, lines, left, seen: `seen-${made}`, nowhere: nowhereOf(lines) }
  }

  // The Mac.

  /** The rows that say they are another one, where that one says so too or is no medicine. The
   * made-up visits have one pair of such rows at most. */
  const nowhereOf = (lines: VisitLineOut[]): string[] => {
    const has = (choice: string) => (l: VisitLineOut) => l.answer?.choice === choice
    const rows = lines.filter((l) => l.other_names.length > 0)
    return rows
      .filter((row) => {
        const others = rows.filter((l) => l !== row)
        const isNone = others.some(has('mentioned')) || others.every(has('not_medicine'))
        return has('mentioned')(row) && isNone
      })
      .map((l) => l.key)
  }
  const newLine = (answer: VisitAnswerOut, once: string | null): VisitLineOut => ({
    ...structuredClone(SERVED['doc-visit']!.lines[0]!),
    ...{ key: `added${made}`, part: 'added', state: null, why: [], heard: null, paper: null },
    ...{ clips: [], needs: false, about: null, answer, once },
    choices: [
      { choice: 'typed', name: null, dose: null },
      { choice: 'stopped', name: null, dose: null },
    ],
  })
  // On half of the visits one medicine was heard with another strength than the printed one.
  const two = now.lines.find(
    (l) => l.part === 'medicine' && l.paper?.dose != null && l.heard?.name === l.paper.name,
  )
  if (two !== undefined && seed % 2 === 0) {
    two.heard = { ...two.heard!, doses: ['85'] }
    const { name, dose } = two.paper!
    two.choices = [
      { choice: 'paper', name, dose },
      { choice: 'heard', name, dose: '85' },
      ...two.choices.filter((c) => !['paper', 'heard'].includes(c.choice)),
    ]
    Object.assign(two, { needs: true, answer: null })
  }
  /** The answer as the Mac writes it down. */
  const answerOf = (line: VisitLineOut | undefined, body: Body): VisitAnswerOut | null => {
    const { choice, text, dose } = body
    if (choice === null) return null
    made += 1
    const offered = line?.choices.find((c) => c.choice === choice && (!dose || c.dose === dose))
    const answer = {
      ...{ choice, text: text ?? offered?.name ?? null, dose: dose ?? offered?.dose ?? null },
      mark: `mark-${made}`,
    } as VisitAnswerOut
    // A stop has the strength of its row, and on a line that keeps an answer the one that was about.
    if (choice === 'stopped' && line?.part === 'medicine')
      answer.dose ??= strengthOn(line, answer.text ?? undefined) || null
    if (choice === 'stopped' && line?.about != null && isAbout(line, answer.text!)) {
      const doses = line.about.slice(answer.text!.length).split(' / ')
      if (doses.length === 1) answer.dose ??= doses[0]!.trim() || null
    }
    return answer
  }
  const store = (key: string | null, body: Body): string | null => {
    const line = now.lines.find((l) => l.key === key)
    const answer = answerOf(line, body)
    if (key === null) {
      const at = now.lines.filter((l) => l.part === 'medicine' || l.part === 'added').length
      const row = newLine(answer!, body.once ?? null)
      change(now.lines.toSpliced(at, 0, row))
      return row.key
    }
    if (line === undefined) return null
    const taken = answer === null && line.part === 'added'
    change(
      now.lines.flatMap((l) => (l !== line ? [l] : taken ? [] : [{ ...l, answer, before: null }])),
    )
    return key
  }
  /** What the Mac says to an answer instead of writing it down: null where it does. */
  const check = (key: string | null, body: Body): Refusal | 'has it' | null => {
    if (!isOpen(now)) return { status: 409, body: { detail: 'It is saved already.' } }
    const late = { status: 409, body: { detail: 'This line was answered meanwhile.' } }
    if (key === null) {
      const first = now.lines.find((l) => body.once !== undefined && l.once === body.once)
      if (first === undefined) return null
      return isSame(first.answer, answerOf(undefined, body)) ? 'has it' : late
    }
    const line = now.lines.find((l) => l.key === key)
    if (line === undefined) return { status: 404, body: { detail: 'That line is gone.' } }
    const byPerson = line.answer?.mark == null ? null : line.answer
    const again = isSame(byPerson, answerOf(line, body))
    const meanwhile = body.shown !== undefined && body.shown !== markOf(line)
    if (meanwhile && !again) return late
    if (line.part === 'last' && body.choice !== null) {
      if (body.at === undefined) {
        fail('answers the last question without its lines')
        return { status: 422, body: { detail: 'Say which lines were in sight.' } }
      }
      if (line.clips.some((c) => !body.at!.includes(c.number)))
        return { status: 409, body: { detail: 'More lines came up meanwhile.' } }
    }
    return meanwhile ? 'has it' : null
  }
  /** Another line stands beside the last question, which is then asked anew. */
  const lineComesUp = (): void => {
    made += 1
    const clip = { number: 900 + made, start: made, end: made + 2, words: `Line ${made}.` }
    log.push(`line ${clip.number} comes up beside the last question`)
    change(
      now.lines.map((l) =>
        l.part === 'last'
          ? { ...l, answer: null, clips: [...l.clips, { ...clip, heard: true, main: true }] }
          : l,
      ),
    )
  }

  // The record: what ends a thing the person did.

  const forget = (row: string, over: (form: Form) => boolean): void => {
    for (const [id, form] of forms) if (form.row === row && over(form)) forms.delete(id)
  }
  const arrived = ({ id, row, body, lines, forms: then }: Sent): void => {
    sent.delete(id)
    tries.delete(id)
    if (body.choice === null) return
    const line = lines.find((l) => l.key === row)
    const one = id === `${row} sent` && line !== undefined && !loose(line)
    // On a row of one medicine it ends what was there when it was tapped, not what came after.
    // Only a stop ends a stop.
    const other = (form: Form) => isStop(form.kind) && body.choice !== 'stopped'
    forget(row, (form) => (one ? then.includes(form) && !other(form) : says(form, body)))
    // What is still in the form for a new medicine is about the one that is a row now.
    const form = forms.get('add form')
    if (row === 'add') adds(body)
    else if (id.startsWith('add|') && form?.name.toLowerCase() === body.text!.toLowerCase()) {
      const isIt = says(form, body) && (form.kind === 'stopped') === (body.choice === 'stopped')
      if (isIt) forms.delete('add form')
      else adds(body)
    }
    newForm()
  }
  const adds = ({ once }: Body): void => void (ownCodes.includes(once!) || ownCodes.push(once!))
  /** The row that the form added itself, last of those with this name. Which one that is the Mac
   * says by its code, also of what had no reply, so this repeats no rule of the page. */
  const ownRow = (name: string): VisitLineOut | undefined =>
    [...ownCodes, sent.get('add sent')?.body.once ?? '']
      .map((once) => view.lines.find((l) => l.once === once && isAbout(l, name)))
      .findLast((l) => l !== undefined)
  /** Whether a line's own "Add" has sent this medicine, and it waits. */
  const isOfLine = (name: string): boolean =>
    [...sent.values()].some((s) => s.id.startsWith('add|') && s.body.text === name)
  /** What the form added itself takes its words, but for a change of dose. What a line sent for the
   * same medicine comes first, and what had no reply is sent again as it is. */
  const takesWords = (name: string, kind: string, dose: string): VisitLineOut | undefined => {
    const old = sent.get('add sent')
    const { choice, text, dose: had = '' } = old?.body ?? {}
    const isAgain = text === name && had === dose && (choice === 'stopped') === (kind === 'stopped')
    const its = isOfLine(name) || (isAgain && !old!.refused) ? undefined : ownRow(name)
    return its && !isOtherDose(its, kind, dose) ? its : undefined
  }
  /** Nothing is left of the form for a new medicine: the next one is another. */
  const newForm = (): void => {
    if (forms.has('add form') || sent.has('add sent')) return
    ownCodes.length = 0
    tries.delete('add sent')
  }
  const inNote = ({ id, row, body, was, lines, refused }: Sent): boolean => {
    const line = lineAt(row)
    const answer = line?.answer
    if (id !== `${row} sent` || row === 'add') {
      const isNew = (l: VisitLineOut) =>
        l.part === 'added' && !lines.some((had) => had.key === l.key)
      // or its own line says it, whoever gave it there
      return view.lines.some((l) => (isNew(l) || l === line) && isAnswer(l.answer, body))
    }
    if (body.choice === null)
      // Where somebody else was faster, the answer that is there is theirs. A medicine that was
      // added is taken out with its row.
      return answer == null || (!refused && line!.part !== 'added' && !isSame(answer, was))
    // Nor is the stop of another medicine this one.
    if (body.choice === 'stopped' && body.text === undefined && isOther(line)) return false
    return isAnswer(answerOn(line, body.text), body)
  }
  /** What the Mac has by now, whoever told it, is over. */
  let synced: VisitOut | null = null
  const sync = (): void => {
    if (view.state === 'confirmed') return // done when it was saved: a saved note has no lines
    for (const one of sent.values())
      if (one !== flying && one.on !== view && inNote(one)) {
        // Taken back, and yet an answer is there: the page may say so.
        if (one.body.choice === null && lineAt(one.row)?.answer) stands.add(one.id)
        // It was the answer already: that says nothing about what else was typed.
        if (isAnswer(one.was, one.body)) sent.delete(one.id)
        else arrived(one)
      }
    // What is typed is held against the visit when the page is told of it, not at every key.
    const isNew = view !== synced
    synced = view
    for (const [id, form] of forms) {
      if (isNew && saysNow(lineAt(form.row), form)) forms.delete(id)
    }
    newForm()
  }
  /** An answer was not taken, and the visit was read again, or could not be: what its row's forms
   * hold is held against the row too, new or not. */
  let returned: Sent | null = null
  const cameBack = (): void => {
    if (returned === null) return
    const { id, row } = returned
    returned = null
    const line = lineAt(row)
    if (line?.answer != null && id === `${row} sent`) forget(row, (form) => saysNow(line, form))
  }
  /** What waits: one thing is listed once, though it was typed and then sent. */
  const items = (): Item[] => {
    const typed = [...forms.values()].filter((f) => isChanged(f) && !(f.asked && textOf(f) === ''))
    const by = (form: Form) =>
      [...sent.values()].find((s) => s.row === form.row && says(form, s.body))
    const out: Item[] = typed
      .filter((form) => by(form) === undefined)
      .map((form) => ({ id: idOf(form), row: form.row, form }))
    // A stop without a name is one question of its row, in whichever of its forms it stands.
    const asks = [...forms.values()].filter(
      (form) => form.asked && textOf(form) === '' && by(form) === undefined,
    )
    const isSaid = (form: Form) => messages().some((m) => saidId(m) === idOf(form))
    for (const row of new Set(asks.map((form) => form.row))) {
      const those = asks.filter((form) => form.row === row)
      const form = those.find(isSaid) ?? those[0]!
      out.push({ id: idOf(form), row, form })
    }
    for (const one of sent.values())
      // What the form for a new medicine says now stands in place of what was sent from it.
      if (one.id !== 'add sent' || !out.some(({ row }) => row === 'add'))
        out.push({ id: one.id, row: one.row, sent: one })
    const nowhere = isOpen() ? view.nowhere : []
    const left = nowhere.find((key) => lineAt(key)?.paper != null) ?? nowhere[0]
    if (left !== undefined) out.push({ id: `${left} nowhere`, row: left, nowhere: true })
    return out
  }

  /** Whether the form for a new medicine sent this one, and it may be in the visit unseen. */
  const isInForm = (text: string): boolean => {
    const first = sent.get('add sent')
    if (first?.body.text?.toLowerCase() !== text.toLowerCase()) return false
    return first.on === view || items().some(({ id }) => id === 'add sent')
  }

  const give = (): Reply => {
    view = { ...now }
    for (const l of now.lines) everyRow.set(l.key, l)
    return { body: now }
  }
  const dead = (): Promise<Reply> => {
    const gone = Promise.reject<Reply>(new TypeError('Failed to fetch'))
    gone.catch(() => undefined)
    return gone
  }
  const handle = (call: Call): Reply | Promise<Reply> | undefined => {
    if (call.path === '/v1/visits/doc-visit') {
      const isRead = away === 0 && !deaf
      if (isRead) give()
      if (isRead) sync()
      cameBack()
      return isRead ? { body: view } : dead()
    }
    const path = /^\/v1\/visits\/doc-visit\/(lines|confirm)(?:\/(.+))?$/.exec(call.path)
    if (path === null) return undefined
    if (path[1] === 'confirm') {
      if (away > 0) return dead()
      sync()
      const held = items().map(({ id }) => id)
      if (held.length > 0) fail(`saved over ${held.join('; ')}`)
      if ((call.body as { seen: string }).seen !== now.seen)
        return { status: 409, body: { detail: 'Something changed since you looked.' } }
      const open = now.lines.find((l) => l.needs && l.answer === null)
      if (open !== undefined) fail(`saved with a question open: ${open.part}`)
      if (now.nowhere.length > 0) fail(`saved without the medicine of ${now.nowhere.join()}`)
      change([], { state: 'confirmed' })
      return give()
    }
    const key = path[2] === undefined ? null : decodeURIComponent(path[2])
    const body = call.body as Body
    const what = JSON.stringify([body.choice, body.text])
    const from = key === null ? added.get(what) : undefined
    added.delete(what)
    const row = key ?? from?.split('|')[1] ?? 'add'
    if (row === 'add') {
      const { text } = body
      const its = ownRow(text!)
      // What was sent before and had no reply is sent again as it is: it can be there.
      const old = sent.get('add sent')?.body
      const isAgain = old !== undefined && JSON.stringify(old) === JSON.stringify(body)
      if (its && !isAgain && !isOtherDose(its, body.choice!, body.dose ?? ''))
        fail(`adds ${text} once more`)
      const first = [...sent.values()].find((s) => s.id.startsWith('add|') && s.body.text === text)
      if (first !== undefined) fail(`adds ${text} beside ${first.id}`)
      const form = { ...forms.get('add form')!, name: text!, dose: body.dose ?? '' }
      const [is] = rowsOf(tapped.get('add')!.lines, { ...form, kind: body.choice! })
      if (is !== undefined) fail(`adds ${text} beside its row ${is.key}`)
    } else if (key === null) {
      if (isInForm(body.text!)) fail(`adds ${body.text} beside the one from the form`)
    }
    const tap = asAdded?.text === body.text ? asAdded : null
    if (tap !== null && row === 'add') {
      if (tap.choice !== body.choice) fail(`a tap that means ${tap.choice} sends ${body.choice}`)
      asAdded = null
    }
    // That form only adds. Words for a medicine that is a row by now go to the row's own form.
    const isOwn = taps.delete(row)
    if (tap !== null && key !== null && !isOwn) {
      const mark = now.lines.find((l) => l.key === key)?.answer?.mark
      const whose = marks.has(mark) ? 'this phone' : 'somebody else'
      const over = mark == null ? 'answers a row' : `writes over an answer of ${whose}`
      fail(`the form for a new medicine ${over}`)
      return dead()
    }
    const old = sent.get(`${row} sent`)
    const mine = tapped.get(row)!
    const question = mine.forms.find((f) => f.row === row && f.asked && textOf(f) === '')?.of
    // A stop that was not taken can be asked on, or what stands there by now is meant.
    const waited = old && stopOf({ id: old.id, row, sent: old })?.dose
    if (old !== undefined && key !== null) {
      goOn(old)
      mine.forms = [...mine.forms, ...forms.values()]
    }
    if (body.choice === 'typed' && mine.label === 'Use this') {
      // The answer that is given up is the one that stood there when it was tapped.
      const those = [mine.lines.find((l) => l.key === row), lineAt(row)]
      const line = those.find((l) => l !== undefined && markOf(l) === (body.shown ?? null))
      if (line?.answer?.choice === 'stopped' && !loose(line)) fail('"Use this" ends a stop')
    }
    // A form is sent as it stood, its strength too; any other button has words of its own.
    const isForm = row === 'add' || mine.label === 'Use this'
    const typed = mine.forms.filter(
      (f) =>
        f.row === row && f.name === body.text && isStop(f.kind) === (body.choice === 'stopped'),
    )
    const dose = body.dose ?? ''
    if (isForm && typed.length > 0 && !typed.some((f) => !f.dosed || f.dose === dose))
      fail(`sends "${body.text} ${dose}" where "${body.text} ${typed[0]!.dose}" was typed`)
    // What the line said when it was tapped: another answer can have come before this one's turn.
    const seen = tapped.get(row)!
    const stood = seen.lines.find((l) => l.key === row)
    const was = stood?.answer ?? null
    // A button for a stop that has no fields is about the strength that its question names, or else
    // that stands there. That one was tapped, whatever is sent and comes back.
    let its = from === undefined ? '' : (addedDose.get(what) ?? '')
    if (!isForm && from === undefined && body.choice === 'stopped' && stood !== undefined) {
      const name = body.text ?? stood.answer?.text ?? undefined
      const isIts =
        body.text === undefined || body.text.toLowerCase() === question?.name.toLowerCase()
      its =
        (isIts && (question?.dose || (waited && isOne(body.dose, waited) && waited))) ||
        strengthOn(stood, stood.part === 'added' ? name : body.text)
    }
    const meantBody = its === '' ? body : { ...body, dose: its }
    const one: Sent = { id: `${from ?? row} sent`, row, body: meantBody, was, on: view, ...seen }
    sent.set(one.id, one)
    sends += 1
    const outcomes = ['ok', 'ok', 'slow', 'refused', 'refused', 'lost', 'signed out'] as const
    const outcome = away > 0 ? 'no connection' : (next ?? rng.of(outcomes))
    next = null
    log.push(`send ${one.id} ${JSON.stringify(body)}: ${outcome}`)
    /** The Mac does it. Null where it did. */
    const done = (): Refusal | null => {
      const no = check(key, body)
      if (no !== null && no !== 'has it') return no
      if (no === 'has it') return null
      // Only what the row showed when it was tapped, whatever the page has read since.
      const there = now.lines.find((l) => l.key === key)?.answer?.mark
      const line = seen.lines.find((l) => l.key === key)
      if (there != null && there !== line?.answer?.mark)
        fail(`writes over an answer on ${key} that was not on the page`)
      const beside = now.lines.find((l) => l.key === key && l.part === 'last')?.clips ?? []
      if (
        body.choice !== null &&
        beside.some((c) => !line!.clips.some((s) => s.number === c.number))
      )
        fail('the last question is answered for a line that was not on the page')
      const before = tries.get(one.id)
      if (key === null && now.lines.some((l) => l.key === before))
        fail(`one form adds two medicines: ${body.text}`)
      const at = store(key, body)
      if (key === null) tries.set(one.id, at!)
      marks.add(now.lines.find((l) => l.key === at)?.answer?.mark)
      return null
    }
    const take = (): Reply => {
      const no = done()
      const has = now.lines.find((l) => l.key === (key ?? tries.get(one.id)))?.answer
      if (no === null && its !== '' && !isOne(has?.dose, its))
        fail(`"${mine.label}" on ${row} is about ${its}, and the Mac has ${has?.dose ?? 'none'}`)
      if (no === null) arrived(one)
      else if (no.status === 409) {
        log.push(`${one.id} was refused: ${no.body.detail}`)
        one.refused = true
        if (row === 'add') adds(body)
        tries.delete(one.id)
      }
      if (no !== null) returned = one
      return no ?? give()
    }
    if (outcome === 'ok') return take()
    if (outcome === 'slow')
      return new Promise<Reply>((answer) => {
        flying = one
        release = () => {
          release = null
          flying = null
          log.push('the slow reply comes')
          answer(take())
        }
      })
    if (outcome === 'lost') done() // and nobody is told
    returned = one
    if (outcome === 'no connection') return dead()
    if (outcome === 'refused') return { status: 422, body: { detail: 'The Mac said no.' } }
    if (outcome === 'signed out') {
      signedOut = true
      cameBack() // without reading it again
      return { status: 401, body: { detail: 'Sign in to use Arca.' } }
    }
    if (deaf) return dead()
    if (rng.next() < 0.5) away = 1 + Math.floor(rng.next() * 5)
    return dead()
  }

  // The person.

  /** A new medicine that was not saved is in its form again. */
  const writeAgain = ({ body: { choice, text, dose } }: Sent): void => {
    sent.delete('add sent')
    const kind = choice === 'stopped' ? 'stopped' : 'typed'
    const form = { row: 'add', kind, name: text!, dose: dose ?? '', filled: '|' }
    forms.set('add form', { ...form, asked: false, dosed: true })
  }
  /** Words for a medicine that went on to its row stand in place of what was sent for it. */
  const instead = (name: string): void => {
    if (sent.get('add sent')?.body.text?.toLowerCase() === name.toLowerCase())
      sent.delete('add sent')
  }

  const formIn = (row: HTMLElement | null) => {
    const form = row?.querySelector<HTMLFormElement>('.visit-form')
    if (row == null || form == null) return null
    const [name, dose] = all<HTMLInputElement>('input', form)
    const key = keyOf(row)
    let kind = name!.type === 'date' ? 'day' : 'typed'
    // A form for a stop says so, on the row of a medicine and on a line that was not understood.
    if (form.closest('.visit-which') !== null) kind = unplaced(lineAt(key)!) ? 'stopped' : 'wrong'
    return { form, key, kind, name: name!, dose }
  }
  const kindIn = (row: HTMLElement | null): string | null =>
    formIn(row)?.kind ?? (row?.querySelector('.visit-which') ? 'which' : null)

  const read = async (): Promise<void> => {
    act(() => void document.dispatchEvent(new Event('visibilitychange')))
    await settle()
  }
  const comeBack = async (): Promise<void> => {
    cleanup()
    render(<VisitPage id="doc-visit" />)
    await settle()
  }
  const messages = () => all('.visit-waits .visit-lost')

  /** What was begun on one row goes on on the row that was opened for it. */
  const follow = (item: Item): void => {
    const to = openRow()?.dataset['key']
    const line = to === undefined ? undefined : lineAt(to)
    const still = messages().some((m) => saidId(m) === item.id)
    if (line === undefined || to === item.row) return
    const say = meant(item)
    const its =
      item.row === 'add'
        ? takesWords(say.name, say.stop ? 'stopped' : 'typed', say.dose)
        : undefined
    if (its !== undefined && its.key !== to)
      fail(`${meant(item).name} is led to ${to}, and the row of its form is ${its.key}`)
    if (still) return
    log.push(`  ${item.id} goes on on ${to}`)
    drop(item)
    const asked = stopOf(item) // a stop without a name
    const { stop, name, dose } = { ...meant(item), ...asked }
    if (item.row === 'add') instead(name)
    newForm()
    const has = strengthsOf(line).includes(figure(dose))
    // What stands in the form now is what was typed, or the row says it.
    const at = formIn(rowEl(line.key))
    const shown = at?.dose?.value ?? ''
    const saysIt = line.answer?.choice === 'stopped' && figure(line.answer.dose) === figure(dose)
    // The question of a row has no fields: what is said of it names the strength. Where that row's
    // own stop was not taken, the two are one, and what was sent has it.
    const question = messages().find((m) => saidId(m) === `${to} which`)
    const isTold =
      asked !== undefined &&
      (question === undefined
        ? isOne(sent.get(`${to} sent`)?.body.dose, dose)
        : words(question).includes(dose))
    if (stop && dose !== '' && !saysIt && !isTold && figure(shown) !== figure(dose))
      fail(`${name} ${dose}, stopped, goes on without its strength`)
    // Words in the form of a medicine that was added are about that one. And a line that keeps an
    // answer about two strengths asks which one.
    const isFree =
      asked === undefined
        ? line.part === 'added'
        : unplaced(line) && shownOn(line, name).includes(figure(dose))
    const others = isAbout(line, name)
      ? shownOn(line, name).filter((of) => of !== figure(dose))
      : []
    if (stop && dose !== '' && !isFree && others.length > 0)
      fail(`${name} ${dose}, stopped, goes on where ${others.join()} has no other answer`)
    // A field that was only emptied has no words to take along.
    if (!stop && (item.form ? textOf(item.form) : name) === '') return
    if (!stop && !hasForm(line) && !(isAbout(line, name) && (dose === '' || has)))
      fail(`${name} ${dose} goes on where no form takes it`)
    begin(line, item)
    const kind = kindIn(rowEl(line.key))
    const isSaid = line.answer?.choice === 'stopped' // by the row itself: it needs no form
    if (stop && !isSaid && kind !== null && !isStop(kind)) fail('what was stopped goes on as taken')
  }
  /** The person drops one form, or what was sent and what says the same. */
  const drop = ({ row, form, sent: one }: Item): void => {
    // A stop without a name is one question, in whichever forms of its row it stands.
    const asks = (at: Form): boolean => at.asked && textOf(at) === ''
    if (form !== undefined && asks(form)) return forget(row, asks)
    if (form !== undefined) return void forms.delete(idOf(form))
    sent.delete(one!.id)
    forget(row, (at) => says(at, one!.body))
  }

  const meant = ({ form, sent: one }: Item) => ({
    stop: form ? isStop(form.kind) : one!.body.choice === 'stopped',
    name: form?.name ?? one!.body.text ?? '',
    dose: form?.dose ?? one!.body.dose ?? '',
  })
  /** What the form for a stop without a name holds by itself. */
  const blank = (line: VisitLineOut, kind: string, of: Stop | undefined) => {
    const filled = fills(line, kind, of)
    const [name = '', dose = ''] = kind === 'stopped' ? filled.split('|') : []
    return { name, dose, filled: kind === 'stopped' ? filled : '|', of }
  }
  const isSameStop = (a: Stop | undefined, b: Stop | undefined): boolean =>
    a?.name.toLowerCase() === b?.name.toLowerCase() &&
    (!a?.dose || !b?.dose || isOne(a.dose, b.dose))
  /** The same thing in the form of this row that takes it. */
  const begin = (line: VisitLineOut, item: Item): boolean => {
    const { stop, name, dose } = meant(item)
    const of = stopOf(item)
    // A strength alone is words, too.
    const none = (item.form ? textOf(item.form) : name) === ''
    const kind = !stop ? 'typed' : unplaced(line) ? 'stopped' : none ? 'which' : 'wrong'
    // Words of a form that asks for no strength say nothing about one.
    const dosed = kind !== 'which'
    const isIt = !of?.dose || isOne(line.answer?.dose, of.dose)
    const isStopped = line.answer?.choice === 'stopped' && !(none && (isOther(line) || !isIt))
    const asked = stop && !isStopped
    const typed = { name, dose: dosed ? dose : '', filled: item.form?.filled ?? '|' }
    const form = {
      row: line.key,
      kind,
      ...(none && stop ? blank(line, kind, of) : typed),
      asked,
      dosed,
    }
    const there = forms.get(idOf(form))
    if (there !== undefined && ![textOf(form), ''].includes(textOf(there))) return false
    // Nor does the question of one stop take the place of another one's.
    const open = [...forms.values()].find((f) => f.row === line.key && f.asked && textOf(f) === '')
    if (none && stop && open !== undefined && !isSameStop(open.of, of)) return false
    // A stop that has no name yet is over where the row says that it is stopped.
    const as = { ...form, asked: asked || item.form?.asked === true }
    if (line.answer !== null && !(none && isOther(line)) && says(as, line.answer)) return true
    // A strength that the row has says nothing more there.
    if (asked || textOf(form) !== '') forms.set(idOf(form), form)
    return true
  }
  /** A refused stop is not over when its row is tapped again: it stands there as the question, or
   * in the form that has its words. */
  const goOn = (one: Sent): void => {
    const line = lineAt(one.row)
    sent.delete(one.id)
    if (one.body.choice !== 'stopped' || line === undefined) return
    const asks = one.body.text === undefined
    const { dose } = one.body
    const isSaid = (form: Form): boolean =>
      asks
        ? form.asked && (!dose || isOne(form.of?.dose, dose))
        : textOf(form) !== '' && says(form, one.body)
    const said = [...forms.values()].some((form) => form.row === one.row && isSaid(form))
    if (said) return
    if (begin(line, { id: one.id, row: one.row, sent: one })) {
      // With its name in the form, the question which one stopped has its answer, unless it is about
      // another strength.
      if (!asks)
        forget(one.row, (form) => form.asked && textOf(form) === '' && says(form, one.body))
      return
    }
    // Other words stand there, or the question of another stop. On a line of two medicines, and
    // where it has no words itself, the stop is still to be done.
    const text = one.body.text ?? stopOf({ id: one.id, row: one.row, sent: one })?.name
    if (text === undefined || (!asks && !loose(line))) return
    const id = `add|${one.row}|stopped|${text} sent`
    // It is done wherever the visit says it: on the line, or as a medicine of its own.
    sent.set(id, { ...one, id, body: { ...one.body, text }, lines: [] })
  }
  /** What a stop without a name was tapped for: the row's one name, and the strength it showed. */
  const stopOf = ({ row, form, sent: one }: Item): Stop | undefined => {
    if (form) return form.asked && textOf(form) === '' ? form.of : undefined
    if (one?.body.choice !== 'stopped' || one.body.text !== undefined) return undefined
    const name = nameOf(one.lines.find((l) => l.key === row))
    return name === undefined ? undefined : { name, dose: one.body.dose ?? '' }
  }
  const oneOf = ({ paper, heard }: Pick<VisitLineOut, 'paper' | 'heard'>): string | undefined => {
    const doses = new Set([paper?.dose, ...(heard?.doses ?? [])].map(figure).filter(Boolean))
    return doses.size === 1 ? [...doses][0] : undefined
  }
  /** Whether a closed visit says of this medicine what the person meant, on whatever row. */
  const tells = (item: Item): boolean => {
    const its = stopOf(item)
    const { stop, name, dose } = { ...meant(item), ...its }
    const { row, form, sent: one } = item
    const part = one?.lines.find((l) => l.key === one.row)?.part ?? 'medicine'
    if (name === '' || ['test', 'next_visit'].includes(part)) return false
    if (form !== undefined && !form.dosed && !isStop(form.kind)) return false
    const answered = view.lines.flatMap((l) =>
      l.answer ? [{ ...l, ...l.answer, name: l.answer.text }] : [],
    )
    // A stop with the name of its own row is about that row, for as long as the row is there.
    // One with another key and the same records is that row in a saved note, which has no keys.
    const mine = [...(one?.lines ?? []), ...last, ...view.lines, ...everyRow.values()].find(
      (l) => l.key === row,
    )
    const own =
      stop &&
      mine?.part === 'medicine' &&
      mine.about === null &&
      [mine.paper?.name, mine.heard?.name].some((n) => n?.toLowerCase() === name.toLowerCase())
    const isRow = (l: Pick<VisitLineOut, 'paper' | 'heard'> & { key?: string }): boolean =>
      view.state === 'confirmed' ? recordsOf(l) === recordsOf(mine!) : l.key === row
    let told: Told[] = view.state === 'confirmed' ? view.settled : answered
    const rows = view.state === 'confirmed' ? view.settled : view.lines
    if (own && rows.some(isRow)) told = told.filter(isRow)
    return told.some(
      (l) =>
        (stop ? ['stopped'] : ['paper', 'heard', 'typed']).includes(l.choice) &&
        (l.name ?? l.heard?.name ?? l.paper?.name)?.toLowerCase() === name.toLowerCase() &&
        // A stop that says none is one of the strength of its row.
        (dose === '' ||
          (figure(l.dose) ?? (l.name === null ? oneOf(l) : undefined)) === figure(dose)),
    )
  }

  const press = async (button: HTMLElement): Promise<void> => {
    if (button.getAttribute('aria-disabled') === 'true') return
    const message = button.closest<HTMLElement>('.visit-lost, .visit-also')
    const item = items().find(({ id }) => id === saidId(message))
    const row = message?.dataset['of'] ?? keyOf(button.closest<HTMLElement>('.visit-row')!)
    const line = lineAt(item?.row ?? row)
    const what = words(button)
    const name = (text: string): string => text.replace(/[,.]$/, '')
    log.push(`tap ${message?.dataset['id'] ?? row} "${what}"`)
    if (rowEl(item?.row ?? row)?.querySelector('.visit-working') == null)
      tapped.set(item?.row ?? row, { lines: view.lines, forms: [...forms.values()], label: what })
    taps.add(item?.row ?? row)
    const before = kindIn(rowEl(row))
    const addTo = /^Add (.+?)(, stopped)?$/.exec(what)
    if (message !== null && addTo !== null) {
      const body = [addTo[2] ? 'stopped' : 'typed', addTo[1]]
      const kind = item?.form?.kind ?? body[0]
      added.set(JSON.stringify(body), `add|${item!.row}|${kind}|${addTo[1]}`)
      addedDose.set(JSON.stringify(body), stopOf(item!)?.dose ?? '')
      // Where its row is gone, what is sent takes the place of what was held.
      if ((line === undefined || line.choices.length === 0) && !isInForm(addTo[1]!)) drop(item!)
    }
    button.focus()
    fireEvent.click(button)
    await settle()
    if (button.closest('.visit-more') !== null) {
      if (!unfolded.delete(row)) unfolded.add(row)
      return
    }
    if (message === null && button.closest('.visit-read') !== null) {
      // To its row, or to what is said beside the answer of that row.
      const to = document.activeElement?.closest<HTMLElement>('[data-key]')
      const isIt = to?.querySelector('summary')?.textContent?.includes(name(what)) === true
      if (!isIt && !what.startsWith('“')) fail(`"${what}" leads to ${to?.dataset['key']}`)
      return
    }
    if (message !== null) {
      if (item === undefined && stands.has(saidId(message)!)) return
      if (item === undefined) return fail(`words about nothing: ${words(message)}`)
      if (item.nowhere) {
        if (openRow() !== rowEl(item.row)) fail(`"${what}" does not lead to ${item.row}`)
        return
      }
      if (what.startsWith('Leave it')) drop(item)
      if (what === 'Look again') {
        // Looked at on its own row, an answer is given anew there.
        // Where the words of the form are by now is read from the page.
        const inForm = formIn(rowEl('add'))?.name.value === item.sent?.body.text
        const isHere = line !== undefined && line.choices.length > 0
        const own = item.row === 'add' ? inForm : isHere
        if (!own || item.sent === undefined) follow(item)
        else if (item.row === 'add') writeAgain(item.sent)
        // A stop goes on as the question, unless other words stand where it would.
        else if (item.sent.body.choice !== 'stopped') sent.delete(item.id)
        else if (messages().every((m) => saidId(m) !== item.id)) goOn(item.sent)
      }
      if (document.activeElement === document.body) fail(`no focus after "${what}"`)
      return
    }
    if (what === 'Not stopped') return forget(row, ({ kind }) => isStop(kind))
    // A form for a stop was opened: the question of the row stands in it from now on. Any other
    // form leaves it where it is.
    const kind = kindIn(rowEl(row))
    if (kind === null || kind === before || row === 'add' || !isStop(kind)) return
    const stood = lineAt(row)
    const wasAsked = [...forms.values()].some((form) => form.row === row && form.asked)
    const asked = stood?.answer?.choice !== 'stopped' || (wasAsked && isOther(stood))
    // What it is about stays as it was where it was tapped first.
    const open = [...forms.values()].find((form) => form.row === row && form.asked)
    const bare = sent.get(`${row} sent`)
    const its = nameOf(stood)
    const here = its === undefined ? undefined : { name: its, dose: strengthOn(stood!) }
    const of = open?.of ?? (bare && stopOf({ id: bare.id, row, sent: bare })) ?? here
    for (const [id, form] of forms) {
      if (form.row !== row || !form.asked) continue
      if (isChanged(form)) forms.set(id, { ...form, asked: false, of: undefined })
      else forms.delete(id)
    }
    const none = {
      row,
      kind,
      ...blank(stood!, kind, of),
      dosed: kind === 'stopped' && of !== undefined,
    }
    const had = forms.get(`${row} ${kind}`) ?? none
    if (asked) forms.set(`${row} ${kind}`, { ...had, asked, of })
  }

  const type = async (row: HTMLElement): Promise<void> => {
    const at = formIn(row)
    if (at === null || at.name.readOnly) return
    const { name, dose } = at
    const field = dose !== undefined && rng.next() < 0.4 ? dose : name
    const list = field.type === 'date' ? [...Object.keys(DAYS), ''] : field === name ? NAMES : DOSES
    await fill(row, field, rng.of(list))
  }
  const fill = async (row: HTMLElement, field: HTMLInputElement, value: string): Promise<void> => {
    if (value === field.value) return
    const { key, kind, name, dose } = formIn(row)!
    fireEvent.change(field, { target: { value } })
    await settle()
    // In the form for a new medicine the button that was tapped stays with the words.
    const id = idOf({ row: key, kind } as Form)
    const had = forms.get(id)
    const form = {
      ...{ row: key, kind: had?.kind ?? kind, name: name.value, dose: dose?.value ?? '' },
      ...{ filled: fills(lineAt(key), kind, had?.of), asked: had?.asked ?? false, of: had?.of },
      dosed: dose !== undefined,
    }
    log.push(`type ${id} "${form.name}" "${form.dose}"`)
    if (isChanged(form) || form.asked) forms.set(id, form)
    else forms.delete(id)
    // An emptied form for a new medicine is a new one.
    if (key === 'add' && !isChanged(form)) {
      sent.delete('add sent')
      newForm()
    }
  }

  const submit = async (row: HTMLElement, by?: HTMLElement): Promise<void> => {
    const at = formIn(row)
    if (at === null || at.name.readOnly) return
    const { key, kind, form } = at
    const button = by ?? rng.of(all('button[type=submit]', form))
    const label = words(button)
    log.push(`submit ${key} ${kind} "${label}"`)
    const had = forms.get('add form')
    if (key === 'add' && had !== undefined && at.name.value !== '') {
      const choice = label === 'Stopped' ? 'stopped' : 'typed'
      forms.set('add form', { ...had, kind: choice })
      asAdded = { choice, text: had.name }
    }
    tapped.set(key, { lines: view.lines, forms: [...forms.values()], label })
    if (key !== 'add') taps.add(key)
    // With no answer on its way, whatever was tapped before is sent.
    else if (release === null) taps.clear()
    const item = items().find(({ row: of }) => of === 'add')
    const before = sends
    const written = at.name.value
    fireEvent.click(button)
    await settle()
    // Sent, or to be sent after the answer that is on its way.
    if (sends > before || formIn(rowEl('add'))?.name.readOnly) return
    asAdded = null
    // The medicine is a row by now: what stands in the form goes on there, though it was sent and
    // refused before.
    if (key !== 'add' || item === undefined) return
    const typed = forms.get('add form')
    if (typed === undefined) {
      // An empty form sends nothing, and what was sent from it before still stands.
      if (written !== '') fail(`the form for a new medicine holds "${written}", typed by nobody`)
      return
    }
    // What a line sent for the same medicine comes first.
    const isSent = [...sent.values()].some((s) => isAdd(s.id) && s.body.text === typed.name)
    const its = takesWords(typed.name, typed.kind, typed.dose)
    if (its !== undefined && openRow() !== rowEl(its.key))
      return fail(`${typed.name} is not led to ${its.key}, which its form added`)
    const [is] = its !== undefined || isSent ? [] : rowsOf(view.lines, typed)
    if (is !== undefined) {
      if (openRow() !== rowEl(is.key))
        return fail(`${typed.name} is ${is.key}, and it is not shown`)
      const said = typed.kind === 'stopped' ? ['stopped'] : ['paper', 'heard', 'typed']
      const isSaid = said.includes(is.answer?.choice ?? '')
      // Nothing is left to do where the row says it.
      if (isSaid && (typed.dose === '' || strengthsOf(is).length > 0)) {
        forms.delete('add form')
        return newForm()
      }
    }
    follow({ ...item, sent: undefined, form: typed })
  }

  // What else happens.

  /** Mostly a row on which something waits: that is where a change can lose it. */
  const rowOf = (lines: VisitLineOut[]): VisitLineOut | undefined => {
    const waits = items().map(({ row }) => row)
    const held = lines.filter((l) => waits.includes(l.key))
    return rng.of(held.length > 0 && rng.next() < 0.7 ? held : lines)
  }
  const somebodyElse = async (): Promise<void> => {
    const roll = rng.next()
    const { lines } = now
    // Without a connection this phone hears of it later; here that is told of a closed visit only.
    if (away > 0 && roll >= 0.2) return
    if (roll < 0.07 || away > 0) {
      const locked = rng.next() < 0.5
      log.push(`another person ${locked ? 'takes the visit over' : 'saves the note'}`)
      away = 0
      // Nobody can save a note with a question left.
      if (!locked)
        for (const l of lines)
          if (l.needs && l.answer === null && l.choices.length > 0)
            store(l.key, { choice: lastOf(l) })
      view = now
      sync()
      last = now.lines
      if (locked) now = { ...now, locked: 'This is Meera’s recording.' }
      else
        change([], {
          state: 'confirmed',
          settled: last
            .filter((l) => l.answer !== null)
            .map((l, order) => ({
              ...{ order, part: l.part, choice: l.answer!.choice, about: l.about, words: l.words },
              ...{ name: l.answer!.text, dose: l.answer!.dose, heard: l.heard, paper: l.paper },
              ...{ day: null, timing: null, duration: null, by_person: true, clips: [], why: [] },
            })) as VisitOut['settled'],
        })
    } else if (roll < 0.4) {
      const line = rowOf(lines.filter((l) => l.choices.length > 0))
      if (line === undefined) return
      const offers = line.choices.filter((c) => !['typed', 'stopped'].includes(c.choice))
      const choice = rng.next() < 0.3 && line.answer !== null ? null : rng.of(offers)?.choice
      if (choice === undefined) return
      log.push(`another person answers ${line.key} ${choice}`)
      store(line.key, { choice })
    } else if (roll < 0.5) {
      const text = rng.of(NAMES.filter(Boolean))
      log.push(`another person adds ${text}`)
      store(null, { choice: 'typed', text })
    } else if (roll < 0.7) {
      // What the prescription says decides whether a line is only noise.
      const line = rowOf(lines.filter((l) => l.part === 'doubted'))
      if (line === undefined) return
      const { choices } = SERVED['doc-visit-failed']!.lines.find((l) => l.part === 'doubted')!
      const noise = line.choices.length > 0
      log.push(`${line.key} is ${noise ? 'only noise' : 'asked'}`)
      const as = { needs: !noise, answer: null, choices: noise ? [] : choices }
      change(lines.map((l) => (l === line ? { ...l, ...as } : l)))
    } else {
      const line = rowOf(lines.filter((l) => l.part === 'medicine'))
      if (line === undefined) return
      const how = rng.of(['drops', 'replaces', 'settles'] as const)
      log.push(`another prescription ${how} ${line.key}`)
      if (rng.next() < 0.3) lineComesUp()
      const paper = {
        ...FIRST_PAPER,
        ...line.paper,
        name: line.heard?.name ?? line.paper!.name,
        dose: '10 mg',
      }
      const agrees = { choice: 'paper', text: paper.name, dose: paper.dose }
      const row = {
        ...{ ...line, key: `${line.key}r`, about: null, answer: null, needs: true },
        ...(how === 'settles' && { state: 'same', why: [], needs: false, paper, answer: agrees }),
      } as VisitLineOut
      change(now.lines.flatMap((l) => (l.key !== line.key ? [l] : how === 'drops' ? [] : [row])))
    }
    await read()
  }

  /** Two people look at one line: the other one answers it, and this phone does not hear of it. */
  const crossed = async (): Promise<void> => {
    const row = openRow()
    const line = now.lines.find((l) => l.key === row?.dataset['key'])
    if (row === null || line === undefined || away > 0 || !isOpen(now)) return
    if (line.part === 'last' && rng.next() < 0.6) {
      lineComesUp()
      return press(row.querySelector<HTMLElement>('.visit-answers button')!)
    }
    const has = (choice: string) => line.choices.some((c) => c.choice === choice)
    const [offers, roll] = [line.choices.filter((c) => c.choice !== 'typed'), rng.next()]
    let body: Body = { choice: rng.of(offers)?.choice ?? 'ask' }
    if (roll < 0.25 && line.answer !== null) body = { choice: null }
    else if (roll < 0.6 && has('stopped'))
      body = { choice: 'stopped', text: rng.of(NAMES) || NAMES[0]! }
    // Only a stop on a row of the note can do without a name.
    else if (body.choice === 'stopped' && line.part !== 'medicine') return
    log.push(`another person answers ${line.key} ${JSON.stringify(body)}, unseen here`)
    store(line.key, body)
    const buttons = all('.visit-answers button', row)
    if (rng.next() < 0.8 && buttons.length > 0) await press(rng.of(buttons))
  }
  /** The reply to a new medicine is lost, and it is sent once more before the visit is read. In the
   * meantime somebody else can have answered its row. */
  const addTwice = async (): Promise<void> => {
    const row = rowEl('add')
    if (row === null || away > 0 || release !== null || !isOpen(now)) return
    if (formIn(row) === null) await press(row.querySelector<HTMLElement>('.visit-add-open')!)
    const { name } = formIn(row)!
    if (name.value === '') await fill(row, name, rng.of(NAMES.filter(Boolean)))
    ;[next, deaf] = ['lost', true]
    await submit(row)
    deaf = false
    if (next !== null || signedOut || !isOpen()) return void (next = null)
    const line = now.lines.find((l) => l.key === tries.get('add sent'))
    if (line !== undefined && rng.next() < 0.3) {
      const text = line.answer!.text!
      const body = rng.of<Body>([
        { choice: 'stopped', text },
        { choice: 'typed', text, dose: '150' },
      ])
      log.push(`another person answers ${line.key} ${JSON.stringify(body)}, unseen here`)
      store(line.key, body)
    }
    // Sent on to a row, the form is a new one.
    const again = rowEl('add')
    const form = formIn(again)
    if (again === null || form === null) return
    if (rng.next() < 0.4) await fill(again, form.dose!, rng.of(DOSES))
    else if (rng.next() < 0.2) await fill(again, form.name, rng.of(NAMES))
    // Or the visit is read, and then somebody else takes the new row out: what was typed since is
    // for another row of that name, or for a new one.
    if (line !== undefined && rng.next() < 0.3) {
      await read()
      log.push(`another person takes ${line.key} out`)
      store(line.key, { choice: null })
      await read()
    }
    next = 'ok'
    await submit(rowEl('add')!)
    next = null
    // And once more, after it was refused.
    const third = rowEl('add')
    if (third !== null && rng.next() < 0.5) await submit(third)
  }

  /** A stop is refused on a line that may name two medicines, and then another name is typed over
   * it and sent: the first is still to be done. */
  const stopTwice = async (): Promise<void> => {
    const lines = view.lines.filter((l) => unplaced(l) && l.choices.length > 0)
    if (lines.length === 0 || away > 0 || release !== null || !isOpen(now)) return
    const { key } = rng.of(lines)
    if (openRow() !== rowEl(key)) {
      fireEvent.click(rowEl(key)!.querySelector('summary')!)
      await settle()
    }
    if (formIn(rowEl(key))?.kind !== 'stopped') {
      const stop = all('button', rowEl(key)!).find((b) => words(b) === 'A medicine to stop')
      if (stop === undefined) return
      await press(stop)
    }
    const [first, second] = rng.next() < 0.5 ? ['Ecosprin', 'Dolo'] : ['Dolo', 'Atorvas']
    for (const name of [first!, second!]) {
      const form = formIn(rowEl(key))
      if (form?.kind !== 'stopped' || form.name.readOnly) return
      await fill(rowEl(key)!, form.name, name)
      next = name === first || rng.next() < 0.5 ? 'refused' : null
      await submit(rowEl(key)!)
      next = null
      if (signedOut) return
    }
  }

  /** A row is answered without a strength, and then one is typed for that medicine in the form for a
   * new one: the row does not say it. */
  const strengthLater = async (): Promise<void> => {
    if (away > 0 || release !== null || !isOpen(now)) return
    const rows = now.lines.filter((l) => l.part === 'medicine' && hasForm(l))
    const line = rows.length === 0 ? undefined : rng.of(rows)
    const text = line?.heard?.name ?? line?.paper?.name
    if (line === undefined || text == null) return
    const choice = line.paper === null && rng.next() < 0.5 ? 'stopped' : 'typed'
    log.push(`another person answers ${line.key} ${choice} ${text}, without a strength`)
    store(line.key, { choice, text })
    await read()
    if (!isOpen() || rowEl('add') === null) return
    if (formIn(rowEl('add')) === null)
      await press(rowEl('add')!.querySelector<HTMLElement>('.visit-add-open')!)
    const { name, dose } = formIn(rowEl('add')) ?? {}
    if (name === undefined || name.readOnly) return
    await fill(rowEl('add')!, name, text)
    const known = [line.paper?.dose, ...(line.heard?.doses ?? [])].map(figure).filter(Boolean)
    await fill(rowEl('add')!, dose!, known.length > 0 ? rng.of(known)! : rng.of(DOSES))
    await submit(rowEl('add')!)
  }

  /** A medicine that is only on the prescription is typed in the form for a new one: with no
   * strength, its own, or another one. */
  const onPaper = async (): Promise<void> => {
    const rows = now.lines.filter((l) => l.paper?.name && l.choices.length > 0 && !hasForm(l))
    if (away > 0 || release !== null || !isOpen(now) || rows.length === 0) return
    if (rowEl('add') === null) return
    if (formIn(rowEl('add')) === null)
      await press(rowEl('add')!.querySelector<HTMLElement>('.visit-add-open')!)
    const { paper } = rng.of(rows)
    const { name, dose } = formIn(rowEl('add')) ?? {}
    if (name === undefined || name.readOnly) return
    await fill(rowEl('add')!, name, paper!.name!)
    await fill(rowEl('add')!, dose!, rng.of(['', figure(paper!.dose) ?? '', '20']))
    await submit(rowEl('add')!)
  }

  /** The form for a new medicine stops one strength of a medicine that is a row. */
  const stopOfOne = async (): Promise<void> => {
    const rows = now.lines.filter((l) => l.part === 'medicine' && l.paper?.name && l.heard?.name)
    if (away > 0 || release !== null || !isOpen(now) || rows.length === 0) return
    if (rowEl('add') === null) return
    if (formIn(rowEl('add')) === null)
      await press(rowEl('add')!.querySelector<HTMLElement>('.visit-add-open')!)
    const { paper, heard } = rng.of(rows)
    const { name, dose } = formIn(rowEl('add')) ?? {}
    if (name === undefined || name.readOnly) return
    await fill(rowEl('add')!, name, paper!.name!)
    await fill(rowEl('add')!, dose!, rng.of([figure(paper!.dose) ?? '', ...heard!.doses, '20']))
    const stop = all('button', rowEl('add')!).find((b) => words(b) === 'Stopped')
    if (stop !== undefined) await submit(rowEl('add')!, stop)
  }

  /** A strength is typed for a medicine that somebody else added as stopped, and then they take that
   * row out again. */
  const takenOut = async (): Promise<void> => {
    const rows = now.lines.filter((l) => l.part === 'medicine' && l.choices.length > 0)
    const line = rows.length === 0 ? undefined : rng.of(rows)
    const text = line?.heard?.name ?? line?.paper?.name
    if (text == null || away > 0 || release !== null || !isOpen(now)) return
    log.push(`another person adds ${text} 150 as stopped`)
    const key = store(null, { choice: 'stopped', text, dose: '150' })!
    await read()
    const row = rowEl(key)
    if (row === null || !isOpen()) return
    if (openRow() !== row) {
      fireEvent.click(row.querySelector('summary')!)
      await settle()
    }
    const other = all('button', row).find((b) => words(b) === 'Something else')
    if (other !== undefined) await press(other)
    const field = formIn(rowEl(key))?.dose
    if (field === undefined || field.readOnly) return
    await fill(rowEl(key)!, field, rng.of(DOSES.filter(Boolean)))
    log.push(`another person takes ${key} out`)
    store(key, { choice: null })
    await read()
    const said = messages().find((m) => saidId(m) === `${key} wrong`)
    const again = said && all('button', said).find((b) => words(b) === 'Look again')
    if (again !== undefined) await press(again)
  }

  const openIt = async (key: string): Promise<HTMLElement | null> => {
    const row = rowEl(key)
    if (row !== null && openRow() !== row) {
      fireEvent.click(row.querySelector('summary')!)
      await settle()
    }
    return row
  }
  const tapOn = async (key: string, label: string): Promise<void> => {
    const row = rowEl(key)
    const button = row && all('button:not([type=submit])', row).find((b) => words(b) === label)
    if (button) await press(button)
  }
  /** One strength of a medicine is added as stopped and another one as taken, or the other way round,
   * and the second reply is lost. Then that strength is put right. */
  const changeOfDose = async (): Promise<void> => {
    if (rowEl('add') === null || away > 0 || release !== null || !isOpen(now)) return
    const text = NAMES.find((n) => n !== '' && !now.lines.some((l) => isAbout(l, n))) ?? 'Rosuvas'
    const labels = rng.next() < 0.5 ? ['Stopped', 'Taking it'] : ['Taking it', 'Stopped']
    const steps = [
      { label: labels[0]!, dose: '40', how: 'ok' as const },
      { label: labels[1]!, dose: '20', how: 'lost' as const },
      { label: labels[1]!, dose: '75', how: null },
      { label: labels[1]!, dose: '75', how: null },
    ]
    for (const [at, { label, dose, how }] of steps.entries()) {
      if (formIn(rowEl('add')) === null) {
        if (at > 1) return // its words went on to a row
        await press(rowEl('add')!.querySelector<HTMLElement>('.visit-add-open')!)
      }
      const form = formIn(rowEl('add'))
      if (form === null || form.name.readOnly || (at > 1 && form.name.value !== text)) return
      await fill(rowEl('add')!, form.name, text)
      await fill(rowEl('add')!, form.dose!, dose)
      if (at === 2 && rng.next() < 0.5) await read()
      const button = all('button', rowEl('add')!).find((b) => words(b) === label)
      ;[next, deaf] = [how, how === 'lost']
      await submit(rowEl('add')!, button)
      ;[next, deaf] = [null, false]
      if (signedOut || rowEl('add') === null || !isOpen()) return
    }
  }
  /** Two people stop one medicine, each with the strength they see: the other one has another, and
   * this phone did not hear of it. */
  const twoStops = async (): Promise<void> => {
    const rows = now.lines.filter((l) => nameOf(l) !== undefined && l.choices.length > 0)
    if (away > 0 || release !== null || !isOpen(now) || rows.length === 0) return
    const { key, ...line } = rng.of(rows)
    if ((await openIt(key)) === null) return
    const text = nameOf({ key, ...line })!
    const isTyped = rng.next() < 0.5
    log.push(`another person ${isTyped ? 'types 15 and then stops' : 'stops 15 of'} ${key}, unseen`)
    store(key, { choice: isTyped ? 'typed' : 'stopped', text, dose: '15' })
    if (isTyped) store(key, { choice: 'stopped' })
    await tapOn(key, 'Stopped')
  }
  /** A stop is not saved, its row goes, and by then somebody else has added that medicine, or a line
   * keeps an answer about it. */
  const stopMoves = async (): Promise<void> => {
    const rows = now.lines.filter((l) => nameOf(l) !== undefined && l.choices.length > 0)
    if (away > 0 || release !== null || !isOpen(now) || rows.length === 0) return
    const line = rng.of(rows)
    if ((await openIt(line.key)) === null) return
    next = 'refused'
    await tapOn(line.key, 'Stopped')
    next = null
    const text = nameOf(line)!
    const dose = rng.of(['', ' 15', ` ${figure(strengthOn(line)) ?? '40'}`])
    made += 1
    const answer = { choice: 'typed', text, dose: dose.trim() || null, mark: `mark-${made}` }
    const keeps = SERVED['doc-visit-kept']!.lines.find((l) => l.about !== null)!
    const row =
      rng.next() < 0.6
        ? newLine(answer as VisitAnswerOut, null)
        : {
            ...{ ...structuredClone(keeps), key: `kept${made}`, about: `${text}${dose}` },
            ...{ answer: null, before: null, needs: true },
          }
    log.push(`${line.key} goes, and ${row.key} has ${text}${dose}`)
    change(
      now.lines.flatMap((l) => (l === now.lines.find((o) => o.key === line.key) ? [row] : [l])),
    )
    await read()
    const told = messages().find((m) => saidId(m) === `${line.key} sent`)
    const again = told && all('button', told).find((b) => words(b) === 'Look again')
    if (again === undefined) return
    await press(again)
    if (rng.next() < 0.6) await tapOn(row.key, rng.of(['Stopped', text]))
  }

  /** The last question is opened, and something in it tapped: its answer, a name, or the way to the
   * form for a new medicine. */
  const lastQuestion = async (): Promise<void> => {
    const line = view.lines.find((l) => l.part === 'last')
    const row = line && rowEl(line.key)
    if (row == null) return
    if (openRow() !== row) {
      fireEvent.click(row.querySelector('summary')!)
      await settle()
    }
    const buttons = all('button:not(.visit-play)', rowEl(line!.key)!)
    if (buttons.length > 0) await press(rng.of(buttons))
  }
  /** How many lines of a row are folded, until its button is tapped. */
  const moreOf = ({ part, clips }: VisitLineOut): number => {
    const first = part === 'last' ? 5 : clips.filter((c) => c.main).length
    return first === 0 ? 0 : Math.max(clips.length - first, 0)
  }
  /** Goes to a row with folded lines, and mostly opens or shuts them. */
  const fold = async (): Promise<void> => {
    const rows = view.lines.filter((l) => moreOf(l) > 0 && rowEl(l.key) !== null)
    if (rows.length === 0) return
    const { key } = rng.of(rows)
    if (openRow() !== rowEl(key)) {
      fireEvent.click(rowEl(key)!.querySelector('summary')!)
      await settle()
    }
    const button = rowEl(key)!.querySelector<HTMLElement>('.visit-more button')
    if (button !== null && hidden() === null && rng.next() < 0.7) await press(button)
  }
  /** A row that may be another one under a second name is said to be that one. */
  const sameAs = async (): Promise<void> => {
    const rows = view.lines.filter((l) => l.other_names.length > 0 && rowEl(l.key) !== null)
    if (rows.length === 0) return
    const { key } = rng.of(rows)
    if (openRow() !== rowEl(key)) {
      fireEvent.click(rowEl(key)!.querySelector('summary')!)
      await settle()
    }
    const same = all('.visit-answers button', rowEl(key)!).find((b) => /^Same as/.test(words(b)))
    if (same !== undefined) await press(same)
  }
  /** While an answer is on its way, more is typed on the row it came from. */
  const typeMore = async (key: string): Promise<void> => {
    const row = rowEl(key)
    if (row === null) return
    if (key !== 'add' && openRow() !== row) {
      const line = row.querySelector('summary')
      if (line !== null) fireEvent.click(line)
      await settle()
    }
    await type(rowEl(key)!)
  }
  const step = async (): Promise<void> => {
    if (release !== null && rng.next() < 0.5) return typeMore([...sent.values()].at(-1)!.row)
    const extra = rng.next()
    if (extra < 0.06) return crossed()
    if (extra < 0.09) return addTwice()
    if (extra < 0.15) return lastQuestion()
    if (extra < 0.19) return fold()
    if (extra < 0.24) return sameAs()
    if (extra < 0.27) return stopTwice()
    if (extra < 0.3) return strengthLater()
    if (extra < 0.33) return takenOut()
    if (extra < 0.36) return onPaper()
    if (extra < 0.39) return stopOfOne()
    if (extra < 0.42) return changeOfDose()
    if (extra < 0.45) return twoStops()
    if (extra < 0.48) return stopMoves()
    const roll = rng.next()
    const open = openRow()
    const rows = [open, rowEl('add')].filter((row) => formIn(row) !== null) as HTMLElement[]
    if (roll < 0.14) {
      const lines = all('.visit-row summary').filter((el) => el.closest('[data-key]'))
      if (lines.length > 0) fireEvent.click(rng.of(lines))
      await settle()
    } else if (roll < 0.42) {
      const buttons = open === null ? [] : all('button:not(.visit-play, [type=submit])', open)
      if (buttons.length > 0) await press(rng.of(buttons))
    } else if (roll < 0.6) {
      if (rows.length > 0) await type(rng.of(rows))
    } else if (roll < 0.7) {
      if (rows.length > 0) await submit(rng.of(rows))
    } else if (roll < 0.74) {
      const add = rowEl('add')?.querySelector<HTMLElement>('.visit-add-open')
      if (add != null) await press(add)
    } else if (roll < 0.84) {
      const offered = all('.visit-tick input, .visit-lost button, .visit-also button')
      if (offered.length > 0) await press(rng.of(offered))
    } else if (roll < 0.87) {
      log.push('leaves the page and comes back')
      if (release === null && away === 0) await comeBack()
    } else if (roll < 0.95) await somebodyElse()
    else {
      const save = byWords('Save the note')
      if (save === undefined || save.disabled) return
      // A visit that is saved is over: not too soon.
      if (items().length === 0 && rng.next() < 0.7) return
      log.push('Save')
      fireEvent.click(save)
      await settle()
    }
  }

  /** Whether a saved note has the row of a tapped stop, once, and does not say so there. */
  const isLost = ({ row, form, sent: one }: Item): boolean => {
    const line = last.find((l) => l.key === row)
    if (line === undefined || line.part !== 'medicine') return false
    if (!(one?.body.choice === 'stopped' || form?.asked)) return false
    const rows = view.settled.filter((l) => recordsOf(l) === recordsOf(line))
    return rows.length === 1 && rows[0]!.choice !== 'stopped'
  }
  /** What the last question gets wrong, if anything: it is asked while it has no answer, and reads
   * back every medicine of the visit once. */
  const misread = (): string | null => {
    const line = view.lines.find((l) => l.part === 'last')
    if (line === undefined || !isOpen()) return null
    const row = rowEl(line.key)!
    const isDone = words(row.querySelector('summary')!).includes('Nothing else')
    if (isDone !== (line.answer !== null)) return 'the last question shows an old answer'
    if (view.left > 0 && byWords('Save the note')?.disabled === false)
      return 'Save is free with a question open'
    if (openRow() !== row) return null
    const said = all('.visit-read > div', row).map(
      (p) => [words(p.querySelector('dt')!), p] as const,
    )
    if (said[0] === undefined) return 'the note is not read back'
    const parts = ['medicine', 'added', 'unplaced', 'doubted', 'missing']
    const rows = view.lines.filter((l) => parts.includes(l.part))
    const of = (...choices: string[]) =>
      rows.filter((l) => choices.includes(l.answer?.choice ?? ''))
    const has: [string, number][] = [
      ['Taking', of('paper', 'heard', 'typed').length],
      ['Stopped', of('stopped').length],
      ['To ask the doctor', of('ask').length],
      [
        'On the prescription, not heard',
        rows.filter((l) => l.paper !== null && l.heard === null && !l.needs && l.answer === null)
          .length,
      ],
      ['Not answered yet', rows.filter((l) => l.needs && l.answer === null).length],
    ]
    for (const [what, count] of has) {
      const p = said.find(([label]) => label === what)?.[1]
      if ((p ? all('button', p).length : 0) !== count) return `reads back "${what}" wrong`
    }
    return null
  }
  /** The lines of the open row: all are there, or a button says how many more there are, and it
   * stays as the person left it. */
  const hidden = (): string | null => {
    const row = openRow()
    const line = row && lineAt(keyOf(row))
    if (row === null || line == null || !isOpen()) return null
    const more = moreOf(line)
    const open = more > 0 && unfolded.has(line.key)
    const shown = all('.visit-clips q', row).length
    if (shown !== line.clips.length - (open ? 0 : more)) return 'a line is out of sight'
    const label = open
      ? 'Show fewer lines'
      : `${more} more ${more === 1 ? 'line' : 'lines'} from the visit`
    const button = all('.visit-more button', row).map(words).join()
    return button === (more > 0 ? label : '') ? null : `${more} lines are folded: "${button}"`
  }
  /** What the page gets wrong about what waits, if anything. */
  const wrong = (): string | null => {
    sync()
    const amiss = misread() ?? hidden()
    if (amiss !== null) return amiss
    // Words that a closed visit has are over.
    if (!isOpen())
      for (const [id, form] of forms) if (tells({ id, row: form.row, form })) forms.delete(id)
    const waits = items()
    const save = byWords('Save the note')
    const blocked = save?.getAttribute('aria-disabled') === 'true'
    if (isOpen() && blocked !== waits.length > 0)
      return blocked ? 'Save waits for nothing' : `Save does not wait for ${waits[0]!.id}`
    let told = 0
    for (const item of waits) {
      const { id, row, form, sent: one } = item
      const line = lineAt(row)
      // The note was saved with the same from somebody else.
      const name = form?.name || one?.body.text
      if (view.state === 'confirmed' && !name && !isLost(item) && !stopOf(item)) continue
      const said = messages().find((m) => saidId(m) === id)
      // What a closed visit says is over, or at least not said to be missing.
      if (!isOpen() && tells(item)) {
        if (said !== undefined) return 'says that something is missing which is there'
        told += 1
        continue
      }
      if (said === undefined) return `not said: ${id}`
      const text = words(said.querySelector('p')!)
      if (item.nowhere) {
        const { paper, heard } = line!
        const whose = text.startsWith(paper?.name ?? heard!.name)
        if (!whose || !text.includes('may be missing from the note')) return `not in words: ${id}`
        continue
      }
      const typed = form === undefined ? (one!.body.text ?? '') : textOf(form)
      const parts = (DAYS[typed] ?? typed).split(' ').filter(Boolean)
      if (/\w {2}/.test(text)) return `a gap in the words: ${text}`
      if (text === '' || !parts.every((part) => text.includes(part))) return `not in words: ${id}`
      // A field that was only emptied stops nothing.
      const isStopped = form
        ? isStop(form.kind) && (form.asked || typed !== '')
        : one!.body.choice === 'stopped'
      if (isStopped && !/stopped/i.test(text)) return `not said to be a stop: ${text}`
      // Words that no form of the row shows are said at the row, with a way to end them.
      const at = rowEl(row) // a line that asks nothing any more can be off the page
      if (isOpen() && at && form?.kind === 'typed' && line !== undefined && !hasForm(line)) {
        const beside = all('.visit-also', at).find((m) => saidId(m) === id)
        const has = beside === undefined ? '' : all('button', beside).map(words).join()
        if (has !== 'Leave it out') return `no way out of ${id} at its row: "${has}"`
      }
      const ways = all('button', said).map(words)
      if (ways.length === 0) return `nothing to do about ${id}`
      if (!isOpen() && ways.join() !== 'Leave it out' && ways.join() !== 'Leave it in')
        return `cannot be done any more: ${ways.join()}`
      if (isTick(line) && isOpen()) {
        const kept = line!.answer !== null
        if (text.includes('still in the note') !== kept) return 'a tick that failed says it wrong'
        if (kept === ways.includes('Leave it out')) return 'a tick that failed offers it wrong'
      }
    }
    const extra = messages().filter((m) => isOpen() || !stands.has(saidId(m)!))
    if (extra.length > waits.length - told) return 'words about what does not wait'
    for (const button of all('.visit-lost button, .visit-also button')) {
      const name = /^Add (.+?)(, stopped)?$/.exec(words(button))?.[1]
      if (name && view.lines.some((l) => isAbout(l, name))) return `adds beside a row of ${name}`
    }
    return null
  }

  // Half of the walks have nothing left to answer, so that Save can be tried from the start.
  if (rng.next() < 0.5)
    for (const l of now.lines)
      if (l.answer === null && l.needs)
        Object.assign(l, { answer: { ...answerOf(l, { choice: lastOf(l) }), mark: null } })
  if (rng.next() < 0.5) for (let n = 0; n < 7; n += 1) lineComesUp()
  change(now.lines)
  view = now
  stubApi(handle)
  render(<VisitPage id="doc-visit" />)
  await settle()
  for (let at = 0; at < STEPS && faults.length === 0 && isOpen(); at += 1) {
    await step()
    const reply = release as (() => void) | null
    if (reply !== null) {
      if (at < STEPS - 1 && !signedOut && isOpen() && rng.next() < 0.6) continue
      reply()
      await settle()
    }
    if (signedOut) {
      signedOut = false
      log.push('signs in again')
      await comeBack()
    }
    if (away > 0) {
      away -= 1
      if (away > 0) continue
      log.push('the connection is back')
      await read()
    }
    if (release !== null || wrong() === null) continue
    // A reply that was lost is found out by reading the visit again.
    await read()
    const what = wrong()
    if (what !== null) fail(what)
  }
  // Where nothing can be changed any more, all of it can still be dropped.
  while (!isOpen() && faults.length === 0 && messages().length > 0)
    await press(messages()[0]!.querySelector('button')!)
  cleanup()
  clearHeld()
  vi.clearAllMocks()
  return { fault: faults[0] ?? null, log, visit }
}

test(
  'nothing a person sent, typed or tapped goes out of sight, and nothing is saved over it',
  { timeout: 1_800_000 },
  async () => {
    const broken = new Map<string, { count: number; seed: number; visit: string; log: string[] }>()
    for (let seed = FIRST; seed < FIRST + WALKS; seed += 1) {
      const { fault, log, visit } = await walk(seed)
      if (fault === null) continue
      const had = broken.get(fault)
      const count = (had?.count ?? 0) + 1
      broken.set(
        fault,
        had && had.log.length <= log.length ? { ...had, count } : { count, seed, visit, log },
      )
    }
    const report = [...broken]
      .map(
        ([what, b]) => `${what}: ${b.count} (seed ${b.seed}, ${b.visit})\n  ${b.log.join('\n  ')}`,
      )
      .join('\n')
    expect(report, `of ${WALKS} walks`).toBe('')
  },
)
