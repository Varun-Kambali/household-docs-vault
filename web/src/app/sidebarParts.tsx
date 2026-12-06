// The small parts every sidebar row is built from: the link that moves inside the page, the lead
// (face, tile or icon), the tile and the count.
import type { CSSProperties, MouseEvent, ReactNode } from 'react'

import { isPlainClick } from '../home/go.ts'
import { AREAS } from './areas.ts'
import { Icon } from './icons.tsx'
import { navigate } from './location.ts'
import { type MorphKind, morphNavigate } from './morph.ts'

// A link that moves inside the page. A click with a modifier, or a middle click, is left to the
// browser, so "open in a new tab" still works.
export function Row({
  href,
  current,
  onGo,
  label,
  className = 'it',
  style,
  morph,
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
  // When set, the click grows this row's face into the page it opens (see morph.ts).
  morph?: MorphKind
  children: ReactNode
}) {
  function go(event: MouseEvent<HTMLAnchorElement>): void {
    if (!isPlainClick(event)) return
    event.preventDefault()
    if (morph === undefined) {
      navigate(href)
      onGo()
    } else morphNavigate(href, morph, event.currentTarget, onGo)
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

export function Lead({ children }: { children: ReactNode }) {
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

export function Count({ n, hot = false }: { n: number | null; hot?: boolean }) {
  return <span className={hot ? 'n hot' : 'n'}>{n !== null && n > 0 ? n : ''}</span>
}
