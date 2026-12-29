// Recent papers sent from this device: renders held papers on this phone above the Mac's
// recent list through Region with honest loading, error, empty and full states, and lets the
// person discard one that is still waiting, after confirming.
import { useState } from 'react'

import type { PaperOut } from '../api/types.ts'
import { Region } from '../app/Region.tsx'
import { hrefFor } from '../app/route.ts'
import { Dialog } from '../common/Dialog.tsx'
import { StatusIcon, type IconName } from '../common/StatusIcon.tsx'
import { go } from '../home/go.ts'
import { UNREADABLE, type HeldPaper } from './heldStore.ts'
import { discardHeldPaper } from './sender.ts'
import { paperLabel } from './trayStore.ts'
import type { PapersState } from './usePapers.ts'

type Tone = 'missing' | 'done' | 'answer' | 'expired'

const STUCK_ATTEMPTS = 3

const WAITING_REASONS: Record<string, string> = {
  'Waiting for the reader': 'The reader has not started it yet.',
  'Waiting for the reader (Ollama is not running)': 'The reader on the Mac has not started yet.',
  'Waiting for the reader on the Mac. Arca tries again by itself.':
    'The reader on the Mac has not started yet. Arca tries again by itself.',
  'Waiting for the vault folder to come back': 'The vault folder on the Mac is not back yet.',
  'Waiting for the vault folder on the Mac to come back.':
    'The vault folder on the Mac is not back yet.',
  'Waiting for the folder to come back': 'Its folder on the Mac is not back yet.',
  'Waiting for its folder on the Mac to come back.': 'Its folder on the Mac is not back yet.',
  'Waiting on the Mac. Arca tries again by itself.':
    'Queued on the Mac. Arca tries again by itself.',
}

function waitingReason(reason: string): string {
  const mapped = WAITING_REASONS[reason]
  if (mapped !== undefined) return mapped
  if (!/^waiting\b/i.test(reason)) return reason
  return 'The Mac has not started reading it yet.'
}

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
      return { tone: 'answer', icon: 'circle-help', text: 'Needs your answer' }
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
  held = [],
  sendingClientId = null,
  recent,
  state,
  error,
  macAway = false,
  onUnlock,
}: {
  held?: HeldPaper[]
  sendingClientId?: string | null
  recent: PaperOut[]
  state: PapersState
  error: string | null
  // The Mac is not answering (the page's banner says why), so a failed read is expected and is
  // not shown as a failure: a red line under a held paper read as if that paper had failed.
  macAway?: boolean
  onUnlock: () => void
}) {
  const [discarding, setDiscarding] = useState<HeldPaper | null>(null)
  const [discardBusy, setDiscardBusy] = useState(false)
  const [discardError, setDiscardError] = useState<string | null>(null)
  const [wasSent, setWasSent] = useState(false)

  const heldIds = new Set(held.map((p) => p.clientId))
  const macRecent = recent.filter((p) => !heldIds.has(p.client_id))
  const beingRead = !macAway && macRecent.some((p) => p.state === 'reading' && !p.reason)
  const regionState =
    held.length > 0
      ? 'full'
      : state === 'loading'
        ? 'loading'
        : state === 'error' && macRecent.length === 0 && !macAway
          ? 'error'
          : macRecent.length === 0
            ? 'empty'
            : 'full'

  // The paper can reach the Mac while the question is open: what is asked about is then no longer
  // on this phone, and saying "Discard" would promise something that cannot happen.
  const sent = wasSent || (discarding !== null && !discardBusy && !heldIds.has(discarding.clientId))

  async function confirmDiscard(): Promise<void> {
    const target = discarding!
    setDiscardBusy(true)
    setDiscardError(null)
    try {
      if (await discardHeldPaper(target.clientId)) setDiscarding(null)
      else setWasSent(true)
    } catch (reason) {
      setDiscardError(reason instanceof Error ? reason.message : 'Could not discard.')
    } finally {
      setDiscardBusy(false)
    }
  }

  return (
    <section aria-labelledby="add-recent-title" className="add-recent">
      <h2 id="add-recent-title">Recent</h2>
      {error !== null && macRecent.length > 0 && !macAway && (
        <p className="region-error add-recent-error" role="alert">
          {error}
        </p>
      )}
      {error !== null && macRecent.length > 0 && macAway && (
        <p className="add-recent-note">
          This list is from earlier. It updates when the Mac answers again.
        </p>
      )}
      {beingRead && (
        <p className="add-recent-note">
          The Mac is at work. A photo can take a minute or two, two hours of sound about nine.
        </p>
      )}
      <Region
        state={regionState}
        what="recent papers"
        empty={
          macAway && error !== null
            ? 'Papers you add show here once the Mac answers.'
            : 'Papers you add show here.'
        }
        error={error ?? undefined}
      >
        <ul className="paper-list">
          {held.map((paper) => {
            const isSending = sendingClientId === paper.clientId
            // One the phone cannot read will not mend by waiting, so it says so at once.
            const stuck = paper.attempts >= STUCK_ATTEMPTS || paper.lastError === UNREADABLE
            return (
              <li
                key={paper.clientId}
                className="paper-row"
                data-state={isSending ? 'sending' : 'held'}
              >
                <div className="paper-info">
                  <span className="paper-title">{paperLabel(paper.pages.map((p) => p.name))}</span>
                  <span className="tag paper-status" data-status="missing">
                    <StatusIcon name="clock" />
                    <span>{isSending ? 'Sending' : 'Waiting on this phone'}</span>
                  </span>
                  {stuck && (
                    <p className="paper-reason">
                      Not sent yet: {paper.lastError ?? 'Could not send.'}
                    </p>
                  )}
                </div>
                {!isSending && (
                  <div className="paper-action">
                    <button
                      type="button"
                      className="b s"
                      onClick={() => {
                        setDiscardError(null)
                        setWasSent(false)
                        setDiscarding(paper)
                      }}
                    >
                      Discard
                    </button>
                  </div>
                )}
              </li>
            )
          })}
          {macRecent.map((paper) => {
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
                  <span className="tag paper-status" data-status={status.tone}>
                    <StatusIcon name={status.icon} />
                    <span>{status.text}</span>
                  </span>
                  {paper.state === 'reading' && paper.reason && (
                    <p className="paper-reason">{waitingReason(paper.reason)}</p>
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
      <Dialog
        open={discarding !== null}
        title={sent ? 'Not discarded' : 'Discard this paper?'}
        onClose={() => {
          if (!discardBusy) setDiscarding(null)
        }}
      >
        {sent ? (
          <>
            <p role="alert">
              It has already gone to the Mac, so it was not discarded. It shows under Recent.
            </p>
            <div className="actions">
              <button type="button" className="button" onClick={() => setDiscarding(null)}>
                Close
              </button>
            </div>
          </>
        ) : (
          <>
            <p>
              It stays in your Photos or Files, but a photo taken here with Take a photo is gone.
            </p>
            {discardError !== null && (
              <p className="region-error" role="alert">
                {discardError}
              </p>
            )}
            <div className="actions">
              <button
                type="button"
                className="button button-danger"
                disabled={discardBusy}
                onClick={() => void confirmDiscard()}
              >
                Discard
              </button>
              <button
                type="button"
                className="button"
                data-autofocus=""
                disabled={discardBusy}
                onClick={() => setDiscarding(null)}
              >
                Cancel
              </button>
            </div>
          </>
        )}
      </Dialog>
    </section>
  )
}
