// The people as sidebar rows: a face, a name and a count, with a chevron that unfolds the areas
// that person has papers in, and last the household's own papers ("Home papers").
import type { CSSProperties } from 'react'

import { Face } from '../common/Person.tsx'
import type { PersonMark } from '../common/personColour.ts'
import { areaList } from '../search/listQuery.ts'
import { AREAS } from './areas.ts'
import { Icon } from './icons.tsx'
import { type PinControl, PinRow } from './PinRow.tsx'
import { type Route, hrefFor } from './route.ts'
import { Count, Lead, Row, Tile } from './sidebarParts.tsx'
import { papers, spotHandlers } from './sidebarHelpers.ts'
import type { Counts } from './useCounts.ts'

// The row's link. `name` is what is printed: the short name, or "Home papers".
export function PersonLink({
  person,
  name,
  n,
  current,
  onGo,
}: {
  person: PersonMark
  name: string
  n: number | null
  current: boolean
  onGo: () => void
}) {
  return (
    <Row
      href={hrefFor({ name: 'person', id: person.id })}
      current={current}
      onGo={onGo}
      morph="person"
      label={n === null ? name : `${name} ${papers(n)}`}
    >
      <Lead>
        <Face person={person} size="list" />
      </Lead>
      <span className="label">{name}</span>
      <span className="gap" />
      <Count n={n} />
    </Row>
  )
}

// The areas one person has papers in, under their row, joined to it by a tree line.
function Branch({
  person,
  areas,
  route,
  onGo,
}: {
  person: PersonMark
  areas: readonly string[]
  route: Route
  onGo: () => void
}) {
  return (
    <ul className="branch" id={`branch-${person.id}`}>
      {areas.map((id, i) => {
        const area = AREAS.find((a) => a.id === id)!
        return (
          <li key={id}>
            <Row
              className="it sub"
              href={hrefFor({
                name: 'area',
                area: area.id,
                list: { ...areaList(area.id), people: [person.id] },
              })}
              current={
                route.name === 'area' &&
                route.area === id &&
                route.list?.people.length === 1 &&
                route.list.people[0] === person.id
              }
              onGo={onGo}
              style={{ '--i': i } as CSSProperties}
            >
              <Tile area={area} />
              <span className="label">{area.label}</span>
              <span className="go">
                <Icon name="arrow" />
              </span>
            </Row>
          </li>
        )
      })}
    </ul>
  )
}

export function PersonRows({
  people,
  home,
  counts,
  route,
  unfolded,
  onFold,
  onSpot,
  onGo,
  control,
}: {
  people: readonly PersonMark[]
  home: PersonMark
  counts: Counts | null
  route: Route
  unfolded: ReadonlySet<string>
  onFold: (personId: string) => void
  onSpot: (personId: string | null) => void
  onGo: () => void
  control: PinControl
}) {
  const homeCount = counts?.byPerson.get('home') ?? 0
  return (
    <ul aria-labelledby="side-people">
      {people.map((person) => {
        const areas = counts?.areasOf.get(person.id) ?? []
        const open = unfolded.has(person.id)
        return (
          // The item takes the handlers so pointing at the chevron or the unfolded areas keeps
          // the spot; the controls inside are what take the keyboard, and report the same.
          // oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
          <li key={person.id} {...spotHandlers(person.id, onSpot)}>
            <PinRow
              pin={{ kind: 'person', id: person.id }}
              name={person.short}
              control={control}
              current={route.name === 'person' && route.id === person.id}
              className="person-row"
            >
              <PersonLink
                person={person}
                name={person.short}
                n={counts?.byPerson.get(person.id) ?? null}
                current={route.name === 'person' && route.id === person.id}
                onGo={onGo}
              />
              {areas.length > 0 && (
                <button
                  type="button"
                  className="chev"
                  aria-label={`${person.short}'s areas`}
                  aria-expanded={open}
                  aria-controls={`branch-${person.id}`}
                  onClick={() => onFold(person.id)}
                >
                  <Icon name="chev" />
                </button>
              )}
            </PinRow>
            {open && <Branch person={person} areas={areas} route={route} onGo={onGo} />}
          </li>
        )
      })}
      {homeCount > 0 && (
        // oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
        <li {...spotHandlers('home', onSpot)}>
          <PinRow
            pin={{ kind: 'person', id: 'home' }}
            name="Home papers"
            control={control}
            current={route.name === 'person' && route.id === 'home'}
          >
            <PersonLink
              person={home}
              name="Home papers"
              n={homeCount}
              current={route.name === 'person' && route.id === 'home'}
              onGo={onGo}
            />
          </PinRow>
        </li>
      )}
    </ul>
  )
}
