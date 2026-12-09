// Recent papers sent from this device: renders through Region with honest loading, error, empty
// and full states, showing each paper's title, status icon, and next action button.
import type { PaperOut } from '../api/types.ts'
import { Region } from '../app/Region.tsx'
import { hrefFor } from '../app/route.ts'
import { StatusIcon, type IconName } from '../common/StatusIcon.tsx'
import { go } from '../home/go.ts'
import type { PapersState } from './usePapers.ts'

type Tone = 'missing' | 'done' | 'answer' | 'expired'

function describe(paper: PaperOut): { tone: Tone; icon: IconName; text: string } {
  switch (paper.state) {
    case 'reading':
      return { tone: 'missing', icon: 'clock', text: paper.reason ? 'Waiting' : 'Reading' }
    case 'filed':
      return {
        tone: 'done',
        icon: 'circle-check',
        text: paper.where ? `Filed in ${paper.where.split('/').join(' / ')}` : 'Filed',
      }
    case 'needs-answer':
      return { tone: 'answer', icon: 'clock', text: 'Needs your answer' }
    case 'waiting-secrets':
      return { tone: 'answer', icon: 'clock', text: 'Waiting for the secrets file' }
    case 'not-read':
      return {
        tone: 'expired',
        icon: 'circle-x',
        text: paper.reason ? `Couldn't be read: ${paper.reason}` : "Couldn't be read",
      }
  }
}

export function PaperList({
  recent,
  state,
  error,
  onUnlock,
}: {
  recent: PaperOut[]
  state: PapersState
  error: string | null
  onUnlock: () => void
}) {
  const regionState =
    state === 'loading'
      ? 'loading'
      : state === 'error' && recent.length === 0
        ? 'error'
        : recent.length === 0
          ? 'empty'
          : 'full'

  return (
    <section aria-labelledby="add-recent-title" className="add-recent">
      <h2 id="add-recent-title">Recent</h2>
      {error !== null && recent.length > 0 && (
        <p className="region-error add-recent-error" role="alert">
          {error}
        </p>
      )}
      <Region
        state={regionState}
        what="recent papers"
        empty="Papers you add show here."
        error={error ?? undefined}
      >
        <ul className="paper-list">
          {recent.map((paper) => {
            const status = describe(paper)
            const docHref =
              paper.state === 'filed' && paper.document_id != null
                ? hrefFor({ name: 'doc', id: paper.document_id, page: 0, lines: null })
                : null
            const answerHref =
              paper.state === 'needs-answer'
                ? hrefFor({ name: 'inbox', item: paper.item_id })
                : null
            return (
              <li key={paper.client_id} className="paper-row">
                <div className="paper-info">
                  <span className="paper-title">{paper.title}</span>
                  <span className={`paper-status status-${status.tone}`}>
                    <StatusIcon name={status.icon} />
                    <span>{status.text}</span>
                  </span>
                  {paper.state === 'reading' && paper.reason && (
                    <p className="paper-reason">{paper.reason}</p>
                  )}
                </div>
                <div className="paper-action">
                  {docHref !== null && (
                    <a className="b s" href={docHref} onClick={go(docHref)}>
                      Open
                    </a>
                  )}
                  {answerHref !== null && (
                    <a className="b s" href={answerHref} onClick={go(answerHref)}>
                      Answer
                    </a>
                  )}
                  {paper.state === 'waiting-secrets' && (
                    <button type="button" className="b s" onClick={onUnlock}>
                      Unlock
                    </button>
                  )}
                </div>
              </li>
            )
          })}
        </ul>
      </Region>
    </section>
  )
}
