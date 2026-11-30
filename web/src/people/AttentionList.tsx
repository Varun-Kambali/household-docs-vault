// "Needs attention": expired first, then running out, then not on file, then insurance with no
// nominee found. The API sends them in that order. With nothing in it, one sentence takes its
// place.
import type { SummaryRowOut } from '../api/types.ts'
import { KindLink, Status } from './HaveRow.tsx'

export function AttentionList({
  rows,
  name,
  today,
}: {
  rows: SummaryRowOut[]
  name: string
  today: string
}) {
  return (
    <section className="have-section" aria-labelledby="have-attention">
      <h2 id="have-attention">Needs attention</h2>
      {rows.length === 0 ? (
        <p className="have-none">Nothing needs attention for {name}.</p>
      ) : (
        <ul className="have-rows">
          {rows.map((row, at) => (
            <li key={`${row.document_id ?? row.doc_type}-${at}`} className="have-row have-flag">
              <div className="have-main">
                <KindLink row={row} />
              </div>
              <p className="have-status">
                <Status row={row} today={today} />
              </p>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
