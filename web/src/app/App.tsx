import { useCallback, useEffect, useRef, useState } from 'react'

import { usePageTitle } from '../common/usePageTitle.ts'
import { useWake } from '../common/useWake.ts'
import { AREAS } from './areas.ts'
import { Palette } from './Palette.tsx'
import { Sidebar } from './Sidebar.tsx'
import { Toolbar } from './Toolbar.tsx'
import { DueRefresh } from './DueRefresh.ts'
import { HOME_ID, usePersonMarks } from '../common/personColour.ts'
import { navigate, useRoute } from './location.ts'
import {
  AreaScreen,
  ComingScreen,
  DevicesScreen,
  DocScreen,
  HomeScreen,
  InboxScreen,
  NotFoundScreen,
  PersonScreen,
  SearchScreen,
} from './screens.tsx'
import { useComingCount } from './useComingCount.ts'
import { useCounts } from './useCounts.ts'
import { useInboxCount } from './useInboxCount.ts'
import { useScrolled } from './useScrolled.ts'
import { MacAway } from './MacAway.tsx'
import { useReach } from './reach.ts'
import { ServeWarning } from './ServeWarning.tsx'
import { SignIn } from './SignIn.tsx'
import { UpdateReady } from './UpdateReady.tsx'
import { useSession } from './useSession.ts'

function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  return target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)
}

// The window, or the sign-in screen when the sign-in gate has refused a request. The address stays
// as it was while the sign-in screen is up, so signing in brings the same screen back.
export function App() {
  const session = useSession()
  if (session.needsSignIn) return <SignIn onSignedIn={() => undefined} />
  return <Shell showDevices={session.kind !== 'unknown'} onTheMac={session.kind === 'mac'} />
}

function Shell({ showDevices, onTheMac }: { showDevices: boolean; onTheMac: boolean }) {
  const route = useRoute()
  const { reach, retry } = useReach()
  const marks = usePersonMarks()
  const [menuOpen, setMenuOpen] = useState(false)
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [origin, setOrigin] = useState<DOMRect | null>(null)
  const [countsRound, setCountsRound] = useState(0)
  const { count: waiting, refresh: refreshInbox } = useInboxCount()
  // Anything the Inbox changes (a filing, an undo) can change the sidebar's paper counts too.
  const refresh = useCallback(() => {
    refreshInbox()
    setCountsRound((n) => n + 1)
  }, [refreshInbox])
  // The worker files papers in the background: a tab that comes back, or runs past midnight, reads
  // the inbox count and the paper counts again. Home and Inbox re-read their own lists on open,
  // so the sidebar re-reads when the route arrives at either (not on start, which has just read).
  useWake(refresh)
  const lastRoute = useRef<string | null>(null)
  useEffect(() => {
    const was = lastRoute.current
    lastRoute.current = route.name
    if (was !== null && was !== route.name && (route.name === 'home' || route.name === 'inbox'))
      refresh()
  }, [route.name, refresh])
  const { count: due, refresh: refreshDue } = useComingCount()
  // Home acts on reminders and checklists: the sidebar's due count and paper counts follow.
  const homeChanged = useCallback(() => {
    refresh()
    refreshDue()
  }, [refresh, refreshDue])
  const counts = useCounts(countsRound)
  const [spot, setSpot] = useState<string | null>(null)
  const main = useRef<HTMLElement>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const menuButton = useRef<HTMLButtonElement>(null)
  const searchBox = useRef<HTMLButtonElement>(null)
  const scrolled = useScrolled(scroller)
  const firstRoute = useRef(true)

  // After moving to another screen, the keyboard starts at its title. Search takes the focus itself.
  const screen =
    route.name === 'area'
      ? `area/${route.area}`
      : route.name === 'doc'
        ? `doc/${route.id}`
        : route.name === 'person'
          ? `person/${route.id}`
          : route.name
  useEffect(() => {
    // An old address is on screen for one render before it is swapped: that is not the first
    // screen, so it leaves the first-load rule to the screen it becomes.
    if (screen === 'redirect') return
    // Every screen starts at its top.
    if (scroller.current !== null) scroller.current.scrollTop = 0
    if (firstRoute.current) {
      firstRoute.current = false
      return
    }
    if (screen !== 'search' && screen !== 'home') main.current?.querySelector('h1')?.focus()
  }, [screen])

  // The palette grows out of the search box; on a phone with the box hidden it opens in place.
  const openPalette = useCallback(() => {
    const box = searchBox.current?.getBoundingClientRect()
    setOrigin(box !== undefined && box.width > 0 ? box : null)
    setPaletteOpen(true)
    setMenuOpen(false)
  }, [])
  const closePalette = useCallback(() => setPaletteOpen(false), [])
  // The box is inside `.window-main`, which stays inert until the palette's close is drawn, so the
  // focus goes back in an effect, not in the click or key that closed it. If the keyboard has
  // already gone to a new screen's title, it stays there.
  const wasPalette = useRef(false)
  useEffect(() => {
    if (wasPalette.current && !paletteOpen) {
      const at = document.activeElement
      if (at === null || at === document.body || document.querySelector('.pal')?.contains(at))
        searchBox.current?.focus()
    }
    wasPalette.current = paletteOpen
  }, [paletteOpen])
  useEffect(() => {
    function onKey(event: KeyboardEvent): void {
      // A dialog that is open (a checklist, the unlock sheet) owns the keyboard.
      const covered = document.querySelector('dialog[open]') !== null
      if (event.key === 'Escape' && menuOpen && !paletteOpen) {
        // Taken in the capture phase, so Home's face filter keeps its pick.
        event.preventDefault()
        setMenuOpen(false)
      }
      if (event.key === 'k' && (event.metaKey || event.ctrlKey)) {
        if (covered) return
        event.preventDefault()
        if (paletteOpen) closePalette()
        else openPalette()
      } else if (event.key === '/' && !isTyping(event.target) && !paletteOpen && !covered) {
        event.preventDefault()
        openPalette()
      }
    }
    document.addEventListener('keydown', onKey, true)
    return () => document.removeEventListener('keydown', onKey, true)
  }, [paletteOpen, menuOpen, openPalette, closePalette])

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
            : route.name === 'devices'
              ? 'Signed-in devices'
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
              ? route.id === HOME_ID
                ? 'Home papers'
                : (marks.get(route.id)?.name ?? 'Papers')
              : route.name === 'search'
                ? 'Search'
                : route.name === 'doc'
                  ? 'Document'
                  : route.name === 'devices'
                    ? 'Signed-in devices'
                    : 'Arca'

  return (
    <div className="shell">
      <a className="skip" href="#main" inert={paletteOpen}>
        Skip to the page
      </a>
      <Sidebar
        route={route}
        marks={marks}
        open={menuOpen}
        onClose={() => setMenuOpen(false)}
        onSpot={setSpot}
        waiting={waiting}
        due={due}
        countsRound={countsRound}
        counts={counts}
        inert={paletteOpen}
        showDevices={showDevices}
      />
      {menuOpen && <div className="scrim" aria-hidden="true" onClick={() => setMenuOpen(false)} />}
      <div className="window-main" ref={scroller} inert={menuOpen || paletteOpen}>
        <Toolbar
          title={toolbarTitle}
          scrolled={scrolled}
          menuOpen={menuOpen}
          onSearch={openPalette}
          searchRef={searchBox}
          onMenu={() => setMenuOpen((open) => !open)}
          menuRef={menuButton}
        />
        <DueRefresh.Provider value={refreshDue}>
          <main id="main" ref={main} className="main">
            {/* Papers held on the phone are counted here once Task 73 holds them. */}
            <MacAway reach={reach} heldCount={0} retry={retry} />
            <UpdateReady />
            <ServeWarning active={onTheMac} />
            {route.name === 'search' && <SearchScreen q={route.q} list={route.list} />}
            {route.name === 'inbox' && <InboxScreen onChanged={refresh} />}
            {route.name === 'coming' && <ComingScreen onChanged={homeChanged} />}
            {route.name === 'home' && <HomeScreen spot={spot} onChanged={homeChanged} />}
            {route.name === 'person' && <PersonScreen id={route.id} onChanged={homeChanged} />}
            {route.name === 'area' && (
              <AreaScreen area={route.area} list={route.list} sort={route.sort} />
            )}
            {route.name === 'doc' && (
              <DocScreen id={route.id} page={route.page} lines={route.lines} field={route.field} />
            )}
            {route.name === 'devices' && <DevicesScreen />}
            {route.name === 'notfound' && <NotFoundScreen />}
          </main>
        </DueRefresh.Provider>
      </div>
      <Palette open={paletteOpen} onClose={closePalette} origin={origin} counts={counts} />
    </div>
  )
}
