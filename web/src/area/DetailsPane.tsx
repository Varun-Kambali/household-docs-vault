// The details of the paper chosen in the list, beside it on a wide screen (Finder's preview): its
// first page, the key fields (each opens the viewer with its own lines outlined), Open, and
// Remind me when the paper has a date to come. With nothing chosen it says how to choose.
import { useState } from 'react'

import type { RowOut } from '../api/types.ts'
import { Icon } from '../app/icons.tsx'
import { go } from '../home/go.ts'
import { hrefFor } from '../app/route.ts'
import { fieldLabel } from '../common/fieldLabels.ts'
import { formatDate } from '../common/format.ts'
import { CARD_NOTE, isCard, isRecording } from '../common/labels.ts'
import { Owners } from '../common/Person.tsx'
import type { PersonMark } from '../common/personColour.ts'
import { Recording } from '../common/Recording.tsx'
import { openRow } from '../search/openAt.ts'
import { RemindMe } from '../search/RemindMe.tsx'
import { keyParts } from '../search/rowText.ts'
import type { RemindState } from '../search/useRemindMe.ts'
import { useDocument } from '../viewer/useDocument.ts'
import { rowTitle } from './query.ts'

export type Remind = {
  show: boolean
  state: RemindState | undefined
  busy: boolean
  onRemind: (doc: string, due: string) => void
  onUndo: (doc: string) => void
}

function Page({ row, title }: { row: RowOut; title: string }) {
  const [failed, setFailed] = useState(false)
  if (isCard(row.doc_type)) return <p className="hint">{CARD_NOTE}</p>
  if (isRecording(row.doc_type))
    return (
      <Recording src={`/v1/documents/${encodeURIComponent(row.document_id)}/file`} label={title} />
    )
  if (failed) return <p className="region-empty">The page image is not available.</p>
  return (
    <img
      className="pane-page"
      src={`/v1/documents/${encodeURIComponent(row.document_id)}/pages/0.png?width=700`}
      alt={`Page 1 of ${title}`}
      onError={() => setFailed(true)}
    />
  )
}

function Fields({ row }: { row: RowOut }) {
  const { loaded } = useDocument(row.document_id)
  const parts = isCard(row.doc_type) ? [] : keyParts(row)
  if (parts.length === 0) return null
  return (
    <dl className="pane-fields">
      {parts.map((part) => {
        const at = loaded.state === 'full' ? loaded.doc.field_lines[part.name] : undefined
        const href =
          at === undefined
            ? null
            : hrefFor({
                name: 'doc',
                id: row.document_id,
                page: at.page,
                lines: at.lines.join(','),
                field: part.name,
              })
        return (
          <div key={part.name} className="pane-pair">
            <dt>{fieldLabel(part.name)}</dt>
            <dd className={part.identifier ? 'identifier' : undefined}>
              {href === null ? (
                part.text
              ) : (
                <a
                  href={href}
                  aria-label={`${fieldLabel(part.name)} ${part.text}, show on page`}
                  onClick={go(href)}
                >
                  {part.text}
                </a>
              )}
            </dd>
          </div>
        )
      })}
    </dl>
  )
}

export function DetailsPane({
  row,
  marks,
  remind,
}: {
  row: RowOut | null
  marks: ReadonlyMap<string, PersonMark>
  remind: Remind | null
}) {
  if (row === null || remind === null) {
    return (
      <aside className="area-pane area-pane-empty" aria-label="Details">
        <p className="pane-empty">
          <Icon name="doc" />
          <span>Choose a paper to see its details.</span>
        </p>
      </aside>
    )
  }
  const title = rowTitle(row)
  const owners = row.people.map((id) => marks.get(id)).filter((mark) => mark !== undefined)
  const open = openRow(row)
  return (
    <aside
      className="area-pane"
      aria-label={`Details: ${title}`}
      data-doc={row.document_id}
      data-where="pane"
    >
      <Page key={row.document_id} row={row} title={title} />
      <h2 className="pane-title">{title}</h2>
      <p className="pane-meta">
        <Owners people={owners} />
        <span>{row.date === null ? 'No date' : formatDate(row.date)}</span>
      </p>
      <Fields key={row.document_id} row={row} />
      <div className="pane-actions">
        <a className="b s" href={open} aria-label={`Open ${title}`} onClick={go(open)}>
          Open
        </a>
        {remind.show && (
          <RemindMe
            doc={row.document_id}
            docType={row.doc_type}
            due={row.date ?? ''}
            state={remind.state}
            busy={remind.busy}
            onRemind={remind.onRemind}
            onUndo={remind.onUndo}
          />
        )}
      </div>
    </aside>
  )
}
