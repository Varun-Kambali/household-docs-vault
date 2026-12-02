import { AREAS, type AreaId } from './areas.ts'
import { usePersonMarks } from '../common/personColour.ts'
import { ListPanel } from '../search/ListPanel.tsx'
import { type ListQuery, areaList, listKey } from '../search/listQuery.ts'
import { useList } from '../search/useList.ts'
import { navigate } from './location.ts'
import { hrefFor } from './route.ts'

import { SearchPage as SearchScreen } from '../search/SearchPage.tsx'
import { WhatWeHavePage } from '../people/WhatWeHavePage.tsx'

export { SearchScreen }

export { InboxPage as InboxScreen } from '../inbox/InboxPage.tsx'

export { ComingUpPage as ComingScreen } from '../coming/ComingUpPage.tsx'

// Home and the person page are stand-ins until the Home board and the new person page replace
// them: Home shows the empty search, the person page shows What we have.
export function HomeScreen({ focusTick }: { focusTick: number }) {
  return <SearchScreen q="" focusTick={focusTick} />
}

export function PersonScreen({ id }: { id: string }) {
  return <WhatWeHavePage person={id} />
}

export function AreaScreen({ area, list }: { area: AreaId; list?: ListQuery }) {
  const label = AREAS.find((a) => a.id === area)?.label ?? area
  const people = usePersonMarks()
  const whole = areaList(area)
  const source = list ?? whole
  const key = listKey(source)
  const state = useList({
    source,
    scope: key,
    seed: null,
    // Back to the area with nothing narrowed is the bare path.
    onApplied: (query) =>
      navigate(
        hrefFor(
          listKey(query) === listKey(whole)
            ? { name: 'area', area }
            : { name: 'area', area, list: query },
        ),
      ),
  })
  return (
    <>
      <h1 tabIndex={-1}>{label}</h1>
      <ListPanel
        list={state}
        people={people}
        empty={
          key === listKey(whole) ? `Nothing filed under ${label} yet.` : 'No documents match this.'
        }
      />
    </>
  )
}

export { PageViewer as DocScreen } from '../viewer/PageViewer.tsx'

export function NotFoundScreen() {
  return (
    <>
      <h1 tabIndex={-1}>Page not found</h1>
      <p>
        <a href={hrefFor({ name: 'notfound' })}>Go to Home</a>
      </p>
    </>
  )
}
