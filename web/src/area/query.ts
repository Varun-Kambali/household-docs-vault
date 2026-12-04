// What the area page's three filters mean. Who is the list's `people`. When is a range on the
// list's `from` and `to`, counted from today. Sort is applied to the rows already loaded, because
// the list API has no order of its own; newest is the default and stays out of the address.
import type { RowOut } from '../api/types.ts'
import type { AreaSort } from '../app/route.ts'
import { FIELD_LABELS } from '../common/fieldLabels.ts'
import { typeLabel } from '../common/labels.ts'
import { maskCards } from '../common/maskCards.ts'
import { EMPTY_LIST, type ListQuery } from '../search/listQuery.ts'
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

// A stored field's name in words, as the viewer's list of fields says it.
export function fieldLabel(name: string): string {
  const spaced = FIELD_LABELS[name] ?? name.replace(/_/g, ' ')
  return spaced.charAt(0).toUpperCase() + spaced.slice(1)
}

const ROLE_WORDS: Record<string, string> = {
  expiry: 'expiry dates',
  renewal: 'renewal dates',
  due: 'due dates',
  purchase: 'purchase dates',
  issue: 'issue dates',
  document: 'document dates',
}

// What else narrows a list that the page has no control for (kinds, the date's role, a place,
// words, and the phrases the search could not place), in words; null when nothing does. The page
// says it above the rows, so a link's narrowing is never silent.
export function alsoNarrowing(list: ListQuery): string | null {
  const only = [
    ...(list.types.length > 0 ? [list.types.map(typeLabel).join(', ')] : []),
    ...(list.place !== null ? [`place ${list.place}`] : []),
    ...(list.words !== '' ? [`words "${maskCards(list.words)}"`] : []),
    ...list.unread.map(maskCards),
  ]
  const role = list.role === null ? null : (ROLE_WORDS[list.role] ?? list.role)
  const parts = [
    ...(only.length > 0 ? [`Only: ${only.join(', ')}`] : []),
    ...(role === null ? [] : [`Dates are ${role}`]),
  ]
  return parts.length === 0 ? null : parts.join('. ')
}

// The same list with only Who, When and the area left.
export function withoutOthers(list: ListQuery): ListQuery {
  return {
    ...EMPTY_LIST,
    areas: list.areas,
    people: list.people,
    from: list.from,
    to: list.to,
  }
}
