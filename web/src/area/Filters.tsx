// The area page's filters: Who (a chip for each person, several allowed), Kind (a chip for each kind
// of paper the area holds, several allowed, left out when there is only one), When (one of four) and
// Sort (one of three). Each is a labelled group of buttons that say whether they are on, so the
// keyboard and a screen reader get what a pointer does. A person's chip carries their name beside
// the dot, so the colour never stands alone.
import { type ReactNode, useId, useLayoutEffect, useRef } from 'react'

import { NamedDot } from '../common/Person.tsx'
import { typeLabel } from '../common/labels.ts'
import type { PersonMark } from '../common/personColour.ts'
import { type Sort, type When, SORTS, WHENS } from './query.ts'

function Group({ label, children }: { label: string; children: ReactNode }) {
  const id = useId()
  const row = useRef<HTMLDivElement>(null)
  // A row that scrolls must not hide the choice that is on, as when the page opens with one.
  useLayoutEffect(() => {
    const edge = row.current!.getBoundingClientRect()
    const on = [...row.current!.querySelectorAll('[aria-pressed="true"]')].map((chip) =>
      chip.getBoundingClientRect(),
    )
    const inView = on.some((chip) => chip.left >= edge.left - 1 && chip.right <= edge.right + 1)
    if (on.length > 0 && !inView) row.current!.scrollLeft += on[0]!.left - edge.left
  })
  return (
    <div className="f-group">
      <span className="f-label" id={id}>
        {label}
      </span>
      {/* A labelled set of buttons; a fieldset would bring its own border and legend layout. */}
      {/* oxlint-disable-next-line jsx-a11y/prefer-tag-over-role */}
      <div className="f-chips" role="group" aria-labelledby={id} ref={row}>
        {children}
      </div>
    </div>
  )
}

export function Filters({
  marks,
  people,
  kinds,
  types,
  when,
  sort,
  onPeople,
  onTypes,
  onWhen,
  onSort,
}: {
  marks: ReadonlyMap<string, PersonMark>
  people: string[]
  // The kinds to offer, and the ones the list is narrowed to (which may hold others).
  kinds: string[]
  types: string[]
  when: When | null
  sort: Sort
  onPeople: (people: string[]) => void
  onTypes: (types: string[]) => void
  onWhen: (when: When) => void
  onSort: (sort: Sort) => void
}) {
  return (
    <div className="filters">
      <Group label="Who">
        {[...marks.values()].map((mark) => {
          const on = people.includes(mark.id)
          return (
            <button
              key={mark.id}
              type="button"
              className="chip"
              aria-pressed={on}
              onClick={() =>
                onPeople(on ? people.filter((id) => id !== mark.id) : [...people, mark.id])
              }
            >
              <NamedDot person={mark} />
            </button>
          )
        })}
      </Group>
      {/* On a phone each of these is one row that scrolls sideways; on a wide screen the wrapper is
          not there. */}
      <div className="f-pair">
        {kinds.length > 1 && (
          <Group label="Kind">
            {kinds.map((kind) => {
              const on = types.includes(kind)
              return (
                <button
                  key={kind}
                  type="button"
                  className="chip"
                  aria-pressed={on}
                  onClick={() => onTypes(on ? types.filter((t) => t !== kind) : [...types, kind])}
                >
                  {typeLabel(kind)}
                </button>
              )
            })}
          </Group>
        )}
        <Group label="When">
          {WHENS.map(({ id, label }) => (
            <button
              key={id}
              type="button"
              className="chip"
              aria-pressed={when === id}
              onClick={() => onWhen(id)}
            >
              {label}
            </button>
          ))}
        </Group>
        <Group label="Sort">
          {SORTS.map(({ id, label }) => (
            <button
              key={id}
              type="button"
              className="chip"
              aria-pressed={sort === id}
              onClick={() => onSort(id)}
            >
              {label}
            </button>
          ))}
        </Group>
      </div>
    </div>
  )
}
