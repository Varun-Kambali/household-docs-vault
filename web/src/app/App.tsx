import { useCallback, useEffect, useRef, useState } from 'react'

import { usePageTitle } from '../common/usePageTitle.ts'
import { AREAS } from './areas.ts'
import { Sidebar } from './Sidebar.tsx'
import { Toolbar } from './Toolbar.tsx'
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
import { useScrolled } from './useScrolled.ts'

function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  return target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)
}

export function App() {
  const route = useRoute()
  const marks = usePersonMarks()
  const [menuOpen, setMenuOpen] = useState(false)
  const [focusTick, setFocusTick] = useState(0)
  const [countsRound, setCountsRound] = useState(0)
  const { count: waiting, refresh: refreshInbox } = useInboxCount()
  // Anything the Inbox changes (a filing, an undo) can change the sidebar's paper counts too.
  const refresh = useCallback(() => {
    refreshInbox()
    setCountsRound((n) => n + 1)
  }, [refreshInbox])
  const { count: due, refresh: refreshDue } = useComingCount()
  const [spot, setSpot] = useState<string | null>(null)
  const main = useRef<HTMLElement>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const menuButton = useRef<HTMLButtonElement>(null)
  const scrolled = useScrolled(scroller)
  const firstRoute = useRef(true)

  // After moving to another screen, the keyboard starts at its title. Search takes the focus itself.
  const screen =
    route.name === 'area'
      ? `area/${route.area}`
      : route.name === 'doc'
        ? `doc/${route.id}`
        : route.name
  useEffect(() => {
    // Every screen starts at its top.
    if (scroller.current !== null) scroller.current.scrollTop = 0
    if (firstRoute.current) {
      firstRoute.current = false
      return
    }
    if (screen !== 'search' && screen !== 'home' && screen !== 'redirect')
      main.current?.querySelector('h1')?.focus()
  }, [screen])

  // Until the command palette, search is its own screen: go there and put the cursor in the box.
  const openSearch = useCallback(() => {
    navigate(hrefFor({ name: 'search', q: '' }))
    setFocusTick((tick) => tick + 1)
    setMenuOpen(false)
  }, [])
  useEffect(() => {
    function onKey(event: KeyboardEvent): void {
      if (event.key === 'Escape') setMenuOpen(false)
      const quick =
        (event.key === '/' && !isTyping(event.target)) ||
        (event.key === 'k' && (event.metaKey || event.ctrlKey))
      if (!quick) return
      event.preventDefault()
      openSearch()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [openSearch])

  // An old address is swapped for its new one, so Back does not return to it.
  const redirectTo = route.name === 'redirect' ? route.to : null
  useEffect(() => {
    if (redirectTo !== null) navigate(redirectTo, { replace: true })
  }, [redirectTo])

  // Closing the sheet (Escape, the scrim) puts the keyboard back on the Menu button. If it is
  // already on the new screen's title, or in the search box, it stays there.
  const wasOpen = useRef(false)
  useEffect(() => {
    if (wasOpen.current && !menuOpen) {
      const at = document.activeElement
      if (at === null || at === document.body || document.getElementById('places')?.contains(at))
        menuButton.current?.focus()
    }
    wasOpen.current = menuOpen
  }, [menuOpen])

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
  // The small title in the toolbar, once the screen's own title has scrolled away.
  const toolbarTitle =
    route.name === 'home'
      ? 'Home'
      : route.name === 'inbox'
        ? 'Inbox'
        : route.name === 'coming'
          ? 'Coming up'
          : route.name === 'area'
            ? (AREAS.find((area) => area.id === route.area)?.label ?? route.area)
            : route.name === 'person'
              ? (marks.get(route.id)?.name ?? 'What we have')
              : route.name === 'search'
                ? 'Search'
                : route.name === 'doc'
                  ? 'Document'
                  : 'Arca'

  return (
    <div className="shell">
      <a className="skip" href="#main">
        Skip to the page
      </a>
      <Sidebar
        route={route}
        open={menuOpen}
        onClose={() => setMenuOpen(false)}
        onSpot={setSpot}
        waiting={waiting}
        due={due}
        countsRound={countsRound}
      />
      {menuOpen && <div className="scrim" aria-hidden="true" onClick={() => setMenuOpen(false)} />}
      <div className="window-main" ref={scroller} inert={menuOpen}>
        <Toolbar
          title={toolbarTitle}
          scrolled={scrolled}
          menuOpen={menuOpen}
          onSearch={openSearch}
          onMenu={() => setMenuOpen((open) => !open)}
          menuRef={menuButton}
        />
        <DueRefresh.Provider value={refreshDue}>
          <main id="main" ref={main} className="main" data-spot={spot ?? undefined}>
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
    </div>
  )
}
