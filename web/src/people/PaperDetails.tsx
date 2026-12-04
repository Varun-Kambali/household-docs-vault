// What a paper's card keeps behind "Details": the key details as the API sends them (an
// identifier is already masked), where the paper and the login are kept, and the file's path.
import type { SummaryRowOut } from '../api/types.ts'
import { sentenceCase } from '../home/board.ts'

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
    <div className="pp-pair">
      <dt>{label}</dt>
      <dd className={identifier ? 'identifier' : undefined}>{value}</dd>
    </div>
  )
}

export function PaperDetails({ row }: { row: SummaryRowOut }) {
  const noted = row.paper.trim() !== '' || row.login.trim() !== ''
  return (
    <details className="pp-details">
      <summary>
        <svg className="pp-chev" viewBox="0 0 24 24" aria-hidden="true">
          <path d="m9 6 6 6-6 6" />
        </svg>
        Details
      </summary>
      <dl className="pp-dl">
        {row.key_details
          .filter((detail) => detail.value.trim() !== '')
          .map((detail) => (
            <Pair
              key={detail.label}
              label={sentenceCase(detail.label)}
              value={detail.value}
              identifier={detail.identifier}
            />
          ))}
        {row.paper.trim() !== '' && <Pair label="Where the paper is" value={row.paper} />}
        {row.login.trim() !== '' && <Pair label="Where the login is" value={row.login} />}
      </dl>
      {!noted && <p className="pp-muted">No note yet</p>}
      {row.rel_path !== null && <p className="pp-path">{row.rel_path}</p>}
    </details>
  )
}
