// The papers filed lately, for the "Recently filed" row and the "filed this week" count. The
// activity log says what was filed and when; the list of papers says whose it is and what kind, so
// the two are read together and joined on the document. A filing that was undone is in the log but
// no longer in the list, so it has no card.
import { api } from '../api/client.ts'
import type { ActivityOut, ListOut } from '../api/types.ts'
import { daysBetween } from '../common/days.ts'
import { typeLabel } from '../common/labels.ts'
import { dayKey } from '../inbox/steps.ts'
import { EMPTY_LIST, toQueryIn } from '../search/listQuery.ts'
import { keyParts } from '../search/rowText.ts'
import { todayIso } from '../coming/dates.ts'
import { useRead } from './useRead.ts'

export const RECENT_CARDS = 8
const WEEK = 7

export type RecentData = {
  documentId: string
  title: string
  people: string[]
  when: string
}

export type Recent = { cards: RecentData[]; filedThisWeek: number }

function whenWords(days: number): string {
  if (days <= 0) return 'filed today'
  if (days === 1) return 'filed yesterday'
  return `filed ${days} days ago`
}

// A filing is an entry that says "filed" and names the paper it made.
const isFiling = (entry: ActivityOut): boolean =>
  entry.outcome === 'filed' && entry.document_id !== null && entry.document_id !== undefined

export function buildRecent(log: ActivityOut[], list: ListOut, today: string): Recent {
  const rows = new Map(list.rows.map((row) => [row.document_id, row]))
  const filings = log.filter(isFiling)
  // A filing whose paper is no longer in the list was undone, so it is not counted.
  const filedThisWeek = filings.filter((e) => {
    if (!rows.has(e.document_id!)) return false
    const ago = daysBetween(dayKey(e.time), today)
    return ago >= 0 && ago < WEEK
  }).length
  const seen = new Set<string>()
  const cards: RecentData[] = []
  for (const entry of filings) {
    const id = entry.document_id!
    const row = rows.get(id)
    if (row === undefined || seen.has(id)) continue
    seen.add(id)
    const detail = keyParts(row).find((part) => row.field_kinds[part.name] === 'text')
    cards.push({
      documentId: id,
      title:
        detail === undefined
          ? typeLabel(row.doc_type)
          : `${typeLabel(row.doc_type)}, ${detail.text}`,
      people: row.people,
      when: whenWords(daysBetween(dayKey(entry.time), today)),
    })
    if (cards.length === RECENT_CARDS) break
  }
  return { cards, filedThisWeek }
}

export function useRecent(): {
  recent: Recent | null
  error: string | null
  loading: boolean
  retry: () => void
} {
  const read = useRead(async (signal) => {
    const [log, list] = await Promise.all([
      api<ActivityOut[]>('/v1/activity?limit=100', { signal }),
      api<ListOut>('/v1/search/list', {
        method: 'POST',
        body: JSON.stringify({ query: toQueryIn(EMPTY_LIST) }),
        signal,
      }),
    ])
    return buildRecent(Array.isArray(log) ? log : [], list, todayIso())
  }, 'recent')
  return { recent: read.data, error: read.error, loading: read.loading, retry: read.reload }
}
