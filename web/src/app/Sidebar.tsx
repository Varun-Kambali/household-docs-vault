// The window's source list, in the manner of Finder: the places (Home, Inbox, Coming up), the
// people with the areas each one has papers in, and the twelve areas. Every row is a real link.
// One highlight glides between rows (useGlide), the selected row has its own background, and
// pointing at or focusing a person reports them through onSpot, so the screen can fade the papers
// that are not theirs. On a phone the sidebar is a sheet that the toolbar's menu button opens.
import {
  type CSSProperties,
  type MouseEvent,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from 'react'

import { Face } from '../common/Person.tsx'
import { type PersonMark, usePersonMarks } from '../common/personColour.ts'
import { areaList } from '../search/listQuery.ts'
import { AREAS, type AreaId } from './areas.ts'
import { Icon, type IconName } from './icons.tsx'
import { navigate } from './location.ts'
import { Mark } from './Mark.tsx'
import { type Route, hrefFor } from './route.ts'
import { type Counts, useCounts } from './useCounts.ts'
import { useGlide } from './useGlide.ts'

const papers = (n: number) => `${n} ${n === 1 ? 'paper' : 'papers'}`

// A link that moves inside the page. A click with a modifier, or a middle click, is left to the
// browser, so "open in a new tab" still works.
function Row({
  href,
  current,
  onGo,
  label,
  className = 'it',
  style,
  children,
}: {
  href: string
  current: boolean
  onGo: () => void
  // The name a screen reader hears when the visible words carry a bare number: it starts with
  // them (label in name) and adds what the number counts.
  label?: string
  className?: string
  style?: CSSProperties
  children: ReactNode
}) {
  function go(event: MouseEvent<HTMLAnchorElement>): void {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
      return
    event.preventDefault()
    navigate(href)
    onGo()
  }
  return (
    <a
      className={className}
      data-glide=""
      data-current={current}
      href={href}
      aria-current={current ? 'page' : undefined}
      aria-label={label}
      style={style}
      onClick={go}
    >
      {children}
    </a>
  )
}

function Lead({ children }: { children: ReactNode }) {
  return <span className="lead">{children}</span>
}

export function Tile({ area }: { area: (typeof AREAS)[number] }) {
  const style = {
    '--tile': `var(--color-area-${area.id})`,
    '--tile-ink': `var(--color-area-${area.id}-ink)`,
  } as CSSProperties
  return (
    <span className="tile" style={style}>
      <Icon name={area.icon} />
    </span>
  )
}

function Count({ n, hot = false }: { n: number | null; hot?: boolean }) {
  return <span className={hot ? 'n hot' : 'n'}>{n !== null && n > 0 ? n : ''}</span>
}

// "<surname> family · <n> papers" when every person's full name ends in the same word; the API
// holds no household name, so this is as much as the names say.
function householdLine(marks: ReadonlyMap<string, PersonMark>, total: number | null): string {
  if (total === null) return ''
  const words = [...marks.values()]
    .filter((mark) => mark.slot !== null)
    .map((mark) => mark.name.trim().split(/\s+/))
  const last = words[0]?.at(-1)
  const shared =
    last !== undefined &&
    words.every((w) => w.length > 1 && w.at(-1)!.toLowerCase() === last.toLowerCase())
  return shared ? `${last} family · ${papers(total)}` : papers(total)
}

export function Sidebar({
  route,
  open,
  onClose,
  onSpot,
  waiting,
  due,
  countsRound,
  counts: given,
  inert = false,
}: {
  route: Route
  // The sheet on a phone; on a wide screen the sidebar is always there.
  open: boolean
  onClose: () => void
  onSpot: (personId: string | null) => void
  waiting: number | null
  due: number | null
  // Goes up when a filing may have changed the counts.
  countsRound: number
  // The app's own read of the counts, when it has one (the palette uses it too). Without it the
  // sidebar reads them itself.
  counts?: Counts | null
  // Out of reach of the keyboard and the pointer while the palette is open over it.
  inert?: boolean
}) {
  const marks = usePersonMarks()
  const own = useCounts(countsRound, given === undefined)
  const counts = given === undefined ? own : given
  const nav = useRef<HTMLElement>(null)
  // Opening the sheet puts the keyboard on its first link.
  useEffect(() => {
    if (open) nav.current?.querySelector('a')?.focus()
  }, [open])
  const { listRef, glideRef } = useGlide()
  const [unfolded, setUnfolded] = useState<ReadonlySet<string>>(new Set())
  const [foldOpen, setFoldOpen] = useState(false)

  const people = [...marks.values()].filter((mark) => mark.slot !== null)
  const home = marks.get('home')!
  const homeCount = counts?.byPerson.get('home') ?? 0
  const filled = AREAS.filter((area) => counts === null || (counts.byArea.get(area.id) ?? 0) > 0)
  const empty = counts === null ? [] : AREAS.filter((area) => !filled.includes(area))
  const onEmptyArea = route.name === 'area' && empty.some((area) => area.id === route.area)
  const foldShown = foldOpen || onEmptyArea

  const areaCurrent = (id: AreaId) =>
    route.name === 'area' && route.area === id && (route.list?.people.length ?? 0) === 0

  function toggle(id: string): void {
    setUnfolded((was) => {
      const next = new Set(was)
      if (!next.delete(id)) next.add(id)
      return next
    })
  }

  function areaRow(area: (typeof AREAS)[number], withCount: boolean) {
    const n = withCount ? (counts?.byArea.get(area.id) ?? 0) : null
    return (
      <li key={area.id}>
        <Row
          href={hrefFor({ name: 'area', area: area.id })}
          current={areaCurrent(area.id)}
          onGo={onClose}
          label={n === null ? undefined : `${area.label} ${papers(n)}`}
        >
          <Lead>
            <Tile area={area} />
          </Lead>
          <span className="label">{area.label}</span>
          <span className="gap" />
          <Count n={n} />
        </Row>
      </li>
    )
  }

  return (
    <nav
      id="places"
      className="sidebar"
      ref={nav}
      aria-label="Vault"
      data-open={open}
      inert={inert}
    >
      <div className="brand">
        <Mark size={28} animate />
        <div>
          <span className="wordmark">Arca</span>
          <span className="household">{householdLine(marks, counts?.total ?? null)}</span>
        </div>
      </div>
      <div className="side-list" ref={listRef}>
        <div className="glide" ref={glideRef} aria-hidden="true" />
        <ul>
          {(
            [
              ['Home', 'home', { name: 'home' }, route.name === 'home', null, undefined],
              [
                'Inbox',
                'inbox',
                { name: 'inbox' },
                route.name === 'inbox',
                waiting,
                waiting !== null && waiting > 0 ? `Inbox ${waiting} waiting` : undefined,
              ],
              [
                'Coming up',
                'cal',
                { name: 'coming' },
                route.name === 'coming',
                due,
                due !== null && due > 0 ? `Coming up ${due} due now` : undefined,
              ],
            ] satisfies [string, IconName, Route, boolean, number | null, string | undefined][]
          ).map(([label, icon, to, current, n, name]) => (
            <li key={label}>
              <Row href={hrefFor(to)} current={current} onGo={onClose} label={name}>
                <Lead>
                  <Icon name={icon} />
                </Lead>
                <span className="label">{label}</span>
                <span className="gap" />
                <Count n={n} hot={label === 'Inbox'} />
              </Row>
            </li>
          ))}
        </ul>

        <div className="sec" id="side-people">
          People
        </div>
        <ul aria-labelledby="side-people">
          {people.map((person) => {
            const n = counts?.byPerson.get(person.id) ?? null
            const areas = counts?.areasOf.get(person.id) ?? []
            const unfoldedNow = unfolded.has(person.id)
            const current = route.name === 'person' && route.id === person.id
            return (
              // The handlers sit on the item so pointing at the chevron or the unfolded areas keeps
              // the spot; the controls inside are what take the keyboard, and report the same.
              // oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
              <li
                key={person.id}
                onPointerEnter={() => onSpot(person.id)}
                onPointerLeave={() => onSpot(null)}
                onFocus={() => onSpot(person.id)}
                onBlur={(event) => {
                  if (!event.currentTarget.contains(event.relatedTarget)) onSpot(null)
                }}
              >
                <div className="person-row">
                  <Row
                    href={hrefFor({ name: 'person', id: person.id })}
                    current={current}
                    onGo={onClose}
                    label={n === null ? person.short : `${person.short} ${papers(n)}`}
                  >
                    <Lead>
                      <Face person={person} size="list" />
                    </Lead>
                    <span className="label">{person.short}</span>
                    <span className="gap" />
                    <Count n={n === null ? null : n} />
                  </Row>
                  {areas.length > 0 && (
                    <button
                      type="button"
                      className="chev"
                      aria-label={`${person.short}'s areas`}
                      aria-expanded={unfoldedNow}
                      aria-controls={`branch-${person.id}`}
                      onClick={() => toggle(person.id)}
                    >
                      <Icon name="chev" />
                    </button>
                  )}
                </div>
                {unfoldedNow && (
                  <ul className="branch" id={`branch-${person.id}`}>
                    {areas.map((id, i) => {
                      const area = AREAS.find((a) => a.id === id)!
                      return (
                        <li key={id}>
                          <Row
                            className="it sub"
                            href={hrefFor({
                              name: 'area',
                              area: id,
                              list: { ...areaList(id), people: [person.id] },
                            })}
                            current={
                              route.name === 'area' &&
                              route.area === id &&
                              route.list?.people.length === 1 &&
                              route.list.people[0] === person.id
                            }
                            onGo={onClose}
                            style={{ '--i': i } as CSSProperties}
                          >
                            <Tile area={area} />
                            <span className="label">{area.label}</span>
                            <span className="go">
                              <Icon name="arrow" />
                            </span>
                          </Row>
                        </li>
                      )
                    })}
                  </ul>
                )}
              </li>
            )
          })}
          {homeCount > 0 && (
            <li onPointerEnter={() => onSpot('home')} onPointerLeave={() => onSpot(null)}>
              <Row
                href={hrefFor({ name: 'person', id: 'home' })}
                current={route.name === 'person' && route.id === 'home'}
                onGo={onClose}
                label={`Home papers ${papers(homeCount)}`}
              >
                <Lead>
                  <Face person={home} size="list" />
                </Lead>
                <span className="label">Home papers</span>
                <span className="gap" />
                <Count n={homeCount} />
              </Row>
            </li>
          )}
        </ul>

        <div className="sec" id="side-areas">
          Areas
        </div>
        <ul aria-labelledby="side-areas">
          {filled.map((area) => areaRow(area, counts !== null))}
          {empty.length > 0 && (
            <li>
              <button
                type="button"
                className="it fold"
                data-glide=""
                aria-expanded={foldShown}
                aria-controls="empty-areas"
                onClick={() => setFoldOpen((was) => !was)}
              >
                <Lead>
                  <Icon name="more" />
                </Lead>
                <span className="label">
                  {empty.length} empty {empty.length === 1 ? 'area' : 'areas'}
                </span>
              </button>
            </li>
          )}
        </ul>
        {foldShown && empty.length > 0 && (
          <ul id="empty-areas">{empty.map((area) => areaRow(area, false))}</ul>
        )}
      </div>
    </nav>
  )
}
