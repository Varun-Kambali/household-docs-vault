// The bar above the screen: back and forward through the browser's history, the screen's title
// once its big title has scrolled away, the search box and the light and dark switch. On a phone
// the back and forward buttons go, and the Back control takes the left end (the Menu is a place on
// the bottom bar).
import { type ReactNode, type Ref } from 'react'

import { modKey } from '../common/platform.ts'
import { go } from '../home/go.ts'
import { Icon } from './icons.tsx'
import { type Route, hrefFor } from './route.ts'
import { ThemeSwitch } from './ThemeSwitch.tsx'

export function Toolbar({
  title,
  scrolled,
  onSearch,
  phone = false,
  back,
  route,
  searchRef,
}: {
  title: string
  scrolled: boolean
  onSearch: () => void
  // At the phone width the history buttons and the search box go: the bottom bar's Search is the
  // phone's search, and the Back control takes the left end.
  phone?: boolean
  back?: ReactNode
  route?: Route
  // So the app can measure the box the palette grows from, and give the focus back to it.
  searchRef?: Ref<HTMLButtonElement>
}) {
  const addHref = hrefFor({ name: 'add' })
  return (
    <header className="toolbar" data-scrolled={phone ? undefined : scrolled}>
      {back}
      {!phone && (
        <div className="tool-history">
          <button
            type="button"
            className="tool-button"
            aria-label="Back"
            onClick={() => window.history.back()}
          >
            <Icon name="left" />
          </button>
          <button
            type="button"
            className="tool-button"
            aria-label="Forward"
            onClick={() => window.history.forward()}
          >
            <Icon name="right" />
          </button>
        </div>
      )}
      {!phone && (
        <span className="tool-title" aria-hidden={!scrolled}>
          {title}
        </span>
      )}
      {!phone && (
        <>
          <button
            ref={searchRef}
            type="button"
            className="tool-search"
            aria-haspopup="dialog"
            aria-keyshortcuts="Meta+K Control+K"
            onClick={onSearch}
          >
            <Icon name="q" />
            <span className="tool-search-label">Search</span>
            <kbd className="kbd-hint" aria-hidden="true">
              {modKey() === '⌘' ? '⌘K' : 'Ctrl K'}
            </kbd>
          </button>
          <a
            href={addHref}
            className="tool-button tool-add"
            aria-current={route?.name === 'add' ? 'page' : undefined}
            onClick={go(addHref)}
          >
            <Icon name="plus" />
            <span>Add</span>
          </a>
        </>
      )}
      <ThemeSwitch />
    </header>
  )
}
