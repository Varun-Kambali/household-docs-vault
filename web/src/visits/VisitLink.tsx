// On a recording's own page: the way to its visit, or one line of where it has got to.
import { api } from '../api/client.ts'
import type { VisitOut } from '../api/types.ts'
import { hrefFor } from '../app/route.ts'
import { go } from '../home/go.ts'
import { useRead } from '../home/useRead.ts'
import { useLookAgain } from './useVisit.ts'
import { cannotListen, SAY, troubleWords } from './words.ts'

export function VisitLink({ id }: { id: string }) {
  const { data, reload } = useRead(
    (signal) => api<VisitOut>(`/v1/visits/${encodeURIComponent(id)}`, { signal }),
    id,
  )
  useLookAgain(data?.state, reload)
  // A recording with no visit, or an answer that cannot be read, has the player and no more.
  if (data === null || data.id !== id) return null
  const href = hrefFor({ name: 'visit', id })
  const link = (words: string) => (
    <div className="actions">
      <a className="button" href={href} onClick={go(href)}>
        {words}
      </a>
    </div>
  )
  switch (data.state) {
    case 'to_check':
      return link(SAY.checkVisit)
    case 'confirmed':
      return link(SAY.seeChecked)
    case 'waiting':
      return <p>{cannotListen(data) ? troubleWords(data.trouble) : SAY.waiting}</p>
    case 'hearing':
      return <p>{SAY.listening}</p>
    case 'drafting':
      return <p>{SAY.writing}</p>
    case 'failed':
      return (
        <>
          <p>{troubleWords(data.trouble)}</p>
          {link(SAY.openVisit)}
        </>
      )
    default:
      return null
  }
}
