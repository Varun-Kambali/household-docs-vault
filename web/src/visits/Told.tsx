// One thing that is not in the note yet, in words, with what can be done about it. It stands
// beside Save, on its row, or at the line it was typed on beside another answer.
import { useId } from 'react'

import type { VisitAddIn, VisitOut } from '../api/types.ts'
import { draftText } from './held.ts'
import { type Entry, hasForm, place, said, ways } from './waiting.ts'
import { addWords, alsoTyped, SAY } from './words.ts'

// "look" shows where an entry stands, "open" its form.
export type Act = (entry: Entry, way: 'look' | 'open' | 'again' | 'leave' | VisitAddIn) => void

export function Told({
  visit,
  entry,
  also = false,
  wait,
  adding,
  id: given,
  shown,
  onAct,
}: {
  visit: VisitOut
  entry: Entry
  also?: boolean // at the line that holds another answer, or has no form for it
  wait: boolean
  adding: boolean // a medicine is on its way: another one could be the same
  id?: string // of the sentence
  // Brings it to where the person looks when it appears; absent where its row says it already.
  shown?: (message: HTMLElement | null) => void
  onAct: Act
}) {
  const own = useId()
  const id = given ?? own
  const way = ways(visit, entry)
  // On its own row an entry is looked at; what to do with it is asked there. A question that no
  // button of the row can end is left out here.
  const isHere = also || way.again || place(visit, entry.key) === undefined
  const here = isHere || (entry.kind === 'stop' && way.leave !== undefined)
  const line = visit.lines.find((l) => l.key === entry.key)
  const formless = also && line !== undefined && !hasForm(line)
  const words =
    also && !formless ? alsoTyped(draftText(entry.held.drafts![entry.form!]!)) : said(visit, entry)
  const buttons: [string, Parameters<Act>[1]][] = []
  if (way.again) buttons.push([SAY.tryAgain, 'again'])
  else if (here && way.add) {
    const stopped = way.add.choice === 'stopped'
    buttons.push([addWords(way.add.text, stopped), way.add])
  } else if (way.look !== undefined && !formless)
    buttons.push([SAY.lookAgain, also ? 'open' : 'look'])
  if (here && way.leave) buttons.push([way.leave === 'in' ? SAY.leaveIn : SAY.leaveOut, 'leave'])
  return (
    <div
      ref={shown}
      data-of={entry.key}
      data-id={entry.id}
      className={also ? 'visit-note visit-also' : 'visit-note visit-lost'}
      role={shown && 'alert'}
    >
      <p id={id}>{words}</p>
      {buttons.map(([label, what]) => {
        const busy = wait || entry.flying || (adding && typeof what === 'object')
        return (
          <button
            key={label}
            type="button"
            className="b s"
            aria-describedby={id}
            aria-disabled={busy || undefined}
            onClick={() => !busy && onAct(entry, what)}
          >
            {label}
          </button>
        )
      })}
    </div>
  )
}
