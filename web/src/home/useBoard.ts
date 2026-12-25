// The four columns of Home, read from three places: Needs a look, Coming up, and each person's
// What we have page (the household is read first, in the same read). A read that fails takes down
// only the columns that need it; the others keep their tickets and the failed ones show the
// sentence the API gave, with a way to ask again that leaves everything else where it is.
import { useCallback, useMemo } from 'react'

import { api } from '../api/client.ts'
import type { ComingUpOut, NeedsALookOut, PersonOut, SummaryOut } from '../api/types.ts'
import { useToday } from '../common/useToday.ts'
import { HOME_ID } from '../common/personColour.ts'
import { type Board, type Column, buildBoard } from './board.ts'
import { useRead } from './useRead.ts'
import { readOpenVisits } from '../visits/openVisits.ts'

const NO_REMINDERS: ComingUpOut = { reminders: [], count_due_now: 0, handled_documents: [] }

async function readSummaries(signal: AbortSignal): Promise<Map<string, SummaryOut>> {
  const people = await api<PersonOut[]>('/v1/people', { signal })
  // The household's own papers (the owner `home`) are not in the list of people.
  const ids = [...people.map((p) => p.id), HOME_ID]
  const pages = await Promise.all(
    ids.map((id) =>
      api<SummaryOut>(`/v1/people/${encodeURIComponent(id)}/what-we-have`, { signal }),
    ),
  )
  // A page that is not a summary (an answer that cannot be used) is left out, as for the other reads.
  return new Map(
    ids.flatMap((id, i) => (Array.isArray(pages[i]?.attention) ? [[id, pages[i]!] as const] : [])),
  )
}

export function useBoard(): {
  board: Board | null
  errors: Partial<Record<Column, string>> // the column could not be drawn at all
  notes: Partial<Record<Column, string>> // the column is drawn, but not all of it could be read
  retry: (column: Column) => void
  busy: Partial<Record<Column, boolean>> // a Try again is on its way
} {
  const needs = useRead((signal) => api<NeedsALookOut[]>('/v1/needs-a-look', { signal }), 'needs')
  const coming = useRead((signal) => api<ComingUpOut>('/v1/coming-up', { signal }), 'coming')
  const summaries = useRead(readSummaries, 'summaries')
  const visits = useRead(readOpenVisits, 'visits')

  const today = useToday()
  const settled = needs.settled && coming.settled && summaries.settled && visits.settled
  const board = useMemo(
    () =>
      settled
        ? buildBoard({
            needs: Array.isArray(needs.data) ? needs.data : [],
            coming: Array.isArray(coming.data?.reminders) ? coming.data : NO_REMINDERS,
            summaries: summaries.data ?? new Map(),
            visits: visits.data ?? [],
            today,
          })
        : null,
    [settled, needs.data, coming.data, summaries.data, visits.data, today],
  )

  // The expired column holds the papers that expired (read with each person's What we have) and
  // the reminders that are past. Without the reminders it still shows the papers, with a note.
  const errors: Partial<Record<Column, string>> = {
    ...(needs.error !== null && { answer: needs.error }),
    ...(coming.error !== null && { due: coming.error }),
    ...(summaries.error !== null && { expired: summaries.error, missing: summaries.error }),
  }
  const notes: Partial<Record<Column, string>> = {
    ...(coming.error !== null && summaries.error === null && { expired: coming.error }),
    ...(visits.error !== null && needs.error === null && { answer: visits.error }),
  }

  const reloadNeeds = needs.reload
  const reloadVisits = visits.reload
  const reloadComing = coming.reload
  const reloadSummaries = summaries.reload
  const retry = useCallback(
    (column: Column) => {
      if (column === 'answer') {
        reloadNeeds()
        reloadVisits()
      }
      if (column === 'due') reloadComing()
      if (column === 'expired') {
        // Only the read that failed is asked again.
        if (coming.error !== null) reloadComing()
        if (summaries.error !== null) reloadSummaries()
      }
      if (column === 'missing') reloadSummaries()
    },
    [reloadNeeds, reloadVisits, reloadComing, reloadSummaries, coming.error, summaries.error],
  )
  const busy: Partial<Record<Column, boolean>> = {
    answer: needs.loading || visits.loading,
    due: coming.loading,
    expired: coming.loading || summaries.loading,
    missing: summaries.loading,
  }
  return { board, errors, notes, retry, busy }
}
