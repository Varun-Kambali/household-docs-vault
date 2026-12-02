// The four columns of Home, read from three places: Needs a look, Coming up, and each person's
// What we have page. A read that fails takes down only the columns that need it; the others keep
// their tickets and the failed ones show the sentence the API gave, with a way to ask again.
import { useCallback, useMemo } from 'react'

import { api } from '../api/client.ts'
import type { ComingUpOut, NeedsALookOut, SummaryOut } from '../api/types.ts'
import { todayIso } from '../coming/dates.ts'
import { usePeopleList } from '../common/usePeopleList.ts'
import { type Board, type Column, buildBoard } from './board.ts'
import { useRead } from './useRead.ts'

const NO_REMINDERS: ComingUpOut = { reminders: [], count_due_now: 0 }

export function useBoard(): {
  board: Board | null
  errors: Partial<Record<Column, string>>
  retry: (column: Column) => void
} {
  const people = usePeopleList()
  const needs = useRead((signal) => api<NeedsALookOut[]>('/v1/needs-a-look', { signal }), 'needs')
  const coming = useRead((signal) => api<ComingUpOut>('/v1/coming-up', { signal }), 'coming')
  const ids = people.people?.map((p) => p.id) ?? []
  const summaries = useRead(
    async (signal) => {
      const pages = await Promise.all(
        ids.map((id) =>
          api<SummaryOut>(`/v1/people/${encodeURIComponent(id)}/what-we-have`, { signal }),
        ),
      )
      return new Map(ids.map((id, i) => [id, pages[i]!] as const))
    },
    ids.join(','),
    people.people !== null,
  )

  const today = todayIso()
  const settled = needs.settled && coming.settled && (summaries.settled || people.error !== null)
  const board = useMemo(
    () =>
      settled
        ? buildBoard({
            needs: Array.isArray(needs.data) ? needs.data : [],
            coming: Array.isArray(coming.data?.reminders) ? coming.data : NO_REMINDERS,
            summaries: summaries.data ?? new Map(),
            today,
          })
        : null,
    [settled, needs.data, coming.data, summaries.data, today],
  )

  const rows = summaries.error ?? people.error
  const timing = coming.error ?? rows
  const errors: Partial<Record<Column, string>> = {
    ...(needs.error !== null && { answer: needs.error }),
    ...(coming.error !== null && { due: coming.error }),
    ...(timing !== null && { expired: timing }),
    ...(rows !== null && { missing: rows }),
  }

  const reloadNeeds = needs.reload
  const reloadComing = coming.reload
  const reloadSummaries = summaries.reload
  const reloadPeople = people.reload
  const failedPeople = people.error !== null
  const retry = useCallback(
    (column: Column) => {
      if (column === 'answer') reloadNeeds()
      if (column === 'due' || column === 'expired') reloadComing()
      if (column === 'expired' || column === 'missing') {
        if (failedPeople) reloadPeople()
        reloadSummaries()
      }
    },
    [reloadNeeds, reloadComing, reloadSummaries, reloadPeople, failedPeople],
  )
  return { board, errors, retry }
}
