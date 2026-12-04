// One area's page (/area/<id>): its tile, name and counts, a row of filters (Who, When, Sort), the
// papers as a list or as cards, and on a wide screen the details of the paper chosen in the list.
// The address is the state, so a filter can be linked to and Back works: Who and When are the
// list's own query, Sort is the page's own parameter.
import { useEffect, useLayoutEffect, useState } from 'react'

import type { ListOut, RowOut } from '../api/types.ts'
import { type AreaId, AREAS } from '../app/areas.ts'
import { navigate } from '../app/location.ts'
import { Region } from '../app/Region.tsx'
import { type AreaSort, hrefFor } from '../app/route.ts'
import { Tile } from '../app/sidebarParts.tsx'
import { todayIso } from '../coming/dates.ts'
import { formatDate } from '../common/format.ts'
import { typeLabel } from '../common/labels.ts'
import { Owners, Pins } from '../common/Person.tsx'
import { HOME_ID, usePersonMarks } from '../common/personColour.ts'
import { go, isPlainClick } from '../home/go.ts'
import { RecentCard } from '../home/RecentCard.tsx'
import { RemindMe } from '../search/RemindMe.tsx'
import { canRemind } from '../search/canRemind.ts'
import { type ListQuery, areaList, listKey } from '../search/listQuery.ts'
import { openRow } from '../search/openAt.ts'
import { useList } from '../search/useList.ts'
import { useRemindMe } from '../search/useRemindMe.ts'
import { DetailsPane, type Remind } from './DetailsPane.tsx'
import { Filters } from './Filters.tsx'
import { type Sort, type When, rangeOf, rowTitle, sortRows, whenOf } from './query.ts'
import { useView } from './useView.ts'
import { useWide } from './useWide.ts'

const FIELDS = ['INPUT', 'SELECT', 'TEXTAREA']
const editable = (el: HTMLElement): boolean =>
  el.isContentEditable || el.closest('[contenteditable]:not([contenteditable="false"])') !== null

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`
const nothing = (): void => undefined

type Where = 'row' | 'card' | 'pane'

function ListIcon() {
  return (
    <svg className="vicon" viewBox="0 0 24 24" fill="none" stroke="currentColor" aria-hidden="true">
      <path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" />
    </svg>
  )
}

function GridIcon() {
  return (
    <svg className="vicon" viewBox="0 0 24 24" fill="none" stroke="currentColor" aria-hidden="true">
      <rect x="3" y="3" width="7" height="7" rx="1" />
      <rect x="14" y="3" width="7" height="7" rx="1" />
      <rect x="3" y="14" width="7" height="7" rx="1" />
      <rect x="14" y="14" width="7" height="7" rx="1" />
    </svg>
  )
}

export function AreaPage({
  area,
  list,
  sort: asked,
}: {
  area: AreaId
  list?: ListQuery
  sort?: AreaSort
}) {
  const entry = AREAS.find((a) => a.id === area)!
  const marks = usePersonMarks()
  const whole = areaList(area)
  // Whatever the address says, this page lists its own area.
  const source = list === undefined ? whole : { ...list, areas: [area] }
  const key = listKey(source)
  const state = useList({ source, scope: key, seed: null, onApplied: nothing })
  const sort: Sort = asked ?? 'newest'
  const today = todayIso()
  const wide = useWide()
  const [view, chooseView] = useView(area)
  const [chosen, choose] = useState<string | null>(null)
  const { states, busy, remind, undo, undoLatest, takeFocus } = useRemindMe()
  // Where the last Remind me click was (a row, a card or the pane), so the focus goes back there.
  const [origin, setOrigin] = useState<Where>('row')

  // The rows on screen stay while a changed filter is on its way, so the page does not blink.
  const [kept, setKept] = useState<ListOut | null>(null)
  if (state.view !== null && state.view !== kept) setKept(state.view)
  // A read that failed leaves nothing of the filter before it: the error and the filters stay.
  const out = state.view ?? (state.error === null ? kept : null)

  const rows: RowOut[] = out === null ? [] : sortRows(out.rows, sort)
  const paper = chosen === null ? null : (rows.find((row) => row.document_id === chosen) ?? null)
  const narrowed = key !== listKey(whole)

  // Cmd+Z undoes the latest reminder whose Undo is still showing, as on every list.
  useEffect(() => {
    function onKey(event: KeyboardEvent): void {
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'z') return
      const on = event.target instanceof HTMLElement ? event.target : null
      if (on !== null && (FIELDS.includes(on.tagName) || editable(on))) return
      if (undoLatest()) event.preventDefault()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [undoLatest])

  // The focus goes where the last Remind me click wanted it, once the page has drawn: Undo, back
  // to Remind me, or (when the line closes under the focus) the paper's row.
  useLayoutEffect(() => {
    const wish = takeFocus()
    if (wish === null) return
    const at = document.querySelector(
      `[data-doc="${CSS.escape(wish.doc)}"][data-where="${origin}"]`,
    )
    const target =
      wish.to === 'undo'
        ? at?.querySelector<HTMLElement>('.remind-undo')
        : wish.to === 'remind'
          ? at?.querySelector<HTMLElement>('.remind-link')
          : origin === 'pane'
            ? document.querySelector<HTMLElement>(`[data-row="${CSS.escape(wish.doc)}"] .area-row`)
            : (at?.closest('li')?.querySelector<HTMLElement>('.area-row, .file') ?? null)
    target?.focus()
  })

  // Every filter writes the address. An address with nothing narrowed is the bare path.
  function apply(next: { people?: string[]; when?: When; sort?: Sort }): void {
    const range =
      next.when === undefined ? { from: source.from, to: source.to } : rangeOf(next.when, today)
    const query: ListQuery = { ...source, people: next.people ?? source.people, ...range }
    const order = next.sort ?? sort
    navigate(
      hrefFor({
        name: 'area',
        area,
        ...(listKey(query) !== listKey(whole) && { list: query }),
        ...(order !== 'newest' && { sort: order }),
      }),
    )
  }

  // People are the household's own: Home is not a person, and an id the household does not know
  // (once its people are read) is not counted.
  const known = (id: string): boolean => id !== HOME_ID && (marks.size <= 1 || marks.has(id))
  const people = new Set(rows.flatMap((row) => row.people).filter(known))
  const counts =
    out === null
      ? ''
      : [
          plural(rows.length, 'paper', 'papers'),
          people.size > 0 ? plural(people.size, 'person', 'people') : '',
        ]
          .filter((part) => part !== '')
          .join(' · ')

  // The Remind me of one paper, for the row, the card or the pane it is shown in.
  function remindFor(item: RowOut, where: Where): Remind {
    return {
      show: canRemind(item.date, today) || states.get(item.document_id)?.set != null,
      state: states.get(item.document_id),
      busy: busy.has(item.document_id),
      onRemind: (doc, due) => {
        setOrigin(where)
        void remind(doc, due)
      },
      onUndo: (doc) => {
        setOrigin(where)
        void undo(doc)
      },
    }
  }
  function remindMe(item: RowOut, where: Where) {
    const mine = remindFor(item, where)
    if (!mine.show) return null
    return (
      <div className="item-remind" data-doc={item.document_id} data-where={where}>
        <RemindMe
          doc={item.document_id}
          docType={item.doc_type}
          due={item.date ?? ''}
          state={mine.state}
          busy={mine.busy}
          onRemind={mine.onRemind}
          onUndo={mine.onUndo}
        />
      </div>
    )
  }

  if (state.unreadable) {
    return (
      <div className="area-page home">
        <h1 tabIndex={-1}>{entry.label}</h1>
        <p className="region-error" role="alert">
          This link holds a list the app can't read.
        </p>
        <p>
          <a href={hrefFor({ name: 'search', q: '' })}>Start a new search</a>
        </p>
      </div>
    )
  }

  function renderRow(item: RowOut) {
    const owners = item.people.map((id) => marks.get(id)).filter((mark) => mark !== undefined)
    const open = openRow(item)
    const on = item.document_id === paper?.document_id
    return (
      <li key={item.document_id} className="area-item" data-row={item.document_id}>
        <a
          className="area-row"
          href={open}
          aria-current={on ? 'true' : undefined}
          onClick={(event) => {
            // Beside the pane, the first click chooses the paper and the next one on it opens it
            // (so does Enter again); a modified click still opens a new tab.
            if (wide && isPlainClick(event) && !on) {
              event.preventDefault()
              choose(item.document_id)
            } else go(open)(event)
          }}
          onDoubleClick={() => wide && navigate(open)}
        >
          <span className="thumb" aria-hidden="true">
            <span className="page">
              <Pins people={owners} />
              <i className="h" />
              <i />
              <i className="s" />
            </span>
          </span>
          <span className="row-name">{rowTitle(item)}</span>
          <span className="row-meta">
            <Owners people={owners} />
            <span className="row-date">
              {item.date === null ? (
                'No date'
              ) : (
                <time dateTime={item.date}>{formatDate(item.date)}</time>
              )}
            </span>
            <span className="row-type">{typeLabel(item.doc_type)}</span>
          </span>
        </a>
        {remindMe(item, 'row')}
      </li>
    )
  }

  const body =
    out === null ? null : rows.length === 0 ? (
      narrowed ? (
        <div className="area-none">
          <p className="region-empty">Nothing matches these filters.</p>
          <button
            type="button"
            className="b s"
            onClick={() =>
              navigate(hrefFor({ name: 'area', area, ...(sort !== 'newest' && { sort }) }))
            }
          >
            Clear filters
          </button>
        </div>
      ) : (
        <p className="region-empty">Nothing filed under {entry.label} yet.</p>
      )
    ) : view === 'grid' ? (
      <ul className="grid" aria-label="Documents">
        {rows.map((item) => (
          <RecentCard
            key={item.document_id}
            card={{
              documentId: item.document_id,
              title: rowTitle(item),
              people: item.people,
              when: item.date === null ? 'No date' : formatDate(item.date),
            }}
            owners={item.people.map((id) => marks.get(id)).filter((mark) => mark !== undefined)}
            dim={false}
            extra={remindMe(item, 'card')}
          />
        ))}
      </ul>
    ) : (
      <div className="area-split">
        <ul className="area-rows" aria-label="Documents">
          {rows.map(renderRow)}
        </ul>
        <DetailsPane
          row={paper}
          marks={marks}
          remind={paper === null ? null : remindFor(paper, 'pane')}
        />
      </div>
    )

  return (
    <div className="area-page home">
      <header className="area-head">
        <Tile area={entry} />
        <div className="area-who">
          <h1 tabIndex={-1}>{entry.label}</h1>
          <p className="area-counts">{counts}</p>
        </div>
        {/* oxlint-disable-next-line jsx-a11y/prefer-tag-over-role */}
        <div className="area-views" role="group" aria-label="View">
          <button
            type="button"
            className="vbtn"
            aria-label="List view"
            aria-pressed={view === 'list'}
            onClick={() => chooseView('list')}
          >
            <ListIcon />
          </button>
          <button
            type="button"
            className="vbtn"
            aria-label="Grid view"
            aria-pressed={view === 'grid'}
            onClick={() => chooseView('grid')}
          >
            <GridIcon />
          </button>
        </div>
      </header>
      {(out !== null || state.error !== null) && (
        <Filters
          marks={marks}
          people={source.people}
          when={whenOf(source, today)}
          sort={sort}
          onPeople={(next) => apply({ people: next })}
          onWhen={(next) => apply({ when: next })}
          onSort={(next) => apply({ sort: next })}
        />
      )}
      {state.error !== null && (
        <div className="area-error">
          <p className="region-error" role="alert">
            {state.error}
          </p>
          <button type="button" className="b s" onClick={state.retry}>
            Try again
          </button>
        </div>
      )}
      {out === null && state.error === null && <Region state="loading" what="the list" />}
      {out !== null && (
        <section
          className="area-list"
          aria-label="List"
          aria-busy={state.view === null && state.error === null}
        >
          {body}
        </section>
      )}
    </div>
  )
}
