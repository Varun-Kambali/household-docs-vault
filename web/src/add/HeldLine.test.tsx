import { render, screen } from '@testing-library/react'
import { describe, expect, test } from 'vitest'

import { HeldLine } from './HeldLine.tsx'

describe('HeldLine', () => {
  test('"1 paper waiting" and "3 papers waiting"; nothing when none', () => {
    const { container, rerender } = render(<HeldLine count={0} />)
    expect(container).toBeEmptyDOMElement()

    rerender(<HeldLine count={1} />)
    expect(screen.getByLabelText('1 paper waiting')).toHaveTextContent('1')
    expect(container.querySelector('.visually-hidden')).toBeNull()

    rerender(<HeldLine count={3} />)
    expect(screen.getByLabelText('3 papers waiting')).toHaveTextContent('3')
    expect(container.querySelector('.visually-hidden')).toBeNull()
  })
})
