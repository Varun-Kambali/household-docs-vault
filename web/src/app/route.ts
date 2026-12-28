// The address is the state: which screen, and what is on it. Plain History API, no router package.
import { type ListQuery, listFromParams, listParams } from '../search/listQuery.ts'
import { type AreaId, isAreaId } from './areas.ts'

export type AreaSort = 'oldest' | 'name'

// The four places on the phone's bottom bar. On a phone these screens have no top row: the light
// and dark switch sits in their heading row, and the bottom bar is the way between them.
export const TAB_ROUTES: ReadonlySet<Route['name']> = new Set(['home', 'search', 'add', 'coming'])

export type Route =
  // A search is a prompt, or (once a list has been narrowed, or linked to) the list's own query.
  | { name: 'search'; q: string; list?: ListQuery }
  // `field` is the stored field an answer came from, marked in the viewer's list.
  | { name: 'doc'; id: string; page: number; lines: string | null; field?: string }
  // `item` is the question to open; `at` goes to the activity log under the questions.
  | { name: 'inbox'; item?: number; at?: 'activity' }
  // Add a paper or a card.
  | { name: 'add' }
  | { name: 'coming' }
  // Checking what was heard at a doctor's visit; `id` is the recording's document.
  | { name: 'visit'; id: string }
  | { name: 'home' }
  | { name: 'devices' }
  | { name: 'person'; id: string }
  // Who is in the household: add, rename or take out a person.
  | { name: 'household' }
  // `sort` is the area page's own order; newest is the default and is left out of the address.
  | { name: 'area'; area: AreaId; list?: ListQuery; sort?: AreaSort }
  | { name: 'notfound' }
  // An address from before Home existed. App replaces it in history with `to`.
  | { name: 'redirect'; to: string }

// A bad escape in the address ('%zz') is kept as it is, not thrown.
function decoded(part: string): string {
  try {
    return decodeURIComponent(part)
  } catch {
    return part
  }
}

export function parseRoute(pathname: string, search: string): Route {
  const params = new URLSearchParams(search)
  const parts = pathname.split('/').filter((part) => part !== '')
  const [head, tail] = parts
  if (parts.length === 0) {
    // Search used to live at `/`: a prompt or a list in the address still reaches it.
    if (params.has('q') || listFromParams(params) !== null) {
      return { name: 'redirect', to: `/search${search}` }
    }
    return { name: 'home' }
  }
  if (parts.length === 1 && head === 'search') {
    const list = listFromParams(params)
    return { name: 'search', q: params.get('q') ?? '', ...(list !== null && { list }) }
  }
  if (parts.length === 2 && head === 'people' && tail !== undefined) {
    return { name: 'person', id: decoded(tail) }
  }
  if (parts.length === 1 && head === 'people') return { name: 'household' }
  if (parts.length === 1 && head === 'inbox') {
    const raw = params.get('item')
    const item = raw !== null ? Number(raw) : NaN
    if (Number.isInteger(item) && item > 0) return { name: 'inbox', item }
    return params.get('at') === 'activity' ? { name: 'inbox', at: 'activity' } : { name: 'inbox' }
  }
  if (parts.length === 1 && head === 'add') return { name: 'add' }
  if (parts.length === 1 && head === 'devices') return { name: 'devices' }
  if (parts.length === 1 && head === 'coming-up') return { name: 'coming' }
  // What we have became the person page.
  if (head === 'what-we-have' && parts.length === 1) return { name: 'redirect', to: '/' }
  if (head === 'what-we-have' && parts.length === 2 && tail !== undefined) {
    return { name: 'redirect', to: `/people/${encodeURIComponent(decoded(tail))}` }
  }
  if (parts.length === 2 && head === 'doc' && tail !== undefined) {
    const page = Number(params.get('page'))
    const field = params.get('field')
    return {
      name: 'doc',
      id: tail,
      page: Number.isInteger(page) && page > 0 ? page : 0,
      lines: params.get('lines'),
      ...(field !== null && /^[a-z][a-z0-9_]{0,63}$/.test(field) && { field }),
    }
  }
  if (parts.length === 2 && head === 'visits' && tail !== undefined) {
    return { name: 'visit', id: decoded(tail) }
  }
  if (parts.length === 2 && head === 'area' && tail !== undefined && isAreaId(tail)) {
    const list = listFromParams(params)
    const sort = params.get('sort')
    return {
      name: 'area',
      area: tail,
      ...(list !== null && { list }),
      ...((sort === 'oldest' || sort === 'name') && { sort }),
    }
  }
  return { name: 'notfound' }
}

export function hrefFor(route: Route): string {
  switch (route.name) {
    case 'search': {
      const query = route.list !== undefined ? listParams(route.list) : new URLSearchParams()
      if (route.list === undefined && route.q !== '') query.set('q', route.q)
      return query.size > 0 ? `/search?${query.toString()}` : '/search'
    }
    case 'home':
      return '/'
    case 'person':
      return `/people/${encodeURIComponent(route.id)}`
    case 'household':
      return '/people'
    case 'inbox':
      if (route.item !== undefined) return `/inbox?item=${route.item}`
      return route.at !== undefined ? `/inbox?at=${route.at}` : '/inbox'
    case 'add':
      return '/add'
    case 'devices':
      return '/devices'
    case 'coming':
      return '/coming-up'
    case 'area': {
      const query = route.list !== undefined ? listParams(route.list) : new URLSearchParams()
      if (route.sort !== undefined) query.set('sort', route.sort)
      return query.size > 0 ? `/area/${route.area}?${query.toString()}` : `/area/${route.area}`
    }
    case 'visit':
      return `/visits/${encodeURIComponent(route.id)}`
    case 'doc': {
      const query = new URLSearchParams()
      if (route.page > 0) query.set('page', String(route.page))
      if (route.lines !== null) query.set('lines', route.lines)
      if (route.field !== undefined) query.set('field', route.field)
      return `/doc/${encodeURIComponent(route.id)}${query.size > 0 ? `?${query.toString()}` : ''}`
    }
    case 'notfound':
      return '/'
    case 'redirect':
      return route.to
  }
}
