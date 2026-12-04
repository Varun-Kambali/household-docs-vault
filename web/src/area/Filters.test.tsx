import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test, vi } from 'vitest'

import { marksOf } from '../common/personColour.ts'
import { Filters } from './Filters.tsx'
import type { Sort, When } from './query.ts'

const marks = marksOf([
  { id: 'p1', name: 'Ravi Kumar Rao' },
  { id: 'p2', name: 'Kavita Rao' },
])

function mount(over: Partial<Parameters<typeof Filters>[0]> = {}) {
  const on = {
    onPeople: vi.fn<(people: string[]) => void>(),
    onWhen: vi.fn<(when: When) => void>(),
    onSort: vi.fn<(sort: Sort) => void>(),
  }
  render(<Filters marks={marks} people={[]} when="any" sort="newest" {...on} {...over} />)
  return on
}

test('three labelled groups: Who, When and Sort', () => {
  mount()
  for (const name of ['Who', 'When', 'Sort']) {
    expect(screen.getByRole('group', { name })).toBeInTheDocument()
  }
  expect(
    within(screen.getByRole('group', { name: 'When' }))
      .getAllByRole('button')
      .map((b) => b.textContent),
  ).toEqual(['Any time', 'This year', 'Last year', 'Older'])
  expect(
    within(screen.getByRole('group', { name: 'Sort' }))
      .getAllByRole('button')
      .map((b) => b.textContent),
  ).toEqual(['Newest', 'Oldest', 'Name'])
})

test('a person chip carries the name beside its dot, and Home is last', () => {
  mount()
  const chips = within(screen.getByRole('group', { name: 'Who' })).getAllByRole('button')
  expect(chips.map((chip) => chip.textContent)).toEqual(['Ravi', 'Kavita', 'Home'])
  // The dot is decoration; the name is what a screen reader hears.
  expect(chips[0]!.querySelector('.pd')).toHaveAttribute('aria-hidden', 'true')
})

test('several people can be on, and each chip says whether it is', async () => {
  const user = userEvent.setup()
  const on = mount({ people: ['p1'] })
  expect(screen.getByRole('button', { name: 'Ravi' })).toHaveAttribute('aria-pressed', 'true')
  expect(screen.getByRole('button', { name: 'Kavita' })).toHaveAttribute('aria-pressed', 'false')
  await user.click(screen.getByRole('button', { name: 'Kavita' }))
  expect(on.onPeople).toHaveBeenLastCalledWith(['p1', 'p2'])
  await user.click(screen.getByRole('button', { name: 'Ravi' }))
  expect(on.onPeople).toHaveBeenLastCalledWith([])
})

test('When and Sort report the choice, and one is pressed in each', async () => {
  const user = userEvent.setup()
  const on = mount({ when: 'last-year', sort: 'name' })
  expect(screen.getByRole('button', { name: 'Last year' })).toHaveAttribute('aria-pressed', 'true')
  expect(screen.getByRole('button', { name: 'Name' })).toHaveAttribute('aria-pressed', 'true')
  await user.click(screen.getByRole('button', { name: 'Older' }))
  expect(on.onWhen).toHaveBeenCalledWith('older')
  await user.click(screen.getByRole('button', { name: 'Oldest' }))
  expect(on.onSort).toHaveBeenCalledWith('oldest')
})

test('a range that is none of the four has none of them pressed', () => {
  mount({ when: null })
  for (const button of within(screen.getByRole('group', { name: 'When' })).getAllByRole('button')) {
    expect(button).toHaveAttribute('aria-pressed', 'false')
  }
})

test('the keyboard reaches every chip in order', async () => {
  const user = userEvent.setup()
  mount()
  await user.tab()
  expect(screen.getByRole('button', { name: 'Ravi' })).toHaveFocus()
  await user.tab()
  await user.tab()
  expect(screen.getByRole('button', { name: 'Home' })).toHaveFocus()
  await user.tab()
  expect(screen.getByRole('button', { name: 'Any time' })).toHaveFocus()
})
