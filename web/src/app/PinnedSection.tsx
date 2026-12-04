// What the user pinned, between the places and the people. Each pin looks like its row below (face,
// house or tile, name, count) and goes to the same place; its own button unpins it. Unpinning
// moves the keyboard to the pin that takes its place, or when none is left to the same row below.
import { useEffect, useMemo, useRef } from 'react'

import type { PersonMark } from '../common/personColour.ts'
import { AREAS, type AreaId } from './areas.ts'
import { AreaLink } from './AreaRows.tsx'
import { PersonLink } from './PersonRows.tsx'
import { type PinControl, PinRow } from './PinRow.tsx'
import type { Route } from './route.ts'
import { spotHandlers } from './sidebarHelpers.ts'
import type { Counts } from './useCounts.ts'
import { type Pin, pinKey } from './usePins.ts'

export function PinnedSection({
  pins,
  marks,
  counts,
  route,
  areaCurrent,
  control,
  onSpot,
  onGo,
}: {
  pins: readonly Pin[]
  marks: ReadonlyMap<string, PersonMark>
  counts: Counts | null
  route: Route
  areaCurrent: (id: AreaId) => boolean
  control: PinControl
  onSpot: (personId: string | null) => void
  onGo: () => void
}) {
  const root = useRef<HTMLDivElement>(null)
  const after = useRef<{ key: string; from: 'list' | 'pinned' } | null>(null)
  // Home papers is offered only once the household owns a paper, so a pin of it waits for one.
  const homeCount = counts?.byPerson.get('home') ?? 0
  const shown = useMemo(
    () => pins.filter((pin) => pin.kind !== 'person' || pin.id !== 'home' || homeCount > 0),
    [pins, homeCount],
  )

  useEffect(() => {
    const target = after.current
    if (target === null) return
    after.current = null
    const find = (key: string, from: string) =>
      root.current
        ?.closest('nav')
        ?.querySelector<HTMLElement>(`[data-pin="${key}"][data-from="${from}"]`)
    const nav = root.current?.closest('nav')
    // An area whose own row is shut away in the fold of empty areas: the keyboard goes to the fold.
    const fold = target.key.startsWith('area:')
      ? nav?.querySelector<HTMLElement>('button.fold')
      : null
    const next = find(target.key, target.from) ?? fold ?? nav?.querySelector('a')
    next?.focus()
    // `shown` changing is the sign that the unpin has landed.
    // oxlint-disable-next-line react/exhaustive-effect-dependencies
  }, [shown])

  const unpinning: PinControl = {
    isPinned: control.isPinned,
    toggle: (pin) => {
      const at = shown.findIndex((p) => pinKey(p) === pinKey(pin))
      const neighbour = shown[at + 1] ?? shown[at - 1]
      after.current =
        neighbour === undefined
          ? { key: pinKey(pin), from: 'list' }
          : { key: pinKey(neighbour), from: 'pinned' }
      // The removed row never sees its pointer leave or its blur, so the spotlight is cleared here.
      if (pin.kind === 'person') onSpot(null)
      control.toggle(pin)
    },
  }

  return (
    <div ref={root}>
      <div className="sec" id="side-pinned">
        Pinned
      </div>
      {shown.length === 0 ? (
        <p className="pinned-empty">Pin a person or area to keep it here.</p>
      ) : (
        <ul aria-labelledby="side-pinned">
          {shown.map((pin) => {
            if (pin.kind === 'area') {
              const area = AREAS.find((a) => a.id === pin.id)
              if (area === undefined) return null
              return (
                <li key={pinKey(pin)}>
                  <PinRow
                    pin={pin}
                    name={area.label}
                    control={unpinning}
                    from="pinned"
                    current={areaCurrent(area.id)}
                  >
                    <AreaLink
                      area={area}
                      n={counts === null ? null : (counts.byArea.get(area.id) ?? 0)}
                      current={areaCurrent(area.id)}
                      onGo={onGo}
                    />
                  </PinRow>
                </li>
              )
            }
            const person = marks.get(pin.id)
            if (person === undefined) return null
            const name = pin.id === 'home' ? 'Home papers' : person.short
            const current = route.name === 'person' && route.id === pin.id
            return (
              // oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
              <li key={pinKey(pin)} {...spotHandlers(pin.id, onSpot)}>
                <PinRow pin={pin} name={name} control={unpinning} from="pinned" current={current}>
                  <PersonLink
                    person={person}
                    name={name}
                    n={counts?.byPerson.get(pin.id) ?? null}
                    current={current}
                    onGo={onGo}
                  />
                </PinRow>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
