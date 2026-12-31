// The last question before Save. No list knows every way a doctor ends a medicine, so the page reads
// the note back: a sentence that is wrong is noticed, a line that is missing is not. A name in it is
// a way to its row and "Another medicine" the way to the form for a new one, neither is an answer.
import { Fragment } from 'react'

import type { VisitLineOut, VisitOut } from '../api/types.ts'
import { Clips } from './Clip.tsx'
import { isMedicine } from './held.ts'
import { inOrder } from './waiting.ts'
import { callIt, medicineOf, rowName, SAY } from './words.ts'

/** So many of its lines show at once, the others on a tap. */
export const IN_SIGHT = 5

const SAID: [string, (line: VisitLineOut) => boolean][] = [
  [SAY.taking, ({ answer }) => ['paper', 'heard', 'typed'].includes(answer?.choice ?? '')],
  [SAY.stopped, ({ answer }) => answer?.choice === 'stopped'],
  [SAY.toAsk, ({ answer }) => answer?.choice === 'ask'],
  [
    SAY.notHeardName,
    ({ part, answer, needs, heard }) =>
      part === 'medicine' && answer === null && !needs && heard === null,
  ],
  [SAY.notAnswered, ({ answer, needs }) => answer === null && needs],
]

/** One sentence of the note as it is now. Whether a medicine was stopped is always said. */
function Said({
  label,
  rows,
  onLook,
}: {
  label: string
  rows: VisitLineOut[]
  onLook: (key: string) => void
}) {
  if (rows.length === 0) return label === SAY.stopped ? <p>{`${label}: none.`}</p> : null
  const names = rows.map((row) => callIt(rowName(row) || medicineOf(row)))
  // What follows a name wraps with it. A line that is quoted has its own full stop.
  const after = (name: string, at: number): string =>
    at < names.length - 1 ? ',' : name.endsWith('”') ? '' : '.'
  return (
    <p>
      {`${label}: `}
      {names.map((name, at) => (
        <Fragment key={rows[at]!.key}>
          {at > 0 && ' '}
          <button
            type="button"
            className="visit-link"
            aria-label={`${name}, look again`}
            onClick={() => onLook(rows[at]!.key)}
          >
            <span>
              <u>{name}</u>
              {after(name, at)}
            </span>
          </button>
        </Fragment>
      ))}
    </p>
  )
}

export function LastQuestion({
  line,
  visit,
  onLook,
}: {
  line: VisitLineOut
  visit: VisitOut
  onLook: (key: string) => void // to a row, or to "add", the form for a new medicine
}) {
  const rows = inOrder(visit.lines).filter((l) => isMedicine(l.part) || l.part === 'missing')
  return (
    <>
      <p>{SAY.notSaidHere}</p>
      <div className="visit-read">
        {SAID.map(([label, is]) => (
          <Said key={label} label={label} rows={rows.filter(is)} onLook={onLook} />
        ))}
      </div>
      {visit.locked === null && (
        <button type="button" className="visit-link" onClick={() => onLook('add')}>
          {SAY.anotherMedicine}
        </button>
      )}
      {line.clips.length > 0 && (
        <div>
          <p>{SAY.mayBeAbout}</p>
          <Clips visit={visit.id} owner={line.key} clips={line.clips} most={IN_SIGHT} />
        </div>
      )}
    </>
  )
}
