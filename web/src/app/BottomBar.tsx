// The bar docked to the bottom of a phone: the five places the phone is for. Home, Search, Add and
// Coming up are links; Menu opens the sheet that holds everything else. The place the person is on
// sits in a soft box with its word in weight 600, and carries aria-current, so the colour is not
// the only sign. The bar hides while the on-screen keyboard is up.
import { go } from '../home/go.ts'
import { Icon, type IconName } from './icons.tsx'
import { type Route, hrefFor } from './route.ts'
import { useKeyboard } from './useKeyboard.ts'

type Place = { label: string; icon: IconName; route: Route; names: Route['name'][] }

const PLACES: Place[] = [
  { label: 'Home', icon: 'home', route: { name: 'home' }, names: ['home'] },
  { label: 'Search', icon: 'q', route: { name: 'search', q: '' }, names: ['search'] },
  { label: 'Add', icon: 'plus', route: { name: 'add' }, names: ['add'] },
  { label: 'Coming up', icon: 'cal', route: { name: 'coming' }, names: ['coming'] },
]

function waiting(count: number): string {
  return count === 1 ? '1 paper waiting' : `${count} papers waiting`
}

export function BottomBar({
  route,
  held = 0,
  menuOpen,
  onMenu,
  inert = false,
}: {
  route: Route
  // Papers this phone is holding until the Mac is back: a count on Add, not a row of its own.
  held?: number
  menuOpen: boolean
  onMenu: () => void
  // Out of reach while the palette is open over the page.
  inert?: boolean
}) {
  const { open: keyboardUp } = useKeyboard()
  if (keyboardUp) return null
  return (
    <nav className="bottom-bar" aria-label="Main" inert={inert}>
      {PLACES.map((place) => {
        const current = place.names.includes(route.name)
        const count = place.label === 'Add' && held > 0 ? held : 0
        const href = hrefFor(place.route)
        return (
          <a
            key={place.label}
            className="bar-place"
            href={href}
            data-current={current}
            aria-current={current ? 'page' : undefined}
            aria-label={count > 0 ? `${place.label}, ${waiting(count)}` : undefined}
            onClick={go(href)}
          >
            <span className="bar-icon">
              <Icon name={place.icon} />
              {count > 0 && (
                <span className="bar-count" aria-hidden="true">
                  {count}
                </span>
              )}
            </span>
            <span className="bar-word">{place.label}</span>
          </a>
        )
      })}
      <button
        type="button"
        className="bar-place"
        data-current={menuOpen}
        aria-haspopup="dialog"
        aria-expanded={menuOpen}
        onClick={(event) => {
          // Safari does not focus a button it presses; the sheet gives the focus back to this one.
          event.currentTarget.focus()
          onMenu()
        }}
      >
        <span className="bar-icon">
          <Icon name="menu" />
        </span>
        <span className="bar-word">Menu</span>
      </button>
    </nav>
  )
}
