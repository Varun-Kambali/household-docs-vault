// How many papers the vault holds, for the numbers in the sidebar: one read of the whole list (the
// empty list query, which is every document) counted three ways. A paper counts once for each
// person it names (the same people its dots show) and once for its area. It is null until read,
// and stays null if the list cannot be read: no number is better than a wrong one.
import { useEffect, useState } from 'react'

import { api, isAbort } from '../api/client.ts'
import type { ListOut } from '../api/types.ts'
import { EMPTY_LIST, toQueryIn } from '../search/listQuery.ts'
import { AREAS, type AreaId, isAreaId } from './areas.ts'

export type Counts = {
  byPerson: ReadonlyMap<string, number>
  byArea: ReadonlyMap<AreaId, number>
  total: number
  // The areas each person has papers in, in the order of AREAS.
  areasOf: ReadonlyMap<string, AreaId[]>
}

export function countRows(rows: ListOut['rows']): Counts {
  const byPerson = new Map<string, number>()
  const byArea = new Map<AreaId, number>()
  const held = new Map<string, Set<AreaId>>()
  for (const row of rows) {
    const area = isAreaId(row.area) ? row.area : null
    if (area !== null) byArea.set(area, (byArea.get(area) ?? 0) + 1)
    for (const id of new Set(row.people)) {
      byPerson.set(id, (byPerson.get(id) ?? 0) + 1)
      if (area !== null) held.set(id, (held.get(id) ?? new Set()).add(area))
    }
  }
  const areasOf = new Map<string, AreaId[]>()
  for (const [id, areas] of held) {
    areasOf.set(
      id,
      AREAS.map((a) => a.id).filter((a) => areas.has(a)),
    )
  }
  return { byPerson, byArea, total: rows.length, areasOf }
}

// `round` asks for another read (after a filing); the numbers on screen stay until it arrives.
// `enabled` false makes no read at all, for a caller that was handed the counts.
export function useCounts(round = 0, enabled = true): Counts | null {
  const [counts, setCounts] = useState<Counts | null>(null)
  useEffect(() => {
    if (!enabled) return
    const controller = new AbortController()
    api<ListOut>('/v1/search/list', {
      method: 'POST',
      body: JSON.stringify({ query: toQueryIn(EMPTY_LIST) }),
      signal: controller.signal,
    })
      .then((out) => setCounts(countRows(out.rows)))
      .catch((error: unknown) => {
        if (!isAbort(error)) setCounts(null)
      })
    return () => controller.abort()
    // `round` only asks for another read.
    // oxlint-disable-next-line react/exhaustive-effect-dependencies
  }, [round, enabled])
  return counts
}
