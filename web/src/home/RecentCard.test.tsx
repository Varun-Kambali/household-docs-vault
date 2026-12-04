import { render } from '@testing-library/react'
import { expect, test } from 'vitest'

import type { PersonMark } from '../common/personColour.ts'
import { RecentCard } from './RecentCard.tsx'

const OWNERS: PersonMark[] = [
  { id: 'p3', name: 'Kiran Rao', short: 'Kiran', initial: 'K', slot: 3 },
  { id: 'p4', name: 'Suresh Rao', short: 'Suresh', initial: 'S', slot: 4 },
]

// The card's sub line is a column of two lines: the owners together, then the date. Each owner is
// its own element, so they have to share one wrapper or each would take a line of its own.
test('every owner sits in one wrapper, so the line is two lines for any number of owners', () => {
  const card = {
    documentId: 'd1',
    title: 'Joint policy',
    people: ['p3', 'p4'],
    when: 'filed today',
  }
  const { container } = render(
    <ul>
      <RecentCard card={card} owners={OWNERS} dim={false} />
    </ul>,
  )
  const sub = container.querySelector('.sub')!
  expect(sub.children).toHaveLength(2)
  expect(sub.children[0]!.querySelectorAll('.own')).toHaveLength(2)
  expect(sub.children[1]!.textContent).toBe('filed today')
})
