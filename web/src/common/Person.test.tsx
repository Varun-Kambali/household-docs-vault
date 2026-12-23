import { render, screen } from '@testing-library/react'
import { describe, expect, test } from 'vitest'

import { marksOf } from './personColour.ts'
import { Face, NamedDot, Owners, Pins } from './Person.tsx'

const marks = marksOf([
  { id: 'p1', name: 'Ravi Kumar Rao' },
  { id: 'p2', name: 'Kavita Rao' },
  { id: 'p3', name: 'Kiran Rao' },
])
const ravi = marks.get('p1')!
const kavita = marks.get('p2')!
const kiran = marks.get('p3')!
const home = marks.get('home')!

describe('person marks', () => {
  test('a named dot carries the name as text and the colour of its slot', () => {
    const { container } = render(<NamedDot person={kavita} />)
    expect(screen.getByText('Kavita')).toBeInTheDocument()
    const dot = container.querySelector('.pd') as HTMLElement
    expect(dot.style.getPropertyValue('--c')).toBe('var(--color-person-2)')
    expect(dot).toHaveAttribute('aria-hidden', 'true')
  })

  test('a maybe dot is hollow and says so to screen readers', () => {
    const { container } = render(<NamedDot person={ravi} label="Ravi K Rao" maybe />)
    expect(screen.getByText('Ravi K Rao')).toBeInTheDocument()
    expect(container.querySelector('.pd')).toHaveClass('maybe')
    expect(container.textContent).toMatch(/maybe/)
  })

  test('pins are hidden from screen readers and use the deep colour, one per person', () => {
    const { container } = render(<Pins people={[ravi, kavita, kiran]} />)
    const pins = container.firstElementChild as HTMLElement
    expect(pins).toHaveAttribute('aria-hidden', 'true')
    expect(pins.children).toHaveLength(3)
    const colours = [...pins.children].map((c) => (c as HTMLElement).style.getPropertyValue('--c'))
    expect(colours).toEqual([
      'var(--color-person-1-deep)',
      'var(--color-person-2-deep)',
      'var(--color-person-3-deep)',
    ])
  })

  test('maybe pins are hollow', () => {
    const { container } = render(<Pins people={[ravi]} maybe />)
    expect(container.querySelector('.pp')).toHaveClass('maybe')
  })

  test('a face is a circle with the initial and the name as its accessible name', () => {
    render(<Face person={ravi} size="header" />)
    const face = screen.getByRole('img', { name: 'Ravi Kumar Rao' })
    expect(face).toHaveTextContent('R')
    expect(face).toHaveClass('av', 'av-header')
    expect((face as HTMLElement).style.getPropertyValue('--c')).toBe('var(--color-person-1)')
  })

  test('the household owner home gets a house glyph and the word Home, never a person colour', () => {
    const { container } = render(
      <>
        <NamedDot person={home} />
        <Face person={home} size="list" />
        <Pins people={[home]} />
      </>,
    )
    expect(screen.getByText('Home')).toBeInTheDocument()
    expect(screen.getByRole('img', { name: 'Home' })).toBeInTheDocument()
    expect(container.querySelectorAll('svg').length).toBe(3)
    expect(container.innerHTML).not.toMatch(/--color-person/)
  })

  test('owners are separated for a screen reader, one owner has no separator', () => {
    const { container, rerender } = render(<Owners people={[kavita, ravi]} />)
    expect(container.textContent).toBe('Kavita, Ravi')
    rerender(<Owners people={[kavita]} />)
    expect(container.textContent).toBe('Kavita')
  })

  test('many owners are cut to the first three and a count, and all are named out loud (ctx-7)', () => {
    const many = marksOf(
      ['Kavita Rao', 'Ravi Rao', 'Kiran Rao', 'Meera Rao', 'Suresh Rao'].map((name, i) => ({
        id: `p${i}`,
        name,
      })),
    )
    const people = [...many.values()].filter((m) => m.slot !== null)
    const { container, rerender } = render(<Owners people={people} max={4} />)
    expect(container.querySelectorAll('.own')).toHaveLength(3)
    const more = container.querySelector('.own-more')!
    expect(more).toHaveTextContent('+2')
    expect(more).toHaveAttribute('aria-hidden', 'true')
    expect(container.textContent).toBe('Kavita, Ravi, Kiran+2, Meera, Suresh')
    rerender(<Owners people={people.slice(0, 4)} max={4} />)
    expect(container.querySelectorAll('.own')).toHaveLength(4)
    expect(container.querySelector('.own-more')).toBeNull()
  })

  test('each owner after the first follows the hidden separator and is an own element', () => {
    const { container } = render(<Owners people={[kavita, ravi, kiran]} />)
    const kids = [...container.children]
    expect(kids.map((k) => k.className)).toEqual([
      'own',
      'visually-hidden',
      'own',
      'visually-hidden',
      'own',
    ])
  })
})
