// The top of the check screen: whose visit, its day, and the prescription it is checked against.
import { useRef, useState } from 'react'

import type { VisitOut, VisitPaperOut, VisitPrescriptionIn } from '../api/types.ts'
import { hrefFor } from '../app/route.ts'
import { Dialog } from '../common/Dialog.tsx'
import { useToday } from '../common/useToday.ts'
import { go } from '../home/go.ts'
import { answersCleared, checkedAgainst, longDay, SAY, severalOfTheDay } from './words.ts'

function Look({ paper, onLeave }: { paper: VisitPaperOut; onLeave: () => void }) {
  const href = hrefFor({ name: 'doc', id: paper.id, page: 0, lines: null })
  return (
    <a
      className="visit-link"
      href={href}
      aria-label={`${SAY.lookAtIt}: ${paper.description}, ${longDay(paper.day)}`}
      onClick={(event) => {
        onLeave()
        go(href)(event)
      }}
    >
      {SAY.lookAtIt}
    </a>
  )
}

export function Prescription({
  visit,
  busy,
  problem,
  onPick,
  onLeave,
}: {
  visit: VisitOut
  busy: boolean
  problem: string | undefined
  onPick: (body: VisitPrescriptionIn) => void
  onLeave: () => void
}) {
  const [choosing, setChoosing] = useState(false)
  const opener = useRef<HTMLButtonElement>(null)
  const open = visit.state === 'to_check' && visit.locked === null
  const used = visit.prescription
  const ofDay = visit.others.filter((p) => p.day === visit.day)
  const several = used === null && !visit.no_prescription && ofDay.length > 1
  const pick = (body: VisitPrescriptionIn): void => {
    if (busy) return
    setChoosing(false)
    onPick(body)
  }
  const choose = (p: VisitPaperOut) => pick({ doc_id: p.id, none_of_these: false })
  const all = used === null ? visit.others : [used, ...visit.others]
  const button = (words: string) => (
    <button ref={opener} type="button" className="b s" onClick={() => setChoosing(true)}>
      {words}
    </button>
  )
  return (
    <div className="visit-against">
      {used !== null ? (
        <>
          <p>{checkedAgainst(used.day, used.day_printed)}</p>
          {open && button(SAY.changePrescription)}
        </>
      ) : visit.no_prescription ? (
        <>
          <p>{SAY.notChecked}</p>
          {open && all.length > 0 && button(SAY.choosePrescription)}
        </>
      ) : several ? (
        <>
          <p>{severalOfTheDay(ofDay.length)}</p>
          {open && (
            <>
              <ul className="visit-papers">
                {ofDay.map((p) => (
                  <li key={p.id}>
                    <button
                      type="button"
                      className="b s"
                      aria-disabled={busy || undefined}
                      onClick={() => choose(p)}
                    >
                      {p.description}
                    </button>
                    <Look paper={p} onLeave={onLeave} />
                  </li>
                ))}
              </ul>
              {button(SAY.choosePrescription)}
            </>
          )}
        </>
      ) : (
        <>
          <p>{SAY.noPrescriptionFiled}</p>
          {open && all.length > 0 && button(SAY.choosePrescription)}
        </>
      )}
      {problem !== undefined && (
        <p className="region-error" role="alert">
          {problem}
        </p>
      )}
      <Dialog
        open={choosing}
        title={SAY.choosePrescription}
        onClose={() => setChoosing(false)}
        opener={() => opener.current}
      >
        <ul className="visit-papers">
          {all.map((p) => (
            <li key={p.id}>
              <button
                type="button"
                className="b s"
                aria-pressed={p.id === used?.id}
                onClick={() => choose(p)}
              >
                {`${p.description}, ${longDay(p.day)}`}
              </button>
              <Look paper={p} onLeave={onLeave} />
            </li>
          ))}
          <li>
            <button
              type="button"
              className="b s"
              aria-pressed={visit.no_prescription}
              onClick={() => pick({ doc_id: null, none_of_these: true })}
            >
              {SAY.noneOfThese}
            </button>
          </li>
        </ul>
        <div className="actions">
          <button type="button" className="button" onClick={() => setChoosing(false)}>
            {SAY.cancel}
          </button>
        </div>
      </Dialog>
    </div>
  )
}

export function DayUnknown({
  visit,
  busy,
  problem,
  onSet,
}: {
  visit: VisitOut
  busy: boolean
  problem: string | undefined
  onSet: (day: string) => void
}) {
  const today = useToday()
  const [day, setDay] = useState('')
  return (
    <form
      className="visit-day"
      onSubmit={(event) => {
        event.preventDefault()
        if (!busy && day !== '') onSet(day)
      }}
    >
      <p>{SAY.dayUnknown}</p>
      {visit.locked === null && (
        <div className="visit-form">
          <label className="visit-field">
            {SAY.dayField}
            <input
              type="date"
              value={day}
              min="2000-01-01"
              max={today}
              required
              onChange={(event) => setDay(event.target.value)}
            />
          </label>
          <button type="submit" className="b s" aria-disabled={busy || undefined}>
            {SAY.setDay}
          </button>
        </div>
      )}
      {problem !== undefined && (
        <p className="region-error" role="alert">
          {problem}
        </p>
      )}
    </form>
  )
}

export function HearAgain({
  answers,
  busy,
  onConfirm,
}: {
  answers: number
  busy: boolean
  onConfirm: () => void
}) {
  const [asking, setAsking] = useState(false)
  const opener = useRef<HTMLButtonElement>(null)
  return (
    <>
      <button ref={opener} type="button" className="b s" onClick={() => setAsking(true)}>
        {SAY.hearAgain}
      </button>
      <Dialog
        open={asking}
        title={SAY.hearAgain}
        onClose={() => setAsking(false)}
        opener={() => opener.current}
      >
        {answers > 0 && <p>{answersCleared(answers)}</p>}
        <div className="actions">
          <button
            type="button"
            className="button button-primary"
            onClick={() => {
              setAsking(false)
              if (!busy) onConfirm()
            }}
          >
            {SAY.hearAgain}
          </button>
          <button type="button" className="button" data-autofocus onClick={() => setAsking(false)}>
            {SAY.cancel}
          </button>
        </div>
      </Dialog>
    </>
  )
}
