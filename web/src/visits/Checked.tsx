// A confirmed visit: the lines as they were stored when it was saved, to read and to play.
import type { VisitOut, VisitSettledOut } from '../api/types.ts'
import { StateMark } from './CheckLine.tsx'
import { Clips } from './Clip.tsx'
import { IN_SIGHT } from './LastQuestion.tsx'
import {
  answeredWords,
  bothRecords,
  factOf,
  longDay,
  namesDiffer,
  SAY,
  timingWords,
} from './words.ts'

type Part = VisitSettledOut['part']

const SHEETS: { title: string; parts: Part[] }[] = [
  { title: SAY.medicines, parts: ['medicine', 'added', 'missing'] },
  { title: SAY.unplaced, parts: ['unplaced', 'doubted'] },
  { title: SAY.tests, parts: ['test'] },
  { title: SAY.nextVisit, parts: ['next_visit'] },
  { title: SAY.why, parts: ['reason', 'finding'] },
]

function name(line: VisitSettledOut): string {
  // Nothing was answered for it, so all there is to say is what the paper prints.
  if (line.choice === 'not_heard' && line.paper !== null)
    return factOf(line.paper.name ?? SAY.aMedicine, line.paper.dose)
  if (line.part === 'missing') return SAY.unreadMedicines
  if (line.part === 'next_visit')
    return line.day === null ? (line.words ?? '') : longDay(line.day, true)
  if (line.name !== null) return factOf(line.name, line.dose)
  // A line kept for an answer is called by the medicine it was about.
  return line.about ?? line.words ?? ''
}

function fact(line: VisitSettledOut): string {
  if (line.part === 'missing' && line.choice === 'nothing') return SAY.nothingMissing
  // The paper's, taken by itself because the recording agrees.
  if (line.choice === 'paper' && !line.by_person) return SAY.sameInBoth
  if (line.part === 'added') return line.choice === 'stopped' ? SAY.stopped : SAY.takingIt
  return answeredWords(line.choice)
}

function tone({ choice }: VisitSettledOut): 'ask' | 'done' | 'quiet' {
  if (choice === 'not_heard') return 'quiet'
  return choice === 'ask' ? 'ask' : 'done'
}

function timingOf({ choice, paper, timing, duration }: VisitSettledOut): string {
  return choice === 'not_heard' && paper !== null
    ? timingWords(paper.timing, paper.duration)
    : timingWords(timing, duration)
}

export function Checked({ visit, onShut }: { visit: VisitOut; onShut: () => void }) {
  // The last question itself is no part of the note.
  const inSight = visit.settled.filter((l) => l.part === 'last').flatMap((l) => l.clips)
  return (
    <>
      {SHEETS.map(({ title, parts }, sheet) => {
        const lines = visit.settled.filter((l) => parts.includes(l.part))
        if (lines.length === 0) return null
        return (
          <section key={title} className="group visit-sheet" aria-label={title}>
            <div className="group-head">
              <h2>{title}</h2>
            </div>
            <ul>
              {lines.map((line, at) => (
                <li key={at} className="visit-row visit-block">
                  <p className="visit-line">
                    <span className="visit-name">
                      {name(line)}
                      {line.part === 'added' && (
                        <span className="visit-added">{SAY.addedByHand}</span>
                      )}
                    </span>
                    {line.part !== 'reason' && line.part !== 'finding' && (
                      <StateMark tone={tone(line)} text={fact(line)} />
                    )}
                  </p>
                  {(line.choice === 'ask' || namesDiffer(line)) && bothRecords(line) !== '' && (
                    <p>{bothRecords(line)}</p>
                  )}
                  {timingOf(line) !== '' && <p className="visit-timing">{timingOf(line)}</p>}
                  {/* The note says the fact; what was heard stands behind it. */}
                  {line.clips.length > 0 && (
                    <details
                      className="visit-lines"
                      onToggle={(event) => !event.currentTarget.open && onShut()}
                    >
                      <summary>{`${SAY.inRecording} (${line.clips.length})`}</summary>
                      {/* Ids, so without the spaces of a sheet's title. */}
                      <Clips
                        visit={visit.id}
                        owner={`settled-${sheet}-${at}`}
                        clips={line.clips}
                        doubt={line.why.includes('doubt')}
                      />
                    </details>
                  )}
                </li>
              ))}
            </ul>
          </section>
        )
      })}
      {inSight.length > 0 && (
        <section className="group visit-sheet" aria-label={SAY.inRecording}>
          <details
            className="visit-row"
            onToggle={(event) => !event.currentTarget.open && onShut()}
          >
            <summary>
              <span className="visit-name visit-quiet">{SAY.wereInSight}</span>
            </summary>
            <div className="visit-body">
              <Clips visit={visit.id} owner="settled-last" clips={inSight} most={IN_SIGHT} />
            </div>
          </details>
        </section>
      )}
    </>
  )
}
