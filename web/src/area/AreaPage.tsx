// One area's page (/area/<id>): its tile, name and counts, its filters (Who, Kind, When, Sort), the
// papers as a list or as cards, and on a wide screen the details of the paper chosen in the list.
// The address is the state, so a filter can be linked to and Back works: Who, Kind and When are the
// list's own query, Sort is the page's own parameter.
import { useLayoutEffect, useState } from 'react'

import type { ListOut, RowOut } from '../api/types.ts'
import { type AreaId, AREAS } from '../app/areas.ts'
import { navigate } from '../app/location.ts'
import { Region } from '../app/Region.tsx'
import { type AreaSort, hrefFor } from '../app/route.ts'
import { Tile } from '../app/sidebarParts.tsx'
import { todayIso } from '../coming/dates.ts'
import { formatDate } from '../common/format.ts'
import { Owners, Pins } from '../common/Person.tsx'
import { HOME_ID, usePersonMarks } from '../common/personColour.ts'
import { useLate } from '../common/useLate.ts'
import { useUndoShortcut } from '../common/useUndoShortcut.ts'
import { go, isPlainClick } from '../home/go.ts'
import { RecentCard } from '../home/RecentCard.tsx'
import { RemindMe } from '../search/RemindMe.tsx'
import { canRemind } from '../search/canRemind.ts'
import { type ListQuery, areaList, listKey } from '../search/listQuery.ts'
import { openRow } from '../search/openAt.ts'
import { useList } from '../search/useList.ts'
import { useRemindMe } from '../search/useRemindMe.ts'
import { GridIcon, ListIcon } from './ViewIcons.tsx'
import { DetailsPane, type Remind } from './DetailsPane.tsx'
import { Filters } from './Filters.tsx'
import {
  type Sort,
  type When,
  alsoNarrowing,
  kindsOf,
  ofThisArea,
  rangeOf,
  rowTitle,
  sortRows,
  toAsk,
  whenOf,
  withoutOthers,
} from './query.ts'
import { useView } from './useView.ts'
import { useWide } from './useWide.ts'

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`
const nothing = (): void => undefined

type Where = 'row' | 'card' | 'pane'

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
  const source = list === undefined ? whole : ofThisArea(list, area)
  const key = listKey(source)
  const state = useList({ source: toAsk(source), scope: key, seed: null, onApplied: nothing })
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
  const updating = out !== null && state.view === null
  const slow = useLate(updating)

  const rows: RowOut[] = out === null ? [] : sortRows(out.rows, sort)
  const paper = chosen === null ? null : (rows.find((row) => row.document_id === chosen) ?? null)
  const narrowed = key !== listKey(whole)

  // The kinds come from the whole area, so they stay when a filter leaves only some of them. An
  // address that is narrowed when the page opens needs a second read for them.
  const [every, setEvery] = useState<ListOut | null>(null)
  const all = useList({
    source: narrowed && every === null && !state.unreadable ? whole : null,
    scope: 'kinds',
    seed: null,
    onApplied: nothing,
  })
  const wholeView = narrowed ? all.view : state.view
  if (wholeView !== null && wholeView !== every) setEvery(wholeView)
  const held = every === null ? [] : kindsOf(every.rows, area)
  const kinds = held.length > 1 ? held : []

  // Whatever else the address narrows by, which this page has no control for, is said, not hidden.
  // While the kinds are on their way nothing is said about them, so the note does not come and go.
  const unsaid = all.loading ? source.types : kinds
  const also = alsoNarrowing({
    ...source,
    types: source.types.filter((type) => !unsaid.includes(type)),
  })
  const showAll = (): string => {
    const rest = withoutOthers(source, unsaid)
    return hrefFor({
      name: 'area',
      area,
      ...(listKey(rest) !== listKey(whole) && { list: rest }),
      ...(sort !== 'newest' && { sort }),
    })
  }

  useUndoShortcut(undoLatest)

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
  function apply(next: { people?: string[]; types?: string[]; when?: When; sort?: Sort }): void {
    const range =
      next.when === undefined ? { from: source.from, to: source.to } : rangeOf(next.when, today)
    const query: ListQuery = {
      ...source,
      people: next.people ?? source.people,
      types: next.types ?? source.types,
      ...range,
    }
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

  // People are the household's own: Home is not a person, an id the household does not know is not
  // counted, and none are counted before the people are read.
  const read = marks.size > 1 // the people list is read once there is someone besides Home
  const people = new Set(
    rows.flatMap((row) => row.people).filter((id) => marks.has(id) && id !== HOME_ID),
  )
  // The rows and their count are still those of the filter before, so a slow answer is said there.
  const counts = slow
    ? 'Updating the list'
    : out === null
      ? ''
      : [
          plural(rows.length, 'paper', 'papers'),
          read && people.size > 0 ? plural(people.size, 'person', 'people') : '',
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
          kinds={kinds}
          types={source.types}
          when={whenOf(source, today)}
          sort={sort}
          onPeople={(next) => apply({ people: next })}
          onTypes={(next) => apply({ types: next })}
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
      {also !== null && (
        <output className="area-note">
          {also}.{' '}
          <a href={showAll()} onClick={go(showAll())}>
            Show all
          </a>
        </output>
      )}
      {out === null && state.error === null && <Region state="loading" what="the list" />}
      {out !== null && (
        <section className="area-list" aria-label="List" aria-busy={updating}>
          {body}
        </section>
      )}
    </div>
  )
}
