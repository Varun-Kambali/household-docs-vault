// The window's source list, in the manner of Finder: the places (Home, Inbox, Coming up), the
// people with the areas each one has papers in, and the twelve areas. Every row is a real link.
// One highlight glides between rows (useGlide), the current row sits on a sliding chip (useCurrentChip), and
// pointing at or focusing a person reports them through onSpot, so the screen can fade the papers
// that are not theirs. On a phone its list is the Menu sheet, without Home and Coming up, which
// the bottom bar has.
import { useCallback, useMemo, useState } from 'react'

import type { PersonMark } from '../common/personColour.ts'
import { type AreaId, isAreaId } from './areas.ts'
import { AreaRows } from './AreaRows.tsx'
import { Icon, type IconName } from './icons.tsx'
import { Mark } from './Mark.tsx'
import { PersonRows } from './PersonRows.tsx'
import { PinnedSection } from './PinnedSection.tsx'
import type { PinControl } from './PinRow.tsx'
import { type Route, hrefFor } from './route.ts'
import { Count, Lead, Row } from './sidebarParts.tsx'
import { papers } from './sidebarHelpers.ts'
import { type Counts, useCounts } from './useCounts.ts'
import { useCurrentChip } from './useCurrentChip.ts'
import { useGlide } from './useGlide.ts'
import { type Pin, usePins } from './usePins.ts'

// "<surname> family · <n> papers" when every person's full name ends in the same word; the API
// holds no household name, so this is as much as the names say.
function householdLine(people: readonly PersonMark[], total: number | null): string {
  if (total === null) return ''
  const words = people.map((mark) => mark.name.trim().split(/\s+/))
  const last = words[0]?.at(-1)
  const shared =
    last !== undefined &&
    words.every((w) => w.length > 1 && w.at(-1)!.toLowerCase() === last.toLowerCase())
  return shared ? `${last} family · ${papers(total)}` : papers(total)
}

type Place = {
  label: string
  icon: IconName
  route: Route
  current: boolean
  count: number | null
  // The name a screen reader hears when the number says something more than itself.
  name?: string
  hot?: boolean
}

export function Sidebar({
  route,
  marks,
  onClose,
  onSpot,
  waiting,
  due,
  countsRound,
  counts: given,
  inert = false,
  showDevices = false,
  phone = false,
}: {
  route: Route
  // Each person by id, read once by the app (the people list is not read again here).
  marks: ReadonlyMap<string, PersonMark>
  onClose: () => void
  onSpot: (personId: string | null) => void
  waiting: number | null
  due: number | null
  // Goes up when a filing may have changed the counts.
  countsRound: number
  // The app's own read of the counts, when it has one (the palette uses it too). Without it the
  // sidebar reads them itself.
  counts?: Counts | null
  // Out of reach of the keyboard and the pointer while the palette is open over it.
  inert?: boolean
  // The signed-in devices entry, once the session says who is asking (a vault with no answer
  // from the session route shows none).
  showDevices?: boolean
  // The list in the Menu sheet: Home and Coming up are on the bottom bar, so they are left out.
  phone?: boolean
}) {
  const own = useCounts(countsRound, given === undefined)
  const counts = given === undefined ? own : given
  const { listRef, glideRef } = useGlide()
  const chipRef = useCurrentChip(listRef)
  // A pin stays only while its person is in the household and its area is one of the twelve.
  const known = useCallback(
    (pin: Pin) => (pin.kind === 'area' ? isAreaId(pin.id) : marks.has(pin.id)),
    [marks],
  )
  const { pins, toggle, isPinned } = usePins(known, marks.size > 1) // the household is read once someone besides Home is in it
  const control: PinControl = useMemo(() => ({ isPinned, toggle }), [isPinned, toggle])
  const [unfolded, setUnfolded] = useState<ReadonlySet<string>>(new Set())

  const people = [...marks.values()].filter((mark) => mark.slot !== null)
  const home = marks.get('home')!

  const everyPlace: Place[] = [
    {
      label: 'Home',
      icon: 'home',
      route: { name: 'home' },
      current: route.name === 'home',
      count: null,
    },
    {
      label: 'Inbox',
      icon: 'inbox',
      route: { name: 'inbox' },
      current: route.name === 'inbox',
      count: waiting,
      name: waiting !== null && waiting > 0 ? `Inbox ${waiting} waiting` : undefined,
      hot: true,
    },
    {
      label: 'Coming up',
      icon: 'cal',
      route: { name: 'coming' },
      current: route.name === 'coming',
      count: due,
      name: due !== null && due > 0 ? `Coming up ${due} due now` : undefined,
    },
  ]
  const places = phone ? everyPlace.filter((place) => place.label === 'Inbox') : everyPlace

  // An area row is the current one unless the person's own row for that area, unfolded under
  // them, shows it.
  const filter = route.name === 'area' ? (route.list?.people ?? []) : []
  const areaCurrent = (id: AreaId) =>
    route.name === 'area' &&
    route.area === id &&
    !(
      filter.length === 1 &&
      unfolded.has(filter[0]!) &&
      counts?.areasOf.get(filter[0]!)?.includes(id)
    )

  function fold(id: string): void {
    setUnfolded((was) => {
      const next = new Set(was)
      if (!next.delete(id)) next.add(id)
      return next
    })
  }

  return (
    <nav className="sidebar" aria-label="Vault" inert={inert}>
      <div className="brand">
        <Mark size={28} animate />
        <div>
          <span className="wordmark">Arca</span>
          <span className="household">{householdLine(people, counts?.total ?? null)}</span>
        </div>
      </div>
      <div className="side-list" ref={listRef}>
        <div className="glide" ref={glideRef} aria-hidden="true" />
        <div className="chip" ref={chipRef} aria-hidden="true" />
        <ul>
          {places.map((place) => (
            <li key={place.label}>
              <Row
                href={hrefFor(place.route)}
                current={place.current}
                onGo={onClose}
                label={place.name}
              >
                <Lead>
                  <Icon name={place.icon} />
                </Lead>
                <span className="label">{place.label}</span>
                <span className="gap" />
                <Count n={place.count} hot={place.hot} />
              </Row>
            </li>
          ))}
        </ul>

        <PinnedSection
          pins={pins}
          marks={marks}
          counts={counts}
          route={route}
          areaCurrent={areaCurrent}
          control={control}
          onSpot={onSpot}
          onGo={onClose}
        />

        <div className="sec" id="side-people">
          People
        </div>
        <PersonRows
          people={people}
          home={home}
          counts={counts}
          route={route}
          unfolded={unfolded}
          onFold={fold}
          onSpot={onSpot}
          onGo={onClose}
          control={control}
        />

        <div className="sec" id="side-areas">
          Areas
        </div>
        <AreaRows
          byArea={counts?.byArea ?? null}
          current={areaCurrent}
          currentId={route.name === 'area' ? route.area : null}
          onGo={onClose}
          control={control}
        />

        <ul className="side-foot">
          <li>
            <Row
              href={hrefFor({ name: 'household' })}
              current={route.name === 'household'}
              onGo={onClose}
            >
              <Lead>
                <Icon name="people" />
              </Lead>
              <span className="label">Household</span>
            </Row>
          </li>
          {showDevices && (
            <li>
              <Row
                href={hrefFor({ name: 'devices' })}
                current={route.name === 'devices'}
                onGo={onClose}
              >
                <Lead>
                  <Icon name="phone" />
                </Lead>
                <span className="label">Signed-in devices</span>
              </Row>
            </li>
          )}
        </ul>
      </div>
    </nav>
  )
}
