// One document on What we have, in the words of the Status table (design-system
// pages/coming-up.md). The kind of document opens it in the viewer; a missing one has no link.
import type { MouseEvent } from 'react'

import type { SummaryRowOut } from '../api/types.ts'
import { navigate } from '../app/location.ts'
import { hrefFor } from '../app/route.ts'
import { dueWords } from '../common/dueWords.ts'
import { formatDate } from '../common/format.ts'
import { StatusLine } from '../common/StatusLine.tsx'

const NO_NOMINEE = /no nominee found/i

function open(event: MouseEvent<HTMLAnchorElement>, href: string): void {
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
  event.preventDefault()
  navigate(href)
}

// An on file row (a bill, a card statement) has a date, but its words are only "On file". The
// PDF prints the date under the status, so the page does too, unless a detail already shows it.
function dueLine(row: SummaryRowOut): string | null {
  if (row.status !== 'on file' || row.due === null) return null
  const shown = formatDate(row.due)
  const present = row.key_details.some((d) => d.value === row.due || d.value === shown)
  return present ? null : `Due ${shown}`
}

export function Status({ row, today }: { row: SummaryRowOut; today: string }) {
  let line
  if (row.status === 'missing') line = <StatusLine kind="missing" text="Not on file" />
  else if ((row.status === 'expired' || row.status === 'running out') && row.due !== null) {
    const words = dueWords(row.due, today)
    line = <StatusLine kind={words.kind} text={words.text} />
  } else if (row.status === 'expired') line = <StatusLine kind="expired" text="Expired" />
  else if (row.status === 'running out') line = <StatusLine kind="running" text="Runs out soon" />
  else if (row.status === 'renewed') line = <StatusLine kind="renewed" text="Renewed" />
  else line = <StatusLine kind="on-file" text="On file" />
  const due = dueLine(row)
  return (
    <>
      {line}
      {due !== null && <span className="have-muted">{due}</span>}
      {row.date_missing && <span className="have-muted">Date not found</span>}
      {row.reason !== null && NO_NOMINEE.test(row.reason) && (
        <StatusLine kind="no-nominee" text="No nominee found" />
      )}
    </>
  )
}

// The API names a kind in the middle of a sentence ("passport"); a row starts with it.
function capital(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1)
}

export function KindLink({ row }: { row: SummaryRowOut }) {
  const name = capital(row.type_label)
  if (row.document_id === null) return <span className="have-kind">{name}</span>
  const href = hrefFor({ name: 'doc', id: row.document_id, page: 0, lines: null })
  return (
    <a className="have-kind" href={href} onClick={(event) => open(event, href)}>
      {name}
    </a>
  )
}

function Pair({
  label,
  value,
  identifier = false,
}: {
  label: string
  value: string
  identifier?: boolean
}) {
  return (
    <div className="have-pair">
      <dt>{label}</dt>
      <dd className={identifier ? 'identifier' : undefined}>{value}</dd>
    </div>
  )
}

export function HaveRow({ row, today }: { row: SummaryRowOut; today: string }) {
  const missing = row.document_id === null
  return (
    <li className="have-row">
      <div className="have-main">
        <KindLink row={row} />
        {row.rel_path !== null && <p className="have-path">{row.rel_path}</p>}
      </div>
      <p className="have-status">
        <Status row={row} today={today} />
      </p>
      {!missing && (
        <div className="have-detail-column">
          <dl className="have-details">
            {row.key_details
              .filter((detail) => detail.value.trim() !== '')
              .map((detail) => (
                <Pair
                  key={detail.label}
                  label={capital(detail.label)}
                  value={detail.value}
                  identifier={detail.identifier}
                />
              ))}
            {row.paper.trim() !== '' && <Pair label="Where the paper is" value={row.paper} />}
            {row.login.trim() !== '' && <Pair label="Where the login is" value={row.login} />}
          </dl>
          {row.paper.trim() === '' && row.login.trim() === '' && (
            <p className="have-muted have-no-note">No note yet</p>
          )}
        </div>
      )}
    </li>
  )
}
