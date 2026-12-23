// A person drawn three ways. The face is a circle with the initial (headers), the pin sits on the
// top edge of a paper thumbnail (deep colour: paper stays light), the named dot goes before a name
// in a line of text. A colour never stands alone: the face names the person, the dot has the name
// beside it, and the pin is decoration for a name printed elsewhere. Home has no colour and is
// drawn as a house.
import { Fragment, type CSSProperties, type ReactNode } from 'react'

import type { PersonMark } from './personColour.ts'

type Vars = CSSProperties & { '--c'?: string }

function colour(person: PersonMark, deep: boolean): Vars {
  if (person.slot === null) return { '--c': 'var(--color-text-muted)' }
  return { '--c': `var(--color-person-${person.slot}${deep ? '-deep' : ''})` }
}

function House() {
  return (
    <svg className="house" viewBox="0 0 24 24" fill="none" stroke="currentColor" aria-hidden="true">
      <path d="M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8" />
      <path d="M3 10a2 2 0 0 1 .709-1.528l7-5.999a2 2 0 0 1 2.582 0l7 5.999A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
    </svg>
  )
}

export function Face({ person, size }: { person: PersonMark; size: 'list' | 'header' | 'page' }) {
  return (
    // A circle with a letter is an image to a screen reader: its name is the person's full name.
    <span
      className={`av av-${size}`}
      // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role
      role="img"
      aria-label={person.name}
      title={person.short}
      style={colour(person, false)}
    >
      {person.slot === null ? <House /> : person.initial}
    </span>
  )
}

export function NamedDot({
  person,
  label,
  maybe = false,
  children,
}: {
  person: PersonMark
  label?: string
  maybe?: boolean
  children?: ReactNode // the printed name, when the caller marks parts of it
}) {
  return (
    <span className="own">
      {person.slot === null ? (
        <span className="pd pd-home" aria-hidden="true">
          <House />
        </span>
      ) : (
        <span
          className={maybe ? 'pd maybe' : 'pd'}
          style={colour(person, false)}
          aria-hidden="true"
        />
      )}
      <span>{children ?? label ?? person.short}</span>
      {maybe && <span className="visually-hidden"> (maybe)</span>}
    </span>
  )
}

// Several owners in a line of text. Each dot is silent, so a visually hidden comma separates the
// names for a screen reader, which would otherwise hear "Kavita Ravi" as one person. With more than
// `max` of them, all but one place shows people and the last says how many more ("+6"), so a big
// family cannot push the paper's own title off its line; the rest are still named out loud.
export function Owners({
  people,
  max,
  maybe = false,
  render,
}: {
  people: PersonMark[]
  max?: number
  maybe?: boolean
  render?: (person: PersonMark) => ReactNode // the printed name, when the caller marks parts of it
}) {
  const shown = max !== undefined && people.length > max ? people.slice(0, max - 1) : people
  const rest = people.slice(shown.length)
  return (
    <>
      {shown.map((person, i) => (
        <Fragment key={person.id}>
          {i > 0 && <span className="visually-hidden">, </span>}
          <NamedDot person={person} maybe={maybe}>
            {render?.(person)}
          </NamedDot>
        </Fragment>
      ))}
      {rest.length > 0 && (
        <>
          <span className="own-more" aria-hidden="true">
            +{rest.length}
          </span>
          <span className="visually-hidden">, {rest.map((person) => person.short).join(', ')}</span>
        </>
      )}
    </>
  )
}

export function Pins({ people, maybe = false }: { people: PersonMark[]; maybe?: boolean }) {
  return (
    <span className="pins" aria-hidden="true">
      {people.map((person) => (
        <span key={person.id} className={maybe ? 'pp maybe' : 'pp'} style={colour(person, true)}>
          {person.slot === null && <House />}
        </span>
      ))}
    </span>
  )
}
