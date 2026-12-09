// Recent papers sent from this device: each row shows the paper's title, its state with a status
// icon, and the one next action when it has one (Open, Answer, or Unlock).
import type { PaperOut } from '../api/types.ts'
import { hrefFor } from '../app/route.ts'
import { StatusIcon, type IconName } from '../common/StatusIcon.tsx'
import { go } from '../home/go.ts'

type Tone = 'missing' | 'done' | 'answer' | 'expired'

function describe(paper: PaperOut): { tone: Tone; icon: IconName; text: string } {
  switch (paper.state) {
    case 'reading':
      return { tone: 'missing', icon: 'clock', text: 'Reading' }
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

export function PaperList({ recent, onUnlock }: { recent: PaperOut[]; onUnlock: () => void }) {
  return (
    <section aria-labelledby="add-recent-title" className="add-recent">
      <h2 id="add-recent-title">Recent</h2>
      {recent.length === 0 ? (
        <p className="region-empty">Papers you add show here.</p>
      ) : (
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
                </div>
                <div className="paper-action">
                  {docHref !== null && (
                    <a className="link-button" href={docHref} onClick={go(docHref)}>
                      Open
                    </a>
                  )}
                  {answerHref !== null && (
                    <a className="link-button" href={answerHref} onClick={go(answerHref)}>
                      Answer
                    </a>
                  )}
                  {paper.state === 'waiting-secrets' && (
                    <button type="button" className="link-button" onClick={onUnlock}>
                      Unlock
                    </button>
                  )}
                </div>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
