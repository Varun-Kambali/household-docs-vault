// The tray of chosen pages waiting to be sent: thumbnails on the left (revoking object URLs on
// remove or unmount) and the planned paper count above Send on the right, with any refusals below.
import { useEffect, useRef, useState } from 'react'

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

function countLabel(papers: TrayPaper[]): string {
  if (papers.length === 1) {
    const only = papers[0]!
    if (only.kind === 'photos') {
      const n = only.entries.length
      return n === 1 ? '1 page, one paper' : `${n} pages, one paper`
    }
    return '1 paper'
  }
  const all = `${papers.length} papers`
  // The pages stand in one row, so two papers of photos need words to tell which go together.
  if (papers.filter((paper) => paper.kind === 'photos').length < 2) return all
  const each = papers.map(({ kind, entries }) =>
    kind === 'pdf' ? '1 PDF' : entries.length === 1 ? '1 page' : `${entries.length} pages`,
  )
  return `${all}: ${each.join(', ')}`
}

export function PageStrip({
  papers,
  refused,
  sending,
  onRemove,
  onSend,
}: {
  papers: TrayPaper[]
  refused: RefusedPick[]
  sending: boolean
  onRemove: (id: string) => void
  onSend: () => void
}) {
  const entries = papers.flatMap((paper) => paper.entries)
  const trayRef = useRef<HTMLDivElement>(null)
  const count = entries.length

  // Each new page brings the tray, and Send at its foot, up from behind the bottom bar.
  useEffect(() => {
    if (count > 0) trayRef.current?.scrollIntoView?.({ block: 'nearest' })
  }, [count])

  return (
    <>
      {entries.length > 0 && (
        <div className="add-tray" ref={trayRef}>
          <ul className="add-thumbs" aria-label="Chosen pages">
            {entries.map((entry) => {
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
          <div className="add-summary">
            <p className="add-count">{countLabel(papers)}</p>
            <button
              type="button"
              className="button button-primary"
              disabled={sending}
              onClick={onSend}
            >
              Send
            </button>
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
