// The last question before Save. No list knows every way a doctor ends a medicine, so the page reads
// the note back: a sentence that is wrong is noticed, a line that is missing is not. A name in it is
// a way to its row, "Add another medicine" the way to the form for a new one. Neither is an answer.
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

/** One part of the note as it is now. Whether a medicine was stopped is always said. */
function Said({
  label,
  rows,
  onLook,
}: {
  label: string
  rows: VisitLineOut[]
  onLook: (key: string) => void
}) {
  if (rows.length === 0 && label !== SAY.stopped) return null
  const names = rows.map((row) => callIt(rowName(row) || medicineOf(row)))
  return (
    <div>
      <dt>{label}</dt>
      <dd>
        {rows.length === 0 && SAY.none}
        {names.map((name, at) => (
          <Fragment key={rows[at]!.key}>
            {at > 0 && ' '}
            <button
              type="button"
              className="visit-link"
              aria-label={`${name}, look again`}
              onClick={() => onLook(rows[at]!.key)}
            >
              {/* The comma wraps with its name. */}
              <span>
                <u>{name}</u>
                {at < names.length - 1 && ','}
              </span>
            </button>
          </Fragment>
        ))}
      </dd>
    </div>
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
      <p>{SAY.soFar}</p>
      <dl className="visit-read">
        {SAID.map(([label, is]) => (
          <Said key={label} label={label} rows={rows.filter(is)} onLook={onLook} />
        ))}
      </dl>
      {visit.locked === null && (
        <button type="button" className="visit-link" onClick={() => onLook('add')}>
          {SAY.anotherMedicine}
        </button>
      )}
      {line.clips.length > 0 && (
        <div>
          <h3>{SAY.mayBeAbout}</h3>
          <Clips visit={visit.id} owner={line.key} clips={line.clips} most={IN_SIGHT} />
        </div>
      )}
    </>
  )
}
