import { render, screen, within } from '@testing-library/react'
import { expect, test, vi } from 'vitest'

import { marksOf } from '../common/personColour.ts'
import { PinnedSection } from './PinnedSection.tsx'
import type { Pin } from './usePins.ts'

const marks = marksOf([{ id: 'p1', name: 'Ravi Kumar Rao' }])

function mount(pins: Pin[]) {
  return render(
    <nav aria-label="Vault">
      <PinnedSection
        pins={pins}
        marks={marks}
        counts={null}
        route={{ name: 'home' }}
        areaCurrent={() => false}
        control={{ isPinned: () => true, toggle: vi.fn<() => void>() }}
        onSpot={() => undefined}
        onGo={() => undefined}
      />
    </nav>,
  )
}

test('a pin the caller did not filter, of a person or an area that is not known, is skipped', () => {
  mount([
    { kind: 'person', id: 'gone' },
    { kind: 'area', id: 'not-an-area' },
    { kind: 'person', id: 'p1' },
  ])
  const list = screen.getByRole('list')
  expect(within(list).getAllByRole('listitem')).toHaveLength(1)
  expect(within(list).getByRole('link')).toHaveTextContent('Ravi')
})
