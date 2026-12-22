// What the area page's three filters mean. Who is the list's `people`. When is a range on the
// list's `from` and `to`, counted from today. Sort is applied to the rows already loaded, because
// the list API has no order of its own; newest is the default and stays out of the address.
import type { RowOut } from '../api/types.ts'
import type { AreaSort } from '../app/route.ts'
import { typeLabel } from '../common/labels.ts'
import { maskCards } from '../common/maskCards.ts'
import { areaOf, TYPES_BY_AREA } from '../common/typeAreas.ts'
import { EMPTY_LIST, type ListQuery, ROLE_WORDS } from '../search/listQuery.ts'
import { keyParts } from '../search/rowText.ts'

export type When = 'any' | 'this-year' | 'last-year' | 'older'
export type Sort = 'newest' | AreaSort

export const WHENS: ReadonlyArray<{ id: When; label: string }> = [
  { id: 'any', label: 'Any time' },
  { id: 'this-year', label: 'This year' },
  { id: 'last-year', label: 'Last year' },
  { id: 'older', label: 'Older' },
]

export const SORTS: ReadonlyArray<{ id: Sort; label: string }> = [
  { id: 'newest', label: 'Newest' },
  { id: 'oldest', label: 'Oldest' },
  { id: 'name', label: 'Name' },
]

// The range a choice stands for, from the year of `today` (YYYY-MM-DD).
export function rangeOf(when: When, today: string): { from: string | null; to: string | null } {
  const year = Number(today.slice(0, 4))
  switch (when) {
    case 'any':
      return { from: null, to: null }
    case 'this-year':
      return { from: `${year}-01-01`, to: null }
    case 'last-year':
      return { from: `${year - 1}-01-01`, to: `${year - 1}-12-31` }
    case 'older':
      return { from: null, to: `${year - 2}-12-31` }
  }
}

// The choice a list's range is, or null when it is some other range (a hand-made address).
export function whenOf(list: Pick<ListQuery, 'from' | 'to'>, today: string): When | null {
  return (
    WHENS.find(({ id }) => {
      const range = rangeOf(id, today)
      return range.from === list.from && range.to === list.to
    })?.id ?? null
  )
}

// A paper's name: its kind, and the first plain-text detail it carries ("Health policy, Care
// Health"), as the Recently filed cards say it.
export function rowTitle(row: RowOut): string {
  const detail = keyParts(row).find((part) => row.field_kinds[part.name] === 'text')
  return detail === undefined
    ? typeLabel(row.doc_type)
    : `${typeLabel(row.doc_type)}, ${detail.text}`
}

// A row with no date goes last whichever way the dates run; ties fall to the name and the id, so
// the order never shuffles between reads.
export function sortRows(rows: RowOut[], sort: Sort): RowOut[] {
  const name = (row: RowOut): string => rowTitle(row)
  return [...rows].sort((a, b) => {
    if (sort !== 'name' && a.date !== b.date) {
      if (a.date === null) return 1
      if (b.date === null) return -1
      return (a.date < b.date ? -1 : 1) * (sort === 'oldest' ? 1 : -1)
    }
    return (
      name(a).localeCompare(name(b)) ||
      (a.document_id < b.document_id ? -1 : a.document_id > b.document_id ? 1 : 0)
    )
  })
}

// The kinds an area's papers are of, in the vault's own order, so a chip never changes its place;
// a kind the order does not know goes last, by name.
export function kindsOf(rows: RowOut[], area: string): string[] {
  const held = new Set(rows.map((row) => row.doc_type))
  const order = TYPES_BY_AREA[area] ?? []
  const others = [...held].filter((kind) => !order.includes(kind))
  return [
    ...order.filter((kind) => held.has(kind)),
    ...others.sort((a, b) => typeLabel(a).localeCompare(typeLabel(b))),
  ]
}

// What else narrows a list that the page has no control for (kinds, the date's role, a place and
// words), in words; null when nothing does. The phrases the search could not place (`unread`) are
// not listed: the API never filters by them, so they narrow nothing. The page
// says it above the rows, so a link's narrowing is never silent.
export function alsoNarrowing(list: ListQuery): string | null {
  const only = [
    ...(list.types.length > 0 ? [list.types.map(typeLabel).join(', ')] : []),
    ...(list.place !== null ? [`place ${list.place}`] : []),
    ...(list.words !== '' ? [`words "${maskCards(list.words)}"`] : []),
  ]
  const role = list.role === null ? null : (ROLE_WORDS[list.role] ?? list.role)
  const parts = [
    ...(only.length > 0 ? [`Only: ${only.join(', ')}`] : []),
    ...(role === null ? [] : [`Dates are ${role}`]),
  ]
  return parts.length === 0 ? null : parts.join('. ')
}

// Whatever the address says, the page lists its own area: a kind of another one is left out.
export function ofThisArea(list: ListQuery, area: string): ListQuery {
  return {
    ...list,
    areas: [area],
    types: list.types.filter((type) => (areaOf(type) ?? area) === area),
  }
}

// What the page asks the API for. There a kind or an area lets a paper in, so the area beside a
// chosen kind would let every paper of the area in: the kinds go alone.
export function toAsk(list: ListQuery): ListQuery {
  return list.types.length > 0 ? { ...list, areas: [] } : list
}

// The same list with only Who, When, the area and the kinds the page has a control for left.
export function withoutOthers(list: ListQuery, kinds: string[]): ListQuery {
  return {
    ...EMPTY_LIST,
    areas: list.areas,
    types: list.types.filter((type) => kinds.includes(type)),
    people: list.people,
    from: list.from,
    to: list.to,
  }
}
