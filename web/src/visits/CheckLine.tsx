// One row of the note: closed it is one line, open it holds both sources and the answers. A button
// says the fact it puts in the note, and nothing is chosen until the person chooses.
import { type MouseEvent, useState, useEffect, useRef } from 'react'

import type { LineAnswerIn, VisitChoiceOut, VisitLineOut, VisitOut } from '../api/types.ts'
import { hrefFor } from '../app/route.ts'
import { go } from '../home/go.ts'
import { Clips } from './Clip.tsx'
import { type Form, type Held, hold } from './held.ts'
import { NameForm } from './NameForm.tsx'
import { Strip } from './Strip.tsx'
import {
  beforeWords,
  byPerson,
  choiceLabel,
  medicineOf,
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
      {tone !== 'quiet' && (
        <svg viewBox="0 0 24 24" className="ic" aria-hidden="true">
          {tone === 'done' ? (
            <path d="m5 12 4 4 10-10" />
          ) : (
            <path d="m21.7 18-8-14a2 2 0 0 0-3.4 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.7-3M12 9v4M12 17h.01" />
          )}
        </svg>
      )}
      <span>{text}</span>
    </span>
  )
}

function Sources({
  line,
  visit,
  onLeave,
}: {
  line: VisitLineOut
  visit: VisitOut
  onLeave: () => void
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
            </>
          )}
        </div>
      )}
      {line.clips.length > 0 && (
        <div className="visit-source">
          {medicine && <h3>{SAY.inRecording}</h3>}
          <Clips owner={line.key} clips={line.clips} />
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

function WhichStopped({
  names,
  busy,
  onName,
  onAnother,
}: {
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
        <button type="button" className="b s" onClick={onAnother}>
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
}: {
  line: VisitLineOut
  visit: VisitOut
  busy: boolean
  onAnswer: (body: LineAnswerIn) => void
  takeBack: boolean
  held: Held | undefined
}) {
  const form = held?.form ?? null
  const about = {
    label: medicineOf(line),
    names: [line.paper?.name, line.heard?.name].filter((n): n is string => n != null),
  }
  const setForm = (next: Form | null): void =>
    hold(visit.id, line.key, next === null ? null : { ...about, form: next })
  const onType = (name: string, dose?: string): void =>
    hold(visit.id, line.key, { ...about, form: form!, name, ...(dose !== undefined && { dose }) })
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

  function press(given: VisitChoiceOut): void {
    if (busy) return
    if (given.choice === 'stopped') setTappedStop(true)
    if (given.choice === 'typed') return setForm(part === 'next_visit' ? 'day' : 'typed')
    // A line that shows no medicine has no name to stop yet.
    if (given.choice === 'stopped' && unplaced) return setForm('stopped')
    // Two names on one row: the Mac will not guess which of them stopped.
    if (given.choice === 'stopped' && part === 'medicine' && namesDiffer(line))
      return setForm('which')
    if (form !== null) setForm(null)
    if (given.choice === 'stopped' && part === 'added')
      return onAnswer({ choice: 'stopped', text: answer?.text, dose: answer?.dose })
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
        {part === 'added' && (
          <button
            type="button"
            className="b s"
            aria-pressed={answer?.choice === 'typed'}
            aria-disabled={busy || undefined}
            onClick={() => give(answer!.text!, answer!.dose, 'typed')}
          >
            {SAY.takingIt}
          </button>
        )}
        {choices.map((given) => (
          <button
            key={`${given.choice} ${given.name} ${given.dose}`}
            type="button"
            className="b s"
            data-fact={given.choice === 'paper' || given.choice === 'heard' || undefined}
            data-wide={given.choice === 'ask' || undefined}
            aria-pressed={part === 'added' && given.choice === 'typed' ? false : chosen(given)}
            aria-disabled={busy || undefined}
            onClick={() => press(given)}
          >
            {choiceLabel(line, given)}
          </button>
        ))}
      </div>
      {part === 'medicine' && (tappedStop || answer?.choice === 'stopped') && form !== 'which' && (
        <button type="button" className="visit-link" onClick={() => setForm('wrong')}>
          {SAY.wrongName}
        </button>
      )}
      {form === 'which' && (
        <WhichStopped
          names={[line.paper!.name!, line.heard!.name]}
          busy={busy}
          onName={(name) => give(name, null, 'stopped')}
          onAnother={() => setForm('wrong')}
        />
      )}
      {form === 'typed' && part === 'test' && (
        <TextForm
          label={SAY.name}
          value={held?.name ?? answer?.text ?? line.words ?? ''}
          busy={busy}
          onType={onType}
          onUse={(text) => give(text, null, 'typed')}
        />
      )}
      {form === 'day' && (
        <TextForm
          label={SAY.nextVisit}
          type="date"
          min={visit.day}
          value={held?.name ?? answer?.text ?? ''}
          busy={busy}
          onType={onType}
          onUse={(text) => give(text, null, 'typed')}
        />
      )}
      {form === 'typed' && part !== 'test' && (
        <NameForm
          // A name is filled in only when both records have the same one, a strength never.
          name={held?.name ?? (answer?.choice === 'typed' ? (answer.text ?? '') : sameName(line))}
          dose={held?.dose ?? (answer?.choice === 'typed' ? (answer.dose ?? '') : '')}
          busy={busy}
          onType={onType}
          onUse={(name, dose) => give(name, dose, 'typed')}
        />
      )}
      {form === 'stopped' && (
        <NameForm
          strength={false}
          name={held?.name}
          busy={busy}
          onType={onType}
          onUse={(name) => give(name, null, 'stopped')}
        />
      )}
      {form === 'wrong' && (
        <fieldset className="visit-which">
          <legend>{SAY.whichStopped}</legend>
          <NameForm
            strength={false}
            name={held?.name}
            busy={busy}
            onType={onType}
            onUse={(name) => give(name, null, 'stopped')}
          />
        </fieldset>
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
  onUse,
  onType,
}: {
  label: string
  type?: 'text' | 'date'
  min?: string
  value: string
  busy: boolean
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
          maxLength={80}
          onChange={(event) => {
            setValue(event.target.value)
            onType(event.target.value)
          }}
        />
      </label>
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
}: {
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
}) {
  const locked = visit.locked !== null
  const state = rowState(line)
  const name = rowName(line)
  const before = line.before
  const why = line.part === 'medicine' ? whySentences(line) : []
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
          {state.text !== '' && <StateMark {...state} />}
        </summary>
        {open && (
          <div className="visit-body">
            {before !== null && <p className="visit-before">{beforeWords(before)}</p>}
            {why.map((sentence) => (
              <p key={sentence} className="visit-why">
                {sentence}
              </p>
            ))}
            <Sources line={line} visit={visit} onLeave={onLeave} />
            {line.why.includes('no_name') && !line.needs && visit.prescription !== null && (
              <NameOnPaper doc={visit.prescription.id} onLeave={onLeave} />
            )}
            {!locked && line.choices.length > 0 && (
              <Answers
                line={line}
                visit={visit}
                busy={busy}
                onAnswer={onAnswer}
                takeBack={byPerson(line, visit)}
                held={held}
              />
            )}
            {busy && <output className="visit-working">{SAY.saving}</output>}
            {unfinished !== undefined && (
              <p className="region-error" role="alert">
                {unfinished}
              </p>
            )}
            {problem !== undefined && (
              <p className="region-error" role="alert">
                {problem}
              </p>
            )}
          </div>
        )}
      </details>
    </li>
  )
}
