// One recently filed paper: a small page with a pin per owner, its name, and a named dot per
// owner beside when it was filed. The whole card opens the paper.
import type { ReactNode } from 'react'

import { hrefFor } from '../app/route.ts'
import { Owners, Pins } from '../common/Person.tsx'
import type { PersonMark } from '../common/personColour.ts'
import { go } from './go.ts'
import type { RecentData } from './useRecent.ts'

export function RecentCard({
  card,
  owners,
  dim,
  extra,
  joined = false,
}: {
  card: RecentData
  owners: PersonMark[]
  dim: boolean
  extra?: ReactNode // below the card, outside its link (a Details disclosure)
  joined?: boolean // a " · " between the owners and the line, for a line of several parts
}) {
  const href = hrefFor({ name: 'doc', id: card.documentId, page: 0, lines: null })
  const names = owners.map((o) => o.short).join(', ')
  return (
    <li className="file-item" data-dim={dim || undefined}>
      <a
        className="file"
        href={href}
        aria-label={[card.title, names, card.when].filter((part) => part !== '').join(', ')}
        onClick={go(href)}
      >
        <span className="thumb" aria-hidden="true">
          <span className="page">
            <Pins people={owners} />
            <i className="h" />
            <i />
            <i className="s" />
            <i />
            <i />
            <i className="s" />
          </span>
        </span>
        <span className="m2">
          <span className="nm">{card.title}</span>
          <span className="sub">
            <Owners people={owners} />
            <span>{joined ? `· ${card.when}` : card.when}</span>
          </span>
        </span>
      </a>
      {extra}
    </li>
  )
}
