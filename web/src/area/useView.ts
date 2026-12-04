// How an area is shown, as a list or as a grid of cards. The choice is kept for each area in this
// browser (so, on this Mac), and a stored value that is neither is ignored.
import { useCallback, useState } from 'react'

import type { AreaId } from '../app/areas.ts'

export type View = 'list' | 'grid'

const key = (area: AreaId): string => `arca.view.${area}`

function read(area: AreaId): View {
  try {
    return window.localStorage.getItem(key(area)) === 'grid' ? 'grid' : 'list'
  } catch {
    return 'list'
  }
}

export function useView(area: AreaId): [View, (view: View) => void] {
  const [view, setView] = useState<View>(() => read(area))
  const choose = useCallback(
    (next: View) => {
      setView(next)
      try {
        window.localStorage.setItem(key(area), next)
      } catch {
        // Storage can be off; the choice then lasts until the page is left.
      }
    },
    [area],
  )
  return [view, choose]
}
