// The twelve areas as sidebar rows: those with papers, then the empty ones folded under a line.
import { useState } from 'react'

import { type AreaId, AREAS } from './areas.ts'
import { Icon } from './icons.tsx'
import { type PinControl, PinRow } from './PinRow.tsx'
import { hrefFor } from './route.ts'
import { Count, Lead, Row, Tile } from './sidebarParts.tsx'
import { papers } from './sidebarHelpers.ts'

type Area = (typeof AREAS)[number]

// n is the count of papers, or null when it is not known (or not shown, in the fold).
export function AreaLink({
  area,
  n,
  current,
  onGo,
}: {
  area: Area
  n: number | null
  current: boolean
  onGo: () => void
}) {
  return (
    <Row
      href={hrefFor({ name: 'area', area: area.id })}
      current={current}
      onGo={onGo}
      label={n === null ? undefined : `${area.label} ${papers(n)}`}
    >
      <Lead>
        <Tile area={area} />
      </Lead>
      <span className="label">{area.label}</span>
      <span className="gap" />
      <Count n={n} />
    </Row>
  )
}

export function AreaRows({
  byArea,
  current,
  currentId,
  onGo,
  control,
}: {
  // The papers in each area, or null until they are read (then every area is listed, uncounted).
  byArea: ReadonlyMap<AreaId, number> | null
  current: (id: AreaId) => boolean
  // The area whose page is open, so an empty one stays reachable while the fold is shut.
  currentId: AreaId | null
  onGo: () => void
  control: PinControl
}) {
  const [foldOpen, setFoldOpen] = useState(false)
  const filled = AREAS.filter((area) => byArea === null || (byArea.get(area.id) ?? 0) > 0)
  const empty = byArea === null ? [] : AREAS.filter((area) => !filled.includes(area))
  // Shut, the fold still shows the empty area you are on; open, it shows them all.
  const shown = foldOpen ? empty : empty.filter((area) => area.id === currentId)
  const row = (area: Area, n: number | null) => (
    <li key={area.id}>
      <PinRow
        pin={{ kind: 'area', id: area.id }}
        name={area.label}
        control={control}
        current={current(area.id)}
      >
        <AreaLink area={area} n={n} current={current(area.id)} onGo={onGo} />
      </PinRow>
    </li>
  )
  return (
    <>
      <ul aria-labelledby="side-areas">
        {filled.map((area) => row(area, byArea === null ? null : (byArea.get(area.id) ?? 0)))}
        {empty.length > 0 && (
          <li>
            <button
              type="button"
              className="it fold"
              data-glide=""
              aria-expanded={foldOpen}
              aria-controls="empty-areas"
              onClick={() => setFoldOpen((was) => !was)}
            >
              <Lead>
                <Icon name="more" />
              </Lead>
              <span className="label">
                {empty.length} empty {empty.length === 1 ? 'area' : 'areas'}
              </span>
            </button>
          </li>
        )}
      </ul>
      {shown.length > 0 && (
        <ul id="empty-areas" aria-label="Empty areas">
          {shown.map((area) => row(area, null))}
        </ul>
      )}
    </>
  )
}
