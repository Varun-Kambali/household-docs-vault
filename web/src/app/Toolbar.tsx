// The bar above the screen: back and forward through the browser's history, the screen's title
// once its big title has scrolled away, the search box and the light and dark switch. On a phone
// it also holds the button that opens the sidebar sheet, and the back and forward buttons go.
import type { Ref } from 'react'

import { Icon } from './icons.tsx'
import { ThemeSwitch } from './ThemeSwitch.tsx'

export function Toolbar({
  title,
  scrolled,
  menuOpen,
  onSearch,
  onMenu,
  menuRef,
  searchRef,
}: {
  title: string
  scrolled: boolean
  menuOpen: boolean
  onSearch: () => void
  onMenu: () => void
  // So the app can put the keyboard back on the button when the sheet closes.
  menuRef?: Ref<HTMLButtonElement>
  // So the app can measure the box the palette grows from, and give the focus back to it.
  searchRef?: Ref<HTMLButtonElement>
}) {
  return (
    <header className="toolbar" data-scrolled={scrolled}>
      <button
        ref={menuRef}
        type="button"
        className="tool-button tool-menu"
        aria-label="Menu"
        aria-expanded={menuOpen}
        aria-controls="places"
        onClick={onMenu}
      >
        <Icon name="menu" />
      </button>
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
      <span className="tool-title" aria-hidden={!scrolled}>
        {title}
      </span>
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
      <ThemeSwitch />
    </header>
  )
}
