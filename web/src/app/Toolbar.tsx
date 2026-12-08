// The bar above the screen: back and forward through the browser's history, the screen's title
// once its big title has scrolled away, the search box and the light and dark switch. On a phone
// the back and forward buttons go, and the Back control takes the left end (the Menu is a place on
// the bottom bar).
import type { ReactNode, Ref } from 'react'

import { Icon } from './icons.tsx'
import { ThemeSwitch } from './ThemeSwitch.tsx'

export function Toolbar({
  title,
  scrolled,
  onSearch,
  phone = false,
  back,
  searchRef,
}: {
  title: string
  scrolled: boolean
  onSearch: () => void
  // At the phone width the history buttons and the search box go: the bottom bar's Search is the
  // phone's search, and the Back control takes the left end.
  phone?: boolean
  back?: ReactNode
  // So the app can measure the box the palette grows from, and give the focus back to it.
  searchRef?: Ref<HTMLButtonElement>
}) {
  return (
    <header className="toolbar" data-scrolled={scrolled}>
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
      <span className="tool-title" aria-hidden={!scrolled}>
        {title}
      </span>
      {!phone && (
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
          <kbd aria-hidden="true">⌘K</kbd>
        </button>
      )}
      <ThemeSwitch />
    </header>
  )
}
