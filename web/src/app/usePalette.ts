// What the palette offers for the text typed so far: people and areas to jump to (from what is
// already known, so no read), the commands, and the documents that match (one read of the list
// route, a moment after typing stops, dropped if more typing makes it stale).
import { useEffect, useMemo, useState } from 'react'

import { api, isAbort } from '../api/client.ts'
import type { ListOut, RowOut } from '../api/types.ts'
import { todayIso } from '../coming/dates.ts'
import { HOME_ID, type PersonMark, usePersonMarks } from '../common/personColour.ts'
import { EMPTY_LIST, toQueryIn } from '../search/listQuery.ts'
import { AREAS } from './areas.ts'
import { hrefFor } from './route.ts'
import type { Counts } from './useCounts.ts'

const MAX_DOCUMENTS = 6
const DEBOUNCE_MS = 200

export type Item =
  | { kind: 'person'; id: string; href: string; mark: PersonMark; label: string; hint: string }
  | {
      kind: 'area'
      id: string
      href: string
      area: (typeof AREAS)[number]
      label: string
      hint: string
    }
  | { kind: 'doc'; id: string; href: string; row: RowOut; label: string }
  | { kind: 'remind'; id: string; href: string; label: string }
  | { kind: 'ask'; id: string; href: string; label: string; hint: string }

export type DocItem = Extract<Item, { kind: 'doc' }>

export type Documents =
  | { state: 'none' } // nothing typed
  | { state: 'loading' }
  | { state: 'error' }
  | { state: 'ready'; items: DocItem[] }

// "kir" finds "Kiran's papers", "pap" every list of papers: each typed word has to start a word of
// the label, so "kavita papers" still finds "Kavita's papers".
export function matches(label: string, text: string): boolean {
  const wanted = text.trim().toLowerCase().split(/\s+/).filter(Boolean)
  const words = label.toLowerCase().split(/\s+/)
  return wanted.every((typed) => words.some((word) => word.startsWith(typed)))
}

type Read = { text: string; rows: RowOut[] | null } // rows null: the read failed

export function usePalette(text: string, counts: Counts | null) {
  const marks = usePersonMarks()
  const typed = text.trim()
  const [read, setRead] = useState<Read | null>(null)

  useEffect(() => {
    if (typed === '') return
    const controller = new AbortController()
    const timer = window.setTimeout(() => {
      api<ListOut>('/v1/search/list', {
        method: 'POST',
        body: JSON.stringify({ query: toQueryIn({ ...EMPTY_LIST, words: typed }) }),
        signal: controller.signal,
      })
        .then((out) => setRead({ text: typed, rows: out.rows }))
        .catch((error: unknown) => {
          if (!isAbort(error)) setRead({ text: typed, rows: null })
        })
    }, DEBOUNCE_MS)
    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [typed])

  const jump = useMemo<Item[]>(() => {
    const found: Item[] = []
    for (const mark of marks.values()) {
      if (mark.slot === null) continue
      const label = `${mark.short}'s papers`
      if (!matches(label, typed)) continue
      found.push({
        kind: 'person',
        id: `person-${mark.id}`,
        href: hrefFor({ name: 'person', id: mark.id }),
        mark,
        label,
        hint: 'Person',
      })
    }
    const home = marks.get(HOME_ID)
    if (
      home !== undefined &&
      (counts?.byPerson.get(HOME_ID) ?? 0) > 0 &&
      matches('Home papers', typed)
    ) {
      found.push({
        kind: 'person',
        id: `person-${HOME_ID}`,
        href: hrefFor({ name: 'person', id: HOME_ID }),
        mark: home,
        label: 'Home papers',
        hint: 'Household',
      })
    }
    for (const area of AREAS) {
      // Counts not read (yet, or the read failed): every area is offered, with no number.
      const n = counts === null ? null : (counts.byArea.get(area.id) ?? 0)
      if (n === 0 || !matches(area.label, typed)) continue
      found.push({
        kind: 'area',
        id: `area-${area.id}`,
        href: hrefFor({ name: 'area', area: area.id }),
        area,
        label: area.label,
        hint: n === null ? 'Area' : `Area · ${n}`,
      })
    }
    return found
  }, [marks, counts, typed])

  const documents = useMemo<Documents>(() => {
    if (typed === '') return { state: 'none' }
    if (read === null || read.text !== typed) return { state: 'loading' }
    if (read.rows === null) return { state: 'error' }
    return {
      state: 'ready',
      items: read.rows.slice(0, MAX_DOCUMENTS).map((row) => ({
        kind: 'doc',
        id: `doc-${row.document_id}`,
        href: hrefFor({ name: 'doc', id: row.document_id, page: 0, lines: null }),
        row,
        label: row.rel_path,
      })),
    }
  }, [typed, read])

  const doit = useMemo<Item[]>(() => {
    const items: Item[] = [
      {
        kind: 'remind',
        id: 'do-remind',
        // Papers whose end date is still to come: every row there already offers Remind me.
        href: hrefFor({
          name: 'search',
          q: '',
          list: { ...EMPTY_LIST, role: 'expiry', from: todayIso() },
        }),
        label: 'Remind me about a paper…',
      },
    ]
    if (typed !== '') {
      items.push({
        kind: 'ask',
        id: 'do-ask',
        href: hrefFor({ name: 'search', q: typed }),
        label: `Ask: "${typed}"`,
        hint: '↵ full answer',
      })
    }
    return items
  }, [typed])

  const docs = documents.state === 'ready' ? documents.items : []
  return { jump, documents, doit, items: [...jump, ...docs, ...doit] }
}
