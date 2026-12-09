import { render, screen } from '@testing-library/react'
import { describe, expect, test } from 'vitest'

import { HeldLine } from './HeldLine.tsx'

describe('HeldLine', () => {
  test('renders nothing when none', () => {
    const { container } = render(<HeldLine count={0} />)
    expect(container).toBeEmptyDOMElement()
  })

  test('renders "1 paper waiting" for one paper', () => {
    render(<HeldLine count={1} />)
    expect(screen.getByText('1 paper waiting')).toBeInTheDocument()
  })

  test('renders "3 papers waiting" for multiple papers', () => {
    render(<HeldLine count={3} />)
    expect(screen.getByText('3 papers waiting')).toBeInTheDocument()
  })
})
