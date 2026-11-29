import { render, screen } from '@testing-library/react'
import { describe, expect, test } from 'vitest'

import { dueWords } from './dueWords.ts'
import { StatusLine } from './StatusLine.tsx'

describe('StatusLine', () => {
  test.each([
    ['expired', 'Expired on 1 Oct 2026', 'circle-x'],
    ['running', 'Runs out in 25 days', 'clock'],
    ['missing', 'Not on file', 'circle-dashed'],
    ['on-file', 'On file', 'circle-check'],
    ['no-nominee', 'No nominee found', 'user-round-x'],
  ] as const)('%s shows its icon and its words', (kind, text, icon) => {
    const { container } = render(<StatusLine kind={kind} text={text} />)
    expect(screen.getByText(text)).toBeInTheDocument()
    const svg = container.querySelector('svg')
    expect(svg).toHaveAttribute('aria-hidden', 'true')
    expect(svg).toHaveAttribute('data-icon', icon)
  })

  test('the colour comes from a class, never from the words alone', () => {
    const { container } = render(<StatusLine kind="expired" text="Expired on 1 Oct 2026" />)
    expect(container.querySelector('.status')).toHaveClass('status-expired')
  })
})

describe('dueWords', () => {
  test('say how long, or how long ago', () => {
    expect(dueWords('2026-10-01', '2026-11-20')).toEqual({
      kind: 'expired',
      text: 'Expired on 1 Oct 2026',
    })
    expect(dueWords('2026-11-20', '2026-11-20')).toEqual({
      kind: 'running',
      text: 'Runs out today',
    })
    expect(dueWords('2026-11-21', '2026-11-20').text).toBe('Runs out in 1 day')
    expect(dueWords('2027-01-10', '2026-11-20').text).toBe('Runs out in 51 days')
  })

  test('a reminder you added yourself says due', () => {
    expect(dueWords('2026-11-19', '2026-11-20', true).text).toBe('Was due on 19 Nov 2026')
    expect(dueWords('2026-11-20', '2026-11-20', true).text).toBe('Due today')
    expect(dueWords('2026-11-23', '2026-11-20', true).text).toBe('Due in 3 days')
  })
})
