// The tray of chosen pages waiting to be sent: thumbnails on the left (revoking object URLs on
// remove or unmount) and the planned paper count above Send on the right, with any refusals below.
import { useEffect, useId, useRef, useState } from 'react'

import type { PersonOut } from '../api/types.ts'
import { Icon } from '../app/icons.tsx'
import { fileKindOf, type RefusedPick, type TrayPaper } from './pick.ts'

function PhotoThumb({ file }: { file: File }) {
  const imgRef = useRef<HTMLImageElement>(null)
  const [broken, setBroken] = useState(false)
  const canObjectUrl = typeof URL.createObjectURL === 'function'

  useEffect(() => {
    if (!canObjectUrl || broken) return
    const created = URL.createObjectURL(file)
    if (imgRef.current !== null) imgRef.current.src = created
    return () => {
      if (typeof URL.revokeObjectURL === 'function') URL.revokeObjectURL(created)
    }
  }, [file, canObjectUrl, broken])

  if (canObjectUrl && !broken) {
    return <img ref={imgRef} className="add-thumb-img" alt="" onError={() => setBroken(true)} />
  }
  return (
    <span className="add-thumb-fallback">
      <Icon name="image" />
      <span className="add-thumb-name">{file.name}</span>
    </span>
  )
}

/** What the rows of recordings need to ask whose visit each one was. */
export type Visit = {
  people: PersonOut[] | null
  peopleMissing: boolean
  whose: (paper: TrayPaper) => string
  onWhose: (clientId: string, person: string) => void
}

function RecordingRow({
  paper,
  visit,
  sending,
  onRemove,
}: {
  paper: TrayPaper
  visit: Visit
  sending: boolean
  onRemove: (id: string) => void
}) {
  const id = useId()
  const entry = paper.entries[0]!
  return (
    <li className="add-recording">
      <span className="add-recording-name">
        <Icon name="sound" />
        <span>{entry.file.name}</span>
      </span>
      <button
        type="button"
        className="add-remove"
        aria-label={`Remove ${entry.file.name}`}
        disabled={sending}
        onClick={() => onRemove(entry.id)}
      >
        <Icon name="x" />
      </button>
      {visit.people !== null && visit.people.length > 0 && (
        <div className="add-whose">
          <label htmlFor={id}>Whose visit?</label>
          <select
            id={id}
            className="sentence-select"
            value={visit.whose(paper)}
            disabled={sending}
            onChange={(event) => visit.onWhose(paper.clientId, event.target.value)}
          >
            <option value="" disabled>
              Choose a person
            </option>
            {visit.people.map((person) => (
              <option key={person.id} value={person.id}>
                {person.name}
              </option>
            ))}
          </select>
        </div>
      )}
      {(visit.people === null ? visit.peopleMissing : visit.people.length === 0) && (
        <p className="hint add-whose">
          {visit.whose(paper) === ''
            ? 'The Mac will ask whose visit this was.'
            : 'It goes as your own visit.'}
        </p>
      )}
    </li>
  )
}

function countLabel(papers: TrayPaper[]): string {
  if (papers.length === 1) {
    const only = papers[0]!
    if (only.kind === 'photos') {
      const n = only.entries.length
      return n === 1 ? '1 page, one paper' : `${n} pages, one paper`
    }
    return only.kind === 'recording' ? '1 recording' : '1 paper'
  }
  const all = `${papers.length} papers`
  // The pages stand in one row, so two papers of photos need words to tell which go together.
  if (papers.filter((paper) => paper.kind === 'photos').length < 2) return all
  const each = papers.map(({ kind, entries }) => {
    if (kind !== 'photos') return kind === 'pdf' ? '1 PDF' : '1 recording'
    return entries.length === 1 ? '1 page' : `${entries.length} pages`
  })
  return `${all}: ${each.join(', ')}`
}

export function PageStrip({
  papers,
  visit,
  refused,
  sending,
  onRemove,
  onSend,
}: {
  papers: TrayPaper[]
  /** Null when there is no recording in the tray. */
  visit: Visit | null
  refused: RefusedPick[]
  sending: boolean
  onRemove: (id: string) => void
  onSend: () => void
}) {
  const entries = papers.flatMap((paper) => paper.entries)
  const pages = papers.flatMap((paper) => (paper.kind === 'recording' ? [] : paper.entries))
  const recordings = papers.filter((paper) => paper.kind === 'recording')
  // With people to choose from, each recording needs its person before it goes. While the list
  // is on its way, Send waits for it.
  const unchosen = (visit?.people?.length ?? 0) > 0 && recordings.some((p) => !visit!.whose(p))
  const listing = visit !== null && visit.people === null && !visit.peopleMissing
  const whyId = useId()
  const trayRef = useRef<HTMLDivElement>(null)
  const count = entries.length

  // Each new page brings the tray, and Send at its foot, up from behind the bottom bar.
  useEffect(() => {
    if (count > 0) trayRef.current?.scrollIntoView?.({ block: 'nearest' })
  }, [count])

  return (
    <>
      {entries.length > 0 && (
        <div className="add-tray" ref={trayRef} data-recording={recordings.length > 0 || undefined}>
          {pages.length > 0 && (
            <ul className="add-thumbs" aria-label="Chosen pages">
              {pages.map((entry) => {
                const isPdf = fileKindOf(entry.file) === 'pdf'
                return (
                  <li key={entry.id} className="add-thumb" data-kind={isPdf ? 'pdf' : 'photo'}>
                    <div className="add-thumb-preview">
                      {isPdf ? (
                        <span className="add-thumb-pdf">
                          <Icon name="doc" />
                          <span className="add-thumb-name">{entry.file.name}</span>
                        </span>
                      ) : (
                        <PhotoThumb file={entry.file} />
                      )}
                    </div>
                    <button
                      type="button"
                      className="add-remove"
                      aria-label={`Remove ${entry.file.name}`}
                      disabled={sending}
                      onClick={() => onRemove(entry.id)}
                    >
                      <Icon name="x" />
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
          {visit !== null && recordings.length > 0 && (
            <ul className="add-recordings" aria-label="Chosen recordings">
              {recordings.map((paper) => (
                <RecordingRow
                  key={paper.clientId}
                  paper={paper}
                  visit={visit}
                  sending={sending}
                  onRemove={onRemove}
                />
              ))}
            </ul>
          )}
          <div className="add-summary">
            <p className="add-count">{countLabel(papers)}</p>
            {recordings.length > 0 && (
              <p className="add-consent">Ask the doctor before you record.</p>
            )}
            <button
              type="button"
              className="button button-primary"
              disabled={sending || unchosen || listing}
              aria-describedby={unchosen ? whyId : undefined}
              onClick={onSend}
            >
              Send
            </button>
            {unchosen && (
              <p className="hint" id={whyId}>
                Choose whose visit it was.
              </p>
            )}
          </div>
        </div>
      )}
      {refused.length > 0 && (
        <div className="add-refusals region-error" role="alert">
          <ul>
            {refused.map((item, idx) => (
              <li key={`${item.name}-${idx}`} className="add-refusal">
                <span className="add-refusal-name">{item.name}:</span> {item.reason}
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  )
}
