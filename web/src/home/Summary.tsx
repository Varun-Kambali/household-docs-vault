// The summary card: one sentence for how much needs Varun, a bar and a key of the four columns
// (each key scrolls to its column), and how many papers were filed this week. The bar is the
// picture of the key, so only the key is a control.
import { Icon } from '../app/icons.tsx'
import { type Column, type Counts, COLUMNS, headline } from './board.ts'

const UNREAD = 'Some of this could not be read'

const WORDS: Record<Column, (n: number) => string> = {
  answer: (n) => (n === 1 ? 'needs your answer' : 'need your answer'),
  due: () => 'due soon',
  expired: () => 'expired',
  missing: () => 'missing',
}

export function Summary({
  counts,
  errors,
  filed,
  onGo,
}: {
  counts: Counts
  errors: Partial<Record<Column, string>>
  filed: number | null
  onGo: (column: Column) => void
}) {
  return (
    <section className="summary" aria-label="Summary">
      <p className="sumt">{Object.keys(errors).length > 0 ? UNREAD : headline(counts)}</p>
      <div className="bar" aria-hidden="true">
        {COLUMNS.map(({ id }) => (
          <span
            key={id}
            className={`bar-${id}`}
            style={{ flexGrow: errors[id] === undefined ? counts[id] : 0 }}
          />
        ))}
      </div>
      <div className="keys">
        {COLUMNS.map(({ id, title }) => (
          <button key={id} type="button" className={`key key-${id}`} onClick={() => onGo(id)}>
            <i aria-hidden="true" />
            {errors[id] === undefined ? (
              <>
                <b>{counts[id]}</b> <span>{WORDS[id](counts[id])}</span>
              </>
            ) : (
              <span>{title}: not read</span>
            )}
          </button>
        ))}
      </div>
      {filed !== null && (
        <p className="filed">
          <b>{filed}</b>
          <span>
            <Icon name="check" />
            filed this week
          </span>
        </p>
      )}
    </section>
  )
}
