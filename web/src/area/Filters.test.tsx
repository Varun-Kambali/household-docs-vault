import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test, vi } from 'vitest'

import { loadStyles } from '../test/styles.ts'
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
    onTypes: vi.fn<(types: string[]) => void>(),
    onWhen: vi.fn<(when: When) => void>(),
    onSort: vi.fn<(sort: Sort) => void>(),
  }
  render(
    <Filters
      marks={marks}
      people={[]}
      kinds={[]}
      types={[]}
      when="any"
      sort="newest"
      {...on}
      {...over}
    />,
  )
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

test('several kinds can be on, and one that is off elsewhere is kept', async () => {
  const user = userEvent.setup()
  // `pan` came with a link and is not a kind of this area: a tap on a chip does not drop it.
  const on = mount({ kinds: ['life_policy', 'health_policy'], types: ['life_policy', 'pan'] })
  expect(screen.getByRole('button', { name: 'Life policy' })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await user.click(screen.getByRole('button', { name: 'Health policy' }))
  expect(on.onTypes).toHaveBeenLastCalledWith(['life_policy', 'pan', 'health_policy'])
  await user.click(screen.getByRole('button', { name: 'Life policy' }))
  expect(on.onTypes).toHaveBeenLastCalledWith(['pan'])
})

test('a choice off the edge of its row is scrolled into view, and one in view stays put', () => {
  // jsdom has no layout: 300 px of row, chips of 120 px each.
  const at = (left: number, width: number) => ({ left, right: left + width, width }) as DOMRect
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: HTMLElement,
  ) {
    if (this.getAttribute('role') === 'group') return at(100, 300)
    const row = this.closest('[role=group]')
    if (row === null) return at(0, 0)
    return at(100 + [...row.children].indexOf(this) * 120 - row.scrollLeft, 120)
  })
  const kinds = ['life_policy', 'health_policy', 'vehicle_policy', 'home_policy', 'gadget_policy']
  const row = () => screen.getByRole('group', { name: 'Kind' })
  mount({ kinds, types: ['home_policy'] })
  expect(row().scrollLeft).toBe(360)
  cleanup()
  mount({ kinds, types: ['health_policy', 'gadget_policy'] })
  expect(row().scrollLeft).toBe(0)
  vi.restoreAllMocks()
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

test('the filter chips sit in one row', () => {
  loadStyles()
  render(
    <div className="area-page">
      <Filters
        marks={marks}
        people={[]}
        kinds={[]}
        types={[]}
        when="any"
        sort="newest"
        onPeople={vi.fn<() => void>()}
        onTypes={vi.fn<() => void>()}
        onWhen={vi.fn<() => void>()}
        onSort={vi.fn<() => void>()}
      />
    </div>,
  )
  const whoChips = within(screen.getByRole('group', { name: 'Who' })).getAllByRole('button')
  expect(getComputedStyle(whoChips[0]!).whiteSpace).toBe('nowrap')
  const allCss = [...document.querySelectorAll('style')].map((s) => s.textContent ?? '').join('\n')
  const areaCss = allCss.slice(allCss.indexOf('/* The area page:'))
  const phone =
    /@media \(max-width: 47\.5rem\), \(pointer: coarse\) and \(max-height: 32rem\)\s*\{\s*\.area-page \.filters[\s\S]*?\n\}/.exec(
      areaCss,
    )?.[0] ?? ''
  expect(phone).toContain('flex-wrap: nowrap')
  expect(phone).toContain('overflow-x: auto')
  expect(phone).toContain('scrollbar-width: none')
  expect(phone).not.toMatch(/margin-inline[^;]*-/)
})
