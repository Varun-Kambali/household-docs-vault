// Above the Inbox's questions: one row for each visit that nobody has confirmed.
import { hrefFor } from '../app/route.ts'
import { go } from '../home/go.ts'
import { useRead } from '../home/useRead.ts'
import { readOpenVisits } from './openVisits.ts'
import { cannotListen, longDay, SAY, troubleWords, visitTitle } from './words.ts'

export function VisitRows({ version }: { version: number }) {
  const { data, error } = useRead(readOpenVisits, String(version))
  if (error !== null)
    return (
      <p className="region-error" role="alert">
        {error}
      </p>
    )
  const visits = data ?? []
  if (visits.length === 0) return null
  const heard = visits.filter((v) => !['to_check', 'failed'].includes(v.state))
  const waited = heard.filter((v) => !cannotListen(v))
  return (
    <section className="visit-rows" aria-label={SAY.visits}>
      <ul className="group">
        {visits.map((v) => {
          const words = `${visitTitle(v.person_name)}, ${longDay(v.day)}`
          const state =
            v.state === 'to_check'
              ? SAY.readyToCheck
              : v.state === 'failed'
                ? SAY.notHeardList
                : cannotListen(v)
                  ? troubleWords(v.trouble)
                  : SAY.beingHeard
          const inside = (
            <>
              <span className="visit-row-name">{words}</span>
              <span className="visit-row-state">{state}</span>
            </>
          )
          const href = hrefFor({ name: 'visit', id: v.id })
          return (
            <li key={v.id}>
              {heard.includes(v) ? (
                <p className="visit-row-line">{inside}</p>
              ) : (
                <a className="visit-row-line" href={href} onClick={go(href)}>
                  {inside}
                </a>
              )}
            </li>
          )
        })}
      </ul>
      {waited.length > 0 && <p className="hint">{SAY.papersWait}</p>}
    </section>
  )
}
