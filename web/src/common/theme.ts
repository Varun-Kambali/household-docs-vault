import { useCallback, useEffect, useState } from 'react'

export type Theme = 'light' | 'dark'

const KEY = 'arca.theme'

function stored(): Theme | null {
  try {
    const value = window.localStorage.getItem(KEY)
    return value === 'light' || value === 'dark' ? value : null
  } catch {
    return null // storage can be blocked; the system setting then decides
  }
}

function system(): Theme {
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
}

// Called once at start, before the first render: a stored choice is on the page from the first
// paint, so a dark choice does not flash light while the app loads. With no choice stored, the
// system setting decides (the stylesheet's own media query), as before.
export function applyStoredTheme(): void {
  const choice = stored()
  if (choice !== null) document.documentElement.dataset.theme = choice
}

// The theme of this browser: a choice made with the switch, else what the system says. The choice
// is a preference of this Mac, so it lives in the browser and not in the vault.
export function useTheme(): { theme: Theme; toggle: () => void } {
  const [theme, setTheme] = useState<Theme>(() => stored() ?? system())

  useEffect(() => {
    document.documentElement.dataset.theme = theme
  }, [theme])

  const toggle = useCallback(() => {
    setTheme((current) => {
      const next: Theme = current === 'dark' ? 'light' : 'dark'
      try {
        window.localStorage.setItem(KEY, next)
      } catch {
        // not remembered, still switched
      }
      return next
    })
  }, [])

  return { theme, toggle }
}
