import { useEffect, useRef, useState, type MouseEvent } from 'react'

import { usePageTitle } from '../common/usePageTitle.ts'
import { AREAS } from './areas.ts'
import { Mark } from './Mark.tsx'
import { ThemeSwitch } from './ThemeSwitch.tsx'
import { DueRefresh } from './DueRefresh.ts'
import { usePersonMarks } from '../common/personColour.ts'
import { navigate, useRoute } from './location.ts'
import { hrefFor } from './route.ts'
import {
  AreaScreen,
  ComingScreen,
  DocScreen,
  HomeScreen,
  InboxScreen,
  NotFoundScreen,
  PersonScreen,
  SearchScreen,
} from './screens.tsx'
import { useComingCount } from './useComingCount.ts'
import { useInboxCount } from './useInboxCount.ts'

function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  return target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)
}

// A link that moves inside the page. A click with a modifier, or a middle click, is left to the
// browser, so "open in a new tab" still works.
function Link({
  href,
  current,
  children,
  onGo,
  label,
}: {
  href: string
  current: boolean
  children: React.ReactNode
  onGo: () => void
  // The name a screen reader hears when the visible words carry a bare number: it starts with
  // them (label in name) and adds what the number counts.
  label?: string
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
      className="nav-link"
      href={href}
      aria-current={current ? 'page' : undefined}
      aria-label={label}
      onClick={go}
    >
      {children}
    </a>
  )
}

export function App() {
  const route = useRoute()
  const marks = usePersonMarks()
  const [menuOpen, setMenuOpen] = useState(false)
  const [focusTick, setFocusTick] = useState(0)
  const { count: waiting, refresh } = useInboxCount()
  const { count: due, refresh: refreshDue } = useComingCount()
  const main = useRef<HTMLElement>(null)
  const firstRoute = useRef(true)

  // After moving to another screen, the keyboard starts at its title. Search takes the focus itself.
  const screen =
    route.name === 'area'
      ? `area/${route.area}`
      : route.name === 'doc'
        ? `doc/${route.id}`
        : route.name
  useEffect(() => {
    if (firstRoute.current) {
      firstRoute.current = false
      return
    }
    if (screen !== 'search' && screen !== 'home' && screen !== 'redirect')
      main.current?.querySelector('h1')?.focus()
  }, [screen])

  useEffect(() => {
    function onKey(event: KeyboardEvent): void {
      if (event.key === 'Escape') setMenuOpen(false)
      const quick =
        (event.key === '/' && !isTyping(event.target)) ||
        (event.key === 'k' && (event.metaKey || event.ctrlKey))
      if (!quick) return
      event.preventDefault()
      navigate(hrefFor({ name: 'search', q: '' }))
      setFocusTick((tick) => tick + 1)
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])

  // An old address is swapped for its new one, so Back does not return to it.
  const redirectTo = route.name === 'redirect' ? route.to : null
  useEffect(() => {
    if (redirectTo !== null) navigate(redirectTo, { replace: true })
  }, [redirectTo])

  // Search and the viewer name themselves (a prompt, a kind of document); the rest are named here.
  usePageTitle(
    route.name === 'home'
      ? 'Home'
      : route.name === 'inbox'
        ? waiting !== null && waiting > 0
          ? `Inbox (${waiting})`
          : 'Inbox'
        : route.name === 'coming'
          ? due !== null && due > 0
            ? `Coming up (${due})`
            : 'Coming up'
          : route.name === 'area'
            ? (AREAS.find((area) => area.id === route.area)?.label ?? route.area)
            : route.name === 'notfound'
              ? 'Page not found'
              : null,
  )
  const close = () => setMenuOpen(false)
  // The first person in household order (marks start with the people; home has no colour slot).
  // Until they are read the link goes to Home.
  const firstPerson = [...marks.values()].find((mark) => mark.slot !== null)
  const whatHref =
    firstPerson !== undefined
      ? hrefFor({ name: 'person', id: firstPerson.id })
      : hrefFor({ name: 'home' })
  const inbox = waiting !== null && waiting > 0 ? `Inbox ${waiting}` : 'Inbox'
  const coming = due !== null && due > 0 ? `Coming up ${due}` : 'Coming up'

  return (
    <div className="shell">
      <a className="skip" href="#main">
        Skip to the page
      </a>
      <header className="topbar">
        <button
          type="button"
          className="button menu-button"
          aria-expanded={menuOpen}
          aria-controls="places"
          onClick={() => setMenuOpen((open) => !open)}
        >
          Menu
        </button>
        <span className="brand brand-line">
          <Mark size={24} animate={false} />
          <span className="wordmark">Arca</span>
        </span>
        <ThemeSwitch />
      </header>
      <nav id="places" className="sidebar" aria-label="Vault" data-open={menuOpen}>
        <div className="brand-line side-brand">
          <Mark size={28} animate />
          <span className="wordmark">Arca</span>
        </div>
        <ul className="nav-list">
          <li>
            <Link
              href={hrefFor({ name: 'search', q: '' })}
              current={route.name === 'search'}
              onGo={close}
            >
              Search
            </Link>
          </li>
          <li>
            <Link
              href="/inbox"
              current={route.name === 'inbox'}
              onGo={close}
              label={waiting !== null && waiting > 0 ? `Inbox ${waiting} waiting` : undefined}
            >
              {inbox}
            </Link>
          </li>
          <li>
            <Link
              href="/coming-up"
              current={route.name === 'coming'}
              onGo={close}
              label={due !== null && due > 0 ? `Coming up ${due} due now` : undefined}
            >
              {coming}
            </Link>
          </li>
          <li>
            <Link href={whatHref} current={route.name === 'person'} onGo={close}>
              What we have
            </Link>
          </li>
        </ul>
        <ul className="nav-list nav-areas">
          {AREAS.map((area) => (
            <li key={area.id}>
              <Link
                href={`/area/${area.id}`}
                current={route.name === 'area' && route.area === area.id}
                onGo={close}
              >
                {area.label}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      <DueRefresh.Provider value={refreshDue}>
        <main id="main" ref={main} className="main">
          {route.name === 'search' && (
            <SearchScreen q={route.q} list={route.list} focusTick={focusTick} />
          )}
          {route.name === 'inbox' && <InboxScreen onChanged={refresh} />}
          {route.name === 'coming' && <ComingScreen onChanged={refreshDue} />}
          {route.name === 'home' && <HomeScreen focusTick={focusTick} />}
          {route.name === 'person' && <PersonScreen id={route.id} />}
          {route.name === 'area' && <AreaScreen area={route.area} list={route.list} />}
          {route.name === 'doc' && (
            <DocScreen id={route.id} page={route.page} lines={route.lines} field={route.field} />
          )}
          {route.name === 'notfound' && <NotFoundScreen />}
        </main>
      </DueRefresh.Provider>
    </div>
  )
}
