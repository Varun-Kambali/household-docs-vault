// What a person sent, typed or tapped on a visit that is neither in the note nor dropped by them.
// Two questions are answered here and nowhere else: which row takes an answer now (`place`), and
// what is waiting (`waiting`). While anything waits, Save waits. What ends an entry is in held.ts.
import type { VisitAddIn, VisitLineOut, VisitOut } from '../api/types.ts'
import {
  type About,
  aboutDoses,
  asks,
  alike,
  changed,
  type Draft,
  draftsOf,
  draftText,
  type Form,
  type Held,
  heldNow,
  hold,
  isAbout,
  isAdd,
  isClosed,
  isIn,
  isMedicine,
  isOther,
  isOwnRow,
  isSameDose,
  isStop,
  isUnplaced,
  leaveOut,
  loose,
  onlyDose,
  onlyName,
  ownCodes,
  questionOf,
  rowKey,
  says,
  type Store,
  tellsOf,
  unsend,
  writeAgain,
} from './held.ts'
import { sameStrength } from './strength.ts'
import {
  callIt,
  changedNotSent,
  CLOSED,
  didNotAdd,
  didNotUse,
  factOf,
  lineChanged,
  mayBeNowhere,
  medicineOf,
  notSaved,
  notTicked,
  quoted,
  SAY,
  stopNotSaid,
  stopNotYet,
  typedFor,
} from './words.ts'

type Part = VisitLineOut['part']

/** The lines in the order the page shows them. */
export function inOrder(lines: VisitLineOut[]): VisitLineOut[] {
  const of = (...parts: Part[]) => lines.filter((l) => parts.includes(l.part))
  return [
    ...of('missing'),
    ...of('medicine', 'added'),
    ...of('unplaced', 'doubted'),
    ...of('test'),
    ...of('next_visit'),
    ...of('reason', 'finding'),
    ...of('last'),
  ]
}

/** The row that takes an answer now, by its key; "add" is the form for a new medicine. */
export function place(visit: VisitOut, key: string): string | undefined {
  if (visit.state !== 'to_check' || visit.locked !== null) return undefined
  if (key === 'add') return key
  return visit.lines.find((l) => l.key === rowKey(key) && l.choices.length > 0)?.key
}

export type Entry = {
  id: string
  key: string // of what is held
  // An answer that was sent, a form with something typed or emptied, a stop without a name; or an
  // answer that the visit has, and with which its medicine may be nowhere in the note.
  kind: 'sent' | 'typed' | 'stop' | 'nowhere'
  form?: Form // of a form and a stop
  held: Held
  flying: boolean // on its way to the Mac: nothing is to be said about it yet
}

/** Everything that is not in the note and not dropped, in the order of the page. */
export function waiting(visit: VisitOut, store: Store, busy: string[]): Entry[] {
  const out: Entry[] = []
  for (const [key, held] of Object.entries(store)) {
    const put = (kind: Entry['kind'], flying: boolean, form?: Form): number =>
      out.push({ id: `${key} ${form ?? kind}`, key, kind, form, held, flying })
    const { sent } = held
    // What was sent from this row, as its answer or as a medicine of its own.
    const from = Object.entries(store).filter(
      ([at, { sent: gone }]) => gone && (at === key || (isAdd(at) && rowKey(at) === key)),
    )
    const sentAs = (form: Form, draft: Draft) =>
      from.find(([, of]) => says(form, draft, of.sent!.body, key === 'add'))?.[0]
    // The open form first.
    const drafts = draftsOf(held).sort(([a], [b]) => +(b === held.form) - +(a === held.form))
    const typed = drafts
      .filter(([, draft]) => changed(draft) && !asks(draft))
      .map(([form, draft]) => ({ form, by: sentAs(form, draft) }))
    // What the form for a new medicine says now stands in place of what was sent from it.
    if (sent !== undefined && !(key === 'add' && typed.some(({ by }) => by === undefined)))
      put('sent', busy.includes(key))
    const question = questionOf(held)
    if (question && sentAs(...question) === undefined) put('stop', false, question[0])
    // Said with the answer or the medicine it was sent as, once that is refused.
    for (const { form, by } of typed)
      if (by === undefined || busy.includes(by)) put('typed', by !== undefined, form)
  }
  // Which these are the Mac says. One at a time: settling one mostly settles the others. A printed
  // one before all: that it is taken as printed is a way out that always works.
  const nowhere = visit.nowhere.flatMap((key) => visit.lines.find((l) => l.key === key) ?? [])
  const left = nowhere.find((l) => l.paper !== null) ?? nowhere[0]
  if (left !== undefined && place(visit, left.key) !== undefined)
    out.push({
      ...{ id: `${left.key} nowhere`, key: left.key, kind: 'nowhere' },
      ...{ held: aboutOf(left), flying: false },
    })
  const rows = inOrder(visit.lines)
  // The form for a new medicine stands after the medicines.
  const after = rows.findLastIndex((l) => ['missing', 'medicine', 'added'].includes(l.part)) + 1
  const keys = rows.map((l) => l.key).toSpliced(after, 0, 'add')
  const rank = ({ key }: Entry): number => {
    const at = keys.indexOf(rowKey(key))
    return at === -1 ? keys.length : at
  }
  return out.sort((a, b) => rank(a) - rank(b))
}

/** What a row is called, and the names to find by what takes its place. A line that may name two
 * medicines has none: another one of its names is another medicine. */
export function aboutOf(line: VisitLineOut): About {
  const added = line.part === 'added' ? line.answer?.text : null
  const names = loose(line) ? [] : [line.paper?.name, line.heard?.name, added]
  const { part, words, paper, heard } = line
  const of = { part, words, paper, heard }
  return { label: medicineOf(line), names: names.filter((n) => n != null), ...of }
}

const isTick = (part: Part | undefined): boolean => part === 'reason' || part === 'finding'

/** Whether a row is about the medicine of this name, by its records or by its answer. */
function isNamed(line: VisitLineOut, name: string): boolean {
  if (!isMedicine(line.part)) return false
  return (
    isAbout(line.about, name) ||
    [line.paper?.name, line.heard?.name, line.answer?.text].some((n) => alike(n, name))
  )
}

type Meant = { stop: boolean; name?: string; dose?: string }

/** What an entry would put in the note. */
function meant({ kind, form, held }: Entry): Meant {
  const { choice, text, dose } =
    kind === 'sent'
      ? held.sent!.body
      : {
          choice: isStop(form!) ? 'stopped' : 'typed',
          text: held.drafts![form!]!.name?.trim(),
          dose: held.drafts![form!]!.dose?.trim(),
        }
  const stop = choice === 'stopped'
  if (!stop || text) return { stop, name: text || undefined, dose: dose || undefined }
  // Without a name a stop is about the medicine of its row, with the strength it had there.
  const asked = kind === 'sent' ? undefined : held.drafts![form!]!.of
  const its = asked ?? { name: onlyName(held), dose: onlyDose(held) }
  return { stop, name: its.name, dose: dose || its.dose }
}

type Ways = {
  look?: string // the row to open
  again?: true // a tick is sent once more
  add?: VisitAddIn // as a medicine of its own
  leave?: 'out' | 'in' // dropping it leaves it out of the note, or in it
}

/** Whether a row has a form for a medicine that is taken. One that is only on the prescription has
 * none: it is taken as it is printed. */
export const hasForm = (line: VisitLineOut): boolean =>
  line.choices.some(({ choice }) => choice === 'typed')

/** Whether what was typed stands at its line, and no form there shows it: the line holds its one
 * answer already, or has no form for it. */
export function isSpare(visit: VisitOut, { key, kind, form }: Entry): boolean {
  const line = visit.lines.find((l) => l.key === place(visit, key))
  if (kind !== 'typed' || line === undefined) return false
  return (line.answer !== null && loose(line)) || (form === 'typed' && !hasForm(line))
}

/** The row that goes by the first of these names that has one: `own`, one still asked, any. For the
 * stop of one strength those that can take it come first. */
function namedRow(visit: VisitOut, names: string[], own: string | undefined, stopped = '') {
  const rows = inOrder(visit.lines).filter((l) => place(visit, l.key) !== undefined)
  for (const name of names) {
    const called = rows.filter((l) => isNamed(l, name))
    const takes = called.filter((l) => stopped !== '' && takesStop(l, name, stopped))
    const found = takes.length > 0 ? takes : called
    if (found.length > 0)
      return (
        found.find((l) => l.key === own) ??
        found.find((l) => l.needs && l.answer === null) ??
        found[0]
      )
  }
  return undefined
}

// Answers that never have a strength of their own.
const WITHOUT = ['ask', 'mentioned', 'not_medicine']

/** The strengths of a row. A medicine that is taken or stopped without one has none, whatever was
 * printed or heard. */
const dosesOf = ({ answer, paper, heard }: VisitLineOut): string[] =>
  (answer === null || WITHOUT.includes(answer.choice)
    ? [paper?.dose, ...(heard?.doses ?? [])]
    : [answer.dose]
  ).filter((dose) => dose != null)
const hasDose = (line: VisitLineOut, dose: string): boolean =>
  dosesOf(line).some((of) => sameStrength(of, dose))

/** The strengths a row shows for this name: of its answer, where that has one, else all that was
 * printed and heard. "Telma", stopped, over 40 and 80 leaves both of them to read there. */
function shownOn(line: VisitLineOut, name: string): string[] {
  const given = dosesOf(line)
  if (given.length > 0) return given
  return line.about === null ? dosesOf({ ...line, answer: null }) : aboutDoses(line.about, name)
}

/** Whether a row can take the stop of one strength: it shows no other one of that medicine. A row
 * holds one answer, so on a row of two strengths the other one would be left without any. */
function takesStop(line: VisitLineOut, name: string, dose: string): boolean {
  return !isNamed(line, name) || shownOn(line, name).every((of) => sameStrength(of, dose))
}

/** The row that a new medicine is already: one of its name, where no strength was typed or the
 * same. With another strength it is another medicine: two of them can both be taken. A row with an
 * answer is about what the answer says, else about all that was printed or heard. */
export function rowOf(visit: VisitOut, body: VisitAddIn): VisitLineOut | undefined {
  const isCalled = (line: VisitLineOut): boolean =>
    line.answer?.text == null
      ? isNamed(line, body.text)
      : isMedicine(line.part) && alike(line.answer.text, body.text)
  const rows = inOrder(visit.lines).filter((l) => place(visit, l.key) !== undefined && isCalled(l))
  if (body.dose == null) return rows[0]
  const { dose } = body
  // A row without any strength takes this one too, where it has a form for it.
  if (body.choice === 'stopped') {
    const takes = rows.filter((l) => takesStop(l, body.text, dose))
    return takes.find((l) => shownOn(l, body.text).length > 0) ?? takes[0]
  }
  return (
    rows.find((l) => hasDose(l, dose)) ?? rows.find((l) => dosesOf(l).length === 0 && hasForm(l))
  )
}

/** Whether that row says so by its answer: then nothing is left to be done. */
export function hasIt({ answer, ...row }: VisitLineOut, { choice, dose }: VisitAddIn): boolean {
  const same = choice === 'stopped' ? ['stopped'] : ['paper', 'heard', 'typed']
  if (answer === null || !same.includes(answer.choice)) return false
  return dose == null || hasDose({ ...row, answer }, dose)
}

/** The row that the form for a new medicine added itself, where its words are about that one: a row
 * with a code of this form and the name that was typed, the last one added. They correct it. But
 * "Telma 80", taken, after its "Telma 40", stopped, is a change of dose: both are meant. */
function ownRow(visit: VisitOut, form: Held, { stop, name, dose }: Meant) {
  const its = ownCodes(form)
    .map((code) => visit.lines.find((l) => l.once === code && isNamed(l, name ?? '')))
    .findLast((l) => l !== undefined)
  const isOtherChoice = (its?.answer?.choice === 'stopped') !== stop
  const given = its?.answer?.dose
  const isOtherDose = given != null && dose !== undefined && !sameStrength(given, dose)
  return isOtherChoice && isOtherDose ? undefined : its
}

/** What can be done about an entry. */
export function ways(visit: VisitOut, entry: Entry): Ways {
  const { key, kind, held } = entry
  if (kind === 'nowhere') return { look: key }
  const { stop, name, dose } = meant(entry)
  const leave = kind === 'sent' && held.sent!.body.choice === null ? 'in' : 'out'
  const own = place(visit, key)
  if (own !== undefined && isTick(held.part))
    return { again: true, ...(leave === 'out' && { leave }) }
  // What was typed or refused since the form added its medicine.
  const isLater = key === 'add' && (kind === 'typed' || held.sent?.refused)
  const its = own !== undefined && isLater ? ownRow(visit, held, { stop, name, dose }) : undefined
  if (its !== undefined) return { look: its.key, leave }
  // On a row that says another medicine was stopped, no button of the row ends the question.
  const isAnswered = visit.lines.find((l) => l.key === own)?.answer?.choice === 'stopped'
  if (own !== undefined && !isSpare(visit, entry))
    return { look: own, ...(kind === 'stop' && isAnswered && { leave }) }
  if (place(visit, 'add') === undefined || !isMedicine(held.part)) return { leave }
  // The row that took its place, settled or not. What was typed itself is looked for first.
  const names = [...(name === undefined ? [] : [name]), ...held.names]
  const took = namedRow(visit, names, own, stop ? dose : undefined)
  if (took !== undefined) return { look: took.key, leave }
  // A new medicine only where no row has the name: a note never says two things about one.
  if (name === undefined || visit.lines.some((l) => names.some((n) => isNamed(l, n))))
    return { ...(own !== undefined && { look: own }), leave }
  const add: VisitAddIn = { choice: stop ? 'stopped' : 'typed', text: name, ...(dose && { dose }) }
  return { ...(own !== undefined && { look: own }), add, leave }
}

/** What was begun on one row goes on on another: a stop without a name with its question, words
 * in the form that takes them. Any other answer is given anew there, and a field that was only
 * emptied has no words to take along. */
export function carry(visit: VisitOut, entry: Entry, to: VisitLineOut): void {
  const { key, kind, form, held } = entry
  const { stop, name, dose: told } = meant(entry)
  const body = held.sent?.body
  const typed: Draft | undefined =
    kind === 'typed' && draftText(held.drafts![form!]!) !== ''
      ? held.drafts![form!]
      : kind === 'sent' && body!.text != null
        ? { name: body!.text, dose: body!.dose ?? '', filled: { name: '', dose: '' } }
        : undefined
  // A row that is only printed takes neither name nor strength for what is taken, and another row
  // no stop of a strength that is not its own. Such words stay where they are, in sight.
  const formless = !stop && !hasForm(to)
  const isHere = to.key === rowKey(key) || (key === 'add' && isOwnRow(held, to))
  const isFree = !stop || !told || isHere || (to.part === 'added' && typed !== undefined)
  // A line that keeps an answer about two strengths asks which one, where this is one of them.
  const isOne =
    typed === undefined &&
    aboutDoses(to.about ?? '', name ?? '').some((of) => sameStrength(of, told ?? ''))
  if (!isFree && !isOne && !takesStop(to, name ?? '', told)) return
  const dose = typed?.dose?.trim()
  if (dose && formless && !hasDose(to, dose)) return
  if (formless && typed !== undefined && !isNamed(to, typed.name?.trim() ?? '')) return
  if (typed !== undefined || stop) {
    const into = !stop ? 'typed' : isUnplaced(to.part) ? 'stopped' : typed ? 'wrong' : 'which'
    const words = { ...typed }
    // Words that stand there already are not written over, nor is the question of another stop:
    // both stay, and those are shown first.
    const has = heldNow(visit.id, to.key)
    const there = draftText(has?.drafts?.[into] ?? {})
    const [askedIn, { of } = {}] = (typed === undefined && questionOf(has)) || []
    const isAnother =
      askedIn !== undefined &&
      !(alike(of?.name ?? '', name ?? '') && isSameDose(of?.dose, told ?? of?.dose))
    if (isAnother || (there !== '' && there !== draftText(words)))
      return hold(visit.id, to.key, { ...has!, form: formless ? has!.form : (askedIn ?? into) })
    // They stand in place of what was sent for the same medicine and not taken.
    if (kind === 'typed' && isAdd(key) && alike(body?.text, typed?.name ?? ''))
      unsend(visit.id, key)
    leaveOut(visit.id, key, form)
    const at = heldNow(visit.id, to.key)
    const isIt = to.answer !== null && typed !== undefined && says(into, words, to.answer)
    // Of this medicine, or of the one that was typed: another one's stop leaves the question open.
    const isStopped =
      to.answer?.choice === 'stopped' &&
      (typed !== undefined ||
        (!isOther(aboutOf(to), to.answer.text) && isSameDose(told, to.answer.dose)))
    const asked = stop && !isStopped
    const draft: Draft = {
      ...words,
      ...(asked && { asked }),
      ...(typed === undefined && name !== undefined && { of: { name, dose: told ?? of?.dose } }),
      from: crypto.randomUUID(),
    }
    if (!isIt && !(typed === undefined && isStopped))
      hold(visit.id, to.key, {
        ...at,
        ...aboutOf(to),
        form: formless ? at?.form : into,
        drafts: { ...at?.drafts, [into]: draft },
      })
  } else leaveOut(visit.id, key, form)
}

/** A refused answer is given anew on its own row. A stop is not over by that: where no form holds
 * it, it becomes the question of the row, or its words stand in the form that asks for them. */
export function goOn(visit: VisitOut, key: string): void {
  if (key === 'add') return writeAgain(visit.id)
  const held = heldNow(visit.id, key)
  const row = rowKey(key)
  const line = visit.lines.find((l) => l.key === row)
  if (held?.sent?.body.choice !== 'stopped' || line === undefined) return unsend(visit.id, key)
  const { body } = held.sent
  const isSaid = ([form, draft]: [Form, Draft]): boolean =>
    body.text == null
      ? draft.asked === true && isSameDose(body.dose, draft.of?.dose)
      : draftText(draft) !== '' && says(form, draft, body)
  if (draftsOf(heldNow(visit.id, row)).some(isSaid)) unsend(visit.id, key)
  else carry(visit, { id: key, key, kind: 'sent', held, flying: false }, line)
}

/** An entry in whole sentences, wherever it stands. */
export function said(visit: VisitOut, entry: Entry): string {
  const { key, kind, form, held } = entry
  if (kind === 'nowhere') return mayBeNowhere(visit.lines.find((l) => l.key === key)!)
  const { part, sent } = held
  // The form for a new medicine can be about another one since.
  const label = key === 'add' && kind === 'sent' ? sent!.body.text! : held.label
  const { stop, name, dose } = meant(entry)
  const draft = kind === 'typed' ? held.drafts![form!]! : undefined
  // What the form shows, where nobody can look at it; nothing where a field was only emptied.
  const all =
    draft !== undefined && draftText(draft) === '' ? '' : factOf(name ?? null, dose ?? null)
  const back = kind === 'sent' && sent!.body.choice === null
  const isTyped = kind === 'typed' || (kind === 'sent' && sent!.body.text != null)

  if (isClosed(visit)) {
    const what = isTick(part) ? quoted(label) : `Your answer for ${callIt(label)}`
    const there =
      visit.settled.some((l) => isIn(l, name)) ||
      visit.lines.some((l) => name !== undefined && isNamed(l, name))
    // A strength alone does not say of which medicine it is.
    const isBare = kind === 'typed' && name === undefined && all !== ''
    const rest = back
      ? CLOSED.still(what)
      : stop && name !== undefined && all !== ''
        ? tellsOf(visit, held, true, name)
          ? CLOSED.notAs(isTyped ? 'What you typed' : what, `${all}, stopped`)
          : CLOSED.notStopped(all)
        : kind === 'stop'
          ? stopNotSaid(label)
          : isTick(part)
            ? CLOSED.not(what)
            : isBare && isMedicine(part)
              ? CLOSED.notAs(
                  isAdd(key) ? 'What you typed' : typedFor(label),
                  stop ? `${all}, stopped` : all,
                )
              : kind === 'sent' && sent!.body.text == null
                ? CLOSED.notAs(what, sent!.words)
                : all === ''
                  ? CLOSED.not(`Your change to ${callIt(label)}`)
                  : there || !isMedicine(part)
                    ? CLOSED.notAs('What you typed', all)
                    : CLOSED.not(all)
    return `${visit.state === 'confirmed' ? CLOSED.saved : CLOSED.locked} ${rest}`
  }

  const own = place(visit, key)
  const noStop =
    kind === 'stop' &&
    (name === undefined ? stopNotSaid(label) : stopNotYet(dose === undefined ? label : all))
  if (isTick(part) && own !== undefined) return notTicked(label, back)
  if (kind === 'sent') {
    const isGone = own === undefined && !isAdd(key)
    // Of which strength a stop without a name was is said where the row it goes to does not show
    // just that one: its own can be gone, or say another one by now.
    const to = visit.lines.find((l) => l.key === ways(visit, entry).look)
    const isBare = stop && sent!.body.text == null && dose !== undefined
    const shown = isBare && to !== undefined ? shownOn(to, name ?? '') : []
    const isUnsaid = isBare && !(shown.length > 0 && shown.every((of) => sameStrength(of, dose)))
    return notSaved(label, isUnsaid ? `${all}, stopped` : sent!.words, isGone)
  }
  const text = kind === 'stop' ? '' : draftText(draft!)
  if (own !== undefined) {
    if (noStop) return noStop
    if (text === '') return changedNotSent(label)
    // Of which row, where the name typed does not say it. A day has no name.
    const isIt = part === 'next_visit' || (text === all && isAbout(label, name ?? ''))
    const ofWhat = isIt ? undefined : text === all ? label : (name ?? label)
    return key === 'add' ? didNotAdd(text, stop) : didNotUse(text, stop, ofWhat)
  }
  if (all !== '' && kind !== 'stop') return notSaved(label, stop ? `${all}, stopped` : all, true)
  return lineChanged(noStop || changedNotSent(label))
}

/** The same, short, inside the form it is about. */
export function saidInForm(entry: Entry): string | undefined {
  const { key, kind, form, held } = entry
  if (kind === 'sent' || kind === 'nowhere') return undefined
  if (kind === 'stop') {
    const { name, dose } = meant(entry)
    // Of which strength, where the row it is asked on shows another one or none.
    const isHere = dose === undefined || isSameDose(onlyDose(held), dose)
    return name === undefined
      ? SAY.tappedStopped
      : stopNotYet(isHere ? undefined : factOf(name, dose))
  }
  const text = draftText(held.drafts![form!]!)
  if (key === 'add') return didNotAdd(text, isStop(form!))
  // Over both forms for a stop stands "Which one was stopped?". That is enough on the row of a
  // medicine; on a line without one the words say it too.
  return text === '' ? SAY.changedNotUsed : didNotUse(text, form === 'stopped')
}
