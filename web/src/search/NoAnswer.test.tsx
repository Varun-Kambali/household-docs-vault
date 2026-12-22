import { render, screen } from '@testing-library/react'
import { expect, test } from 'vitest'

import { NoAnswer } from './NoAnswer.tsx'

test('a person the household does not have is named without the kind prefix', () => {
  render(<NoAnswer reason="unknown_person" unread={['person: Anil']} hasRows={false} />)
  expect(screen.getByText('No one called Anil is in the household.')).toBeInTheDocument()
})

test('the newest paper with a date that could not be read is offered, not called missing', () => {
  render(<NoAnswer reason="newest_unsure" unread={[]} hasRows />)
  expect(screen.getByRole('region', { name: 'Not sure which is the newest' })).toBeInTheDocument()
  expect(screen.getByText('Not sure which is the newest.')).toBeInTheDocument()
  expect(screen.queryByText('No direct answer.')).not.toBeInTheDocument()
})
