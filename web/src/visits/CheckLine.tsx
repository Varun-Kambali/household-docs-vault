// One row of the note: closed it is one line, open it holds both sources and the answers. A button
// says the fact it puts in the note, and nothing is chosen until the person chooses.
import { type MouseEvent, type ReactNode, useState, useEffect, useRef } from 'react'

import type { LineAnswerIn, VisitChoiceOut, VisitLineOut, VisitOut } from '../api/types.ts'
import { Icon } from '../app/icons.tsx'
import { hrefFor } from '../app/route.ts'
import { go } from '../home/go.ts'
import { Clips } from './Clip.tsx'
import {
  alike,
  draftsOf,
  draftText,
  type Form,
  type Held,
  hold,
  isOther,
  isStop,
  notStopped,
  onlyName,
  questionOf,
  seenDose,
} from './held.ts'
import { LastQuestion } from './LastQuestion.tsx'
import { NameForm } from './NameForm.tsx'
import { Strip } from './Strip.tsx'
import { type Act, Told } from './Told.tsx'
import { aboutOf, type Entry, isSpare, place } from './waiting.ts'
import {
  beforeWords,
  byPerson,
  choiceLabel,
  fromWords,
  rowName,
  rowState,
  SAY,
  timingWords,
  type Tone,
  whySentences,
  namesDiffer,
} from './words.ts'

export function StateMark({ tone, text }: { tone: Tone; text: string }) {
  return (
    <span className="visit-state" data-tone={tone}>
      {tone !== 'quiet' && <Icon name={tone === 'done' ? 'check' : 'alert'} />}
      <span>{text}</span>
    </span>
  )
}

function Sources({
  line,
  visit,
  onLeave,
  linked,
}: {
  line: VisitLineOut
  visit: VisitOut
  onLeave: () => void
  linked: boolean // the link to the paper stands elsewhere in the row
}) {
  const { paper, heard } = line
  const doc = visit.prescription?.id
  const printedWords =
    paper === null
      ? ''
      : [paper.name, paper.dose, paper.timing, paper.duration].filter(Boolean).join(' ')
  const printed = paper === null ? '' : timingWords(paper.timing, paper.duration)
  const said = heard === null ? '' : timingWords(heard.timing, heard.duration)
  const href = doc === undefined ? null : hrefFor({ name: 'doc', id: doc, page: 0, lines: null })
  const medicine = line.part === 'medicine'
  return (
    <div className="visit-sources">
      {paper !== null && doc !== undefined && (
        <div className="visit-source">
          <h3>{SAY.onPrescription}</h3>
          {paper.place !== null ? (
            <>
              <Strip doc={doc} place={paper.place} words={printedWords} onOpen={onLeave} />
              {printed !== '' && <p className="visit-timing">{printed}</p>}
            </>
          ) : (
            <>
              <p>{printedWords}</p>
              {!linked && (
                <a
                  className="visit-link"
                  href={href!}
                  onClick={(event) => {
                    onLeave()
                    go(href!)(event)
                  }}
                >
                  {SAY.openPrescription}
                </a>
              )}
            </>
          )}
        </div>
      )}
      {line.clips.length > 0 && (
        <div className="visit-source">
          {medicine && <h3>{SAY.inRecording}</h3>}
          <Clips
            visit={visit.id}
            owner={line.key}
            clips={line.clips}
            doubt={line.why.includes('doubt')}
          />
          {said !== '' && <p className="visit-timing">{said}</p>}
        </div>
      )}
    </div>
  )
}

function sameName(line: VisitLineOut): string {
  const heard = line.heard?.name
  const paper = line.paper?.name
  return heard != null && paper != null && heard.toLowerCase() === paper.toLowerCase() ? paper : ''
}

/** The names a stop on this row can be about, once each. */
function namesOf(line: VisitLineOut): string[] {
  const { names } = aboutOf(line)
  return names.filter((n, at) => names.findIndex((m) => alike(m, n)) === at)
}

function WhichStopped({
  names,
  busy,
  onName,
  onAnother,
  note,
}: {
  note: string | undefined
  names: string[]
  busy: boolean
  onName: (name: string) => void
  onAnother: () => void
}) {
  const first = useRef<HTMLButtonElement>(null)
  useEffect(() => first.current?.focus(), [])
  return (
    <fieldset className="visit-which">
      <legend>{SAY.whichStopped}</legend>
      {note !== undefined && (
        <p className="region-error visit-said" role="alert">
          {note}
        </p>
      )}
      <div className="visit-answers">
        {names.map((name, at) => (
          <button
            key={name}
            ref={at === 0 ? first : undefined}
            type="button"
            className="b s"
            data-fact
            aria-disabled={busy || undefined}
            data-answer
            onClick={() => !busy && onName(name)}
          >
            {name}
          </button>
        ))}
        <button
          type="button"
          className="b s"
          aria-disabled={busy || undefined}
          onClick={() => !busy && onAnother()}
        >
          {SAY.anotherName}
        </button>
      </div>
    </fieldset>
  )
}

function Answers({
  line,
  visit,
  busy,
  onAnswer,
  takeBack,
  held,
  note,
  onMoved,
}: {
  line: VisitLineOut
  visit: VisitOut
  busy: boolean
  onAnswer: (body: LineAnswerIn) => void
  takeBack: boolean
  held: Held | undefined
  note: string | undefined // said in the open form
  onMoved: () => void // a form opened: the page moved under the finger
}) {
  const form = held?.form ?? null
  const about = aboutOf(line)
  const setForm = (next: Form): void => {
    // A tap on what is open already changes nothing: the text stays.
    if (next === form) return
    onMoved()
    // A stop that was not said yet stays the question of the row, in the form for it that was
    // opened last; the words in each form stay.
    const drafts = { ...held?.drafts }
    if (isStop(next)) {
      const stops = draftsOf(held).filter(([at]) => isStop(at))
      for (const [at, { asked: _, of: __, ...rest }] of stops) drafts[at] = rest
      const open = stops.find(([, { asked }]) => asked)?.[1]
      const name = onlyName(about)
      const sent = held?.sent?.body
      const isSent = sent?.choice === 'stopped' && sent.text == null
      const own = name && { name, dose: isSent ? (sent.dose ?? undefined) : seenDose(line) }
      if (line.answer?.choice !== 'stopped' || (open && isOther(about, line.answer.text)))
        drafts[next] = { ...drafts[next], asked: true, of: open?.of ?? (own || undefined) }
    }
    hold(visit.id, line.key, { ...held, ...about, form: next, drafts })
  }
  const draft = form === null ? undefined : held?.drafts?.[form]
  // What the stop that is asked here is about: as it was where it was tapped, whatever stands on
  // this row by now.
  const asked = questionOf(held)?.[1].of
  const strengthOf = (name?: string): string | null => {
    const its = asked !== undefined && alike(asked.name, name ?? asked.name) ? asked.dose : null
    const dose = its ?? seenDose(line, name) ?? null
    // The Mac takes none that is longer than 40 letters, and finds that one itself.
    return dose !== null && dose.length <= 40 ? dose : null
  }
  // `filled` is what the form had by itself; only a difference from it is typed.
  const typing =
    (name = '', dose = '') =>
    (typedName: string, typedDose?: string): void =>
      hold(visit.id, line.key, {
        ...held,
        ...about,
        form: form!,
        drafts: {
          ...held?.drafts,
          [form!]: {
            ...draft,
            name: typedName,
            ...(typedDose !== undefined && { dose: typedDose }),
            filled: { name: name.trim(), dose: dose.trim() },
          },
        },
      })
  // A name can be wrong only for a stop: a medicine still taken is "Something else".
  const [tappedStop, setTappedStop] = useState(false)
  const { answer, part } = line
  const unplaced = part === 'unplaced' || part === 'doubted'

  // A next visit whose words give no date can only be given another day, or left out.
  let choices = line.choices.filter(
    (c) => !(part === 'next_visit' && c.choice === 'keep' && line.day === null),
  )
  if (unplaced) {
    const order = ['nothing', 'typed', 'stopped', 'ask']
    choices = [...choices].sort((a, b) => order.indexOf(a.choice) - order.indexOf(b.choice))
  }

  const chosen = (given: VisitChoiceOut): boolean =>
    answer !== null &&
    answer.choice === given.choice &&
    (!['paper', 'heard'].includes(given.choice) || answer.dose === given.dose)

  // Which form a button opens, if it opens one.
  const expands = ({ choice }: VisitChoiceOut): boolean | undefined => {
    // Other words for a medicine that was added keep its choice: a stop stays a stop.
    const other = part === 'added' && form === 'wrong'
    if (choice === 'typed')
      return form === 'typed' || form === 'day' || (other && answer?.choice === 'stopped')
    if (choice !== 'stopped') return undefined
    if (other && answer?.choice !== 'stopped') return true
    if (unplaced) return form === 'stopped'
    if (form === 'which') return true
    if (part === 'medicine' && namesDiffer(line)) return form === 'wrong'
    return undefined
  }

  // After a tap on "Stopped", a stop in the note, or a name typed there and not sent.
  const offerName =
    tappedStop || answer?.choice === 'stopped' || draftText(held?.drafts?.wrong ?? {}) !== ''

  // What the fields hold before anything is typed.
  const typed = answer?.choice === 'typed'
  const words = answer?.text ?? line.words ?? ''
  const added = part === 'added'
  const filledName = typed || added ? (answer?.text ?? '') : sameName(line)
  const filledDose = typed || added ? (answer?.dose ?? '') : ''
  // In the form for a stop: on a row nothing, as the name that is typed can be another medicine. On
  // a line without one what the stop is about that came there.
  const its = added ? { name: filledName, dose: filledDose } : unplaced ? draft?.of : undefined
  // What takes the place of a stop on a row of one medicine says so.
  const stops = !unplaced && answer?.choice === 'stopped'

  function press(given: VisitChoiceOut): void {
    if (busy) return
    // Its question is open, or the name it asked for is being typed.
    if (given.choice === 'stopped' && (form === 'wrong' || (form === 'which' && namesDiffer(line))))
      return
    if (given.choice === 'stopped') setTappedStop(true)
    if (given.choice === 'typed' && part === 'added' && answer?.choice === 'stopped')
      return setForm('wrong')
    if (given.choice === 'typed') return setForm(part === 'next_visit' ? 'day' : 'typed')
    // A line that shows no medicine has no name to stop yet.
    if (given.choice === 'stopped' && unplaced) return setForm('stopped')
    // Two names on one row: the Mac will not guess which of them stopped.
    if (given.choice === 'stopped' && part === 'medicine' && namesDiffer(line))
      return setForm('which')
    // The forms stay until the answer is in the visit.
    if (given.choice === 'stopped') {
      const text = part === 'added' ? answer?.text : null
      const dose = strengthOf()
      return onAnswer({ choice: 'stopped', ...(text && { text }), ...(dose !== null && { dose }) })
    }
    if (given.choice === 'paper' || given.choice === 'heard') {
      // The Mac takes no strength longer than 40 letters; one offer needs none to be told apart.
      const dose = given.dose !== null && given.dose.length <= 40 ? given.dose : null
      return onAnswer({ choice: given.choice, ...(dose !== null && { dose }) })
    }
    onAnswer({ choice: given.choice })
  }

  // The form stays until the Mac has the answer.
  function give(text: string, dose: string | null, choice: 'typed' | 'stopped'): void {
    onAnswer({ choice, text, ...(dose !== null && { dose }) })
  }

  return (
    <>
      <div className="visit-answers">
        {/* Where the form has a button of that name, it is the only one: this one would not send
            what is typed there. */}
        {part === 'added' && !(stops && form === 'typed') && (
          <button
            type="button"
            className="b s"
            aria-pressed={answer?.choice === 'typed'}
            aria-disabled={busy || undefined}
            onClick={() => !busy && give(answer!.text!, answer!.dose, 'typed')}
          >
            {SAY.takingIt}
          </button>
        )}
        {choices.map((given) => (
          <button
            key={`${given.choice} ${given.name} ${given.dose}`}
            type="button"
            className="b s"
            data-fact={['paper', 'heard'].includes(given.choice) || part === 'last' || undefined}
            data-wide={given.choice === 'ask' || part === 'last' || undefined}
            aria-pressed={part === 'added' && given.choice === 'typed' ? false : chosen(given)}
            aria-expanded={expands(given)}
            aria-disabled={busy || undefined}
            onClick={() => press(given)}
          >
            {choiceLabel(line, given)}
            {fromWords(line, given) !== null && (
              <>
                {' '}
                <span className="visit-from">{fromWords(line, given)}</span>
              </>
            )}
          </button>
        ))}
      </div>
      {part === 'medicine' && offerName && form !== 'which' && (
        <button
          type="button"
          className="visit-link"
          aria-expanded={form === 'wrong'}
          aria-disabled={busy || undefined}
          onClick={() => !busy && setForm('wrong')}
        >
          {SAY.wrongName}
        </button>
      )}
      {form === 'which' && (
        <WhichStopped
          note={note}
          names={namesOf(line)}
          busy={busy}
          onName={(name) => give(name, strengthOf(name), 'stopped')}
          onAnother={() => setForm('wrong')}
        />
      )}
      {form === 'typed' && part === 'test' && (
        <TextForm
          label={SAY.name}
          value={draft?.name ?? words}
          busy={busy}
          note={note}
          onType={typing(words)}
          onUse={(text) => give(text, null, 'typed')}
        />
      )}
      {form === 'day' && (
        <TextForm
          label={SAY.nextVisit}
          type="date"
          min={visit.day}
          value={draft?.name ?? answer?.text ?? ''}
          busy={busy}
          note={note}
          onType={typing(answer?.text ?? '')}
          onUse={(text) => give(text, null, 'typed')}
        />
      )}
      {form === 'typed' && part !== 'test' && (
        <NameForm
          key={draft?.from}
          // A name is filled in only when both records have the same one, a strength never.
          name={draft?.name ?? filledName}
          dose={draft?.dose ?? filledDose}
          busy={busy}
          note={note}
          onType={typing(filledName, filledDose)}
          submit={stops ? [{ value: 'typed', label: SAY.takingIt }] : undefined}
          onUse={(name, dose) => give(name, dose, 'typed')}
        />
      )}
      {(form === 'stopped' || form === 'wrong') && (
        <fieldset className="visit-which">
          <legend>{SAY.whichStopped}</legend>
          <NameForm
            key={draft?.from}
            name={draft?.name ?? its?.name}
            dose={draft?.dose ?? its?.dose}
            busy={busy}
            note={note}
            onType={typing(its?.name, its?.dose)}
            onUse={(name, dose) => give(name, dose, 'stopped')}
          />
        </fieldset>
      )}
      {form !== null && isStop(form) && answer?.choice !== 'stopped' && (
        <button
          type="button"
          className="visit-link"
          data-answer
          aria-disabled={busy || undefined}
          onClick={() => {
            if (busy) return
            setTappedStop(false)
            onMoved()
            notStopped(visit.id, line.key)
          }}
        >
          {SAY.notStopped}
        </button>
      )}
      {part === 'added' ? (
        <button
          type="button"
          className="visit-link"
          data-answer
          onClick={() => !busy && onAnswer({ choice: null })}
        >
          {SAY.takeOut}
        </button>
      ) : (
        takeBack && (
          <button
            type="button"
            className="visit-link"
            data-answer
            onClick={() => !busy && onAnswer({ choice: null })}
          >
            {SAY.takeBack}
          </button>
        )
      )}
    </>
  )
}

/** One field and "Use this": a test's words, or the day of the next visit. */
function TextForm({
  label,
  type = 'text',
  min,
  value: first,
  busy,
  note,
  onUse,
  onType,
}: {
  label: string
  type?: 'text' | 'date'
  min?: string
  value: string
  busy: boolean
  note: string | undefined
  onUse: (value: string) => void
  onType: (value: string) => void
}) {
  const [value, setValue] = useState(first)
  // The field appears because the person asked for it; the focus goes there once.
  const box = useRef<HTMLInputElement>(null)
  useEffect(() => box.current?.focus(), [])
  return (
    <form
      className="visit-form"
      onSubmit={(event) => {
        event.preventDefault()
        if (!busy && value.trim() !== '') onUse(value.trim())
      }}
    >
      <label className="visit-field">
        {label}
        <input
          ref={box}
          type={type}
          min={min}
          value={value}
          required
          readOnly={busy}
          maxLength={80}
          onChange={(event) => {
            setValue(event.target.value)
            onType(event.target.value)
          }}
        />
      </label>
      {note !== undefined && (
        <p className="region-error visit-said" role="alert">
          {note}
        </p>
      )}
      <button type="submit" className="b s" aria-disabled={busy || undefined}>
        {SAY.thisOne}
      </button>
    </form>
  )
}

function NameOnPaper({ doc, onLeave }: { doc: string; onLeave: () => void }) {
  const href = hrefFor({ name: 'doc', id: doc, page: 0, lines: null })
  return (
    <p>
      {SAY.putNameRight}{' '}
      <a
        className="visit-link"
        href={href}
        onClick={(event) => {
          onLeave()
          go(href)(event)
        }}
      >
        {SAY.openPrescription}
      </a>
    </p>
  )
}

export function CheckLine({
  line,
  visit,
  open,
  busy,
  problem,
  held,
  unfinished,
  onToggle,
  onAnswer,
  onLeave,
  onLook,
  onMoved,
  told,
  waits,
  wait,
  adding,
  onAct,
}: {
  told: ReactNode // an answer of this line that was not saved
  waits: Entry[] // what is held of this row and not in the note
  wait: boolean // the rows are about to be replaced
  adding: boolean // a new medicine is on its way
  onAct: Act
  line: VisitLineOut
  visit: VisitOut
  open: boolean
  busy: boolean
  problem: string | undefined
  held: Held | undefined
  unfinished: string | undefined
  onToggle: (open: boolean, summary: HTMLElement) => void
  onAnswer: (body: LineAnswerIn) => void
  onLeave: () => void // on the way to the prescription; the row is opened again on the way back
  onLook: (key: string) => void // from the last question to another row
  onMoved: () => void
}) {
  const takes = place(visit, line.key) !== undefined
  const state = rowState(line, visit.lines)
  const name = rowName(line)
  const before = line.before
  const why = line.part === 'medicine' ? whySentences(line, visit.lines) : []
  const nameOnPaper = line.why.includes('no_name') && !line.needs && visit.prescription !== null
  const toggle = (event: MouseEvent<HTMLElement>): void => {
    // Opened by the page, so that the line stays where the eye is.
    event.preventDefault()
    onToggle(!open, event.currentTarget)
  }
  return (
    <li className="visit-row" data-key={line.key} data-partner={line.beside !== null || undefined}>
      <details
        open={open}
        // The browser's own search can open a row too.
        onToggle={(event) => {
          if (event.currentTarget.open && !open)
            onToggle(true, event.currentTarget.querySelector('summary')!)
        }}
      >
        <summary onClick={toggle}>
          <span className="visit-name">
            {name}
            {line.part === 'added' && <span className="visit-added">{SAY.addedByHand}</span>}
          </span>
          {(state.text !== '' || state.tone === 'ask') && <StateMark {...state} />}
        </summary>
        {open && (
          <div className="visit-body">
            {before !== null && (
              <p className="visit-before">
                {beforeWords(
                  before,
                  line.about ?? line.paper?.name ?? line.heard?.name ?? name,
                  line.other_names,
                )}
              </p>
            )}
            {why.map((sentence) => (
              <p key={sentence} className="visit-why">
                {sentence}
              </p>
            ))}
            {line.part === 'last' ? (
              <LastQuestion line={line} visit={visit} onLook={onLook} />
            ) : (
              <Sources line={line} visit={visit} onLeave={onLeave} linked={nameOnPaper} />
            )}
            {nameOnPaper && <NameOnPaper doc={visit.prescription!.id} onLeave={onLeave} />}
            {takes && (
              <Answers
                line={line}
                visit={visit}
                busy={busy}
                onAnswer={onAnswer}
                takeBack={byPerson(line, visit)}
                held={held}
                note={unfinished}
                onMoved={onMoved}
              />
            )}
            {busy && <output className="visit-working">{SAY.saving}</output>}
            {problem !== undefined && (
              <p className="region-error" role="alert">
                {problem}
              </p>
            )}
          </div>
        )}
      </details>
      {/* What else was typed on a line that may name two medicines and holds one answer. The form
          that is open shows it itself. */}
      {waits
        .filter((entry) => isSpare(visit, entry) && !(open && entry.form === held?.form))
        .filter(({ form }) => draftText(held!.drafts![form!]!) !== '')
        .map((entry) => (
          <Told
            key={entry.id}
            visit={visit}
            entry={entry}
            also
            wait={wait}
            adding={adding}
            onAct={onAct}
          />
        ))}
      {told}
    </li>
  )
}
