// The household's faces at the top right of Home. Clicking one keeps only that person's papers on
// the page until the same face is clicked again, Esc is pressed, or "Show everyone" is chosen. The
// button's name says what it does, so the coloured circle never stands alone.
import type { CSSProperties } from 'react'

import { Face } from '../common/Person.tsx'
import type { PersonMark } from '../common/personColour.ts'

type Vars = CSSProperties & { '--c': string }

export function Faces({
  people,
  picked,
  onPick,
}: {
  people: PersonMark[]
  picked: string | null
  onPick: (id: string) => void
}) {
  return (
    <div
      className="who"
      data-locked={picked !== null || undefined}
      // A fieldset would draw a box and a legend; this is only a named set of toggle buttons.
      // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role
      role="group"
      aria-label="Show one person's papers"
    >
      {people.map((person) => (
        <button
          key={person.id}
          type="button"
          className="whob"
          data-person={person.id}
          aria-pressed={picked === person.id}
          aria-label={`Only ${person.short}'s papers`}
          title={person.short}
          style={{ '--c': `var(--color-person-${person.slot})` } as Vars}
          onClick={() => onPick(person.id)}
        >
          <Face person={person} size="header" />
        </button>
      ))}
    </div>
  )
}
