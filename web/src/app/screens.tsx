import { type AreaId } from './areas.ts'
import { AreaPage } from '../area/AreaPage.tsx'
import { type ListQuery } from '../search/listQuery.ts'
import { type AreaSort, hrefFor } from './route.ts'

import { SearchPage as SearchScreen } from '../search/SearchPage.tsx'
import { InboxPage } from '../inbox/InboxPage.tsx'
import { PersonPage } from '../people/PersonPage.tsx'

export { SearchScreen }

export { AddPage as AddScreen } from '../add/AddPage.tsx'

export function InboxScreen({
  onChanged,
  item,
  at,
}: {
  onChanged: () => void
  item?: number
  at?: 'activity'
}) {
  return <InboxPage onChanged={onChanged} focusItem={item} toActivity={at === 'activity'} />
}

export { ComingUpPage as ComingScreen } from '../coming/ComingUpPage.tsx'

export { HomePage as HomeScreen } from '../home/HomePage.tsx'

export { Devices as DevicesScreen } from './Devices.tsx'

export { HouseholdPage as HouseholdScreen } from '../people/HouseholdPage.tsx'

export function PersonScreen({ id, onChanged }: { id: string; onChanged?: () => void }) {
  return <PersonPage id={id} onChanged={onChanged} />
}

export function AreaScreen({
  area,
  list,
  sort,
}: {
  area: AreaId
  list?: ListQuery
  sort?: AreaSort
}) {
  // Another area is another page, so nothing of the last one carries over.
  return <AreaPage key={area} area={area} list={list} sort={sort} />
}

export { PageViewer as DocScreen } from '../viewer/PageViewer.tsx'

export { VisitPage as VisitScreen } from '../visits/VisitPage.tsx'

export function NotFoundScreen() {
  return (
    <>
      <h1 tabIndex={-1}>Page not found</h1>
      <p>
        <a href={hrefFor({ name: 'home' })}>Go to Home</a>
      </p>
    </>
  )
}
