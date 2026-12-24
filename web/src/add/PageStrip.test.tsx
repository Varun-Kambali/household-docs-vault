import { render, screen } from '@testing-library/react'
import { expect, test } from 'vitest'

import { PageStrip } from './PageStrip.tsx'
import type { TrayPaper } from './pick.ts'

function paper(kind: TrayPaper['kind'], ...names: string[]): TrayPaper {
  return {
    clientId: names.join(),
    kind,
    entries: names.map((name) => ({
      id: name,
      file: new File(['x'], name, { type: kind === 'pdf' ? 'application/pdf' : 'image/jpeg' }),
    })),
    tried: false,
  }
}

function count(...papers: TrayPaper[]): string | null | undefined {
  const { container, unmount } = render(
    <PageStrip
      papers={papers}
      visit={null}
      refused={[]}
      sending={false}
      onRemove={() => {}}
      onSend={() => {}}
    />,
  )
  expect(screen.getByRole('button', { name: 'Send' })).toBeInTheDocument()
  const text = container.querySelector('.add-count')?.textContent
  unmount()
  return text
}

test('the count above Send says which pages go together', () => {
  expect(count(paper('photos', 'a.jpg'))).toBe('1 page, one paper')
  expect(count(paper('photos', 'a.jpg', 'b.jpg'))).toBe('2 pages, one paper')
  expect(count(paper('photos', 'a.jpg', 'b.jpg'), paper('pdf', 'bill.pdf'))).toBe('2 papers')
  expect(count(paper('photos', 'a.jpg'), paper('photos', 'b.jpg', 'c.jpg'))).toBe(
    '2 papers: 1 page, 2 pages',
  )
  expect(count(paper('photos', 'a.jpg'), paper('pdf', 'bill.pdf'), paper('photos', 'b.jpg'))).toBe(
    '3 papers: 1 page, 1 PDF, 1 page',
  )
})
