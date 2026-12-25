// A confirmed visit: the lines as they were stored when it was saved, to read and to play.
import type { VisitOut, VisitSettledOut } from '../api/types.ts'
import { StateMark } from './CheckLine.tsx'
import { Clips } from './Clip.tsx'
import { answeredWords, bothRecords, factOf, longDay, SAY, timingWords } from './words.ts'

type Part = VisitSettledOut['part']

const SHEETS: { title: string; parts: Part[] }[] = [
  { title: SAY.medicines, parts: ['medicine', 'added', 'missing'] },
  { title: SAY.unplaced, parts: ['unplaced', 'doubted'] },
  { title: SAY.tests, parts: ['test'] },
  { title: SAY.nextVisit, parts: ['next_visit'] },
  { title: SAY.why, parts: ['reason', 'finding'] },
]

function name(line: VisitSettledOut): string {
  if (line.part === 'missing') return SAY.unreadMedicines
  if (line.part === 'next_visit')
    return line.day === null ? (line.words ?? '') : longDay(line.day, true)
  if (line.name !== null) return factOf(line.name, line.dose)
  return line.words ?? ''
}

function fact(line: VisitSettledOut): string {
  if (line.choice === 'not_heard') return SAY.onPaperNotHeard
  if (line.part === 'missing' && line.choice === 'nothing') return SAY.nothingMissing
  // The paper's, taken by itself because the recording agrees.
  if (line.choice === 'paper' && !line.by_person) return SAY.sameInBoth
  if (line.part === 'added') return line.choice === 'stopped' ? SAY.stopped : SAY.addedByYou
  return answeredWords(line.choice)
}

function tone({ choice }: VisitSettledOut): 'ask' | 'done' | 'quiet' {
  if (choice === 'not_heard') return 'quiet'
  return choice === 'ask' ? 'ask' : 'done'
}

export function Checked({ visit }: { visit: VisitOut }) {
  return (
    <>
      {SHEETS.map(({ title, parts }) => {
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
                    <span className="visit-name">{name(line)}</span>
                    {line.part !== 'reason' && line.part !== 'finding' && (
                      <StateMark tone={tone(line)} text={fact(line)} />
                    )}
                  </p>
                  {line.choice === 'ask' && bothRecords(line) !== '' && <p>{bothRecords(line)}</p>}
                  {timingWords(line.timing, line.duration) !== '' && (
                    <p className="visit-timing">{timingWords(line.timing, line.duration)}</p>
                  )}
                  <Clips owner={`settled:${title}:${at}`} clips={line.clips} />
                </li>
              ))}
            </ul>
          </section>
        )
      })}
    </>
  )
}
