import type { FocusEvent, PointerEvent } from 'react'
import { describe, expect, test, vi } from 'vitest'

import { papers, spotHandlers } from './sidebarHelpers.ts'

const pointer = (pointerType: string) => ({ pointerType }) as PointerEvent<HTMLElement>

describe('papers', () => {
  test('counts in words', () => {
    expect(papers(1)).toBe('1 paper')
    expect(papers(3)).toBe('3 papers')
  })
})

describe('spotHandlers', () => {
  test('a mouse pointing at the row spots the person, and leaving clears it', () => {
    const onSpot = vi.fn<(id: string | null) => void>()
    const handlers = spotHandlers('p1', onSpot)
    handlers.onPointerEnter(pointer('mouse'))
    expect(onSpot).toHaveBeenLastCalledWith('p1')
    handlers.onPointerLeave()
    expect(onSpot).toHaveBeenLastCalledWith(null)
  })

  test('a touch or a pen never spots anyone', () => {
    const onSpot = vi.fn<(id: string | null) => void>()
    const handlers = spotHandlers('p1', onSpot)
    handlers.onPointerEnter(pointer('touch'))
    handlers.onPointerEnter(pointer('pen'))
    expect(onSpot).not.toHaveBeenCalled()
  })

  test('the focus a tap leaves behind spots no one, and a key press restores keyboard focus', () => {
    const onSpot = vi.fn<(id: string | null) => void>()
    const handlers = spotHandlers('p1', onSpot)
    handlers.onPointerDown(pointer('touch'))
    handlers.onFocus()
    expect(onSpot).not.toHaveBeenCalled()
    handlers.onKeyDown()
    handlers.onFocus()
    expect(onSpot).toHaveBeenLastCalledWith('p1')
  })

  test('a key pressed anywhere on the page, then Tab into a row, spots it', () => {
    const onSpot = vi.fn<(id: string | null) => void>()
    const handlers = spotHandlers('p1', onSpot)
    handlers.onPointerDown(pointer('touch'))
    // The key goes to the page, not to a row: Tab leaves whatever had the focus.
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }))
    handlers.onFocus()
    expect(onSpot).toHaveBeenLastCalledWith('p1')
  })

  test('a mouse press does not count as a tap', () => {
    const onSpot = vi.fn<(id: string | null) => void>()
    const handlers = spotHandlers('p1', onSpot)
    handlers.onPointerDown(pointer('touch'))
    handlers.onPointerDown(pointer('mouse'))
    handlers.onFocus()
    expect(onSpot).toHaveBeenLastCalledWith('p1')
  })

  test('blur clears the spot only when the focus leaves the row', () => {
    const onSpot = vi.fn<(id: string | null) => void>()
    const handlers = spotHandlers('p1', onSpot)
    const row = document.createElement('li')
    const inside = document.createElement('button')
    row.append(inside)
    const blur = (to: Element | null) =>
      ({ currentTarget: row, relatedTarget: to }) as unknown as FocusEvent<HTMLElement>
    handlers.onBlur(blur(inside))
    expect(onSpot).not.toHaveBeenCalled()
    handlers.onBlur(blur(null))
    expect(onSpot).toHaveBeenLastCalledWith(null)
  })
})
