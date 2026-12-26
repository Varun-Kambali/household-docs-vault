// The parts of the page that are not rows of the accordion: what is missing, a medicine to add,
// the lines to tick, what may only be noise and what was not heard.
import { type ReactNode, useRef, useState } from 'react'

import type { LineAnswerIn, VisitAddIn, VisitLineOut, VisitOut } from '../api/types.ts'
import { Recording } from '../common/Recording.tsx'
import { Clips, PlayButton } from './Clip.tsx'
import { type Held, hold, typedText } from './held.ts'
import { NameForm } from './NameForm.tsx'
import { clockWords, SAY } from './words.ts'

export function Missing({
  line,
  visit,
  busy,
  problem,
  onAnswer,
  onPlayWhole,
  told,
}: {
  line: VisitLineOut
  visit: VisitOut
  busy: boolean
  problem: string | undefined
  onAnswer: (body: LineAnswerIn) => void
  onPlayWhole: () => void
  told: ReactNode // an answer of this line that was not saved
}) {
  return (
    <li className="visit-row visit-block" data-key={line.key}>
      <p>{SAY.missing}</p>
      <div onPlayCapture={onPlayWhole}>
        <Recording
          src={`/v1/documents/${encodeURIComponent(visit.id)}/file`}
          label={SAY.wholeRecording}
        />
      </div>
      {visit.locked === null && (
        <div className="visit-answers">
          {line.choices.map((c) => (
            <button
              key={c.choice}
              type="button"
              className="b s"
              data-wide={c.choice === 'ask' || undefined}
              aria-pressed={line.answer?.choice === c.choice}
              aria-disabled={busy || undefined}
              onClick={() => !busy && onAnswer({ choice: c.choice })}
            >
              {c.choice === 'ask' ? SAY.askDoctor : SAY.nothingMissing}
            </button>
          ))}
          {line.answer !== null && (
            <button
              type="button"
              className="visit-link"
              data-answer
              onClick={() => !busy && onAnswer({ choice: null })}
            >
              {SAY.takeBack}
            </button>
          )}
        </div>
      )}
      {problem !== undefined && (
        <p className="region-error" role="alert">
          {problem}
        </p>
      )}
      {told}
    </li>
  )
}

export function AddMedicine({
  visit,
  held,
  unfinished,
  busy,
  problem,
  added,
  told,
  onAdd,
  onOpen,
}: {
  told: ReactNode
  added: string[] // the added lines there are now
  visit: string
  held: Held | undefined
  unfinished: string | undefined
  busy: boolean
  problem: string | undefined
  onAdd: (body: VisitAddIn) => Promise<unknown>
  onOpen: () => void // the page grows under the finger
}) {
  const [opened, setOpen] = useState(false)
  const open = opened || (held !== undefined && typedText(held) !== '')
  const draft = held?.drafts?.typed
  // Raised after each one added, so that the form starts empty again.
  const [round, setRound] = useState(0)
  const opener = useRef<HTMLButtonElement>(null)
  return (
    <li className="visit-row visit-add">
      <button
        ref={opener}
        type="button"
        className="visit-add-open"
        aria-expanded={open}
        onClick={() => {
          // With text in it the form stays; an empty one is closed by this button.
          if (held !== undefined && typedText(held) !== '') return
          if (!open) onOpen()
          setOpen(!open)
        }}
      >
        {SAY.addMedicine}
      </button>
      {open && (
        <div className="visit-body">
          <NameForm
            key={round}
            name={draft?.name}
            dose={draft?.dose}
            busy={busy}
            note={unfinished}
            onType={(name, dose) => {
              setOpen(true) // emptying the field does not close the form
              const drafts = { typed: { name, dose } }
              hold(visit, 'add', { label: name, names: [], form: 'typed', drafts })
            }}
            submit={[
              { value: 'typed', label: SAY.takingIt },
              { value: 'stopped', label: SAY.stopped },
            ]}
            onUse={(text, dose, button) => {
              const choice = button === 'stopped' ? 'stopped' : 'typed'
              const said = button === 'stopped' ? SAY.stopped : SAY.takingIt
              const drafts = { typed: { name: text, dose: dose ?? '' } }
              const body = { choice, text, ...(dose !== null && { dose }) } as VisitAddIn
              const sent = { body, words: said, was: null, had: added }
              hold(visit, 'add', { label: text, names: [], form: 'typed', drafts, sent })
              void onAdd(body).then((done) => {
                if (done === null) return
                setOpen(false)
                setRound((n) => n + 1)
                opener.current?.focus()
              })
            }}
          />
        </div>
      )}
      {problem !== undefined && (
        <p className="region-error" role="alert">
          {problem}
        </p>
      )}
      {told}
    </li>
  )
}

export function TickRow({
  line,
  locked,
  busy,
  sending,
  problem,
  onAnswer,
  told,
}: {
  told: ReactNode
  line: VisitLineOut
  locked: boolean
  busy: boolean
  sending: boolean // this box's own answer is on its way
  problem: string | undefined
  onAnswer: (body: LineAnswerIn) => void
}) {
  // While the Mac is asked, the box shows what was asked for.
  const [wanted, setWanted] = useState<boolean | null>(null)
  const checked = sending && wanted !== null ? wanted : line.answer?.choice === 'keep'
  return (
    <li className="visit-row visit-tick" data-key={line.key}>
      <label>
        <input
          type="checkbox"
          checked={checked}
          disabled={locked}
          aria-busy={busy || undefined}
          onChange={(event) => {
            if (busy) return
            setWanted(event.target.checked)
            onAnswer({ choice: event.target.checked ? 'keep' : null })
          }}
        />
        <span>
          {line.words}
          {line.clips.some((c) => !c.heard) && (
            <span className="visit-unsure">{SAY.notSureSaid}</span>
          )}
        </span>
      </label>
      {line.clips.map((clip) => (
        <PlayButton
          key={clip.number}
          id={`${line.key}:${clip.number}`}
          start={clip.start}
          end={clip.end}
        />
      ))}
      {problem !== undefined && (
        <p className="region-error" role="alert">
          {problem}
        </p>
      )}
      {told}
    </li>
  )
}

export function Noise({ lines, onShut }: { lines: VisitLineOut[]; onShut: () => void }) {
  if (lines.length === 0) return null
  return (
    <li className="visit-row">
      <details onToggle={(event) => !event.currentTarget.open && onShut()}>
        <summary>
          <span className="visit-name visit-quiet">
            {`${lines.length} more ${lines.length === 1 ? 'line' : 'lines'} ${SAY.onlyNoise}`}
          </span>
        </summary>
        <div className="visit-body">
          {lines.map((line) => (
            <Clips key={line.key} owner={line.key} clips={line.clips} />
          ))}
        </div>
      </details>
    </li>
  )
}

export function Gaps({ gaps, onShut }: { gaps: VisitOut['gaps']; onShut: () => void }) {
  if (gaps.length === 0) return null
  return (
    <section className="group visit-sheet" aria-label={SAY.whatWasNotHeard}>
      <details className="visit-row" onToggle={(event) => !event.currentTarget.open && onShut()}>
        <summary>
          <span className="visit-name visit-quiet">
            {`${gaps.length} ${gaps.length === 1 ? 'part' : 'parts'} ${SAY.notHeard}`}
          </span>
        </summary>
        <ul className="visit-body visit-clips">
          {gaps.map((gap, at) => (
            <li key={gap.start} className="visit-clip">
              <PlayButton
                id={`gap:${at}`}
                start={gap.start}
                end={gap.end}
                describedBy={`gap-${at}`}
              />
              <p id={`gap-${at}`}>
                {`${clockWords(gap.start)} to ${clockWords(gap.end)}. `}
                {gap.kind === 'nobody' ? SAY.nobody : SAY.nothingWritten}
              </p>
            </li>
          ))}
        </ul>
      </details>
    </section>
  )
}
